import {lstat, readdir} from "node:fs/promises";
import {join} from "node:path";

/**
 * What every launch environment shares: the limits of one launch, the watch over time, interruption and
 * disk, and the result. An environment gives the started process and two operations: kill the whole
 * process tree, and finish (find out why the process ended, release what the launch held).
 */
export const REASONS = ["exit", "timeout", "aborted", "memory", "tasks", "disk", "failed"];

export class SandboxError extends Error {
  constructor(message, problems = []) { super(message); this.problems = problems; }
}

/** Limits of a launch: the caller's values, never above the configured ones. */
export function launchLimits(defaults, asked = {}) {
  const limits = {};
  for (const key of ["timeoutSeconds", "memoryMb", "cpuPercent", "tasks", "diskMb", "fileMb", "tmpMb"]) {
    const value = asked[key];
    limits[key] = Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value) || 1, defaults[key]) : defaults[key];
  }
  // Fractions of a second are for checks; a real launch is limited in whole seconds.
  if (Number.isFinite(asked.timeoutSeconds) && asked.timeoutSeconds > 0 && asked.timeoutSeconds < 1) limits.timeoutSeconds = asked.timeoutSeconds;
  limits.diskCheckSeconds = Number.isFinite(asked.diskCheckSeconds) && asked.diskCheckSeconds > 0 ? asked.diskCheckSeconds : defaults.diskCheckSeconds;
  return limits;
}

export function errorText(reason, limits, detail) {
  switch (reason) {
    case "timeout": return "Превышен срок выполнения команды: " + limits.timeoutSeconds + " с.";
    case "aborted": return "Выполнение команды прервано" + (detail ? ": " + detail : ".");
    case "memory": return "Превышен предел памяти среды запуска: " + limits.memoryMb + " МБ.";
    case "tasks": return "Превышен предел числа процессов среды запуска: " + limits.tasks + ".";
    case "disk": return "Превышен предел места рабочей папки: " + limits.diskMb + " МБ.";
    case "failed": return "Команда не запустилась в среде" + (detail ? ": " + detail : ".");
    default: return null;
  }
}

/** Bytes used by folders (blocks on disk; links are not followed); stops counting once `limit` is passed. */
export async function folderBytes(dirs, limit = Infinity) {
  let total = 0;
  const stack = dirs.filter(Boolean);
  while (stack.length && total <= limit) {
    const dir = stack.pop();
    let entries;
    try { entries = await readdir(dir, {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { stack.push(path); continue; }
      try { const info = await lstat(path); total += info.blocks ? info.blocks * 512 : info.size; } catch {}
    }
  }
  return total;
}

export function validateSpec(spec) {
  const bad = text => { throw new SandboxError("Некорректный запуск в среде: " + text); };
  if (!spec || !spec.command || !["string", "function"].includes(typeof spec.command)) bad("не задана команда");
  if (typeof spec.draftDir !== "string" || !spec.draftDir) bad("не задана папка поручения (draftDir)");
  if (!Number.isSafeInteger(spec.projectId) || spec.projectId < 1) bad("не задан номер проекта (projectId)");
  if (spec.runId !== undefined && !/^[A-Za-z0-9_-]{1,40}$/.test(String(spec.runId))) bad("номер запуска (runId) — латинские буквы, цифры, дефис");
  if (spec.gitDir !== undefined && spec.gitDir !== null && typeof spec.gitDir !== "string") bad("Git черновика (gitDir) — путь");
  if (spec.closed !== undefined && (!Array.isArray(spec.closed) || spec.closed.some(name => typeof name !== "string" || !/^[._A-Za-z][A-Za-z0-9._-]{0,63}$/.test(name) || name === "." || name === ".."))) bad("закрытые папки (closed) — имена папок в корне черновика");
  if (spec.setup !== undefined && typeof spec.setup !== "function") bad("подготовка запуска (setup) — функция");
  const names = new Set();
  for (const service of spec.services ?? []) {
    if (!service || !/^[a-z][a-z0-9]{0,15}$/.test(String(service.name)) || names.has(service.name) || typeof service.listen !== "function") {
      bad("служба исполнителя для среды (services) — {name, listen(target), close()}");
    }
    names.add(service.name);
  }
}

/**
 * Services of the executor that a launch may reach (the MCP server of the run): the environment starts
 * each on its own socket — a Unix socket mounted into the closed environment, a loopback port without
 * isolation — and tells the command the address in ctx.services.<name>.url.
 */
export async function closeServices(services) {
  for (const service of services ?? []) { try { await service.close?.(); } catch {} }
}

/**
 * Watches a started process until it ends.
 * @param child    the started process (child_process)
 * @param kill     kills the whole tree; may be called more than once
 * @param finish   async ({code, signal, reason}) => {reason?, stats?} — after the process ended
 * @param extra    fields of the handle and of the result ({ctx}, {mode, isolated})
 */
export function supervise({child, limits, signal, kill, finish, watchDirs = [], onStart, handle = {}, result = {}}) {
  const started = Date.now();
  let reason = null, closed = false, killer = null;
  const stop = why => {
    if (closed || reason) return;
    reason = why;
    kill();
    // The tree may not exist yet (the unit is still starting) or a process may escape the first attempt.
    killer = setInterval(() => { if (!closed) kill(); }, 150);
  };
  const timer = setTimeout(() => stop("timeout"), limits.timeoutSeconds * 1000);
  const onAbort = () => stop("aborted");
  if (signal) { if (signal.aborted) queueMicrotask(onAbort); else signal.addEventListener("abort", onAbort, {once: true}); }
  let checking = false;
  const disk = watchDirs.length ? setInterval(async () => {
    if (checking || closed) return;
    checking = true;
    const limit = limits.diskMb * 1048576;
    try { if (await folderBytes(watchDirs, limit) > limit) stop("disk"); } finally { checking = false; }
  }, limits.diskCheckSeconds * 1000) : null;
  const stopWatch = onStart?.(stop);

  const done = new Promise(resolve => {
    let spawnError = null;
    const end = async (code, sig) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer); clearInterval(disk); clearInterval(killer);
      signal?.removeEventListener("abort", onAbort);
      let found = {};
      try { found = await finish({code, signal: sig, reason, spawnError}) ?? {}; } catch {}
      stopWatch?.();
      const why = reason ?? found.reason ?? (spawnError ? "failed" : "exit");
      if (found.code !== undefined) code = found.code;
      resolve({
        ...result,
        code: why === "exit" ? code : null,
        signal: sig ?? null,
        reason: why,
        ok: why === "exit" && code === 0,
        error: errorText(why, limits, found.detail ?? (spawnError ? (spawnError.code === "ENOENT" ? "нет программы " + spawnError.path : spawnError.message) : "")),
        // Did the command itself start (an environment that knows it says so; otherwise — the process was spawned).
        started: found.started ?? !spawnError,
        seconds: (Date.now() - started) / 1000,
        limits,
        ...(found.stats ?? {}),
      });
    };
    child.once("error", error => { spawnError = error; end(null, null); });
    child.once("close", end);
  });

  return {...handle, pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, done, kill: (why = "aborted") => stop(REASONS.includes(why) ? why : "aborted")};
}
