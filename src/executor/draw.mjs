import {createHash, timingSafeEqual} from "node:crypto";
import {join} from "node:path";
import {rm} from "node:fs/promises";
import {ASPECTS, imageInfo} from "../images/index.mjs";
import {ImageFailure} from "./images.mjs";

/**
 * Drawing for another executor (README, «Рисование для другого сервера»): the studio's machine has the subscription, a machine of clients has none. The other one asks by
 * a key of its own in X-Skeeks-AI-Draw. That key opens these points and nothing else, and no key of a service opens them:
 *
 *   GET    /draw            {ready, version, account} — may it be asked at all; account — the connection whose limit is spent (images.mjs)
 *   POST   /draw            {version: 1, id, prompt, aspect?, references: [base64]} → 202 the state; the same id again — the same request, never a second picture
 *   GET    /draw/{id}       {state: waiting | drawing | done | failed, …}; done — format, width, height, bytes, sha256, seconds, usage, limits; failed — reason, message, limits
 *   GET    /draw/{id}/file  the bytes
 *   DELETE /draw/{id}       stops it and forgets it
 *
 * The request and the picture live in memory, the generation in an empty temporary folder that is removed after it. The samples go as soon as it is over, the picture
 * when it is taken or after `keepSeconds`. A request nobody has asked about for `forgottenSeconds` is stopped: the other side is gone. The words of a request are
 * never written to the journal.
 *
 * Clients of the other machine never take the whole generator: `parallel` of each, by default one less than the generator has.
 */
const ID = /^[a-z][a-z0-9-]{0,23}$/;
const REFERENCES = 4;

const int = (value, fallback, min, max, label, problems) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) { problems.push(label + " — целое число от " + min + " до " + max); return fallback; }
  return value;
};

/** `draw: {clients: [{id, keyFile, parallel}], queue, maxRequestMb, keepSeconds, forgottenSeconds}`; null — nobody is drawn for. */
export function normalizeDraw(raw, config, expand, problems, secretFile) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.clients) || !raw.clients.length) { problems.push("draw — объект {clients: [{id, keyFile}]}: кому этот сервер рисует"); return null; }
  if (!config.images || config.images.provider === "executor") problems.push("draw требует свой генератор картинок (раздел images или движок Codex по подписке)");
  if (!config.workspaces) problems.push("draw требует раздел workspaces: картинка создаётся во временной папке внутри него");
  const most = config.images?.parallel ?? 1;
  const clients = raw.clients.map((item, index) => {
    const label = "draw.clients[" + index + "]", id = String(item?.id ?? "");
    if (!ID.test(id)) problems.push(label + ".id — имя сервера: строчные латинские буквы, цифры и дефис");
    const keyFile = typeof item?.keyFile === "string" && item.keyFile ? expand(item.keyFile) : null;
    if (!keyFile) problems.push(label + ".keyFile — файл ключа рисования");
    return {id, keyFile, key: keyFile ? secretFile(keyFile, label + ".keyFile", problems) : null, parallel: int(item?.parallel, Math.max(1, most - 1), 1, most, label + ".parallel (не больше images.parallel)", problems)};
  });
  // It only draws: a key that opens a service as well would open its files.
  const keys = [...clients.map(c => c.key), ...config.services.map(s => s.bridgeKey)].filter(Boolean);
  if (new Set(keys).size !== keys.length) problems.push("draw.clients: ключ рисования совпадает с другим ключом — у каждого сервера свой, и не ключ связи с CRM");
  if (new Set(clients.map(c => c.id)).size !== clients.length) problems.push("draw.clients: у каждого сервера своё имя (id)");
  return {clients, queue: int(raw.queue, 12, 0, 100, "draw.queue", problems), maxRequestMb: int(raw.maxRequestMb, 32, 1, 100, "draw.maxRequestMb", problems),
    keepSeconds: int(raw.keepSeconds, 300, 5, 3600, "draw.keepSeconds", problems), forgottenSeconds: int(raw.forgottenSeconds, 120, 5, 3600, "draw.forgottenSeconds", problems)};
}

const same = (presented, key) => !!key && timingSafeEqual(createHash("sha256").update(String(presented || "")).digest(), createHash("sha256").update(key).digest());
const refuse = (status, error, reason) => Object.assign(Error(error), {status, reason});

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw refuse(413, "Слишком большой запрос.", "size"); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw refuse(400, "Запрос не в формате JSON.", "request"); }
}

function request(d, limit) {
  const bad = () => refuse(400, "Некорректный запрос картинки.", "request");
  if (!d || typeof d !== "object" || d.version !== 1 || !/^[0-9a-f]{32}$/.test(String(d.id))) throw bad();
  if (typeof d.prompt !== "string" || d.prompt.trim().length < 3 || d.prompt.length > 20000 || (d.aspect !== undefined && !Object.hasOwn(ASPECTS, d.aspect))) throw bad();
  if (!Array.isArray(d.references) || d.references.length > REFERENCES || d.references.some(r => typeof r !== "string")) throw bad();
  const references = d.references.map((r, index) => ({name: "reference-" + (index + 1), content: Buffer.from(r, "base64")}));
  if (references.some(r => !imageInfo(r.content))) throw bad();
  if (references.reduce((sum, r) => sum + r.content.length, 0) > limit) throw refuse(413, "Образцы слишком большие.", "size");
  return {id: d.id, prompt: d.prompt, aspect: d.aspect, references};
}

