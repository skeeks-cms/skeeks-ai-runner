import http from "node:http";
import https from "node:https";
import {readTls} from "./config.mjs";
import {createHash, timingSafeEqual} from "node:crypto";
import {loadEngine} from "../engine.mjs";
import {Run, Stop} from "./run.mjs";
import {work} from "./agent.mjs";
import {createWorkspaces} from "./workspace/store.mjs";
import {storeRoute, trashRoute, workspaceRoute} from "./workspace/http.mjs";
import {startSandbox} from "./sandbox/index.mjs";
import {probeBrowser} from "./browser-worker.mjs";
import {createImages} from "./images.mjs";

/**
 * The executor service: accepts runs from the SkeekS AI service and answers at once; the work and its
 * result reach the service through its bridge (ai-chat-store). Contract: README.md, «Договор с сервисом».
 */
export const PROTOCOL = 1;
const LEASE = /^[A-Za-z0-9_-]{32,128}$/;

/** Engines of the configuration; an engine that cannot start is reported, the others still work. */
export async function loadEngines(config, log) {
  const loaded = new Map(), problems = {};
  for (const [id, options] of Object.entries(config.engines)) {
    try {
      const engine = await loadEngine(id, {...options, stepTimeoutSeconds: options.stepTimeoutSeconds});
      loaded.set(engine.id, {engine, options});
    } catch (error) {
      problems[id] = error.message;
      log?.warn("engine.unavailable", {engine: id, error});
    }
  }
  return {loaded, problems};
}

function sameKey(presented, key) {
  return !!key && timingSafeEqual(createHash("sha256").update(String(presented || "")).digest(), createHash("sha256").update(key).digest());
}

async function body(req, limit = 256000) {
  req.setEncoding("utf8");
  let text = "";
  for await (const chunk of req) { text += chunk; if (text.length > limit) throw Object.assign(Error("Слишком большой запрос."), {status: 413}); }
  try { return JSON.parse(text); } catch { throw Object.assign(Error("Запрос не в формате JSON."), {status: 400}); }
}

/** Checks a delivery and returns its normalized form or throws {status, message}. */
export function validateDelivery(d, config) {
  const bad = message => Object.assign(Error(message), {status: 400});
  if (!d || typeof d !== "object") throw bad("Пустое поручение.");
  if (d.version !== PROTOCOL) throw bad("Неподдерживаемая версия договора: " + d.version);
  for (const key of ["run", "chat"]) if (!Number.isSafeInteger(d[key]) || d[key] < 1) throw bad("Некорректное поле " + key + ".");
  if (typeof d.lease !== "string" || !LEASE.test(d.lease)) throw bad("Некорректная аренда запуска.");
  const project = d.project;
  if (!project || project.kind !== "site" || !Number.isSafeInteger(project.id) || project.id < 1) throw bad("Некорректный проект.");
  const workspace = d.workspace ?? {};
  if (workspace.project !== project.id || workspace.chat !== d.chat) throw bad("Рабочая папка не совпадает с проектом и чатом.");
  if (workspace.mode !== "project") throw Object.assign(Error("Разовые чаты без проекта пока не поддерживаются."), {status: 422});
  const target = d.target ?? {};
  let origin;
  try { origin = new URL(target.url).origin; } catch { throw bad("Некорректная цель поручения."); }
  if (target.kind !== "crm") throw Object.assign(Error("Цель вида «" + target.kind + "» пока не поддерживается."), {status: 422});
  if (!config.service.allowedTargets.includes(origin)) throw Object.assign(Error("Цель поручения не разрешена настройками исполнителя."), {status: 422});
  if (!Number.isSafeInteger(d.timeLimitSeconds) || d.timeLimitSeconds < 1 || d.timeLimitSeconds > 7200) throw bad("Некорректный срок поручения.");
  return {run: d.run, chat: d.chat, lease: d.lease, project: {kind: "site", id: project.id},
    workspace: {project: project.id, chat: d.chat, mode: "project"}, target: {kind: "crm", url: origin}, timeLimitSeconds: d.timeLimitSeconds};
}

