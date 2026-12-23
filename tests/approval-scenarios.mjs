/**
 * The mode «Подтверждать за меня» (contract 3; step З8-1): a run without the CRM, changes of the project's site made inside it —
 * the former state in the store, the intention, the service's decision, the change, the result — lost answers, crashes before,
 * during and after a change, a stop, the engine folder and the session of this mode apart from the ordinary ones. The service, its
 * CRM and the site are test doubles in this process, the executor is a child process with the test engine in the folder mode.
 *
 *   node tests/approval-scenarios.mjs [--mode=none|linux]
 *
 * In WSL run it from a copy in the Linux file system. Writes "OK: N checks" last; exit 1 on a failure.
 */
import http from "node:http";
import {spawn} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash, randomBytes} from "node:crypto";
import {fakeSites} from "./fake-site.mjs";
import {fieldOf, fieldsOf, print} from "../src/executor/acts.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PACKAGE, "bin", "skeeks-ai-executor.mjs");
const flag = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
const MODE = flag("mode") ?? (process.platform === "linux" ? "linux" : "none"), closed = MODE === "linux";
if (closed) mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = mkdtempSync(join(closed ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-approval-test-"));
process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
const ROOT = join(dir, "workspaces"), BRIDGE = randomBytes(24).toString("hex"), // New every time: the program of the package itself, this file too, is seen in the closed environment.
  MARK = "МЕТКА-CRM-" + randomBytes(6).toString("hex"), CODED = Buffer.from(MARK).toString("base64");
let checks = 0;
const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); checks++; console.log("ok " + checks + " — " + label); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(40)) { const v = await fn(); if (v) return v; }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
const secrets = new Set([BRIDGE]);
const secret = () => { const s = randomBytes(24).toString("hex"); secrets.add(s); return s; };
const sites = await fakeSites();
const {rosa, mak} = sites.sites;