export function createDraw({config, images, root, version = null, log}) {
  const tmpRoot = join(root, "draw"), jobs = new Map(), limit = config.maxRequestMb * 1048576;
  // What a crash has left: nobody will ask for it.
  const clean = rm(tmpRoot, {recursive: true, force: true}).catch(error => log.warn("draw.cleanup", {error}));
  const of = client => [...jobs.values()].filter(job => job.client === client);
  const drop = job => { jobs.delete(job.client.id + ":" + job.id); job.references = null; job.content = null; job.prompt = null; };
  const show = job => ({id: job.id, state: job.state, ...(job.result ?? {})});

  /** The next ones of the client, while it has places. */
  function turn(client) {
    for (const job of of(client)) {
      if (of(client).filter(j => j.state === "drawing").length >= client.parallel) return;
      if (job.state === "waiting") start(job);
    }
  }

  async function start(job) {
    job.state = "drawing";
    const began = Date.now();
    let limits = [];
    try {
      await clean;
      const made = await images.generate({prompt: job.prompt, references: job.references, aspect: job.aspect, tmpRoot, projectId: 1, runId: "draw-" + job.client.id.slice(0, 20) + "-" + job.id.slice(0, 8), signal: job.abort.signal,
        onLimits: windows => { limits = windows; }});
      job.content = made.content;
      job.result = {format: made.format, width: made.width, height: made.height, bytes: made.content.length, sha256: createHash("sha256").update(made.content).digest("hex"), seconds: made.seconds, usage: made.usage ?? null, limits};
      job.state = "done";
    } catch (error) {
      const known = error instanceof ImageFailure, reason = job.abort.signal.aborted ? "stopped" : known ? error.reason : "error";
      if (!known && reason === "error") log.error("draw.failed", {client: job.client.id, error});
      // How this machine is signed in is its own matter.
      const message = ["login", "unavailable", "error"].includes(reason) ? "Создание картинок временно недоступно." : String(error?.message ?? "");
      job.result = {reason, message, seconds: Math.round((Date.now() - began) / 1000), usage: error?.usage ?? null, limits};
      job.state = "failed";
    }
    job.references = null;
    job.prompt = null;
    job.over = Date.now();
    log.info("draw.end", {client: job.client.id, id: job.id.slice(0, 8), state: job.state, reason: job.result.reason, seconds: job.result.seconds});
    turn(job.client);
  }

  function stop(job, why) {
    log.info("draw.dropped", {client: job.client.id, id: job.id.slice(0, 8), state: job.state, why});
    job.abort.abort(new Error("stopped"));
    drop(job);
    // A drawing one gives its place back when the program has ended (start).
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const job of jobs.values()) {
      if (job.over ? now - job.over > config.keepSeconds * 1000 : now - job.asked > config.forgottenSeconds * 1000) stop(job, job.over ? "not taken" : "forgotten");
    }
  }, 1000);
  timer.unref();

  /** True — the request was for these points. `draining` — nothing new is begun. */
  async function route(req, res, url, send, draining) {
    const match = /^\/draw(?:\/([0-9a-f]{32})(\/file)?)?$/.exec(url.pathname);
    if (!match) return false;
    const client = config.clients.filter(c => same(req.headers["x-skeeks-ai-draw"], c.key))[0];
    if (!client) { send(403, {error: "Нет доступа."}); return true; }
    const [, id, file] = match;
    if (!id && req.method === "GET") { send(200, {ready: !draining && images.unavailable() === null, version, account: images.config.account ?? null}); return true; }
    if (!id && req.method === "POST") {
      const asked = request(await body(req, Math.ceil(limit * 1.4) + 65536), limit);
      let job = jobs.get(client.id + ":" + asked.id);
      if (!job) {
        if (draining) throw refuse(503, "Сервер перезапускается.", "draining");
        if (of(client).filter(j => j.state === "waiting").length >= config.queue) throw refuse(429, "Создание картинок занято.", "queue");
        job = {...asked, client, state: "waiting", abort: new AbortController(), asked: Date.now(), over: 0, result: null, content: null};
        jobs.set(client.id + ":" + job.id, job);
        log.info("draw.accepted", {client: client.id, id: job.id.slice(0, 8), references: job.references.length});
        turn(client);
      }
      job.asked = Date.now();
      send(202, show(job));
      return true;
    }
    const job = id ? jobs.get(client.id + ":" + id) : null;
    if (id && !job) { send(404, {error: "Не найдено."}); return true; }
    if (job && req.method === "DELETE") { stop(job, "asked"); send(200, {removed: true}); return true; }
    if (job && req.method === "GET") {
      job.asked = Date.now();
      if (!file) send(200, show(job));
      else if (!job.content) send(409, {error: "Картинка ещё не готова."});
      else { res.writeHead(200, {"content-type": "application/octet-stream", "content-length": job.content.length, "cache-control": "no-store", "x-content-type-options": "nosniff"}); res.end(job.content); }
      return true;
    }
    send(404, {error: "Не найдено."});
    return true;
  }

  return {route, jobs, state: () => ({clients: config.clients.map(c => ({id: c.id, parallel: c.parallel, drawing: of(c).filter(j => j.state === "drawing").length, waiting: of(c).filter(j => j.state === "waiting").length}))}),
    close() { clearInterval(timer); for (const job of [...jobs.values()]) stop(job, "closing"); }};
}
