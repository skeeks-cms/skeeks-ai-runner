import {responseImage} from "../images/responses.mjs";
import {existsSync} from "node:fs";
import {mkdir, readdir, readFile, rm, stat, writeFile} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {createInterface} from "node:readline";
import {dirname, join} from "node:path";
import {IMAGE_PROVIDERS, createImageProvider, imageInfo, EXTENSIONS} from "../images/index.mjs";
import {pathsOf, brief} from "../folder/index.mjs";
import {hostRule} from "./sandbox/config.mjs";
import {loginBack, loginIn} from "./login.mjs";
import {masked} from "./mask.mjs";

/**
 * Pictures for every engine (the image_generate tool, tools.mjs): one shared generator of the executor instead of
 * each engine's own means (owner decision 20.12.2026: an engine without a generator installed Blender or sent
 * prompts to public sites). The provider (src/images) makes the picture; here is what every provider shares:
 *
 * - a few generations at a time on the machine (`parallel`, 3 by default, and a queue with a length and a wait limit): every
 *   launch counts in the common memory limit of the launches, a small machine sets 1;
 * - the launch through the launch environment (sandbox.run) in an empty temporary folder of the project
 *   (`<project>/tmp/image-*`, removed after; a leftover of a crash goes with the project's temporary files): the
 *   provider sees only that folder, the copied references and its own home with the copied sign-in;
 * - the result is found and checked by its bytes (PNG, JPEG, WebP), never trusted by the provider's word;
 * - refusals told as they are (no sign-in, a spent limit, the time, no file) with the tail of the provider's
 *   output in the executor's journal, not in the answer.
 *
 * A machine without a subscription has its pictures drawn by the studio's one (provider `executor`, src/images/executor.mjs): the same line, limits
 * and refusals here, the launch there (draw.mjs).
 */
const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;

const int = (value, fallback, min, max, label, problems) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) { problems.push(label + " — целое число от " + min + " до " + max); return fallback; }
  return value;
};

/**
 * The `images` section of the settings. Without it (or without `enabled`) the tool is on when a Codex engine in the
 * folder mode signed in by a subscription exists: its program, sign-in folder and provider hosts are used. Off —
 * `enabled: false`, or nothing to take them from (the tool then refuses with that reason).
 */
