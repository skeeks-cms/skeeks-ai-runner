/**
 * The bench of the checks of changes of a site (approval-scenarios.mjs, revert-scenarios.mjs): a service with its bridge and its
 * journal, a CRM and sites are test doubles in this process, the executor is a child process with the test engine in the folder mode.
 */
import http from "node:http";
import {spawn} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash, randomBytes} from "node:crypto";
import {fakeSites} from "./fake-site.mjs";

export const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
export const BIN = join(PACKAGE, "bin", "skeeks-ai-executor.mjs");
export const flag = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
export const PYTHON = flag("python") ?? (process.platform === "win32" ? "python" : "python3");
export const MODE = flag("mode") ?? (process.platform === "linux" ? "linux" : "none"), closed = MODE === "linux";
if (closed) mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
export const dir = mkdtempSync(join(closed ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-approval-test-"));
process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
export const ROOT = join(dir, "workspaces"), BRIDGE = flag("executor") ? readFileSync(flag("bridge-file"), "utf8").trim() : randomBytes(24).toString("hex"), // New every time: the program of the package itself, this file too, is seen in the closed environment.
  MARK = "МЕТКА-CRM-" + randomBytes(6).toString("hex"), CODED = Buffer.from(MARK).toString("base64");
/** --engine=antigravity: the same orders through the adapter of Antigravity and its test double (fake-antigravity.mjs), under the name «test». */
const agyLogin = join(dir, "agy-login", ".gemini", "antigravity-cli");
if (flag("engine") === "antigravity") { mkdirSync(agyLogin, {recursive: true}); writeFileSync(join(agyLogin, "antigravity-oauth-token"), "fake", {mode: 0o600}); }
const ENGINE = flag("engine") !== "antigravity" ? {test: {enabled: true, mode: "folder", network: false}} : {antigravity: {enabled: true, mode: "folder", id: "test", network: false, ownerUserIds: [1], env: {FAKE_AGY_ORDERS: "1"},
  auth: {type: "subscription", dir: join(dir, "agy-login")}, ...(process.platform === "win32" ? {bin: process.execPath, binArgs: [join(PACKAGE, "tests", "fake-antigravity.mjs")]}
    : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "fake-antigravity.mjs")]})}};
export let checks = 0;
export const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); checks++; console.log("ok " + checks + " — " + label); };
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function waitFor(fn, ms, label) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(40)) { const v = await fn(); if (v) return v; }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
export const secrets = new Set([BRIDGE]);
export const secret = () => { const s = randomBytes(24).toString("hex"); secrets.add(s); return s; };
export const sites = await fakeSites();
export const {rosa, mak} = sites.sites;

