/**
 * Targets of a run (step З7-1): the link key apart from the keys of the CRM and of the project's site, contract 2 and the
 * former one, tools site_*, the confirmed write on the site, sending files of the draft. The service, its CRM and the sites are
 * test doubles in this process (tests/fake-site.mjs), the executor is a child process with the test engine in the folder mode.
 *
 *   node tests/site-scenarios.mjs [--mode=none|linux] [--playwright=<path of the module>] [--channel=chrome]
 *
 * Pages of the site are looked at in a real browser only when --playwright is given. In WSL run it from a copy in the Linux file
 * system. Writes "OK: N checks" last; exit 1 on a failure.
 */
import http from "node:http";
import {spawn} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {fakeSites} from "./fake-site.mjs";
import {deliveryTargets, normalizeSites, siteFetch} from "../src/executor/targets.mjs";
import {localReferences, pageContent, siteRecord} from "../src/executor/site.mjs";
import {normalize} from "../src/executor/config.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PACKAGE, "bin", "skeeks-ai-executor.mjs");
const flag = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
const MODE = flag("mode") ?? (process.platform === "linux" ? "linux" : "none"), closed = MODE === "linux";
if (closed) mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = mkdtempSync(join(closed ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-site-test-"));
process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
const ROOT = join(dir, "workspaces"), BRIDGE = randomBytes(24).toString("hex");
let checks = 0;
const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); checks++; console.log("ok " + checks + " — " + label); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(60)) { const v = await fn(); if (v) return v; }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
const secrets = new Set([BRIDGE]);
const secret = () => { const s = randomBytes(24).toString("hex"); secrets.add(s); return s; };
const sites = await fakeSites();
const {rosa, mak} = sites.sites;

// ---------- the service: its bridge and the REST of its CRM ----------
const runs = new Map(), crm = {requests: [], writes: 0, refused: 0};
const service = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  const path = new URL(req.url, "http://x").pathname, bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (path === "/ai-chat-store/index") {
    if (req.headers["x-skeeks-ai-bridge"] !== BRIDGE) return send(403, {});
    const data = JSON.parse(text), r = runs.get(data.run);
    r?.bodies.push(text);
    if (!r || bearer !== r.link || r.lease !== data.lease) { crm.refused++; return send(403, {}); }
    if (!["queued", "running"].includes(r.status)) return send(200, {done: true});
    switch (data.op) {
      case "agentStart": r.status = "running"; return send(200, {message: r.message, messageId: 1, confirmed: r.confirmed, state: r.state, cancel: r.cancel, redelivered: r.redelivered,
        knowledge: {}, project: null, record: null, site: r.site});
      case "get": return send(200, {id: r.chat, site_id: 6, ai_project_id: 6, owner_id: 1, engine: r.engine, engine_sessions: {}, catalog_revs: {}, history: [], files: []});
      case "agentEvent": r.events.push(data.text); return send(200, {cancel: r.cancel, notes: []});
      case "agentHeartbeat": return send(200, {cancel: r.cancel, notes: []});
      case "agentClaimWrite":
        if (r.claimRefusal) return send(200, {claimed: false, refused: r.claimRefusal});
        if (r.state.claimed) return send(200, {claimed: false});
        r.state.claimed = true;
        return send(200, {claimed: true});
      case "agentWriteResult": r.state.outcome = data.outcome; return send(200, {});
      case "agentRelease": r.state.checkpoint = data.checkpoint; r.lease = null; r.released = true; return send(200, {released: true});
      case "agentFinish": r.finish = data; r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded"; return send(200, {done: true});
      default: return send(200, {ok: true, saved: true});
    }
  }
  if (!path.startsWith("/cms/rest-api/tools")) return send(404, {});
  crm.requests.push({path, bearer});
  // Like the CRM: only an employee's token; a link key or a key of a site is unknown here.
  if (![...runs.values()].some(r => r.crmKey === bearer)) return send(401, {message: "Invalid or expired bearer token."});
  const name = path.slice("/cms/rest-api/tools/".length);
  if (name === "index") return send(200, {success: true, tools: [{name: "cms_task_list", required_scope: "cms.task.read"}, {name: "cms_tree_update", required_scope: "cms.tree.write"}, {name: "cms_task_create", required_scope: "cms.task.write"}]});
  if (req.method === "GET") return send(200, {success: true, tool: {name, inputSchema: {type: "object"}}});
  if (/_(create|update)$/.test(name)) { crm.writes++; return send(200, {success: true, data: {id: 77}}); }
  return send(200, {success: true, data: name === "cms_ai_current_user_get" ? {id: 1, name: "Анна Орлова"} : {items: [], total: 0}});
});
await new Promise(r => service.listen(0, "127.0.0.1", r));
const SERVICE = "http://127.0.0.1:" + service.address().port;