export function normalizeImages(raw, engines, expand, problems, secretFile = null) {
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) { problems.push("images — объект настроек инструмента картинок"); return null; }
  const r = raw ?? {};
  if (r.enabled === false) return null;
  if (r.enabled !== undefined && r.enabled !== true) problems.push("images.enabled — true или false");
  const provider = r.provider ?? "codex";
  if (!IMAGE_PROVIDERS.includes(provider)) { problems.push("images.provider — один из поставщиков: " + IMAGE_PROVIDERS.join(", ")); return null; }
  const own = r[provider] ?? {};
  if (!own || typeof own !== "object" || Array.isArray(own)) { problems.push("images." + provider + " — объект настроек поставщика"); return null; }
  if (provider === "executor") return {...remote(own, expand, problems, secretFile), ...limitsOf(r, problems)};
  // The engine to borrow the program and the sign-in from: named, or the first Codex engine in the folder mode with a subscription.
  let named = r.engine !== undefined ? engines[r.engine] ?? null : null;
  if (r.engine !== undefined && (!named || named.kind !== provider || named.mode !== "folder")) { problems.push("images.engine — ключ включённого движка " + provider + " в режиме folder"); named = null; }
  const engine = named ?? Object.values(engines).find(e => e.kind === provider && e.mode === "folder" && e.auth?.type === "subscription") ?? null;
  const authDir = own.auth?.dir !== undefined ? expand(own.auth.dir) : engine?.auth?.type === "subscription" ? engine.auth.dir : null;
  const plan = named?.auth?.plan && !authDir ? named.auth.plan : null;
  if (!authDir && !plan) {
    if (r.enabled === true) problems.push("images: нет входа для " + provider + " — задайте images." + provider + ".auth.dir (папка входа) или включите движок " + provider + " в режиме folder со входом по подписке");
    return null;
  }
  const settings = {authDir, plan, route: plan ? engine.auth.provider : null, bin: engine?.bin ?? provider, binArgs: engine?.binArgs ?? [], network: engine?.network === false ? {allow: []} : {allow: engine?.network?.allow ?? []},
    model: plan ? engine.defaultModel : null, ownSandbox: engine?.ownSandbox};
  if (own.bin !== undefined) {
    if (typeof own.bin !== "string" || !own.bin) problems.push("images." + provider + ".bin — программа");
    else settings.bin = /[\\/]/.test(own.bin) ? expand(own.bin) : own.bin;
  }
  if (own.binArgs !== undefined) {
    if (!Array.isArray(own.binArgs) || own.binArgs.some(v => typeof v !== "string")) problems.push("images." + provider + ".binArgs — список строк");
    else settings.binArgs = own.binArgs;
  }
  if (own.network !== undefined) {
    const allow = own.network?.allow;
    if (!Array.isArray(allow) || allow.some(host => typeof host !== "string" || !hostRule(host))) problems.push("images." + provider + ".network.allow — узлы поставщика, например chatgpt.com");
    else settings.network = {allow};
  }
  if (typeof own.model === "string" && own.model) settings.model = own.model;
  if (own.ownSandbox !== undefined) {
    if (!["off", "workspace-write", "read-only"].includes(own.ownSandbox)) problems.push("images." + provider + ".ownSandbox — off, workspace-write или read-only");
    else settings.ownSandbox = own.ownSandbox;
  }
  return {
    // The connection whose limit the generator spends (agentFinish.limits): only when the sign-in is that engine's own.
    account: engine?.auth?.type === "subscription" && engine.auth.dir === authDir ? Object.keys(engines).find(key => engines[key] === engine) ?? null : null,
    provider, settings, engine: engine ? r.engine ?? Object.keys(engines).find(key => engines[key] === engine) : null,
    ...limitsOf(r, problems),
  };
}

const limitsOf = (r, problems) => ({
    timeoutSeconds: int(r.timeoutSeconds, 300, 30, 1800, "images.timeoutSeconds", problems),
    memoryMb: int(r.memoryMb, 700, 128, 65536, "images.memoryMb", problems),
    parallel: int(r.parallel, 3, 1, 6, "images.parallel", problems),
    queue: int(r.queue, 3, 0, 20, "images.queue", problems),
    queueWaitSeconds: int(r.queueWaitSeconds, 300, 5, 3600, "images.queueWaitSeconds", problems),
    maxMb: int(r.maxMb, 20, 1, 200, "images.maxMb", problems),
});

