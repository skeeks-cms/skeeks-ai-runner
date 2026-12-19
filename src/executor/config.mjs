import {readFileSync, statSync} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute, resolve, dirname} from "node:path";
import {normalizeWorkspaces} from "./workspace/store.mjs";
import {normalizeSandbox} from "./sandbox/config.mjs";

/**
 * Configuration of the executor: one JSON file (config/executor.example.json describes every field).
 * Secrets are not in this file: it names files that hold them (service.bridgeKeyFile, engines.*.ssh.identityFile).
 * Every problem is collected and reported at once, before the executor listens.
 */
export const DEFAULT_PATH = "/etc/skeeks-ai/executor.json";

export class ConfigError extends Error {
  constructor(problems) {
    super("Настройки исполнителя неполны:\n- " + problems.join("\n- "));
    this.problems = problems;
  }
}

/** Path of the configuration: --config, then SKEEKS_AI_EXECUTOR_CONFIG (only the path), then the default. */
export function configPath(argv = process.argv.slice(2), env = process.env) {
  const index = argv.indexOf("--config");
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  const inline = argv.find(a => a.startsWith("--config="));
  if (inline) return inline.slice(9);
  return env.SKEEKS_AI_EXECUTOR_CONFIG || DEFAULT_PATH;
}

export function loadConfig(path) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError([error.code === "ENOENT" ? "нет файла настроек " + path : "файл настроек " + path + " не читается как JSON: " + error.message]);
  }
  return normalize(raw, dirname(resolve(path)));
}

function expand(value, base) {
  if (typeof value !== "string" || value === "") return value;
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) value = homedir() + value.slice(1);
  return isAbsolute(value) ? value : resolve(base, value);
}

/** A secret file must exist, be readable and, on POSIX, closed to group and others. */
export function secretFile(path, label, problems) {
  try {
    const info = statSync(path);
    if (!info.isFile()) { problems.push(label + ": " + path + " не файл"); return null; }
    if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
      problems.push(label + ": " + path + " доступен группе или другим пользователям (нужно chmod 600 или 640 для группы службы)");
    }
    const value = readFileSync(path, "utf8").trim();
    if (!value) { problems.push(label + ": " + path + " пуст"); return null; }
    return value;
  } catch (error) {
    problems.push(label + ": " + path + (error.code === "ENOENT" ? " не найден" : " не читается (" + error.code + ")"));
    return null;
  }
}

const int = (value, fallback, min, max, label, problems) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) { problems.push(label + " — целое число от " + min + " до " + max); return fallback; }
  return value;
};