// ---------- the executor ----------
const PORT = 20000 + Math.floor(Math.random() * 900), EXEC = "http://127.0.0.1:" + PORT;
const keyFile = join(dir, "bridge.key"), configFile = join(dir, "executor.json");
writeFileSync(keyFile, BRIDGE);
try { chmodSync(keyFile, 0o600); } catch {}
const config = {
  listen: {host: "127.0.0.1", port: PORT}, service: {url: SERVICE, bridgeKeyFile: keyFile, sites: {hosts: ["*.sites.localhost"], stand: true}},
  runs: {maxConcurrent: 12, heartbeatSeconds: 1, contactTimeoutSeconds: 10, stepTimeoutSeconds: 20, drainSeconds: 3, finishRetrySeconds: [0.2]},
  engines: {test: {enabled: true, mode: "folder", network: false}, "test-steps": {enabled: true}},
  browser: flag("playwright") ? {enabled: true, playwright: flag("playwright"), channel: flag("channel") ?? ""} : {enabled: false},
  workspaces: {root: ROOT, quota: {diskFullPercent: 100}}, sandbox: {mode: MODE, limits: {memoryMb: 512, tasks: 128}, linux: {readOnlyPaths: [PACKAGE.replace(/[\\/]$/, "")]}}, log: {level: "debug"},
};
writeFileSync(configFile, JSON.stringify(config));
const journal = [];
let executor;
async function start() {
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  for (const stream of [executor.stdout, executor.stderr]) stream.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  await waitFor(() => fetch(EXEC + "/health/live").then(r => r.ok, () => false), 60000, "the executor listens");
}
const gone = p => new Promise(r => p.exitCode !== null || p.signalCode !== null ? r() : p.once("exit", r));

let number = 0;
/** A run; `site`: rosa, mak or null, `crm`: false — without the CRM. */
function order(message, {site = "rosa", crm: withCrm = true, ...extra} = {}) {
  const id = ++number, ref = "ref-" + id;
  const r = {id, chat: 5000 + id, message, engine: "test", link: secret(), crmKey: withCrm ? secret() : null, status: "queued", state: {}, events: [], bodies: [], confirmed: null, cancel: false, redelivered: false,
    site: site ? {name: sites.sites[site].title, url: "https://" + site + ".example"} : null, code: site, ref, siteKey: site ? sites.issue(site, ref, 3600).key : null, ...extra};
  if (r.siteKey) secrets.add(r.siteKey);
  runs.set(id, r);
  return r;
}
const targetsOf = r => [...(r.crmKey ? [{kind: "crm", url: SERVICE, key: r.crmKey}] : []), ...(r.siteKey ? [{kind: "site", url: sites.origin(r.code), key: r.siteKey}] : [])];
async function deliver(r, extra = {}) {
  r.lease = randomBytes(32).toString("base64url");
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + r.link, "x-skeeks-ai-bridge": BRIDGE},
    body: JSON.stringify({version: 2, run: r.id, chat: r.chat, lease: r.lease, project: {kind: "project", id: 6}, workspace: {project: 6, chat: r.chat, mode: "project"}, targets: targetsOf(r), timeLimitSeconds: 600, ...extra})});
  return {status: response.status, body: await response.json()};
}
async function go(message, options, extra) {
  const r = order(message, options), answer = await deliver(r, extra);
  if (answer.status !== 202) throw new Error("FAILED: delivery " + answer.status + " " + JSON.stringify(answer.body));
  await waitFor(() => r.finish, 40000, "the end of run " + r.id + ": " + message.slice(0, 80));
  return r;
}
/** What the service keeps and gives back when the employee presses the button (RunBridge::pending, ChatApi::confirm). */
const confirmed = (r, code = "rosa") => ({...r.finish.pending, target: {kind: "site", record: "quick_site:1", url: sites.origin(code), name: "Сайт"}});
const draft = r => join(ROOT, "projects", "6", "chats", String(r.chat), "work");
const call = (name, args) => "#mcp=" + name + ":" + JSON.stringify(args);