export function createExecutor({config, log, engines: loaded, problems = {}, workspaces = null, sandbox = null, browserState = null, images = null}) {
  const runs = new Map();
  const recent = new Map();
  let draining = false, drained = null;

  /** The chat's engine profile: an enabled adapter with the same id (claude-<profile>) and, for Claude, its owners. */
  function engineFor(id, owner) {
    const entry = loaded.get(id);
    if (!entry) return null;
    const owners = entry.options.ownerUserIds;
    if (Array.isArray(owners) && owners.length && !owners.includes(Number(owner))) return null;
    return entry.engine;
  }

  const options = {
    maxSteps: config.runs.maxSteps, stepTimeoutSeconds: config.runs.stepTimeoutSeconds, python: config.attachments.python,
    // The browser's state is shared: the start's trial launch, a later one by the tool (tools.mjs browserReady).
    browser: config.browser.enabled ? browserState ?? {playwright: config.browser.playwright, channel: config.browser.channel, state: null} : null,
    // The launch environment for engine commands (sandbox/index.mjs): engines in the folder mode start through it.
    sandbox,
    // The shared picture generator (images.mjs): one generation at a time for every run of the machine.
    images,
  };

  function remember(run, state) {
    recent.set(run.id, {state, lease: run.lease, finishedAt: Date.now()});
    for (const [id, item] of recent) if (Date.now() - item.finishedAt > 3600000) recent.delete(id);
  }

  async function execute(run) {
    const started = Date.now();
    let state = "finished";
    try {
      run.start();
      const answer = await work(run, {engines: engineFor, options, workspaces});
      if (answer?.done && run.state !== "finished") state = "closed";
      if (run.state === "released") state = "released";
    } catch (error) {
      state = error instanceof Stop ? error.reason : "error";
      if (!(error instanceof Stop)) log.error("run.failed", {run: run.id, chat: run.chat, error});
    } finally {
      run.dispose();
      if (runs.get(run.id) === run) runs.delete(run.id);
      remember(run, state);
      log.info("run.end", {run: run.id, chat: run.chat, state, stop: run.stopReason ?? undefined, seconds: Math.round((Date.now() - started) / 1000)});
    }
  }

  function accept(delivery, token) {
    if (draining) return [503, {error: "Исполнитель перезапускается, поручение будет передано снова.", reason: "draining"}];
    const current = runs.get(delivery.run);
    if (current && current.lease === delivery.lease) return [200, {accepted: true, already: true, run: delivery.run}];
    if (!current && recent.get(delivery.run)?.lease === delivery.lease) return [200, {accepted: true, already: true, finished: true, run: delivery.run}];
        if (!current && runs.size >= config.runs.maxConcurrent) {
      log.info("run.busy", {run: delivery.run, chat: delivery.chat, runs: runs.size});
      return [429, {error: "Исполнитель занят: одновременно выполняется не больше " + config.runs.maxConcurrent + " поручений.", reason: "busy"}];
    }
    if (current) {
      // A new lease means the service gave the run to this new delivery: the old one is fenced anyway.
      current.stop("fenced");
      runs.delete(delivery.run);
    }
    const run = new Run({delivery, token, config, log});
    runs.set(run.id, run);
    log.info("run.accepted", {run: run.id, chat: run.chat, project: run.project.id, limitSeconds: run.timeLimitSeconds, replaced: current ? true : undefined});
    execute(run);
    return [202, {accepted: true, run: run.id}];
  }

  function status(id) {
    const run = runs.get(id);
    if (run) return {run: id, state: run.state === "accepted" ? "accepted" : "running", lease: run.lease,
      contactAgeSeconds: Math.round(run.contactAge() / 1000), stop: run.stopReason};
    const item = recent.get(id);
    if (item) return {run: id, state: item.state === "released" ? "released" : "finished", lease: item.lease};
    return {run: id, state: "unknown"};
  }

  function readiness() {
    const engines = {};
    for (const id of Object.keys(config.engines)) engines[id] = problems[id] ? "недоступен: " + problems[id] : "готов";
    for (const [id] of loaded) engines[id] ??= "готов";
    const diskFull = !!workspaces?.storage.diskFull();
    const ready = !draining && !diskFull && loaded.size > 0 && runs.size < config.runs.maxConcurrent;
    return {status: draining ? "draining" : diskFull ? "disk-full" : !loaded.size ? "no-engines" : ready ? "ready" : "busy", runs: runs.size, maxConcurrent: config.runs.maxConcurrent, engines,
      disk: workspaces?.storage.disk ? {percent: workspaces.storage.disk.percent, limit: workspaces.storage.disk.limit} : undefined,
      sandbox: sandbox ? {mode: sandbox.mode, isolated: sandbox.isolated} : undefined,
      browser: !options.browser ? "выключен" : !options.browser.state ? "не проверен" : options.browser.state.ok ? "готов" : "не работает: " + options.browser.state.problem,
      images: !images ? "выключено" : !images.state ? "не проверено" : images.state.ok ? "готово (" + images.provider.title + ", " + images.state.version + (images.waiting ? "; в работе и в очереди: " + images.waiting : "") + ")" : "не работает: " + images.state.problem};
  }

  /** Stops taking runs; running ones finish their step and are released (or stopped after drainSeconds). */
  function drain() {
    if (drained) return drained;
    draining = true;
    log.info("executor.draining", {runs: runs.size, seconds: config.runs.drainSeconds});
    for (const run of runs.values()) run.draining = true;
    drained = new Promise(resolve => {
      const deadline = Date.now() + config.runs.drainSeconds * 1000;
      const check = setInterval(() => {
        if (!runs.size) { clearInterval(check); resolve(); return; }
        if (Date.now() >= deadline) for (const run of runs.values()) run.stop("drain");
        if (Date.now() >= deadline + 20000) { clearInterval(check); resolve(); }
      }, 200);
    });
    return drained;
  }

  function handler(req, res) {
    const send = (status, data) => {
      res.writeHead(status, {"content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff"});
      res.end(JSON.stringify(data));
    };
    const url = new URL(req.url, "http://executor");
    const from = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    if (config.listen.allowFrom.length && !config.listen.allowFrom.includes(from) && !["127.0.0.1", "::1"].includes(from)) {
      return send(403, {error: "Адрес не допущен."});
    }
    if (req.method === "GET" && url.pathname === "/health/live") return send(200, {status: "ok"});
    if (req.method === "GET" && url.pathname === "/health/ready") { const r = readiness(); return send(r.status === "ready" ? 200 : 503, r); }
    if (!sameKey(req.headers["x-skeeks-ai-bridge"], config.service.bridgeKey)) return send(403, {error: "Нет доступа."});
    (async () => {
      if (req.method === "POST" && url.pathname === "/runs") {
        const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || "")?.[1];
        if (!token) return send(401, {error: "Отсутствует доступ сотрудника."});
        const delivery = validateDelivery(await body(req), config);
        // The machine's disk above quota.diskFullPercent: no new runs (the service tells the employee).
        if (workspaces?.storage.diskFull() && !runs.has(delivery.run)) {
          log.warn("run.refused.disk", {run: delivery.run, percent: workspaces.storage.disk.percent});
          return send(507, {error: "Сервис SkeekS AI временно не принимает поручения: на машине исполнения заканчивается место.", reason: "disk", percent: workspaces.storage.disk.percent});
        }
        const [status, data] = accept(delivery, token);
        return send(status, data);
      }
      const match = /^\/runs\/([0-9]{1,12})$/.exec(url.pathname);
      if (req.method === "GET" && match) return send(200, status(Number(match[1])));
      if (await workspaceRoute(workspaces, req, res, url, send)) return;
      if (await storeRoute(workspaces, req, res, url, send)) return;
      if (await trashRoute(workspaces, req, res, url, send)) return;
      if (req.method === "POST" && url.pathname === "/control/housekeeping") {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        if (!local) return send(403, {error: "Только с этой машины."});
        if (!workspaces) return send(503, {error: "Рабочие папки не настроены.", reason: "no-workspaces"});
        return send(200, await workspaces.storage.housekeeping());
      }
      if (req.method === "POST" && url.pathname === "/control/drain") {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        if (!local) return send(403, {error: "Только с этой машины."});
        send(202, {draining: true, runs: runs.size});
        drain().then(() => process.emit("skeeks:drained"));
        return;
      }
      send(404, {error: "Не найдено."});
    })().catch(error => send(error.status || 500, {error: error.status ? error.message : "Ошибка исполнителя."}));
  }

  return {accept, status, readiness, drain, handler, runs, get draining() { return draining; }};
}

