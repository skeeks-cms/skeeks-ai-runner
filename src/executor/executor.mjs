import http from "node:http";
import https from "node:https";
import {readTls} from "./config.mjs";
import {createHash, timingSafeEqual} from "node:crypto";
import {loadEngine} from "../engine.mjs";
import {Run, Stop} from "./run.mjs";
import {work} from "./agent.mjs";
import {revertRun} from "./revert.mjs";
import {createWorkspaces} from "./workspace/store.mjs";
import {spaceRoute, storeRoute, trashRoute, workspaceRoute} from "./workspace/http.mjs";
import {startSandbox} from "./sandbox/index.mjs";
import {probeTools} from "./sandbox/tools.mjs";
import {probeBrowser} from "./browser-worker.mjs";
import {createImages} from "./images.mjs";
import {createDraw} from "./draw.mjs";
import {codeRevision} from "./revision.mjs";
import {deliveryTargets} from "./targets.mjs";
import {createWebView} from "./web-view.mjs";
import {createTalk} from "./talk.mjs";
import {createSampleLook} from "./sample-look.mjs";
import {browserUnavailable} from "./tools.mjs";
import {createLimitsCheck} from "./limits-check.mjs";

/**
 * The executor service: accepts runs from the SkeekS AI service and answers at once; the work and its
 * result reach the service through its bridge (ai-chat-store). Contract: README.md, «Договор с сервисом».
 */
/**
 * Versions of POST /runs understood here. 2 — `targets`: a list, each with its key, the header carries the link key of the
 * run. 3 — the same in the mode «Подтверждать за меня»: `approval: "auto"`, the only target is the project's site, its changes are
 * made inside the run (acts.mjs). 4 — `action: "revert"`: the changes of one answer are taken back, without an engine and the CRM
 * (revert.mjs). 1 — the service up to 1.3: one `target`, and the employee's token serves the bridge as well.
 */
export const CONTRACTS = [1, 2, 3, 4];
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

/**
 * Checks a delivery of `service` (the one whose key it carries) with the run's key from its header; returns the normalized form
 * or throws {status, message}.
 */
export function validateDelivery(d, service, token) {
  const bad = message => Object.assign(Error(message), {status: 400});
  if (!d || typeof d !== "object") throw bad("Пустое поручение.");
  if (!CONTRACTS.includes(d.version)) throw bad("Неподдерживаемая версия договора: " + d.version);
  for (const key of ["run", "chat"]) if (!Number.isSafeInteger(d[key]) || d[key] < 1) throw bad("Некорректное поле " + key + ".");
  if (typeof d.lease !== "string" || !LEASE.test(d.lease)) throw bad("Некорректная аренда запуска.");
  const project = d.project;
  // "site" — the service up to 1.2.0, where a project was a site; "project" — a project with a number of its own.
  if (!project || !["site", "project"].includes(project.kind) || !Number.isSafeInteger(project.id) || project.id < 1) throw bad("Некорректный проект.");
  const workspace = d.workspace ?? {};
  if (workspace.project !== project.id || workspace.chat !== d.chat) throw bad("Рабочая папка не совпадает с проектом и чатом.");
  if (workspace.mode !== "project") throw Object.assign(Error("Разовые чаты без проекта пока не поддерживаются."), {status: 422});
  const targets = deliveryTargets(d, token, service);
  // Two signs of one mode must agree: a run without the CRM never gets its key, an ordinary one never writes by itself.
  if ((d.version === 3) !== (d.approval === "auto") || (d.version !== 3 && d.approval !== undefined)) throw bad("Некорректный режим подтверждения.");
  if (d.version === 3 && (targets.length !== 1 || targets[0].kind !== "site")) throw bad("В режиме «Подтверждать за меня» у поручения одна цель — сайт проекта.");
  if ((d.version === 4) !== (d.action === "revert") || (d.version !== 4 && d.action !== undefined)) throw bad("Некорректное действие поручения.");
  if (d.version === 4 && (targets.length !== 1 || targets[0].kind !== "site")) throw bad("У возврата прежнего одна цель — сайт проекта.");
  if (!Number.isSafeInteger(d.timeLimitSeconds) || d.timeLimitSeconds < 1 || d.timeLimitSeconds > 7200) throw bad("Некорректный срок поручения.");
  if (d.imagePass !== undefined && (typeof d.imagePass !== "string" || !/^[A-Za-z0-9_-]{20,1200}\.[A-Za-z0-9_-]{40,200}$/.test(d.imagePass))) throw bad("Некорректная метка рисования.");
  if (d.pass !== undefined && (typeof d.pass !== "string" || !/^[A-Za-z0-9_-]{20,1200}\.[A-Za-z0-9_-]{40,200}$/.test(d.pass))) throw bad("Некорректная метка поручения.");
  return {run: d.run, chat: d.chat, lease: d.lease, ...(d.imagePass ? {imagePass:d.imagePass} : {}), ...(d.pass ? {pass: d.pass} : {}), project: {kind: project.kind, id: project.id},
    workspace: {project: project.id, chat: d.chat, mode: "project"}, targets, auto: d.version === 3, revert: d.version === 4, timeLimitSeconds: d.timeLimitSeconds};
}