// ---------- the service: its bridge, a journal of changes, the REST of its CRM ----------
const runs = new Map(), chats = new Map(), crm = {requests: 0};
const chatOf = r => chats.get(r.chat) ?? chats.set(r.chat, {history: [], done: []}).get(r.chat);
/** What the service decides (RunActions::begin): «risky» asks, «never» is refused, a new section is a draft closed to search. */
function decide(r, data) {
  const text = JSON.stringify(data.args) + (data.file?.name ?? ""), rows = r.acts;
  if (r.cancel) return {decision: "no", cancel: true, reason: "Поручение остановлено, ничего не изменено."};
  const same = rows.find(a => a.ref === data.ref);
  if (same) return {decision: "no", reason: "Это действие уже передавалось.", repeat: same.state};
  if (rows.some(a => a.state === "doing")) { r.overlap = true; return {decision: "no", reason: "Предыдущее изменение ещё не закончено."}; }
  const create = data.tool === "cms_tree_create", title = (create ? "Новый раздел" : data.tool) + " «" + (data.args.name ?? data.now?.name ?? data.file?.name ?? "") + "»";
  const patch = create ? {publish: false, attributes: {is_index: 0}} : undefined, notice = create ? "Раздел создан неопубликованным." : undefined;
  if (data.confirm) { if (data.confirm !== r.confirmed?.id) return {decision: "no", reason: "Подтверждение не относится к этому действию."}; }
  else if (/never/.test(text)) return {decision: "no", reason: "Так не делают."};
  else if (/risky/.test(text)) return {decision: "ask", reason: "Меняется адрес страницы.", title, patch, notice};
  rows.push({...data, state: "doing", at: Date.now(), title});
  return {decision: "do", title, patch, notice};
}
const service = http.createServer(async (req, res) => {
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
      case "agentStart": r.status = "running"; return send(200, {message: r.message, messageId: r.messageId, confirmed: r.confirmed, state: r.state, cancel: r.cancel, redelivered: r.redelivered, knowledge: {},
        // A service that is wrong: the executor must not let these reach the engine of this mode.
        project: {id: 6, name: "Роза", description: "Цветочный магазин", links: [{kind: "cms_company", title: "Клиент", record: 5, name: MARK}]}, record: {kind: "cms_company", title: "Клиент", record: 5, name: MARK},
        site: r.site, approval: r.auto ? "auto" : "ask", siteDone: chat.done,
        openActions: [...runs.values()].filter(x => x.chat === r.chat).flatMap(x => x.acts).filter(a => ["doing", "unknown"].includes(a.state))
          .map(a => ({ref: a.ref, tool: a.tool, title: a.title, id: a.args.id ?? null, beforeKey: a.beforeKey, wanted: a.wanted, age: Math.floor((Date.now() - a.at) / 1000)}))});
      case "get": return send(200, {id: r.chat, site_id: 6, ai_project_id: 6, owner_id: 1, engine: "test", engine_sessions: {}, catalog_revs: {}, history: chat.history, files: []});
      case "agentEvent": r.events.push(data.text); return send(200, {cancel: r.cancel, notes: []});
      case "agentHeartbeat": return send(200, {cancel: r.cancel, notes: []});
      case "agentAct": {
        const answer = decide(r, data);
        r.intents.push(data);
        if (r.holdAct) await sleep(r.holdAct);
        return send(200, answer);
      }
      case "agentActed": {
        if (r.holdActed) { await sleep(r.holdActed); if (r.lease !== data.lease) return; }
        const act = [...runs.values()].filter(x => x.chat === r.chat).flatMap(x => x.acts).find(a => a.ref === data.ref && a.state === "doing");
        if (act) { Object.assign(act, {state: data.state, reported: data}); if (data.state === "done") chat.done.push({id: chat.done.length + 1, run: r.id, title: act.title, path: data.path ?? null, number: data.object ?? null}); }
        return send(200, {saved: !!act});
      }
      case "agentClaimWrite": r.claims++; return send(200, {claimed: false});
      case "agentWriteResult": r.state.outcome = data.outcome; return send(200, {});
      case "agentRelease": r.state.checkpoint = data.checkpoint; r.lease = null; r.released = true; r.openAtRelease = r.acts.filter(a => a.state === "doing").length; return send(200, {released: true});
      case "agentFinish": r.finish = data; r.openAtFinish = r.acts.filter(a => a.state === "doing").length; r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded";
        chat.history.push({id: ++message, role: "assistant", text: data.text, approval: r.auto ? "auto" : null}); return send(200, {done: true});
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
await new Promise(r => service.listen(0, "127.0.0.1", r));
const SERVICE = "http://127.0.0.1:" + service.address().port;

// ---------- the executor ----------
const PORT = 21000 + Math.floor(Math.random() * 900), EXEC = "http://127.0.0.1:" + PORT;
const keyFile = join(dir, "bridge.key"), configFile = join(dir, "executor.json");
writeFileSync(keyFile, BRIDGE);
try { chmodSync(keyFile, 0o600); } catch {}
writeFileSync(configFile, JSON.stringify({
  listen: {host: "127.0.0.1", port: PORT}, service: {url: SERVICE, bridgeKeyFile: keyFile, sites: {hosts: ["*.sites.localhost"], stand: true}},
  runs: {maxConcurrent: 16, heartbeatSeconds: 1, contactTimeoutSeconds: 10, stepTimeoutSeconds: 20, drainSeconds: 1, finishRetrySeconds: [0.2], settleSeconds: 3},
  engines: {test: {enabled: true, mode: "folder", network: false}, "test-steps": {enabled: true}}, browser: {enabled: false},
  workspaces: {root: ROOT, quota: {diskFullPercent: 100}}, sandbox: {mode: MODE, limits: {memoryMb: 512, tasks: 128}, linux: {readOnlyPaths: [PACKAGE.replace(/[\\/]$/, "")]}}, log: {level: "debug"},
}));
const journal = [];
let executor;
async function start() {
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  for (const stream of [executor.stdout, executor.stderr]) stream.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  await waitFor(() => fetch(EXEC + "/health/live").then(r => r.ok, () => false), 15000, "the executor listens");
}
const gone = p => new Promise(r => p.exitCode !== null || p.signalCode !== null ? r() : p.once("exit", r));
let number = 0, message = 0;
/** A run of the mode, on `site`; `auto: false` — an ordinary one with the CRM. */
function order(text, {site = "rosa", auto = true, chat = null, ...extra} = {}) {
  const id = ++number, ref = "ref-" + id;
  const r = {id, chat: chat ?? 7000 + id, message: text, auto, link: secret(), crmKey: auto ? null : secret(), siteKey: sites.issue(site, ref, 3600).key, code: site, status: "queued", state: {}, events: [], bodies: [], ops: [], acts: [], intents: [],
    claims: 0, confirmed: null, cancel: false, redelivered: false, site: {name: sites.sites[site].title, url: "https://" + site + ".example"}, messageId: ++message, ...extra};
  secrets.add(r.siteKey);
  runs.set(id, r);
  chatOf(r).history.push({id: r.messageId, role: "user", text, approval: auto ? "auto" : null});
  return r;
}
async function deliver(r, extra = {}) {
  r.lease = randomBytes(32).toString("base64url");
  const targets = [...(r.crmKey ? [{kind: "crm", url: SERVICE, key: r.crmKey}] : []), {kind: "site", url: sites.origin(r.code), key: r.siteKey}];
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + r.link, "x-skeeks-ai-bridge": BRIDGE},
    body: JSON.stringify({version: r.auto ? 3 : 2, ...(r.auto ? {approval: "auto"} : {}), run: r.id, chat: r.chat, lease: r.lease, project: {kind: "project", id: 6}, workspace: {project: 6, chat: r.chat, mode: "project"}, targets, timeLimitSeconds: 600, ...extra})});
  return {status: response.status, body: await response.json()};
}
const ended = r => waitFor(() => r.finish, 40000, "the end of run " + r.id + ": " + r.message.slice(0, 90));
async function go(text, options) {
  const r = order(text, options), answer = await deliver(r);
  if (answer.status !== 202) throw new Error("FAILED: delivery " + answer.status + " " + JSON.stringify(answer.body));
  return ended(r).then(() => r);
}
const draft = r => join(ROOT, "projects", "6", "chats", String(r.chat), "work");
const prompt = r => readFileSync(join(draft(r), "p.txt"), "utf8");
const call = (name, args) => "#mcp=" + name + ":" + JSON.stringify(args);
const write = (name, args) => call("site_call", {name, arguments: args});
const stored = key => readFileSync(join(ROOT, "store", "6", key.split("/")[1].slice(0, 2), key.split("/")[1])).toString("utf8");
const page = (site, name) => { const id = 300 + site.pages.size; site.pages.set(id, {id, pid: 1, name, path: "/p" + id, active: "Y", is_index: 1, description_full: "было"}); return id; };
const writes = (site, id) => site.writes.filter(w => w.args.id === id).length;
const text = value => ({description_full: value});