// ---------- the service: its bridge, a journal of changes, the REST of its CRM ----------
export const runs = new Map(), chats = new Map(), crm = {requests: 0};
export const chatOf = r => chats.get(r.chat) ?? chats.set(r.chat, {history: [], done: []}).get(r.chat);
/** What the service decides (RunActions::begin): «risky» asks, «never» is refused, a new section is a draft closed to search. */
let actNumber = 0;
export function decide(r, data) {
  const text = JSON.stringify(data.args) + (data.file?.name ?? ""), rows = r.acts;
  if (r.cancel && !data.closing) return {decision: "no", cancel: true, reason: "Поручение остановлено, ничего не изменено."};
  const same = rows.find(a => a.ref === data.ref);
  if (same) return {decision: "no", reason: "Это действие уже передавалось.", repeat: same.state};
  if (rows.some(a => a.state === "doing")) { r.overlap = true; return {decision: "no", reason: "Предыдущее изменение ещё не закончено."}; }
  const create = data.tool === "cms_tree_create", title = (create ? "Новый раздел" : data.tool) + " «" + (data.args.name ?? data.now?.name ?? data.file?.name ?? "") + "»";
  const patch = create ? {publish: false, attributes: {is_index: 0}} : undefined, notice = create ? "Раздел создан неопубликованным." : undefined;
  // An ordinary run does its confirmed action only, to the letter (RunActions::begin).
  if (!r.auto && !data.confirm) return {decision: "no", reason: "Обычному поручению так нельзя."};
  if (data.confirm) { if (data.confirm !== r.confirmed?.id) return {decision: "no", reason: "Подтверждение не относится к этому действию."}; }
  else if (/never/.test(text)) return {decision: "no", reason: "Так не делают."};
  else if (!r.confirmAll && (/risky/.test(text) || r.asks?.includes(data.tool))) return {decision: "ask", reason: "Меняется адрес страницы.", title, patch, notice};
  rows.push({...data, id: ++actNumber, state: "doing", at: Date.now(), title});
  return {decision: "do", title, ...(r.auto ? {patch, notice} : {})};
}
/** The changes of one answer (Reverts::items): made for the message, known to be done, not taken back; the latest first. */
const FINAL = ["done"];
export const answerActs = r => [...runs.values()].filter(x => x.chat === r.chat && x.messageId === r.messageId).flatMap(x => x.acts);
const leftOf = r => answerActs(r).filter(a => a.state === "done" && a.reported.way !== "stay" && !FINAL.includes(a.back?.state) && (a.back?.run !== r.id || a.back.state === "doing")).reverse();
export const service = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  const path = new URL(req.url, "http://x").pathname, bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (path === "/ai-chat-store/index") {
    if (req.headers["x-skeeks-ai-bridge"] !== BRIDGE) return send(403, {});
    const data = JSON.parse(text), r = runs.get(data.run), chat = r && chatOf(r);
    r?.bodies.push(text);
    if (!r || bearer !== r.link || r.lease !== data.lease || data.id !== r.chat) return send(403, {});
    r.ops.push(data.op);
    if (!["queued", "running"].includes(r.status)) return send(200, {done: true});
    if (r.fail?.[data.op] > 0) { r.fail[data.op]--; return send(500, {}); }
    switch (data.op) {
      case "agentStart": r.status = "running";
        if (r.revert) return send(200, {cancel: r.cancel, revert: leftOf(r).map(a => ({id: a.id, tool: a.tool, object: a.reported.object, beforeKey: a.beforeKey, result: a.reported.result ?? null, wanted: a.wanted}))});
        return send(200, {message: r.message, messageId: r.messageId, confirmed: r.confirmed, state: r.state, cancel: r.cancel, redelivered: r.redelivered, knowledge: r.knowledge ?? {}, ...(r.brief ? {brief: r.brief} : {}), ...(r.free ? {free: r.free} : {}), ...(r.scripts ? {scripts: true} : {}),
        // A service that is wrong: the executor must not let these reach the engine of this mode.
        project: {id: 6, name: "Роза", description: "Цветочный магазин", links: [{kind: "cms_company", title: "Клиент", record: 5, name: MARK}]}, record: {kind: "cms_company", title: "Клиент", record: 5, name: MARK},
        site: r.site, approval: r.auto ? "auto" : "ask", ...(r.confirmAll ? {confirmAll: true} : {}), ...(r.oldService ? {} : {journal: true}), siteDone: chat.done.filter(d => d.act.back?.state !== "done").map(({act, ...d}) => d),
        siteReverted: [...runs.values()].filter(x => x.chat === r.chat).flatMap(x => x.acts).filter(a => ["done", "partial"].includes(a.back?.state)).map(a => ({run: a.back.run, title: a.title, path: a.reported.path, number: a.reported.object, state: a.back.state, hidden: a.reported.way === "hide", reason: a.back.reason})),
        openActions: [...runs.values()].filter(x => x.chat === r.chat).flatMap(x => x.acts).filter(a => ["doing", "unknown"].includes(a.state))
          .map(a => ({ref: a.ref, tool: a.tool, title: a.title, id: a.args.id ?? null, beforeKey: a.beforeKey, wanted: a.wanted, age: Math.floor((Date.now() - a.at) / 1000)})), ...(r.start ?? {})});
      case "get": return send(200, {id: r.chat, site_id: 6, ai_project_id: PROJECT, owner_id: 1, engine: chatEngine, engine_sessions: {}, catalog_revs: {}, history: chat.history, files: r.files ?? []});
      case "agentEvent": r.events.push(data.text); if (data.usage) (r.told ??= []).push({text: data.text, usage: data.usage}); return send(200, {cancel: r.cancel, notes: [], ...(r.enough ? {enough: true} : {})});
      case "agentPicture": (r.pictures ??= []).push(data); if (r.pictureDown) return send(500, {}); return send(200, data.back ? {back: true} : r.pictureNo && r.pictures.filter(p => p.take).length > r.pictureNo.after ? {granted: false, why: r.pictureNo.why} : {granted: true});
      case "agentHeartbeat": return send(200, {cancel: r.cancel, notes: data.acceptsNotes ? (r.notes ?? []).splice(0) : [], ...(r.enough ? {enough: true} : {})});
      case "agentBack": {
        if (r.cancel) return send(200, {decision: "no", cancel: true});
        if (r.refuse) return send(200, {decision: "no", reason: r.refuse});
        const left = leftOf(r);
        for (const id of data.items) { const act = left.find(a => a.id === id); if (!act) return send(400, {}); act.back = {run: r.id, state: "doing"}; }
        r.asked.push(data.items);
        if (r.holdBack) await sleep(r.holdBack);
        return send(200, {decision: "do"});
      }
      case "agentBacked": {
        if (r.holdBacked) { await sleep(r.holdBacked); if (r.lease !== data.lease) return; }
        for (const item of data.items) { const act = answerActs(r).find(a => a.id === item.id && a.back?.run === r.id && a.back.state === "doing"); if (act) act.back = {run: r.id, state: item.state, reason: item.reason}; }
        return send(200, {saved: true});
      }
      case "agentAct": {
        // `judge` of a run — the rules of a kind of the site beside the ordinary ones: a refusal, a question or nothing (script-scenarios.mjs).
        const own = data.confirm ? null : await r.judge?.(data), answer = own ? data.check && own.decision === "ask" ? {decision: "no", reason: own.reason} : own : decide(r, data);
        r.intents.push(data);
        if (r.holdAct) await sleep(r.holdAct);
        // The moment a scenario stops at: decided and written down here, the executor never hears of it.
        if (r.cutAct?.(data)) { r.cut = "act"; return; }
        return send(200, answer);
      }
      case "agentActed": {
        if (r.holdActed) { await sleep(r.holdActed); if (r.lease !== data.lease) return; }
        const act = [...runs.values()].filter(x => x.chat === r.chat).flatMap(x => x.acts).find(a => a.ref === data.ref && a.state === "doing");
        if (act) { Object.assign(act, {state: data.state, reported: data}); if (data.state === "done") chat.done.push({id: chat.done.length + 1, act, mode: r.auto ? "auto" : "ask", run: r.id, title: act.title, path: data.path ?? null, number: data.object ?? null}); }
        // The change is on the site and closed here, the executor has not been answered yet.
        if (act && r.cutActed?.(act)) { r.cut = "acted"; return; }
        return send(200, {saved: !!act});
      }
      case "file": { const f = (r.files ?? []).find(x => x.id === data.fileId); return send(200, f ? {name: f.name, base64: f.base64} : {ok: true}); }
      case "agentBrief": (r.briefs ??= []).push(data); return send(200, {brief: r.brief = r.onBrief ? r.onBrief(r.brief, data) : r.brief, told: r.told ?? []});
      case "agentSkillFile": (r.skillFiles ??= []).push(data.file); return send(200, {text: r.samples?.[data.file] ?? null});
      case "agentClaimWrite": r.claims++; return send(200, {claimed: r.oldService === true && r.claims === 1});
      case "agentWriteResult": r.state.outcome = data.outcome; return send(200, {});
      case "agentRelease": r.state.checkpoint = data.checkpoint; r.lease = null; r.released = true; r.openAtRelease = r.acts.filter(a => a.state === "doing").length; return send(200, {released: true});
      case "agentFinish": r.finish = data; r.openAtFinish = r.acts.filter(a => a.state === "doing").length; r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded";
        if (!r.revert) chat.history.push({id: ++message, role: "assistant", text: data.text, approval: r.auto ? "auto" : null}); return send(200, {done: true});
      default: return send(200, {ok: true, saved: true});
    }
  }
  if (!path.startsWith("/cms/rest-api/tools")) return send(404, {});
  crm.requests++;
  if (![...runs.values()].some(r => r.crmKey && r.crmKey === bearer)) return send(401, {message: "Invalid or expired bearer token."});
  const name = path.slice("/cms/rest-api/tools/".length);
  if (name === "index") return send(200, {success: true, tools: [{name: "cms_company_get", required_scope: "cms.company.read"}]});
  return send(200, {success: true, data: {id: 5, name: MARK}});
});
await new Promise(r => service.listen(Number(flag("service-port")) || 0, "127.0.0.1", r));
export const SERVICE = "http://127.0.0.1:" + service.address().port;