/** images.executor: {url, keyFile} — the studio's executor that draws for this one. The key goes as a header: https, or this machine and private networks. */
function remote(own, expand, problems, secretFile) {
  let url = "";
  try {
    const parsed = new URL(own.url), host = parsed.hostname.replace(/^\[|\]$/g, "");
    if (!["http:", "https:"].includes(parsed.protocol)) throw Error();
    if (parsed.protocol === "http:" && !/^(localhost|::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) problems.push("images.executor.url — нужен https://: ключ рисования по открытому http не отправляется");
    url = parsed.origin;
  } catch { problems.push("images.executor.url — адрес студийного исполнителя, например https://ai.example:18765"); }
  const keyFile = typeof own.keyFile === "string" && own.keyFile ? expand(own.keyFile) : null;
  if (!keyFile) problems.push("images.executor.keyFile — файл ключа рисования (у студийного исполнителя он же в draw.clients)");
  return {provider: "executor", account: null, engine: null, settings: {url, key: keyFile ? secretFile?.(keyFile, "images.executor.keyFile", problems) ?? null : null,
    pollMs: int(own.pollMs, 1500, 50, 30000, "images.executor.pollMs", problems), lostSeconds: int(own.lostSeconds, 60, 1, 600, "images.executor.lostSeconds", problems)}};
}


export class ImageFailure extends Error {
  constructor(message, reason) { super(message); this.reason = reason; }
}

/** The shared generator of the executor: `generate()` for the tool, `state`/`check()` for /health/ready and check. */
export async function createImages(cfg, {sandbox, log = null}) {
  log ??= {debug() {}, info() {}, warn() {}, error() {}};
  const provider = cfg.settings.plan ? responseImage(cfg.settings) : await createImageProvider(cfg.provider, cfg.settings);
  const parallel = cfg.parallel ?? 1, line = [];
  let active = 0, asking = null;
  const images = {
    provider, config: cfg, state: null,
    /** {ok, version?, problem?}: the program answers its version and the sign-in file is there. */
    check() {
      if (provider.remote || cfg.settings.plan) return provider.check();
      const version = provider.version();
      if (!version) return {ok: false, problem: "программа " + cfg.settings.bin + " не запускается"};
      const missing = provider.loginFiles.filter(name => !existsSync(join(provider.auth.dir, ...name.split("/"))));
      if (missing.length) return {ok: false, version, problem: "нет входа " + provider.title + ": в " + provider.auth.dir + " нет " + missing.join(", ")};
      return {ok: true, version};
    },
    /** The reason the generator cannot work now, or null; a failed check is repeated at most once a minute. */
    unavailable() {
      if (provider.remote) {
        // Asked in the background, never waited for: the last answer counts, and before the first one the picture itself will tell.
        if (Date.now() - (images.state?.at ?? 0) > 60000) images.refresh();
        return images.state && !images.state.ok ? images.state.problem : null;
      }
      if (!images.state || (!images.state.ok && Date.now() - (images.state.at ?? 0) > 60000)) images.state = {...images.check(), at: Date.now()};
      return images.state.ok ? null : images.state.problem;
    },
    /** Asks a remote provider how it is; the one answer serves everybody who has asked meanwhile. */
    refresh() {
      return asking ??= Promise.resolve(images.check()).then(state => {
        images.state = {...state, at: Date.now()};
        if (provider.remote && state.ok) cfg.account = state.account;
        return images.state;
      }).finally(() => { asking = null; });
    },
    get waiting() { return active + line.length; },
    /**
     * One picture: {prompt, references: [{name, content}], aspect, tmpRoot, projectId, runId, signal, onQueue, onLimits}
     * → {content, format, width, height, bytes, seconds, waited, usage, message}; throws ImageFailure with a text
     * for the employee, or the signal's reason when the run is stopped.
     */
    async generate(job) {
      if (active >= parallel && line.length >= cfg.queue) throw new ImageFailure("Создание картинок занято: " + (active === 1 ? "одна картинка создаётся" : "картинок создаётся: " + active) + " и ещё " + line.length + " ждут очереди. Попробуйте позже.", "queue");
      const asked = Date.now();
      // In line: the wait is bounded and a stopped run leaves the line.
      if (active < parallel) active++;
      else {
        job.onQueue?.(line.length + 1);
        const limit = AbortSignal.timeout(cfg.queueWaitSeconds * 1000);
        await new Promise((resolve, reject) => {
          const stop = () => { cleanup(); line.splice(line.indexOf(go), 1); reject(job.signal?.aborted ? job.signal.reason : new ImageFailure("Создание картинок занято больше " + cfg.queueWaitSeconds + " с. Попробуйте позже.", "queue")); };
          const cleanup = () => { job.signal?.removeEventListener("abort", stop); limit.removeEventListener("abort", stop); };
          const go = () => { cleanup(); resolve(); };
          if (job.signal?.aborted) return reject(job.signal.reason);
          line.push(go);
          job.signal?.addEventListener("abort", stop, {once: true});
          limit.addEventListener("abort", stop, {once: true});
        });
      }
      // The place goes straight to the next one in line.
      try { return await (provider.remote || cfg.settings.plan ? order : launch)(job, Date.now() - asked); } finally { const next = line.shift(); if (next) next(); else active--; }
    },
  };

  /** A picture of a remote provider: nothing is started or written here. */
  async function order({pass, prompt, references = [], aspect, runId, signal, onLimits}, waited) {
    const problem = images.unavailable(), started = Date.now();
    if (problem) throw new ImageFailure("Создание картинок недоступно: " + problem + ".", "unavailable");
    log.info("image.started", {run: runId, provider: provider.id, references: references.length, waitedSeconds: Math.round(waited / 1000) || undefined});
    const fail = (message, reason, more = {}) => {
      const seconds = more.seconds ?? Math.round((Date.now() - started) / 1000);
      log.warn("image.failed", {run: runId, provider: provider.id, reason, seconds, output: masked(message)});
      if (["network", "unavailable"].includes(reason)) images.refresh();
      return Object.assign(new ImageFailure(message, reason), {seconds, waited, usage: more.usage ?? null});
    };
    const made = await provider.draw({pass, prompt, references, aspect, maxBytes: cfg.maxMb * 1048576, limitSeconds: cfg.queueWaitSeconds + cfg.timeoutSeconds, signal, onLimits, fail});
    log.info("image.generated", {run: runId, provider: provider.id, seconds: made.seconds, format: made.format, width: made.width, height: made.height, bytes: made.content.length});
    return {...made, bytes: made.content.length, waited, message: ""};
  }

  async function launch({prompt, references = [], aspect, tmpRoot, projectId, runId, signal, onLimits}, waited) {
    const problem = images.unavailable();
    if (problem) throw new ImageFailure("Создание картинок недоступно: " + problem + ".", "unavailable");
    const dir = join(tmpRoot, "image-" + randomBytes(6).toString("hex"));
    const work = join(dir, "work"), engineDir = join(dir, "engine"), home = join(engineDir, provider.home);
    await mkdir(work, {recursive: true, mode: 0o700});
    await mkdir(home, {recursive: true, mode: 0o700});
    const started = Date.now();
    let copied = [], stderr = "", messages = [], errors = [], usage = null;
    const tail = () => masked([...errors, ...messages.slice(-2), stderr.slice(-1500)].filter(Boolean).join(" | ")).slice(-2000);
    const fail = (message, reason) => {
      const seconds = Math.round((Date.now() - started) / 1000);
      log?.warn("image.failed", {run: runId, provider: provider.id, reason, seconds, output: tail()});
      return Object.assign(new ImageFailure(message, reason), {seconds, waited, usage});
    };
    try {
      const names = [];
      for (const [index, ref] of references.entries()) {
        const name = "reference-" + (index + 1) + "." + (EXTENSIONS[imageInfo(ref.content)?.format] ?? "png");
        await writeFile(join(work, name), ref.content, {mode: 0o600});
        names.push(name);
      }
      copied = await loginIn({auth: provider.auth, loginFiles: provider.loginFiles}, home);
      if (copied.length < provider.loginFiles.length) throw fail("Создание картинок недоступно: нет входа " + provider.title + " на машине исполнения.", "login");
      let built;
      const run = await sandbox.run({
        draftDir: work, engineDir, projectId, runId: "img-" + String(runId ?? "x"),
        limits: {timeoutSeconds: cfg.timeoutSeconds, memoryMb: cfg.memoryMb, diskMb: Math.max(64, cfg.maxMb * 4 + 50 * references.length)},
        network: provider.network, gateway: false, signal,
        setup: async ctx => {
          built = provider.launch({ctx, home: pathsOf(ctx).join(ctx.engineDir, provider.home), prompt, references: names, aspect, output: "result.png"});
          for (const [name, content] of Object.entries(built.files ?? {})) {
            const path = join(home, ...name.split("/"));
            await mkdir(dirname(path), {recursive: true, mode: 0o700});
            await writeFile(path, content, {mode: 0o600});
          }
        },
        command: () => built.command, args: () => built.args, env: () => built.env,
      });
      log?.info("image.started", {run: runId, provider: provider.id, mode: run.ctx.mode, references: names.length, waitedSeconds: Math.round(waited / 1000) || undefined});
      run.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-4000); });
      run.stdin.on("error", () => {});
      run.stdin.end(built.stdin ?? "");
      const reader = provider.reader();
      const take = events => {
        for (const event of events) {
          if (event.type === "message") messages.push(String(event.text ?? "").slice(0, 500));
          else if (event.type === "error" && event.message) errors.push(String(event.message).slice(0, 500));
          else if (event.type === "usage") usage = {input: (usage?.input ?? 0) + event.input, cached: (usage?.cached ?? 0) + event.cached, output: (usage?.output ?? 0) + event.output};
        }
      };
      const lines = createInterface({input: run.stdout, crlfDelay: Infinity});
      const drained = new Promise(resolve => lines.once("close", resolve));
      lines.on("line", line => take(reader.push(line)));
      const done = await run.done;
      await Promise.race([drained, new Promise(resolve => setTimeout(resolve, 2000))]);
      take(reader.end());
      // The limits its session recorded, whatever the end was — a stop too; the home is removed right after.
      const spent = await provider.limits?.(home).catch(error => { log?.warn("image.limits", {run: runId, error}); return null; }) ?? null;
      if (spent?.limits.length) onLimits?.(spent.limits);
      if (signal?.aborted) throw signal.reason;
      const said = [...new Set([...errors, ...messages])].join(" ");
      // What the provider said is only recognised; its own words stay in the journal (`fail`).
      const known = {limitUntil: spent?.limitUntil ?? null, scope: spent?.limitScope ?? null};
      const refusal = provider.failure(said, known) ?? provider.failure(stderr, known);
      if (done.reason === "timeout") throw fail("Картинка не создана: " + provider.title + " не уложился в " + cfg.timeoutSeconds + " с.", "timeout");
      if (done.reason === "memory") throw fail("Картинка не создана: генерации не хватило памяти (" + cfg.memoryMb + " МБ).", "memory");
      if (done.reason !== "exit") throw fail("Картинка не создана: " + (done.error ?? "запуск не удался") , done.reason);
      const found = await findImage(work, home, names, cfg.maxMb * 1048576);
      if (!found) {
        const declined = /REFUSED:\s*(.+)/i.exec(said)?.[1];
        if (refusal) throw fail("Картинка не создана: " + refusal.text, refusal.login ? "login" : "refused");
        if (declined) throw fail("Картинка не создана: " + provider.title + " отказал — " + brief(declined, 300), "refused");
        if (done.code !== 0) throw fail("Картинка не создана: " + provider.title + " завершился с ошибкой (код " + done.code + ")" + (errors.length ? ": " + brief(errors.at(-1), 300) : "."), "error");
        throw fail("Картинка не создана: " + provider.title + " закончил работу, но файла картинки нет" + (messages.length ? " (ответ: " + brief(messages.at(-1), 200) + ")" : "") + ".", "no-file");
      }
      const seconds = Math.round((Date.now() - started) / 1000);
      log?.info("image.generated", {run: runId, provider: provider.id, seconds, format: found.format, width: found.width, height: found.height, bytes: found.content.length,
        input: usage?.input, cached: usage?.cached, output: usage?.output, exit: done.code || undefined});
      return {...found, bytes: found.content.length, seconds, waited, usage, message: messages.at(-1) ?? ""};
    } finally {
      await loginBack(copied, log, runId);
      await rm(dir, {recursive: true, force: true}).catch(error => log?.warn("image.cleanup", {run: runId, error}));
    }
  }

  return images;
}

/**
 * The picture of a generation: result.* of the folder first, else the newest image file of the folder or of the
 * provider's home (its own for this generation), checked by its bytes; references are not results.
 */
async function findImage(work, home, references, maxBytes) {
  const candidates = [];
  const walk = async (dir, depth) => {
    let entries;
    try { entries = await readdir(dir, {withFileTypes: true}); } catch { return; }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (depth < 6) await walk(path, depth + 1); continue; }
      if (!entry.isFile() || !IMAGE_FILE.test(entry.name) || (dir === work && references.includes(entry.name))) continue;
      const info = await stat(path).catch(() => null);
      if (info && info.size > 0 && info.size <= maxBytes) candidates.push({path, mtime: info.mtimeMs, first: dir === work && /^result\./i.test(entry.name)});
    }
  };
  await walk(work, 0);
  await walk(home, 0);
  candidates.sort((a, b) => (b.first - a.first) || (b.mtime - a.mtime));
  for (const candidate of candidates) {
    const content = await readFile(candidate.path);
    const info = imageInfo(content);
    if (info) return {content, ...info};
  }
  return null;
}