export function normalize(raw, base = process.cwd()) {
  const problems = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError(["файл настроек должен содержать объект JSON"]);
  const listen = raw.listen ?? {};
  const service = raw.service ?? {};
  const runs = raw.runs ?? {};
  const config = {
    listen: {
      host: typeof listen.host === "string" && listen.host ? listen.host : "127.0.0.1",
      port: int(listen.port, 18764, 1, 65535, "listen.port", problems),
      // Addresses allowed to call the service; empty — any that reach the listening address (keep it local then).
      allowFrom: Array.isArray(listen.allowFrom) ? listen.allowFrom.filter(a => typeof a === "string" && a.trim()).map(a => a.trim()) : [],
    },
    service: {url: "", origin: "", bridgeKeyFile: expand(service.bridgeKeyFile, base), allowedTargets: []},
    runs: {
      maxConcurrent: int(runs.maxConcurrent, 2, 1, 64, "runs.maxConcurrent", problems),
      heartbeatSeconds: int(runs.heartbeatSeconds, 20, 1, 300, "runs.heartbeatSeconds", problems),
      contactTimeoutSeconds: int(runs.contactTimeoutSeconds, 120, 3, 1800, "runs.contactTimeoutSeconds", problems),
      maxSteps: int(runs.maxSteps, 24, 1, 200, "runs.maxSteps", problems),
      stepTimeoutSeconds: int(runs.stepTimeoutSeconds, 600, 1, 3600, "runs.stepTimeoutSeconds", problems),
      drainSeconds: int(runs.drainSeconds, 90, 0, 3600, "runs.drainSeconds", problems),
    },
    engines: {},
    browser: {enabled: raw.browser?.enabled !== false, playwright: raw.browser?.playwright ? expand(raw.browser.playwright, base) : "playwright",
      channel: typeof raw.browser?.channel === "string" ? raw.browser.channel : ""},
    attachments: {python: typeof raw.attachments?.python === "string" && raw.attachments.python ? raw.attachments.python : (process.platform === "win32" ? "python" : "python3")},
    log: {level: ["debug", "info", "warn", "error"].includes(raw.log?.level) ? raw.log.level : "info"},
    // Working folders of projects and chats (src/executor/workspace); null — runs work without a folder.
    workspaces: normalizeWorkspaces(raw.workspaces, value => expand(value, base), problems),
    // The launch environment of engine commands: sandbox/config.mjs, README «Среда запуска».
    sandbox: normalizeSandbox(raw.sandbox, base, problems),
  };
  if (listen.allowFrom !== undefined && !Array.isArray(listen.allowFrom)) problems.push("listen.allowFrom — список адресов, которым разрешено обращаться к службе");
  if (!["127.0.0.1", "::1", "localhost"].includes(config.listen.host) && !config.listen.allowFrom.length) {
    problems.push("listen.host " + config.listen.host + " не локальный: задайте listen.allowFrom — адреса CRM, которым разрешено обращаться к службе");
  }
  if (config.runs.heartbeatSeconds * 2 > config.runs.contactTimeoutSeconds) {
    problems.push("runs.contactTimeoutSeconds должен быть не меньше двух runs.heartbeatSeconds");
  }
  try {
    const url = new URL(service.url);
    if (!["http:", "https:"].includes(url.protocol)) throw Error();
    config.service.url = url.origin;
    config.service.origin = url.origin;
  } catch {
    problems.push("service.url — адрес CRM (сервиса SkeekS AI), например https://skeeks.com");
  }
  for (const target of [service.url, ...(Array.isArray(service.allowedTargets) ? service.allowedTargets : [])]) {
    try { config.service.allowedTargets.push(new URL(target).origin); } catch {}
  }
  if (service.allowedTargets !== undefined && !Array.isArray(service.allowedTargets)) problems.push("service.allowedTargets — список адресов");
  if (!config.service.bridgeKeyFile) problems.push("service.bridgeKeyFile — путь к файлу ключа связи с сервисом");
  else config.service.bridgeKey = secretFile(config.service.bridgeKeyFile, "service.bridgeKeyFile", problems);

  const engines = raw.engines ?? {};
  for (const [id, value] of Object.entries(engines)) {
    if (!["codex", "claude", "opencode", "test"].includes(id)) { problems.push("engines." + id + " — неизвестный движок (codex, claude, opencode, test)"); continue; }
    if (!value || typeof value !== "object" || value.enabled !== true) continue;
    const engine = {...value};
    if (engine.ssh) engine.ssh = {...engine.ssh, identityFile: expand(engine.ssh.identityFile, base)};
    if (id === "opencode") {
      engine.home = expand(engine.home, base) || undefined;
      if (typeof engine.bin === "string" && /[\\/]/.test(engine.bin)) engine.bin = expand(engine.bin, base);
    }
    if (id === "claude") {
      engine.ownerUserIds = Array.isArray(engine.ownerUserIds) ? engine.ownerUserIds.filter(Number.isSafeInteger) : [];
    }
    if (engine.stepTimeoutSeconds !== undefined) engine.stepTimeoutSeconds = int(engine.stepTimeoutSeconds, undefined, 1, 3600, "engines." + id + ".stepTimeoutSeconds", problems);
    config.engines[id] = engine;
  }
  if (!Object.keys(config.engines).length) problems.push("engines — не включён ни один движок (enabled: true)");
  if (problems.length) throw new ConfigError(problems);
  return config;
}