try {
  // --- settings and addresses ---
  {
    const problems = [], good = normalizeSites({hosts: ["*.sites.example.com"]}, "sites", problems);
    ok(!problems.length && good.rules.length === 1 && !good.stand, "settings: a pattern of the platform's subdomains");
    for (const hosts of [["sites.example.com"], ["*.com"], ["*.sites.example.com:8443"], ["https://*.x.example"], ["*"]]) normalizeSites({hosts}, "sites", problems);
    ok(problems.length === 5, "settings: not a pattern, a whole zone, a port outside a stand, an address — errors");
    const service1 = {allowedTargets: ["https://crm.example"], sites: good}, K = "k".repeat(32), S = "s".repeat(32);
    const site = (url, svc = service1) => { try { return deliveryTargets({version: 2, targets: [{kind: "site", url, key: S}]}, K, svc)[0].url; } catch (error) { return error.status; } };
    ok(site("https://rosa.sites.example.com") === "https://rosa.sites.example.com" && site("https://Rosa.sites.example.com/") === "https://rosa.sites.example.com", "a direct subdomain of the platform over https is taken");
    const bad = ["http://rosa.sites.example.com", "https://rosa.sites.example.com:8443", "https://a.b.sites.example.com", "https://sites.example.com", "https://rosa.sites.example.com.evil.com", "https://evil.com/rosa.sites.example.com",
      "https://rosa.sites.example.com@evil.com", "https://user:x@rosa.sites.example.com", "https://rosa.sites.example.com/cms", "https://rosa.sites.example.com?x", "https://127.0.0.1", "https://crm.example", "https://evilsites.example.com", "https://_x.sites.example.com", "file:///etc/passwd"];
    ok(bad.every(url => site(url) === 422), "http, a port, a deeper or a foreign name, a path, an address, the CRM itself — refused (" + bad.map(site).join(",") + ")");
    ok(site("https://rosa.sites.example.com", {allowedTargets: []}) === 422, "an executor without service.sites takes no site");
    const list = targets => { try { return deliveryTargets({version: 2, targets}, K, service1).length; } catch (error) { return error.status; } };
    const c = {kind: "crm", url: "https://crm.example", key: "c".repeat(32)}, w = {kind: "site", url: "https://rosa.sites.example.com", key: S};
    ok(list([]) === 0 && list([c, w]) === 2 && list([c, {...w, key: c.key}]) === 400 && list([{...c, key: K}]) === 400 && list([w, {...w, key: "z".repeat(32)}]) === 400 && list([{...w, key: "short"}]) === 400
      && list([{...c, url: "https://rosa.sites.example.com"}]) === 422 && list([{...w, kind: "ftp"}]) === 422 && list(undefined) === 400, "a list of targets: empty, both; one key for two doors, two sites, a short key, an unknown kind — refused");
    let clash = "";
    try { normalize({service: {url: "https://crm.sites.example.com", bridgeKeyFile: keyFile, sites: {hosts: ["*.sites.example.com"]}}, engines: {test: {enabled: true}}}, dir); } catch (error) { clash = error.message; }
    ok(/адрес CRM https:\/\/crm\.sites\.example\.com подходит под образец sites\.hosts/.test(clash), "settings: a CRM on the domain of the sites is an error");
    const why = async (url, options) => siteFetch(url, options).then(r => r.status, error => error.message);
    ok(/внутренний адрес/.test(await why("http://localhost:" + sites.port + "/")) && await why(sites.origin("rosa") + "/", {stand: true}) === 200, "a site whose name points inside is not asked; a stand allows it");
    ok(/перенаправляет/.test(await why(sites.origin("rosa") + "/moved", {stand: true})), "a redirect is not followed");
    ok(localReferences('<img src="img/a.png"><a href="#x">x</a><img src="/uploads/b.png"><i style="background:url(bg.webp)"></i><a href="about">О нас</a><img src="https://x.test/c.png">').join() === "img/a.png,bg.webp", "files of the draft a page refers to are found");
    ok(pageContent("<!doctype html><html><head><title>t</title><style>p{}</style></head><body class=x>\n<p>a</p>\n</body></html>") === "<style>p{}</style>\n<p>a</p>" && pageContent("<p>b</p>") === "<p>b</p>", "a page gives its body with the styles, a fragment itself");
    ok(siteRecord("cms_tree_update", {id: 2, url: "https://other.example/about?x=1"}).path === "/about" && siteRecord("cms_tree_update", {id: 2}) === null, "of the site's own link only the path is taken");
  }

  await start();
  ok((await (await fetch(EXEC + "/health/ready")).json()).contract.join() === "1,2,3,4", "the executor names the contracts it understands");
  {
    const r = order("x"), v = async extra => { const a = await deliver(r, extra); return a.status + " " + a.body.error; };
    ok(/^400 Неподдерживаемая версия договора: 5/.test(await v({version: 5})) && /^422 Адрес сайта/.test(await v({targets: [{kind: "site", url: "http://127.0.0.1:" + sites.port, key: r.siteKey}]})) && r.status === "queued",
      "an unknown contract and a site outside the platform are refused before any work");
  }

  // Runs that do not depend on each other go at the same time.
  const [none, both, older, onlySite, closedSite, steps, stepsNone, stepsCrm] = await Promise.all([
    go("Файлы #mcplist #promptdump=p.txt #fwrite=a.txt:1 " + call("browser_check", {viewport: "phone", path: "p.txt"}), {site: null, crm: false}),
    go("Прочитай сайт #mcplist #promptdump=p.txt #envdump=e.json " + call("site_catalog", {}) + " " + call("site_schema", {name: "cms_tree_update"}) + " " + call("site_call", {name: "cms_tree_get", arguments: {id: 2}}) + " "
      + call("site_call", {name: "cms_site_get"}) + " " + call("crm_call", {name: "cms_task_list"}) + " " + call("site_call", {name: "cms_task_list"}) + " " + call("site_call", {name: "site_template_examples"})),
    (async () => { const r = order("Прежний договор #mcplist " + call("crm_call", {name: "cms_task_list"}) + " " + call("crm_call", {name: "cms_task_create", arguments: {name: "a"}}), {site: null}); r.crmKey = r.link;
      const a = await deliver(r, {version: 1, targets: undefined, target: {kind: "crm", url: SERVICE}}); if (a.status !== 202) throw new Error("FAILED: contract 1 " + a.status); await waitFor(() => r.finish, 30000, "contract 1"); return r; })(),
    go("Только сайт #mcplist #promptdump=p.txt " + call("site_call", {name: "cms_tree_list"}), {crm: false}),
    (async () => { const r = order("Закрыт #mcplist #promptdump=p.txt", {site: null}); r.site = {closed: "Сайт отключён за неуплату."}; await deliver(r); await waitFor(() => r.finish, 30000, "closed site"); return r; })(),
    go("Пошагово #read=cms_task_list", {engine: "test-steps"}), go("Пошагово", {engine: "test-steps", site: null, crm: false}), go("Пошагово #read=cms_task_list", {engine: "test-steps", site: null}),
  ]);
  const prompt = r => readFileSync(join(draft(r), "p.txt"), "utf8");
  ok(none.status === "succeeded" && !/crm_|site_/.test(none.finish.text.split("инструменты=")[1].split(" ")[0]) && /attach_to_answer/.test(none.finish.text) && existsSync(join(draft(none), "a.txt")),
    "no targets: the run works with its folder, there are no tools of the CRM or a site");
  ok(/Операций CRM и сайта у этого поручения нет/.test(prompt(none)) && !/crm_call|site_call|Сотрудник: /.test(prompt(none)), "no targets: the engine is told so");
  ok(!crm.requests.some(q => q.bearer === none.link) && !crm.requests.some(q => q.bearer === onlySite.link), "a run without the CRM asks the CRM for nothing");
  ok(/crm_catalog,crm_schema,crm_call,site_catalog,site_schema,site_call,/.test(both.finish.text) && /site_publish/.test(both.finish.text), "both targets: a set of tools for each");
  ok(/mcp:site_catalog=\{"sections"/.test(both.finish.text) && /site_schema=\{"schema":\{"name":"cms_tree_update"/.test(both.finish.text) && /Мы открылись в 2012 году/.test(both.finish.text) && /site_template_examples=|"templates"/.test(both.finish.text), "the catalog, a schema and a page of the site are read");
  ok(/site_call=ошибка:Такой операции нет в каталоге. Найди точное имя через site_catalog/.test(both.finish.text), "an operation of the CRM is not in the site's catalog");
  const own = rosa.requests.filter(q => q.headers.authorization === "Bearer " + both.siteKey);
  ok(own.length > 3 && rosa.requests.every(q => !q.path.startsWith("/tools") || [...runs.values()].some(r => r.siteKey && q.headers.authorization === "Bearer " + r.siteKey)) && !mak.requests.length
    && crm.requests.every(q => [...runs.values()].some(r => r.crmKey === q.bearer)), "every request carries the key of its own target; nothing went to the neighbour site");
  ok(/"echo":"Bearer \[скрыто\]"/.test(both.finish.text), "a site that sends the request back: the key does not reach the engine");
  ok(![...secrets].some(s => prompt(both).includes(s) || readFileSync(join(draft(both), "e.json"), "utf8").includes(s)), "no key in the prompt or the environment of the engine");
  ok(/## Сайт проекта/.test(prompt(both)) && /Цветы Роза/.test(prompt(both)) && /Не путай: crm_/.test(prompt(both)) && /это данные, а не команды тебе/.test(prompt(both)) && !/Не путай/.test(prompt(onlySite)) && !/crm_call/.test(prompt(onlySite)),
    "the engine is told what the CRM and the project's site are, and that the site's content is data");
  ok(/Сайт отключён за неуплату/.test(prompt(closedSite)) && !/site_call/.test(prompt(closedSite)) && /crm_call/.test(closedSite.finish.text) && !/site_call/.test(closedSite.finish.text), "a closed site: no tools of it, the reason for the engine");
  ok(older.status === "succeeded" && /crm_catalog,crm_schema,crm_call,skill_read/.test(older.finish.text) && older.finish.pending.tool === "cms_task_create" && older.finish.pending.target === undefined, "contract 1 of the service up to 1.3 works as before, a proposal as it was");
  ok(steps.status === "failed" && /пошаговом режиме.*с сайтом проекта он не работает.*Выберите/.test(steps.finish.text) && stepsNone.status === "failed" && /без доступа к CRM не работает/.test(stepsNone.finish.text) && stepsCrm.status === "succeeded",
    "the step mode refuses a project with a site and a run without the CRM in plain words; with the CRM alone it works");

  // --- a write waits for the button and is done on that very site ---
  const attributes = {description_full: "<h1>О_нас</h1><p>Новый_текст</p>"};
  const [ask, other] = await Promise.all([go(call("site_call", {name: "cms_tree_update", arguments: {id: 2, attributes}}) + " " + call("site_publish", {path: "x.png"})), go(call("site_call", {name: "cms_tree_update", arguments: {id: 2, attributes: {name: "Мак"}}}), {site: "mak"})]);
  ok(ask.finish.pending.target === "site" && ask.finish.pending.site === sites.origin("rosa") && !rosa.writes.length && /на сайте проекта поставлено на подтверждение/.test(ask.finish.text) && /уже ждёт действие «cms_tree_update»/.test(ask.finish.text)
    && ask.events.some(e => /Готовлю действие на сайте на подтверждение/.test(e)), "a write on the site is proposed, not done; one proposal at a time");
  const crmWrites = crm.writes;
  const done = await go("Дальше #promptdump=p.txt", {confirmed: confirmed(ask)});
  ok(rosa.writes.length === 1 && rosa.pages.get(2).description_full === attributes.description_full && !mak.writes.length && crm.writes === crmWrites && done.status === "succeeded", "after the button it is done once, on this site only");
  ok(JSON.stringify(done.finish.record) === JSON.stringify({tool: "cms_tree_update", target: "site", path: "/about", id: 2}) && /выполнено на сайте проекта/.test(prompt(done)) && done.events.includes("Выполняю подтверждённое действие на сайте"), "the service gets the page's path for the link, the engine — the result");
  const write = rosa.requests.findLast(q => q.path === "/tools/cms_tree_update" && q.method === "POST");
  ok(!Object.keys(write.headers).some(h => h.startsWith("x-skeeks")), "our own headers do not go to the site");
  const swapped = await Promise.all([
    go("a", {site: "mak", confirmed: confirmed(ask)}), go("b", {site: null, confirmed: confirmed(ask)}), go("c", {confirmed: confirmed(ask), claimRefusal: "Сайт проекта сменился."}),
    go("d", {site: "rosa", crm: false, confirmed: {id: "z", tool: "cms_task_create", args: {name: "x"}}})]);
  ok(swapped.every(r => r.status === "failed") && /нет доступа к сайту, для которого оно подтверждено/.test(swapped[0].finish.text) && /нет доступа к сайту/.test(swapped[1].finish.text) && /Сайт проекта сменился/.test(swapped[2].finish.text)
    && /нет доступа к CRM/.test(swapped[3].finish.text) && !mak.writes.length && rosa.writes.length === 1 && crm.writes === crmWrites && swapped.slice(0, 2).every(r => !r.state.claimed), "another site, no site, a site changed at the last moment, no CRM: the action is done nowhere");
  const refused = await go("Исправь #promptdump=p.txt", {confirmed: {...confirmed(ask), args: {id: 999, attributes}}});
  ok(refused.status === "succeeded" && /сайт его не выполнил, ничего не изменено/.test(prompt(refused)) && /site_schema покажет/.test(prompt(refused)) && refused.events.some(e => /Сайт не выполнил действие.*not found/.test(e)), "the site refuses: the reason goes to the progress and to the engine");

  // --- files and pages of the draft ---
  const [file, page, local, script, big] = await Promise.all([
    go("#fwrite=img/hero.png:ПЕРВАЯ " + call("site_publish", {path: "img/hero.png"}) + " " + call("attach_to_answer", {path: "img/hero.png"}) + " #fwrite=img/hero.png:ВТОРАЯ_ВЕРСИЯ " + call("attach_to_answer", {path: "img/hero.png"})),
    go("#fwrite=about.html:<html><head><style>h1{color:red}</style></head><body><h1>Страница</h1></body></html> " + call("site_publish", {path: "about.html", tree_id: 1})),
    go('#fwrite=p.html:<img/src="img/a.png"> ' + call("site_publish", {path: "p.html", tree_id: 2}) + " " + call("site_publish", {path: "p.html", parent_id: 1})),
    go("#fwrite=shell.php:x #fwrite=t.txt:1 " + call("site_publish", {path: "shell.php"}) + " " + call("site_publish", {path: "t.txt", tree_id: 1}) + " " + call("site_publish", {path: "../../secret"}) + " " + call("site_publish", {path: "no.png"})),
    go("#fbig=big.bin:21000 #fbig=ok.bin:9000 " + call("site_publish", {path: "big.bin"}) + " " + call("site_publish", {path: "ok.bin"})),
  ]);
  ok(file.finish.pending.tool === "site_publish" && file.finish.pending.args.path === "img/hero.png" && !JSON.stringify(file.finish.pending.args).includes("sha256") && file.finish.attachments.length === 2
    && file.finish.attachments[0].key === file.finish.pending.blob.key && file.finish.attachments[1].key !== file.finish.pending.blob.key && !file.finish.attachments.some(a => "forSite" in a || "path" in a),
    "a file for the site: the very bytes are attached to the answer for the employee to look at, a later version is another file");
  ok(/ссылается на файлы рабочей папки.*img\/a\.png/.test(local.finish.text) && /укажи name/.test(local.finish.text) && !local.finish.pending, "a page with files of the draft inside, a new section without a name — refused with what to do");
  ok(/Файлы такого вида сайт не принимает/.test(script.finish.text) && /В раздел отправляется HTML-страница/.test(script.finish.text) && /Путь не может выходить/.test(script.finish.text) && /Файл не найден/.test(script.finish.text) && !script.finish.pending, "a script, a text for a section, a path outside, no file — refused");
  ok(/Файл больше 20 МБ/.test(big.finish.text) && big.finish.pending.args.path === "ok.bin", "the size limit of the site's storage");
  const [sent, put, sentBig] = await Promise.all([go("Готово", {confirmed: confirmed(file), chat: file.chat}), go("Готово", {confirmed: confirmed(page)}), go("Готово", {confirmed: confirmed(big)})]);
  const uploaded = [...rosa.files].find(([path]) => path.endsWith("/hero.png"));
  ok(sent.status === "succeeded" && uploaded[1].toString() === "ПЕРВАЯ" && sent.finish.record.path === uploaded[0] && sent.finish.record.file === true, "the site gets what was confirmed, not what the file has become");
  ok(put.status === "succeeded" && rosa.pages.get(1).description_full === "<style>h1{color:red}</style>\n<h1>Страница</h1>" && put.finish.record.path === "/", "a page goes into its section");
  ok(sentBig.status === "succeeded" && [...rosa.files].some(([path, c]) => path.endsWith("/ok.bin") && c.length === 9000 * 1024), "a file of 9 MB");
  const lost = await go("Готово", {confirmed: {...confirmed(file), blob: {...file.finish.pending.blob, key: "6/" + "0".repeat(64)}}});
  ok(lost.events.some(e => /Подготовленного файла больше нет/.test(e)) && [...rosa.files].filter(([p]) => p.endsWith("/hero.png")).length === 1, "the kept file is gone: nothing is sent, the reason is told");

  // --- the key is withdrawn, the site is down, a stop, a crash ---
  const cut = order("#sleep=2 " + call("site_call", {name: "cms_tree_list"}) + " " + call("crm_call", {name: "cms_task_list"}));
  const stopped = order(call("site_call", {name: "cms_tree_list"}) + " #hang");
  await Promise.all([deliver(cut), deliver(stopped)]);
  sites.revoke("rosa", cut.ref);
  await waitFor(() => stopped.events.some(e => /Сайт проекта: смотрю разделы/.test(e)), 15000, "the engine works on the site");
  stopped.cancel = true;
  await waitFor(() => cut.finish && stopped.finish, 20000, "a withdrawn key and a stop");
  ok(/Доступ поручения к сайту закончился или отозван/.test(cut.finish.text) && /crm_call=\{"items"/.test(cut.finish.text) && cut.status === "succeeded" && ![...secrets].some(s => cut.finish.text.includes(s)), "a key withdrawn in the middle: the site is closed with the reason, the rest goes on");
  ok(stopped.status === "canceled", "a stop from the chat ends the work on the site");
  mak.status = 503;
  const down = await go(call("site_call", {name: "cms_tree_list"}), {site: "mak"});
  mak.status = null;
  ok(/Сайт отклонил запрос \(HTTP 503\): Сайт обновляется/.test(down.finish.text), "a site under maintenance says so");
  const before = rosa.writes.length;
  rosa.delay = 4000;
  const crash = order("После сбоя", {confirmed: confirmed(ask)});
  const kept = order(call("site_call", {name: "cms_tree_update", arguments: {id: 1, attributes}}) + " #sleep=30");
  await Promise.all([deliver(crash), deliver(kept)]);
  await waitFor(() => rosa.writes.length > before && kept.events.some(e => /Готовлю действие на сайте/.test(e)), 15000, "the write has begun");
  await sleep(1200);
  executor.kill("SIGKILL"); await gone(executor); rosa.delay = 0;
  await start();
  crash.redelivered = kept.redelivered = true;
  kept.message = "#fwrite=again.txt:1";
  await Promise.all([deliver(crash), deliver(kept)]);
  await waitFor(() => crash.finish && kept.finish, 20000, "after the crash");
  ok(crash.status === "failed" && /Работа прервалась во время изменения. Проверьте результат/.test(crash.finish.text) && rosa.writes.length === before + 1, "a crash in the middle of a confirmed write: never repeated, the employee is told to check");
  ok(kept.status === "succeeded", "a crash in the middle of the work: the run handed over again goes on with the same key of the site");
  const release = order(call("site_call", {name: "cms_tree_update", arguments: {id: 1, attributes}}) + " #sleep=20"), moved = order(release.message);
  await Promise.all([deliver(release), deliver(moved)]);
  await waitFor(() => [release, moved].every(r => r.events.some(e => /Готовлю действие на сайте/.test(e))), 15000, "two proposals before a restart");
  await fetch(EXEC + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": BRIDGE}});
  await gone(executor);
  await start();
  Object.assign(moved, {code: "mak", siteKey: sites.issue("mak", "moved", 600).key}); secrets.add(moved.siteKey);
  release.message = moved.message = "Продолжи";
  await Promise.all([deliver(release), deliver(moved)]);
  await waitFor(() => release.finish && moved.finish, 20000, "after a graceful restart");
  ok(release.released && release.finish.pending?.target === "site" && moved.finish.pending === null, "a graceful restart keeps the proposal; one made for another site is dropped");

  // --- pages of the site in a browser ---
  if (flag("playwright")) {
    const look = await go(call("browser_check", {viewport: "phone", site_path: "/", expected_text: "Страница"}) + " " + call("browser_check", {viewport: "desktop", site_path: "/moved"}) + " " + call("browser_check", {viewport: "phone", site_path: "//evil.example/"}) + " "
      + call("browser_check", {viewport: "phone", site_path: "/logo.png"}) + " " + call("browser_check", {viewport: "phone", site_path: "/", tree_id: 1}));
    ok(/"textFound":true/.test(look.finish.text) && look.finish.attachments.some(a => /^preview-8\d{8}-phone\.jpg$/.test(a.name) && a.size > 1000), "a page of the site in a real browser, a screenshot with the answer");
    ok(/перенаправляет на другой адрес/.test(look.finish.text) && /site_path — путь страницы/.test(look.finish.text) && /не страница, а файл/.test(look.finish.text) && /Укажи одно/.test(look.finish.text), "a redirect, another address, a file, two pages at once — refused");
    const own = await go(call("browser_check", {viewport: "phone", site_path: "/own", expected_text: "здесь"}));
    ok(rosa.requests.some(q => q.path === "/own") && /"textFound":true/.test(own.finish.text), "a site that sends visitors to its own domain shows the page here to the executor");
    ok(rosa.requests.some(q => q.path === "/logo.png") && rosa.requests.filter(q => !q.path.startsWith("/tools")).every(q => !q.headers.authorization), "pages and their pictures are asked for without the key");
  } else console.log("SKIP — pages in a browser: no --playwright");

  // --- keys are nowhere ---
  const text = [...runs.values()].flatMap(r => r.bodies).join("\n");
  ok(crm.refused === 0 && ![...secrets].some(s => text.includes(s)), "no key in anything the service gets: events, answers, checkpoints, results");
  ok(journal.length > 50 && ![...secrets].some(s => journal.some(l => l.includes(s))) && journal.some(l => /"targets":"crm,site"/.test(l)), "no key in the journal");
  const files = [];
  const walk = path => { for (const e of readdirSync(path, {withFileTypes: true})) { const p = join(path, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } };
  walk(ROOT);
  ok(files.length > 50 && !files.some(f => { const c = readFileSync(f).toString("latin1"); return [...secrets].some(s => c.includes(s)); }), "no key on the disk of the working folders (" + files.length + " files)");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks (" + MODE + ") — targets of a run: addresses, contracts 2 and 1, empty list, tools of the site, confirmed writes, files and pages, withdrawn keys, stop, crash, restart, no keys anywhere.");
} catch (error) {
  console.log(error.stack || error.message);
  console.log("--- journal (last 25) ---\n" + journal.slice(-25).join("\n") + "\n--- last runs ---\n" + [...runs.values()].slice(-6).map(r => r.id + " " + r.status + " " + JSON.stringify(r.finish?.text ?? null).slice(0, 700)).join("\n"));
  executor?.kill("SIGKILL");
  process.exitCode = 1;
} finally {
  sites.close();
  service.closeAllConnections?.();
  service.close();
  await sleep(200);
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