/**
 * A log whose records name the service (when the executor works for more than one): the journal of a run, a folder or
 * a cleanup says whose it is.
 */
export function serviceLog(log, service, many) {
  if (!many) return log;
  const tag = fields => ({service: service.id, ...(fields ?? {})});
  return {debug: (e, f) => log.debug(e, tag(f)), info: (e, f) => log.info(e, tag(f)), warn: (e, f) => log.warn(e, tag(f)), error: (e, f) => log.error(e, tag(f))};
}

/**
 * The executor for every service of the settings (README «Несколько сервисов»). Engines, their sign-ins, the browser, the
 * picture queue and runs.maxConcurrent are the machine's; runs, folders, the store, the trash and the archive are the
 * service's: a run is known by (service, number), `workspaces` is a map «service id → its working folders» (a single
 * instance is the main service's).
 */
export function createExecutor({config, log, engines: loaded, problems = {}, workspaces = null, sandbox = null, browserState = null, images = null, tools = null}) {
  const services = config.services?.length ? config.services : [config.service];
  const many = services.length > 1;
  // The default of the in-process calls (tests) and the first summary of the cleanup: «main», otherwise the first one.
  const primary = services.find(s => s.main) ?? services[0];
  const folders = workspaces instanceof Map ? workspaces : new Map(workspaces ? [[primary.id, workspaces]] : []);
  const logs = new Map(services.map(s => [s.id, serviceLog(log, s, many)]));
  // Runs of every service; the key is «service:number» — the same number at two services is two runs.
  const runs = new Map();
  const recent = new Map();
  const key = (service, id) => service.id + ":" + id;
  const runsOf = service => [...runs.values()].filter(run => run.service === service).length;
  let draining = false, drained = null;
  // A talk with a guest of the site: its own places, never those of runs (talk.mjs).
  const talk = config.talk ? createTalk({config: config.talk, log}) : null;
  // What is left of the connections, asked without a run (limits-check.mjs): only when the service asks.
  const limits = createLimitsCheck({engines: loaded, problems, providers: config.sandbox?.gateway?.providers ?? {}, talk: config.talk?.provider ?? null, sandbox, root: config.workspaces?.root ?? null, log,
    busy: () => draining || runs.size >= config.runs.maxConcurrent});
  // The code this process runs, read once at start: a checkout moved on later does not change it (ops/install.sh compares).
  const code = {...codeRevision(), startedAt: new Date().toISOString()};

  /** The chat's engine profile: an enabled adapter with the same id (claude-<profile>) and, when the settings name them, its owners. */
  function engineFor(id, owner, service) {
    const entry = loaded.get(id);
    if (!entry) return null;
    const owners = entry.options.ownerUserIds;
    if (Array.isArray(owners) && owners.length && !owners.includes(Number(owner))) return null;
    // A user's number means a person only within one service: the owner of another service with the same number is somebody else.
    if (entry.options.ownerService && service !== entry.options.ownerService) return null;
    return entry.engine;
  }

  const options = {
    maxSteps: config.runs.maxSteps, stepTimeoutSeconds: config.runs.stepTimeoutSeconds, python: config.attachments.python,
    promptParts: config.runs.promptParts, promptFullEvery: config.runs.promptFullEvery,
    // The browser's state is shared: the start's trial launch, a later one by the tool (tools.mjs browserReady).
    browser: config.browser.enabled ? browserState ?? {playwright: config.browser.playwright, channel: config.browser.channel, check: config.browser.check, state: null} : null,
    // A look at public sites through the network mediator (web-view.mjs): one view at a time on the machine.
    webView: config.browser.enabled && config.browser.web.enabled ? createWebView(config.browser, {log, network: config.sandbox.network}) : null,
    // The launch environment for engine commands (sandbox/index.mjs): engines in the folder mode start through it.
    sandbox,
    // The shared picture generator (images.mjs): one generation at a time for every run of the machine.
    images,
    // What the closed environment has for documents (sandbox/tools.mjs, probed at the start): the engine is told of it.
    tools,
  };

  // Pictures for another executor of the studio, by a key that opens nothing else (draw.mjs).
  const draw = config.draw && images ? createDraw({config: config.draw, images, root: config.workspaces.root, version: code.version, log}) : null;

  // A site a guest likes (sample-look.mjs): the talk's own look, after the runs.
  const look = talk && config.talk.look && options.webView ? createSampleLook({config: config.talk.look, talk, webView: options.webView, unavailable: () => browserUnavailable(options.browser), log}) : null;

  function remember(run, state) {
    recent.set(key(run.service, run.id), {state, lease: run.lease, finishedAt: Date.now(), answerRejected: run.answerRejected === true});
    for (const [id, item] of recent) if (Date.now() - item.finishedAt > 3600000) recent.delete(id);
  }

  async function execute(run) {
    const started = Date.now(), log = run.log;
    let state = "finished";
    try {
      run.start();
      const own = folders.get(run.service.id) ?? null;
      const answer = run.revert ? await revertRun(run, own) : await work(run, {engines: engineFor, options, workspaces: own});
      if (answer?.done && run.state !== "finished") state = "closed";
      if (run.state === "released") state = "released";
    } catch (error) {
      state = error instanceof Stop ? error.reason : "error";
      if (!(error instanceof Stop)) log.error("run.failed", {run: run.id, chat: run.chat, error});
    } finally {
      run.dispose();
      if (runs.get(key(run.service, run.id)) === run) runs.delete(key(run.service, run.id));
      remember(run, state);
      log.info("run.end", {run: run.id, chat: run.chat, state, stop: run.stopReason ?? undefined, seconds: Math.round((Date.now() - started) / 1000)});
    }
  }

  function accept(delivery, token, service = primary) {
    const log = logs.get(service.id);
    if (draining) return [503, {error: "Исполнитель перезапускается, поручение будет передано снова.", reason: "draining"}];
    const current = runs.get(key(service, delivery.run));
    if (current && current.lease === delivery.lease) return [200, {accepted: true, already: true, run: delivery.run}];
    if (!current && recent.get(key(service, delivery.run))?.lease === delivery.lease) return [200, {accepted: true, already: true, finished: true, run: delivery.run}];
    if (!current && runs.size >= config.runs.maxConcurrent) {
      log.info("run.busy", {run: delivery.run, chat: delivery.chat, runs: runs.size});
      return [429, {error: "Исполнитель занят: одновременно выполняется не больше " + config.runs.maxConcurrent + " поручений.", reason: "busy"}];
    }
    // The service's own share of the machine (services[].maxConcurrent): a stand never takes the places of the main CRM.
    if (!current && runsOf(service) >= service.maxConcurrent) {
      log.info("run.busy", {run: delivery.run, chat: delivery.chat, runs: runsOf(service), share: service.maxConcurrent});
      return [429, {error: "Исполнитель занят: для этой CRM одновременно выполняется не больше " + service.maxConcurrent + " поручений.", reason: "busy"}];
    }
    if (current) {
      // A new lease means the service gave the run to this new delivery: the old one is fenced anyway.
      current.stop("fenced");
      runs.delete(key(service, delivery.run));
    }
    const run = new Run({delivery, token, config, log, service});
    runs.set(key(service, run.id), run);
    // Sites being made in passes on this machine besides this one: such a run holds its place for most of an hour (passes.mjs).
    run.builds = () => [...runs.values()].filter(other => other !== run && other.building).length;
    log.info("run.accepted", {run: run.id, chat: run.chat, project: run.project.id, targets: Object.keys(run.targets).join(",") || "none", approval: run.auto ? "auto" : undefined, action: run.revert ? "revert" : undefined, limitSeconds: run.timeLimitSeconds, replaced: current ? true : undefined});
    execute(run);
    return [202, {accepted: true, run: run.id}];
  }

  function status(id, service = primary) {
    const run = runs.get(key(service, id));
    if (run) return {run: id, state: run.state === "accepted" ? "accepted" : "running", lease: run.lease,
      contactAgeSeconds: Math.round(run.contactAge() / 1000), stop: run.stopReason};
    const item = recent.get(key(service, id));
    // answer: "rejected" — the engine's work is done, its answer was never taken: the service closes the run, never redelivers it.
    if (item) return {run: id, state: item.state === "released" ? "released" : "finished", lease: item.lease, ...(item.answerRejected ? {answer: "rejected"} : {})};
    return {run: id, state: "unknown"};
  }

  function readiness(backup) {
    const engines = {};
    for (const id of Object.keys(config.engines)) engines[id] = problems[id] ? "недоступен: " + problems[id] : "готов";
    for (const [id] of loaded) engines[id] ??= "готов";
    const main = folders.get(primary.id) ?? [...folders.values()][0] ?? null;
    const diskFull = [...folders.values()].some(ws => ws.storage.diskFull());
    const ready = !draining && !diskFull && loaded.size > 0 && runs.size < config.runs.maxConcurrent;
    return {status: draining ? "draining" : diskFull ? "disk-full" : !loaded.size ? "no-engines" : ready ? "ready" : "busy", runs: runs.size, maxConcurrent: config.runs.maxConcurrent, engines,
      // Every service: its name, its CRM and its share — never a key.
      services: services.map(s => ({id: s.id, url: s.url, main: s.main || undefined, runs: runsOf(s), maxConcurrent: s.maxConcurrent})),
      disk: main?.storage.disk ? {percent: main.storage.disk.percent, limit: main.storage.disk.limit} : undefined,
      // The last backup, for the CRM to see that it is late; null — none is set up. No name of the store, no path.
      backup: backup === undefined ? undefined : backup === null ? null : {at: backup.at ?? null, ok: backup.ok === true},
      draw: draw ? draw.state() : undefined,
      // The ordinary set as the closed environment shows it: the CRM compares its servers by it.
      tools: tools?.found && !tools.skipped ? tools.found : undefined,
      sandbox: sandbox ? {mode: sandbox.mode, isolated: sandbox.isolated} : undefined,
      browser: !options.browser ? "выключен" : !options.browser.state ? "не проверен" : options.browser.state.ok ? "готов" : "не работает: " + options.browser.state.problem,
      images: !images ? "выключено" : !images.state ? "не проверено" : images.state.ok ? "готово (" + images.provider.title + ", " + images.state.version + (images.waiting ? "; в работе и в очереди: " + images.waiting : "") + ")" : "не работает: " + images.state.problem,
      talk: talk ? talk.state() : undefined,
      contract: CONTRACTS,
      code: {version: code.version, commit: code.commit, short: code.short, startedAt: code.startedAt}};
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
    if (req.method === "GET" && url.pathname === "/health/ready") {
      images?.provider.remote && images.unavailable();
      const answer = backup => { const r = readiness(backup); send(r.status === "ready" ? 200 : 503, r); };
      const main = folders.get(primary.id) ?? [...folders.values()][0] ?? null;
      // Set up but not made yet — «none so far», not «unknown».
      return config.backup === undefined ? answer(undefined) : config.backup === null || !main ? answer(null) : void main.storage.backupState().then(state => answer(state ?? {at: null, ok: false}));
    }
    // Another executor, not a service: its key is no service's and opens only this.
    if (draw && /^\/draw(\/|$)/.test(url.pathname)) {
      draw.route(req, res, url, send, draining).catch(error => send(error.status || 500, {error: error.status ? error.message : "Ошибка исполнителя.", reason: error.reason}));
      return;
    }
    // The service is the one whose key the request carries; everything below sees only its runs and folders.
    const presented = req.headers["x-skeeks-ai-bridge"];
    const service = services.filter(s => sameKey(presented, s.bridgeKey))[0];
    if (!service) return send(403, {error: "Нет доступа."});
    const workspaces = folders.get(service.id) ?? null;
    (async () => {
      if (req.method === "POST" && url.pathname === "/runs") {
        const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || "")?.[1];
        if (!token) return send(401, {error: "Отсутствует ключ поручения."});
        const delivery = validateDelivery(await body(req), service, token);
        // The machine's disk above quota.diskFullPercent: no new runs (the service tells the employee).
        if (workspaces?.storage.diskFull() && !runs.has(key(service, delivery.run))) {
          logs.get(service.id).warn("run.refused.disk", {run: delivery.run, percent: workspaces.storage.disk.percent});
          return send(507, {error: "Сервис SkeekS AI временно не принимает поручения: на машине исполнения заканчивается место.", reason: "disk", percent: workspaces.storage.disk.percent});
        }
        const [status, data] = accept(delivery, token, service);
        return send(status, data);
      }
      if (req.method === "POST" && url.pathname === "/talk" && talk) {
        if (draining) return send(503, {error: "Исполнитель перезапускается.", reason: "draining"});
        try { return send(200, await talk.talk(await body(req), req.headers["x-skeeks-ai-pass"])); }
        catch (error) { return send(error.status || 500, {error: error.status ? error.message : "Ошибка исполнителя.", reason: error.reason ?? "request", ...(error.usage ? {usage: error.usage} : {})}); }
      }
      if (url.pathname === "/talk/look" && req.method === "POST" && look) {
        if (draining) return send(503, {error: "Исполнитель перезапускается.", reason: "draining"});
        try { return send(202, look.start(await body(req), service.id, req.headers["x-skeeks-ai-pass"])); } catch (error) { return send(error.status || 500, {error: error.status ? error.message : "Ошибка исполнителя.", reason: error.reason ?? "request"}); }
      }
      const looked = /^\/talk\/look\/([0-9a-f]{32})$/.exec(url.pathname);
      if (looked && req.method === "GET" && look) { const found = look.result(looked[1], service.id); return found ? send(200, found) : send(404, {error: "Не найдено."}); }
      if (req.method === "POST" && url.pathname === "/limits") {
        const asked = await body(req, 1000);
        if (asked?.version !== 1) return send(400, {error: "Некорректный запрос лимитов."});
        if (draining) return send(503, {error: "Исполнитель перезапускается.", reason: "draining"});
        return send(200, await limits.check(service.id, asked.fresh === true));
      }
      const match = /^\/runs\/([0-9]{1,12})$/.exec(url.pathname);
      if (req.method === "GET" && match) return send(200, status(Number(match[1]), service));
      if (await workspaceRoute(workspaces, req, res, url, send)) return;
      if (await storeRoute(workspaces, req, res, url, send)) return;
      if (await spaceRoute(workspaces, req, res, url, send)) return;
      if (await trashRoute(workspaces, req, res, url, send)) return;
      if (req.method === "POST" && url.pathname === "/control/housekeeping") {
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
        if (!local) return send(403, {error: "Только с этой машины."});
        if (!folders.size) return send(503, {error: "Рабочие папки не настроены.", reason: "no-workspaces"});
        // The machine's cleanup: the main service's summary as before, the others under services.
        const summaries = {};
        for (const [id, ws] of folders) summaries[id] = await ws.storage.housekeeping();
        const first = summaries[primary.id] ?? {};
        return send(200, many ? {...first, services: summaries} : first);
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

  return {accept, status, readiness, drain, handler, runs, services, code, draw, get draining() { return draining; }};
}

/**
 * The working folders of every service: the main one in workspaces.root (where they always were), every other one in
 * <root>/services/<id> — its own projects, drafts, store, archive and trash, its own locks and gates. The last backup's
 * state stays the root's (one backup of the whole root, backup.mjs).
 */
export async function createServiceWorkspaces(config, log) {
  const folders = new Map();
  if (!config.workspaces) return folders;
  const many = config.services.length > 1;
  for (const service of config.services) {
    const ws = await createWorkspaces({...config.workspaces, root: service.root, backupRoot: config.workspaces.root}, serviceLog(log, service, many));
    folders.set(service.id, ws);
  }
  return folders;
}

/** Listens; SIGTERM/SIGINT (systemd stop) and POST /control/drain drain the runs and exit. */
export async function serve({config, log}) {
  const {loaded, problems} = await loadEngines(config, log);
  const workspaces = await createServiceWorkspaces(config, log);
  const sandbox = await startSandbox(config.sandbox, {log});
  // A browser that does not start does not stop the service: the tool refuses with the reason, /health/ready shows it.
  let browserState = null;
  if (config.browser.enabled) {
    browserState = {playwright: config.browser.playwright, channel: config.browser.channel, check: config.browser.check, state: null};
    browserState.state = {...await probeBrowser(browserState), at: Date.now()};
    if (browserState.state.ok) log.info("browser.ready", {version: browserState.state.version});
    else log.error("browser.unavailable", {problem: browserState.state.problem});
  }
  // Pictures for every engine: an unavailable generator does not stop the service, the tool refuses with the reason.
  let images = null;
  if (config.images) {
    images = await createImages(config.images, {sandbox, log});
    if (images.provider.remote) await images.refresh(); else images.unavailable();
    if (images.state.ok) log.info("images.ready", {provider: images.provider.id, version: images.state.version});
    else log.error("images.unavailable", {provider: images.provider.id, problem: images.state.problem});
  }
  // The ordinary tools of the engines as the environment shows them; a missing one is a warning, not a refusal.
  let tools = null;
  try {
    tools = await probeTools(sandbox);
    if (!tools.skipped) (tools.ok ? log.info : log.warn)(tools.ok ? "tools.ready" : "tools.missing", {tools: tools.text});
  } catch (error) { log.warn("tools.probe", {error}); }
  const executor = createExecutor({config, log, engines: loaded, problems, workspaces, sandbox, browserState, images, tools});
  // Storage: the disk check and the executor's own cleanup timer (no external cron), for every service's folders.
  for (const ws of workspaces.values()) await ws.storage.start();
  const server = http.createServer(executor.handler);
  server.requestTimeout = 30000;
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(config.listen.port, config.listen.host, resolve); });
  log.info("executor.listening", {host: config.listen.host, port: config.listen.port, engines: [...loaded.keys()], workspaces: workspaces.size > 0,
    services: config.services.map(s => s.id), version: executor.code.version, commit: executor.code.short ?? undefined,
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
    executor.draw?.close();
    for (const ws of workspaces.values()) ws.storage.stop();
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