try {
  // --- values ---
  ok(print(1) === print("1") && print(true) === print(1) && print(null) === print("") && print(false) === print(0) && print("a\r\nb ") === print("a\nb") && print("a") !== print("b") && print([1]) === print([1]), "fingerprints: the same for what a site keeps in another form");
  ok(JSON.stringify(fieldsOf("cms_tree_update", {id: 1, name: "a", publish: true, attributes: {code: "x", active: "N"}, properties: {p: 1}})) === '{"name":"a","code":"x","published":true,"properties.p":1}'
    && JSON.stringify(fieldsOf("cms_theme_update", {id: 1, config: {css_code: "x"}})) === '{"config.css_code":"x"}' && fieldOf({config: {a: 1}, effective_config: {a: 2, b: 3}}, "config.b") === 3 && fieldOf({properties: {p: 5}}, "properties.p") === 5, "the fields of a change and their values in a record");

  await start();
  ok((await (await fetch(EXEC + "/health/ready")).json()).contract.join() === "1,2,3", "the executor names the contract");
  {
    const r = order("x"), v = async extra => (await deliver(r, extra)).status, site = {kind: "site", url: sites.origin("rosa"), key: r.siteKey}, other = {kind: "crm", url: SERVICE, key: secret()};
    ok(await v({approval: undefined}) === 400 && await v({approval: "ask"}) === 400 && await v({version: 2}) === 400 && await v({targets: [other, site]}) === 400 && await v({targets: [other]}) === 400 && await v({targets: []}) === 400 && r.status === "queued",
      "the version, the mode and the only target must agree: a key of the CRM in this mode is refused, so is an ordinary run that asks to write");
  }

  // --- a site is built without a button ---
  const theme = structuredClone(rosa.theme);
  const build = await go("Собери сайт #mcplist #promptdump=p.txt #envdump=e.json " + write("cms_tree_get", {id: 2}) + " " + write("cms_tree_update", {id: 2, name: "О_пекарне", attributes: text("<h1>Новый</h1>")}) + " "
    + write("cms_tree_create", {parent_id: 1, name: "Доставка", publish: true, attributes: text("<p>Привезём</p>")}) + " " + write("cms_theme_update", {id: 1, config: {css_code: "body{margin:1px}", main_theme_color1: "#a6de58"}}) + " "
    + "#fwrite=img/a.png:КАРТИНКА " + call("site_publish", {path: "img/a.png"}) + " #fwrite=b.html:<h1>Из_файла</h1> " + call("site_publish", {path: "b.html", tree_id: 1}) + " " + write("page_css_update", {id: 1, css: "h1{color:red}"}) + " "
    + write("cms_content_element_create", {content_id: 1, name: "Новость", publish: true}) + " " + write("cms_storage_file_upload", {filename: "c.svg", base64: Buffer.from("<svg/>").toString("base64")}));
  ok(build.status === "succeeded" && !build.finish.pending && build.acts.length === 8 && build.acts.every(a => a.state === "done") && rosa.writes.length === 8 && build.claims === 0, "eight changes of the site in one run, none waits for a button");
  ok(!/crm_/.test(build.finish.text.split("инструменты=")[1].split(" ")[0]) && !crm.requests, "no tools of the CRM, not one request to it");
  const told = prompt(build);
  ok(/Подтверждать за меня/.test(told) && /CRM в этом режиме закрыта/.test(told) && /Цветочный магазин/.test(told) && !told.includes(MARK) && !/Сотрудник: |crm_call/.test(told) && !told.includes("ставится на подтверждение: за одно"), "the engine knows the mode and the project; no linked records, no record of the chat, no employee, even when the service sends them");
  const [about, delivery, look] = build.acts;
  ok(JSON.parse(stored(about.beforeKey)).record.description_full.includes("Мы открылись в 2012") && JSON.parse(stored(about.beforeKey)).record.name === "О нас" && about.now.name === "О нас" && about.now.published === true, "the whole former section is in the store before the change, the service gets a short one to judge by");
  ok(about.reported.object === 2 && about.reported.path === "/about" && about.reported.result.description_full === print("<h1>Новый</h1>") && about.reported.result.name === print("О_пекарне") && about.wanted.name === about.reported.result.name, "the result: the number, the path, fingerprints of what was changed");
  const made = [...rosa.pages.values()].find(p => p.name === "Доставка");
  ok(made.active === "N" && made.is_index === 0 && delivery.reported.object === made.id && /неопубликованным/.test(build.finish.text), "a new page is made as the service put it: a draft closed to search; the engine is told");
  ok(JSON.stringify(JSON.parse(stored(look.beforeKey)).record.config) === JSON.stringify(theme.config) && !("main_theme_color1" in JSON.parse(stored(look.beforeKey)).record.config) && look.reported.result["config.main_theme_color1"] === print("#a6de58"),
    "of the look the settings that were really there are kept: a key that was not there is known");
  ok([...rosa.files].some(([path, c]) => path.endsWith("/a.png") && c.toString() === "КАРТИНКА") && build.acts[3].file.size === Buffer.from("КАРТИНКА").length && !JSON.stringify(build.acts[3]).includes(Buffer.from("КАРТИНКА").toString("base64")) && build.finish.attachments.length === 0,
    "a file goes to the site, to the service only its name and size; it is not attached to the answer");
  ok(rosa.pages.get(1).description_full === "<style data-skeeks-ai-page>h1{color:red}</style>\n<h1>Из_файла</h1>" && build.acts[4].tool === "cms_tree_update" && build.acts[4].args.attributes.description_full === "<h1>Из_файла</h1>" && build.acts[5].args.attributes.description_full.startsWith("<style"),
    "a page from a file and styles of a page are judged by the very text that is written");
  ok(build.acts[6].parent.name === "Новости" && build.acts[7].file.text === "<svg/>" && build.acts[7].args.base64 === undefined, "the kind of publications and the text of an SVG go to the service with the intention");
  ok(![...secrets].some(s => told.includes(s) || readFileSync(join(draft(build), "e.json"), "utf8").includes(s)), "no key in the prompt or the environment");

  // Runs on their own pages go at the same time.
  const P = Object.fromEntries(["ask", "never", "twice", "gone"].map(name => [name, page(rosa, name)]));
  const [asks, publishes, never, twice, noRecord, steps] = await Promise.all([
    go(write("cms_tree_update", {id: P.ask, attributes: text("один")}) + " " + write("cms_tree_update", {id: P.ask, attributes: {code: "risky"}}) + " " + write("cms_tree_update", {id: P.ask, attributes: text("два")}) + " " + call("site_publish", {path: "x"})),
    go("#fwrite=n.html:<p>risky</p> " + call("site_publish", {path: "n.html", parent_id: 1, name: "Акция", publish: true})),
    go(write("cms_tree_update", {id: P.never, attributes: text("never")})),
    go("#twice=site_call:" + JSON.stringify({name: "cms_tree_update", arguments: {id: P.twice, attributes: text("раз")}})),
    go(write("cms_tree_update", {id: 9999, attributes: text("x")})),
    go("Пошагово", {engine: "test-steps"}).catch(error => error),
  ]);
  ok(asks.finish.pending?.tool === "cms_tree_update" && asks.finish.pending.args.attributes.code === "risky" && asks.finish.pending.reason === "Меняется адрес страницы." && asks.finish.pending.target === "site" && writes(rosa, P.ask) === 1 && /Причина вопроса: Меняется адрес/.test(asks.finish.text) && /уже ждёт действие/.test(asks.finish.text),
    "a risky change becomes the ordinary confirmation with its reason; what was done before stays, nothing more is written after");
  ok(publishes.finish.pending.tool === "site_publish" && publishes.finish.pending.args.publish === false && publishes.finish.pending.blob.size > 0 && publishes.finish.attachments.length === 1 && ![...rosa.pages.values()].some(p => p.name === "Акция"), "a page from a file that asks: the file is shown with the answer, it will be a draft");
  ok(/Так не делают/.test(never.finish.text) && !never.finish.pending && !writes(rosa, P.never), "a refusal goes to the engine");
  ok(/дважды=да,да/.test(twice.finish.text) && writes(rosa, P.twice) === 2 && !twice.overlap && JSON.parse(stored(twice.acts[1].beforeKey)).record.description_full === "раз", "two calls at once go one after another: the second keeps the state after the first");
  ok(/Прежнее состояние прочитать не удалось, ничего не изменено/.test(noRecord.finish.text) && !noRecord.intents.length, "no such record: nothing is even asked");
  void steps;

  // --- the button, then on in the same mode ---
  const confirmed = (r, code = "rosa") => ({...r.finish.pending, target: {kind: "site", record: "quick_site:1", url: sites.origin(code), name: "Сайт"}});
  const [pressed, sent, foreign] = await Promise.all([
    go("Дальше #promptdump=p.txt " + write("cms_tree_update", {id: P.ask, attributes: text("три")}), {chat: asks.chat, confirmed: confirmed(asks)}),
    go("Дальше", {chat: publishes.chat, confirmed: confirmed(publishes)}),
    go("Дальше", {site: "mak", confirmed: confirmed(asks)}),
  ]);
  ok(rosa.pages.get(P.ask).code === "risky" && pressed.acts[0].confirm === asks.finish.pending.id && pressed.acts[0].beforeKey && pressed.claims === 0 && rosa.pages.get(P.ask).description_full === "три" && /выполнено на сайте проекта/.test(prompt(pressed)) && pressed.finish.record.path, "the confirmed change goes the same road, with its former state, and the work goes on");
  const promo = [...rosa.pages.values()].find(p => p.name === "Акция");
  ok(promo?.description_full === "<p>risky</p>" && promo.active === "N" && promo.is_index === 0, "the confirmed page: exactly the shown bytes, a draft");
  ok(foreign.status === "failed" && /нет доступа к сайту, для которого оно подтверждено/.test(foreign.finish.text) && !mak.writes.length, "a confirmation for another site does nothing");

  // --- the session of this mode is another one ---
  const chat = 8100, inChat = (words, options = {}) => go(words, {chat, ...options});
  const usual = await inChat("Кто_клиент? " + call("crm_call", {name: "cms_company_get", arguments: {id: 5}}) + " #remember=" + CODED, {auto: false});
  ok(usual.finish.text.includes(MARK), "an ordinary run reads the CRM; the mark is in its answer and in its session");
  const first = await inChat("Собери_главную #promptdump=p.txt #seek=" + CODED + " " + write("cms_tree_update", {id: P.gone, attributes: text("в_режиме")}));
  ok(/сессия новая/.test(first.finish.text) && first.finish.text.includes("метка=нет"), "the mode is on: a new session, the mark is not in anything the engine can read (" + MODE + ")");
  ok(/## Прежняя переписка этого чата/.test(prompt(first)) && prompt(first).includes("Кто_клиент?") && !prompt(first).includes("Тестовый ответ"), "the new session gets the words of the employee, not the answers of the ordinary mode");
  const second = await inChat("Ещё #promptdump=p.txt #seek=" + CODED);
  ok(/сессия продолжена/.test(second.finish.text) && second.finish.text.includes("метка=нет") && !/## Прежняя переписка/.test(prompt(second)), "the next run of the mode goes on with it, nothing is told twice");
  const back = await inChat("Вернулись #promptdump=p.txt #seek=" + CODED, {auto: false});
  ok(/сессия продолжена, ход 2/.test(back.finish.text) && /memory\.txt/.test(back.finish.text), "back to asking: the former session goes on");
  ok(/## Сделано на сайте, пока действовал режим/.test(prompt(back)) && /cms_tree_update «gone»/.test(prompt(back)) && /Собери_главную/.test(prompt(back)) && /## Переписка, пока действовал режим/.test(prompt(back)), "and is told what was done on the site and said meanwhile");
  const again = await inChat("И_ещё #promptdump=p.txt", {auto: false});
  ok(!/пока действовал режим «Подтверждать/.test(prompt(again).replace(/Сотрудник включил режим.*/g, "")), "once only");
  const third = await inChat("Снова_сам #promptdump=p.txt #seek=" + CODED);
  ok(/сессия продолжена, ход 3/.test(third.finish.text) && third.finish.text.includes("метка=нет") && prompt(third).includes("Вернулись") && prompt(third).includes("И_ещё") && !prompt(third).includes("Тестовый ответ"), "the mode is on again: its own session, the employee's words of the time between");
  ok(readdirSync(join(ROOT, "projects", "6", "chats", String(chat))).sort().join().includes("engine,engine-site"), "two engine folders of the chat");

  // --- answers of the site get lost ---
  const L = Object.fromEntries(["after", "before", "late"].map(name => [name, page(mak, name)]));
  mak.lose = "after";
  const after = await go(write("cms_tree_update", {id: L.after, attributes: text("стало")}) + " " + write("cms_tree_create", {parent_id: 1, name: "Сирота"}) + " " + write("cms_storage_file_upload", {filename: "z.png", base64: "eno="}), {site: "mak"});
  ok(writes(mak, L.after) === 1 && [...mak.pages.values()].filter(p => p.name === "Сирота").length === 1 && mak.uploads.length === 1 && after.acts.length === 3 && after.acts.every(a => a.state === "done") && after.acts[1].reported.object === [...mak.pages.values()].find(p => p.name === "Сирота").id,
    "a change whose answer was lost is found on the site, a made page by its name and number; nothing is repeated");
  mak.lose = "before";
  const lostBefore = await go(write("cms_tree_update", {id: L.before, attributes: text("стало")}) + " " + write("cms_tree_create", {parent_id: 1, name: "Сирота"}), {site: "mak"});
  ok(lostBefore.acts.every(a => a.state === "missed") && !writes(mak, L.before) && /изменения на нём нет/.test(lostBefore.finish.text) && [...mak.pages.values()].filter(p => p.name === "Сирота").length === 1, "not done: known only after a while, the namesake made earlier is not taken for the new one");
  mak.lose = "late";
  const late = await go(write("cms_tree_update", {id: L.late, attributes: text("стало")}), {site: "mak"});
  ok(late.acts[0].state === "done" && writes(mak, L.late) === 1, "a change that lands after its connection was lost is waited for");
  mak.lose = null;

  // --- the service does not answer ---
  const S = Object.fromEntries(["act", "acted", "stop", "queue"].map(name => [name, page(rosa, name)]));
  const [actFails, actedFails] = await Promise.all([
    go(write("cms_tree_update", {id: S.act, attributes: text("x")}) + " " + write("cms_tree_update", {id: S.act, attributes: text("y")}), {fail: {agentAct: 1}}),
    go(write("cms_tree_update", {id: S.acted, attributes: text("x")}), {fail: {agentActed: 2}}),
  ]);
  ok(/Сервис SkeekS AI не ответил, ничего не изменено/.test(actFails.finish.text) && writes(rosa, S.act) === 1 && rosa.pages.get(S.act).description_full === "y", "no decision — no change; the next one goes");
  ok(actedFails.acts[0].state === "done" && actedFails.openAtFinish === 0 && writes(rosa, S.acted) === 1, "a result not taken at once is told again before the answer");

  // --- a stop ---
  rosa.delay = 1500;
  const stopped = order(write("cms_tree_update", {id: S.stop, attributes: text("первое")}) + " " + write("cms_tree_update", {id: S.stop, attributes: text("второе")}) + " #hang");
  await deliver(stopped);
  await waitFor(() => writes(rosa, S.stop) === 1, 15000, "the first change is going");
  stopped.cancel = true;
  await ended(stopped);
  ok(stopped.status === "canceled" && writes(rosa, S.stop) === 1 && stopped.acts[0].state === "done" && stopped.openAtFinish === 0, "a stop in the middle of a change: it is finished and reported, the next one does not begin");
  rosa.delay = 0;

  // --- the executor falls: before a change, during it, before its result ---
  const C = Object.fromEntries(["before", "during", "after", "button"].map(name => [name, page(rosa, "падение_" + name)]));
  const change = (id, value) => write("cms_tree_update", {id, attributes: text(value)});
  const falls = {
    before: order(change(C.before, "x") + " #hang", {holdAct: 60000}),
    after: order(change(C.after, "x") + " #hang", {holdActed: 60000}),
    create: order(write("cms_tree_create", {parent_id: 1, name: "Созданная_до_сбоя"}) + " #hang", {holdActed: 60000}),
    createBefore: order(write("cms_tree_create", {parent_id: 1, name: "Не_созданная"}) + " #hang", {holdAct: 60000}),
    button: order("Кнопка", {confirmed: {id: "press-1", tool: "cms_tree_update", args: {id: C.button, attributes: text("по_кнопке")}, target: {kind: "site", url: sites.origin("rosa")}}, holdActed: 60000}),
  };
  await Promise.all(Object.values(falls).map(r => deliver(r)));
  await waitFor(() => falls.before.acts.length && falls.createBefore.acts.length && writes(rosa, C.after) && writes(rosa, C.button) && [...rosa.pages.values()].some(p => p.name === "Созданная_до_сбоя"), 20000, "every change is in its place");
  rosa.delay = 2500;
  falls.during = order(change(C.during, "x") + " #hang");
  await deliver(falls.during);
  await waitFor(() => writes(rosa, C.during) === 1, 15000, "a change is going");
  await sleep(200);
  executor.kill("SIGKILL"); await gone(executor);
  rosa.delay = 0;
  await start();
  for (const r of Object.values(falls)) Object.assign(r, {redelivered: true, holdAct: 0, holdActed: 0, message: "Продолжи #promptdump=p.txt"});
  await Promise.all(Object.values(falls).map(r => deliver(r)));
  await Promise.all(Object.values(falls).map(ended));
  const count = name => [...rosa.pages.values()].filter(p => p.name === name).length;
  ok(falls.before.acts[0].state === "missed" && !writes(rosa, C.before) && /не выполнено; сделай, если это ещё нужно/.test(prompt(falls.before)), "fell before the change: the site is read, the engine is told it was not made");
  ok(falls.during.acts[0].state === "done" && writes(rosa, C.during) === 1 && /выполнено, не повторяй/.test(prompt(falls.during)), "fell while the site was making it: found made, not repeated");
  ok(falls.after.acts[0].state === "done" && writes(rosa, C.after) === 1 && falls.after.acts[0].reported.result.description_full === print("x"), "fell before the result was told: found made");
  ok(falls.create.acts[0].state === "done" && count("Созданная_до_сбоя") === 1 && falls.create.acts[0].reported.object > 0 && falls.createBefore.acts[0].state === "missed" && count("Не_созданная") === 0 && /прежде чем создавать, поищи/.test(prompt(falls.createBefore)), "a creation: found by its name, or the engine is told to look for it before making it");
  ok(falls.button.status === "succeeded" && writes(rosa, C.button) === 1 && falls.button.state.outcome.site === true && /Сотрудник подтвердил действие/.test(prompt(falls.button)), "a confirmed change: once, the work goes on");
  ok(Object.values(falls).every(r => r.acts.length === 1), "not one of them was given out a second time");

  // --- a graceful restart ---
  const D = page(rosa, "перезапуск");
  rosa.delay = 1800;
  const drained = order(change(D, "x") + " #hang");
  await deliver(drained);
  await waitFor(() => writes(rosa, D) === 1, 15000, "a change before a restart");
  await fetch(EXEC + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": BRIDGE}});
  await gone(executor);
  rosa.delay = 0;
  ok(drained.released && drained.openAtRelease === 0 && drained.acts[0].state === "done", "a graceful restart waits for the change and its result");
  await start();
  drained.message = "Продолжи #promptdump=p.txt";
  await deliver(drained);
  await ended(drained);
  ok(writes(rosa, D) === 1 && /## Уже сделано на сайте этим поручением, не повторяй/.test(prompt(drained)), "the run goes on and knows what it has done");

  // --- keys are nowhere ---
  const bodies = [...runs.values()].flatMap(r => r.bodies).join("\n");
  ok(![...secrets].some(s => bodies.includes(s)), "no key in anything the service gets");
  ok(journal.length > 50 && ![...secrets].some(s => journal.some(l => l.includes(s))) && journal.some(l => /"approval":"auto"/.test(l)), "no key in the journal");
  const files = [];
  const walk = path => { for (const e of readdirSync(path, {withFileTypes: true})) { const p = join(path, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } };
  walk(ROOT);
  ok(files.length > 50 && !files.some(f => { const c = readFileSync(f).toString("latin1"); return [...secrets].some(s => c.includes(s)); }), "no key on the disk, the kept former states included (" + files.length + " files)");
  const automatic = [...runs.values()].filter(r => r.auto).flatMap(r => r.bodies).join("\n");
  ok(!automatic.includes(MARK), "the mark of the CRM comes back from no run of this mode");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks (" + MODE + ") — changes of a site inside a run: former states, decisions, lost answers, crashes, a stop, a session of its own without the CRM.");
} catch (error) {
  console.log(error.stack || error.message);
  console.log("--- journal (last 20) ---\n" + journal.slice(-20).join("\n") + "\n--- last runs ---\n" + [...runs.values()].slice(-8).map(r => r.id + " " + r.status + " " + JSON.stringify(r.acts.map(a => [a.tool, a.state])) + " " + JSON.stringify(r.finish?.text ?? null).slice(0, 900)).join("\n"));
  executor?.kill("SIGKILL");
  process.exitCode = 1;
} finally {
  sites.close();
  service.closeAllConnections?.();
  service.close();
  await sleep(200);
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