/** Listens; SIGTERM/SIGINT (systemd stop) and POST /control/drain drain the runs and exit. */
export async function serve({config, log}) {
  const {loaded, problems} = await loadEngines(config, log);
  const workspaces = await createWorkspaces(config.workspaces, log);
  const sandbox = await startSandbox(config.sandbox, {log});
  // A browser that does not start does not stop the service: the tool refuses with the reason, /health/ready shows it.
  let browserState = null;
  if (config.browser.enabled) {
    browserState = {playwright: config.browser.playwright, channel: config.browser.channel, state: null};
    browserState.state = {...await probeBrowser(browserState), at: Date.now()};
    if (browserState.state.ok) log.info("browser.ready", {version: browserState.state.version});
    else log.error("browser.unavailable", {problem: browserState.state.problem});
  }
  // Pictures for every engine: an unavailable generator does not stop the service, the tool refuses with the reason.
  let images = null;
  if (config.images) {
    images = await createImages(config.images, {sandbox, log});
    images.unavailable();
    if (images.state.ok) log.info("images.ready", {provider: images.provider.id, version: images.state.version});
    else log.error("images.unavailable", {provider: images.provider.id, problem: images.state.problem});
  }
  const executor = createExecutor({config, log, engines: loaded, problems, workspaces, sandbox, browserState, images});
  // Storage: the disk check and the executor's own cleanup timer (no external cron).
  await workspaces?.storage.start();
  const server = http.createServer(executor.handler);
  server.requestTimeout = 30000;
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(config.listen.port, config.listen.host, resolve); });
  log.info("executor.listening", {host: config.listen.host, port: config.listen.port, engines: [...loaded.keys()], workspaces: !!workspaces,
    unavailable: Object.keys(problems).length ? Object.keys(problems) : undefined});
  // HTTPS for the CRM on another machine: the same handler, so listen.allowFrom sees the CRM's real address and the
  // local-only /control/* points stay local (a TLS proxy in front would make every caller 127.0.0.1).
  let tlsServer = null;
  if (config.listen.tls) {
    const t = config.listen.tls, tlsProblems = [];
    const files = readTls(t, tlsProblems);
    if (!files) throw new Error(tlsProblems.join("; "));
    tlsServer = https.createServer({key: files.key, cert: files.cert, minVersion: "TLSv1.2"}, executor.handler);
    tlsServer.requestTimeout = 30000;
    await new Promise((resolve, reject) => { tlsServer.once("error", reject); tlsServer.listen(t.port, t.host, resolve); });
    log.info("executor.listening.tls", {host: t.host, port: t.port, names: files.certificate.names, validTo: files.certificate.validTo,
      daysLeft: files.certificate.daysLeft});
  }
  // SIGHUP (systemctl reload, the certbot deploy hook): read the certificate and the key again; a broken pair keeps the old one.
  const reload = () => {
    if (!tlsServer) return log.info("executor.reload", {tls: false});
    const t = config.listen.tls, tlsProblems = [];
    const files = readTls(t, tlsProblems);
    if (!files) return log.error("tls.reload.failed", {problems: tlsProblems});
    tlsServer.setSecureContext({key: files.key, cert: files.cert, minVersion: "TLSv1.2"});
    log.info("tls.reloaded", {names: files.certificate.names, validTo: files.certificate.validTo, daysLeft: files.certificate.daysLeft});
  };
  let stopping = false;
  const shutdown = async signal => {
    if (stopping) return;
    stopping = true;
    log.info("executor.stopping", {signal});
    await executor.drain();
    workspaces?.storage.stop();
    server.close();
    tlsServer?.close();
    log.info("executor.stopped", {});
    setTimeout(() => process.exit(0), 100).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  if (process.platform !== "win32") process.on("SIGHUP", reload);
  process.on("skeeks:drained", () => shutdown("control"));
  return {server, tlsServer, executor};
}