// ---------- the executor ----------
export const PORT = 21000 + Math.floor(Math.random() * 900), EXEC = flag("executor") ?? "http://127.0.0.1:" + PORT;
/** --executor=<url> --bridge-file=<key> --service-port=<port>: an executor that works already and knows this service (client-bench.mjs); its settings are its own. */
export const PROJECT = Number(flag("project")) || 6;
export const keyFile = join(dir, "bridge.key"), configFile = join(dir, "executor.json");
writeFileSync(keyFile, BRIDGE);
try { chmodSync(keyFile, 0o600); } catch {}
/** The generator of pictures is a test double of Codex; without this it is not set up at all. `pictures()` — before start(). */
export const imageLogin = join(dir, "image-login");
let generator = null;
export function pictures(more = {}) {
  const fake = join(PACKAGE, "tests", "fake-codex.mjs"), win = process.platform === "win32";
  mkdirSync(imageLogin, {recursive: true});
  writeFileSync(join(imageLogin, "auth.json"), "{}", {mode: 0o600});
  generator = {images: {codex: {bin: win ? process.execPath : "/bin/sh", binArgs: win ? [fake] : [join(PACKAGE, "tests", "fake-node"), fake], auth: {dir: imageLogin}}, ...more}};
}
const settings = () => writeFileSync(configFile, JSON.stringify({...generator,
  listen: {host: "127.0.0.1", port: PORT}, service: {url: SERVICE, bridgeKeyFile: keyFile, sites: {hosts: ["*.sites.localhost"], stand: true}},
  runs: {maxConcurrent: 16, heartbeatSeconds: 1, contactTimeoutSeconds: 10, stepTimeoutSeconds: 20, drainSeconds: 1, finishRetrySeconds: [0.2], settleSeconds: 3},
  engines: {...ENGINE, "test-steps": {enabled: true}}, browser: flag("playwright") ? {enabled: true, playwright: flag("playwright"), channel: flag("channel") ?? "", check: JSON.parse(flag("check") ?? "{}")} : {enabled: false}, attachments: {python: PYTHON},
  workspaces: {root: ROOT, quota: {diskFullPercent: 100}}, sandbox: {mode: MODE, limits: {memoryMb: 512, tasks: 128}, linux: {readOnlyPaths: [PACKAGE.replace(/[\\/]$/, "")]}}, log: {level: "debug"},
}));
export const journal = [];
export let executor;
/** `more` — a real engine instead of the test double (client-bench.mjs): sections of the settings and `engineOf`, the engine of every chat. */
let chatEngine = "test";
export async function start(more = null) {
  if (flag("executor")) { chatEngine = more?.engineOf ?? chatEngine; await waitFor(() => fetch(EXEC + "/health/live").then(r => r.ok, () => false), 15000, "the executor answers"); return; }
  settings();
  if (more) {
    const {engineOf, ...own} = more, config = JSON.parse(readFileSync(configFile, "utf8")), sandbox = own.sandbox ?? {}, linux = {...config.sandbox.linux, ...sandbox.linux};
    chatEngine = engineOf ?? chatEngine;
    linux.readOnlyPaths = [...config.sandbox.linux.readOnlyPaths, ...(sandbox.linux?.readOnlyPaths ?? [])];
    writeFileSync(configFile, JSON.stringify({...config, ...own, runs: {...config.runs, ...own.runs}, browser: own.browser ?? config.browser, sandbox: {...config.sandbox, ...sandbox, linux}}));
  }
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  for (const stream of [executor.stdout, executor.stderr]) stream.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  await waitFor(() => fetch(EXEC + "/health/live").then(r => r.ok, () => false), 60000, "the executor listens");
}
export const gone = p => new Promise(r => p.exitCode !== null || p.signalCode !== null ? r() : p.once("exit", r));
export let number = 0, message = 0;
/** A run of the mode, on `site`; `auto: false` — an ordinary one with the CRM. */
export function order(text, {site = "rosa", auto = true, chat = null, ...extra} = {}) {
  const id = ++number, ref = "ref-" + id;
  const r = {id, chat: chat ?? 7000 + id, message: text, auto, link: secret(), crmKey: auto ? null : secret(), siteKey: sites.issue(site, ref, 3600).key, code: site, status: "queued", state: {}, events: [], asked: [], bodies: [], ops: [], acts: [], intents: [],
    claims: 0, confirmed: null, cancel: false, redelivered: false, site: {name: sites.sites[site].title, url: "https://" + site + ".example"}, messageId: ++message, ...extra};
  secrets.add(r.siteKey);
  runs.set(id, r);
  if (!r.revert) chatOf(r).history.push({id: r.messageId, role: "user", text, approval: auto ? "auto" : null});
  return r;
}
export async function deliver(r, extra = {}) {
  r.lease = randomBytes(32).toString("base64url");
  const crm = r.crmKey && !r.revert;
  const targets = [...(crm ? [{kind: "crm", url: SERVICE, key: r.crmKey}] : []), ...(r.noSite ? [] : [{kind: "site", url: sites.origin(r.code), key: r.siteKey}])];
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + r.link, "x-skeeks-ai-bridge": BRIDGE},
    body: JSON.stringify({version: r.revert ? 4 : r.auto ? 3 : 2, ...(r.revert ? {action: "revert"} : r.auto ? {approval: "auto"} : {}), run: r.id, chat: r.chat, lease: r.lease, project: {kind: "project", id: PROJECT}, workspace: {project: PROJECT, chat: r.chat, mode: "project"}, targets, timeLimitSeconds: 600, ...extra})});
  return {status: response.status, body: await response.json()};
}
export const ended = r => waitFor(() => r.finish, 80000, "the end of run " + r.id + ": " + r.message.slice(0, 90));
export async function go(text, options) {
  const r = order(text, options), answer = await deliver(r);
  if (answer.status !== 202) throw new Error("FAILED: delivery " + answer.status + " " + JSON.stringify(answer.body));
  return ended(r).then(() => r);
}
/** «Вернуть как было» under the answer of `of`: a run of its own for the same message. */
export const revert = (of, options = {}) => go("", {chat: of.chat, site: of.code, messageId: of.messageId, revert: true, ...options});
/** The action confirmed with the button: the next run of the same message. */
export const press = (r, options = {}) => go(options.message ?? "Дальше", {chat: r.chat, site: r.code, auto: r.auto, messageId: r.messageId, confirmed: {...r.finish.pending, target: {kind: "site", record: "quick_site:1", url: sites.origin(r.code), name: "Сайт"}}, ...options});
export const draft = r => join(ROOT, "projects", "6", "chats", String(r.chat), "work");
export const prompt = r => readFileSync(join(draft(r), "p.txt"), "utf8");
export const call = (name, args) => "#mcp=" + name + ":" + JSON.stringify(args);
export const write = (name, args) => call("site_call", {name, arguments: args});
export const stored = key => readFileSync(join(ROOT, "store", "6", key.split("/")[1].slice(0, 2), key.split("/")[1])).toString("utf8");
export const page = (site, name) => { const id = 300 + site.pages.size; site.pages.set(id, {id, pid: 1, name, path: "/p" + id, active: "Y", is_index: 1, description_full: "было"}); return id; };
export const writes = (site, id) => site.writes.filter(w => w.args.id === id).length;
export const text = value => ({description_full: value});
/** The end of a program: what was going on when it failed, everything is closed. */
export async function over(error) {
  if (error) {
    console.log(error.stack || error.message);
    console.log("--- journal (last 20) ---\n" + journal.slice(-20).join("\n") + "\n--- last runs ---\n" + [...runs.values()].slice(-8).map(r => r.id + " " + r.status + " " + JSON.stringify(r.acts.map(a => [a.tool, a.state, a.reported?.reason, a.back])) + " " + JSON.stringify(r.finish?.text ?? null).slice(0, 900)).join("\n"));
    executor?.kill("SIGKILL");
    process.exitCode = 1;
  }
  sites.close();
  service.closeAllConnections?.();
  service.close();
  await sleep(200);
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
