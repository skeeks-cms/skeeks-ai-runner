/**
 * Scenarios of one executor working for several services SkeekS AI (README «Несколько сервисов»): the main CRM and a
 * stand whose database is a copy of it, so the numbers of projects, chats and runs are the same at both. Two fake
 * services (bridge + REST) in this process, each with its own bridge key and token; the executor as a child process
 * with the test engine and working folders.
 *
 *   node tests/services-scenarios.mjs        (writes "OK: N checks" last; exit 1 on a failure)
 *
 * What is checked: the settings (the old single service, a list, a key, a key file or a target shared by two services),
 * the folders of the old single service staying where they were, a request told apart by its key, the same run, chat
 * and project numbers at two services running side by side without fencing each other, every bridge call going back to
 * its own service with its own key, folders, store, trash and run status of one service invisible to the other, the
 * service's share of the runs, health and check without keys. Nothing leaves this machine.
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash, randomBytes} from "node:crypto";

const BIN = fileURLToPath(new URL("../bin/skeeks-ai-executor.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-services-test-"));
const ROOT = join(dir, "workspaces");
let checks = 0;
const ok = (condition, label) => {
  if (!condition) throw new Error("FAILED: " + label);
  checks++;
  console.log("ok " + checks + " — " + label);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const v = await fn(); if (v) return v; await sleep(100); }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
const lease = () => randomBytes(32).toString("base64url");

// ---------- two fake services: the main CRM and the stand ----------
async function fakeService(name) {
  const s = {name, key: randomBytes(24).toString("hex"), token: randomBytes(24).toString("hex"), runs: new Map(), foreign: 0, calls: []};
  s.server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
    const url = new URL(req.url, "http://fake");
    // A call with a token or key that is not this service's is a mix-up: counted, refused (check's plain HEAD carries none).
    if (req.headers.authorization !== "Bearer " + s.token) { if (req.headers.authorization) s.foreign++; return send(401, {}); }
    if (url.pathname === "/ai-chat-store/index") {
      if (req.headers["x-skeeks-ai-bridge"] !== s.key) { s.foreign++; return send(403, {}); }
      const data = JSON.parse(text);
      s.calls.push({op: data.op, run: data.run});
      const r = s.runs.get(data.run);
      if (!r || r.chat !== data.id) return send(404, {});
      if (r.lease !== data.lease) { r.fenced = (r.fenced || 0) + 1; return send(403, {}); }
      if (!["queued", "running"].includes(r.status)) return send(200, {done: true});
      switch (data.op) {
        case "agentStart":
          r.status = "running";
          return send(200, {message: r.message, messageId: 1, confirmed: null, state: {}, cancel: false, model: null, effort: null, redelivered: false,
            knowledge: {globalRules: "", skills: [], projectRules: "", projectSkills: ""}});
        case "get":
          return send(200, {id: r.chat, site_id: r.site, owner_id: 5, engine: "test", engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}],
            files: [], company_id: null, pending: null});
        case "agentEvent": case "agentHeartbeat":
          return send(200, {cancel: false, notes: []});
        case "workspaceIndex":
          r.index = data;
          return send(200, {saved: true});
        case "agentFinish":
          r.finish = data;
          r.status = data.failed ? "failed" : "succeeded";
          return send(200, {done: true});
        case "agentRelease":
          r.lease = null;
          return send(200, {released: true});
        case "bindEngine": case "catalogSeen":
          return send(200, {ok: true});
        default:
          return send(400, {});
      }
    }
    if (url.pathname === "/cms/rest-api/tools/index") return send(200, {success: true, tools: []});
    send(404, {});
  });
  await new Promise(r => s.server.listen(0, "127.0.0.1", r));
  s.url = "http://127.0.0.1:" + s.server.address().port;
  s.keyFile = join(dir, name + ".key");
  writeFileSync(s.keyFile, s.key + "\n");
  try { chmodSync(s.keyFile, 0o600); } catch {}
  return s;
}
const prod = await fakeService("prod"), stand = await fakeService("stand");

// ---------- executor process ----------
const PORT = 20000 + Math.floor(Math.random() * 1000);
const EXEC = "http://127.0.0.1:" + PORT;
const base = {
  listen: {host: "127.0.0.1", port: PORT},
  runs: {maxConcurrent: 3, heartbeatSeconds: 1, contactTimeoutSeconds: 4, maxSteps: 24, stepTimeoutSeconds: 8, drainSeconds: 3},
  engines: {test: {enabled: true}},
  browser: {enabled: false},
  workspaces: {root: ROOT, quota: {diskFullPercent: 100}, housekeeping: {intervalMinutes: 0}},
  log: {level: "debug"},
};
// The old settings (one service) and the new ones: the same main service plus the stand with one place.
const single = {...base, service: {url: prod.url, bridgeKeyFile: prod.keyFile}};
const both = {...base, service: {url: prod.url, bridgeKeyFile: prod.keyFile}, services: [{id: "stand", url: stand.url, bridgeKeyFile: stand.keyFile, maxConcurrent: 1}]};
const configFile = join(dir, "executor.json");
const journal = [];
let executor;
async function startExecutor(config) {
  writeFileSync(configFile, JSON.stringify(config));
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  executor.stdout.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  executor.stderr.setEncoding("utf8").on("data", d => journal.push("STDERR " + d));
  await waitFor(async () => { try { return (await fetch(EXEC + "/health/live")).ok; } catch { return false; } }, 8000, "executor listens");
}
const gone = p => p.exitCode !== null || p.signalCode !== null;
const exited = p => new Promise(r => gone(p) ? r() : p.once("exit", r));
async function stopExecutor() {
  executor.kill("SIGKILL");
  await exited(executor);
}
const check = (config, file = join(dir, "check-" + randomBytes(3).toString("hex") + ".json")) => {
  writeFileSync(file, JSON.stringify(config));
  return spawnSync(process.execPath, [BIN, "check", "--config", file], {encoding: "utf8", timeout: 60000});
};

/** A run of `s` with the given number: project 6, chat 1001 unless told otherwise — the same at both services. */
function record(s, id, message, {chat = 1001, site = 6} = {}) {
  const r = {id, chat, site, lease: lease(), status: "queued", message, finish: null};
  s.runs.set(id, r);
  return r;
}
async function deliver(s, r, {key = s.key, target = s.url} = {}) {
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + s.token, "x-skeeks-ai-bridge": key},
    body: JSON.stringify({version: 1, run: r.id, chat: r.chat, lease: r.lease, project: {kind: "site", id: r.site}, workspace: {project: r.site, chat: r.chat, mode: "project"},
      target: {kind: "crm", url: target}, timeLimitSeconds: 3600})});
  return {status: response.status, body: await response.json()};
}
const finished = (r, ms = 20000) => waitFor(() => r.finish, ms, "finish of run " + r.id);
async function api(s, method, path, {body, raw = false} = {}) {
  const response = await fetch(EXEC + path, {method, headers: {"x-skeeks-ai-bridge": s.key, ...(body !== undefined && !Buffer.isBuffer(body) ? {"content-type": "application/json"} : {})},
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body)});
  const data = raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => null);
  return {status: response.status, data};
}
const fileUrl = (chat, path, project = 6) => "/workspaces/" + project + (chat ? "/chats/" + chat : "") + "/files?path=" + encodeURIComponent(path);
const text = async (s, chat, path) => { const r = await api(s, "GET", fileUrl(chat, path), {raw: true}); return r.status === 200 ? r.data.toString("utf8") : r.status; };
const keysFree = value => ![prod.key, stand.key, prod.token, stand.token].some(k => value.includes(k));

try {
  // --- settings ---
  const sameKeyFile = join(dir, "same.key");
  writeFileSync(sameKeyFile, prod.key + "\n");
  try { chmodSync(sameKeyFile, 0o600); } catch {}
  const sameKey = check({...both, services: [{id: "stand", url: stand.url, bridgeKeyFile: sameKeyFile}]});
  ok(sameKey.status === 78 && /сервисы «main» и «stand»: одинаковый ключ связи/.test(sameKey.stderr) && keysFree(sameKey.stdout + sameKey.stderr),
    "settings: the same bridge key at two services is an error (78), the key is not printed");
  const sameFile = check({...both, services: [{id: "stand", url: stand.url, bridgeKeyFile: prod.keyFile}]});
  ok(sameFile.status === 78 && /один файл ключа связи/.test(sameFile.stderr), "settings: one key file for two services is an error");
  const sameTarget = check({...both, services: [{id: "stand", url: stand.url, bridgeKeyFile: stand.keyFile, allowedTargets: [prod.url]}]});
  ok(sameTarget.status === 78 && /общая цель поручений/.test(sameTarget.stderr), "settings: one target CRM allowed to two services is an error");
  const noId = check({...both, services: [{url: stand.url, bridgeKeyFile: stand.keyFile}, {id: "Стенд", url: "http://127.0.0.1:9", bridgeKeyFile: join(dir, "none.key")}]});
  ok(noId.status === 78 && /services\[0\]\.id — имя сервиса/.test(noId.stderr) && /services\[1\]\.id/.test(noId.stderr) && /services\[1\]\.bridgeKeyFile: .* не найден/.test(noId.stderr),
    "settings: another service needs a name (id) and its own key file — each problem named by its place");
  const share = check({...both, services: [{id: "stand", url: stand.url, bridgeKeyFile: stand.keyFile, maxConcurrent: 5}]});
  ok(share.status === 78 && /services\[0\]\.maxConcurrent/.test(share.stderr), "settings: a service's share cannot exceed runs.maxConcurrent");
  const listOnly = check({...base, services: [{id: "prod", url: prod.url, bridgeKeyFile: prod.keyFile}, {id: "stand", url: stand.url, bridgeKeyFile: stand.keyFile, maxConcurrent: 1}]});
  ok(listOnly.status === 0 && /Сервис «prod»: http:\/\/127\.0\.0\.1:\d+; цели .*; поручений до 3; папки .*services[\\/]prod$/m.test(listOnly.stdout)
    && /Сервис «stand»: http:\/\/127\.0\.0\.1:\d+; .*поручений до 1; папки .*services[\\/]stand$/m.test(listOnly.stdout) && keysFree(listOnly.stdout),
    "check: folders depend on the name only, not on the order — a list without «main» puts every service in services/<id>; CRM, share and folders shown, no keys");
  const named = check({...base, services: [{id: "stand", url: stand.url, bridgeKeyFile: stand.keyFile}, {id: "main", url: prod.url, bridgeKeyFile: prod.keyFile}]});
  ok(named.status === 0 && /Сервис «main»: .*папки .*workspaces$/m.test(named.stdout) && /Сервис «stand»: .*папки .*services[\\/]stand$/m.test(named.stdout),
    "check: a service named «main» has the root's folders wherever it stands in the list");
  const oldCheck = check(single);
  ok(oldCheck.status === 0 && /Адрес службы: 127\.0\.0\.1:\d+; сервис: http:\/\/127\.0\.0\.1:\d+; ключ связи: прочитан\./.test(oldCheck.stdout) && /^Сервис: (не )?отвечает/m.test(oldCheck.stdout),
    "check: the old settings of one service read and print as before");

  // --- the old single service: its folders stay where they always were ---
  await startExecutor(single);
  const old = record(prod, 1, "Боевой черновик #fwrite=site/a.txt:боевой");
  ok((await deliver(prod, old)).status === 202, "one service (old settings): the run is accepted");
  await finished(old);
  ok(old.finish && !old.finish.failed && existsSync(join(ROOT, "projects", "6", "chats", "1001", "work", "site", "a.txt")), "one service: the draft is in workspaces.root/projects as before");
  await stopExecutor();

  // --- two services: the same main service plus the stand ---
  await startExecutor(both);
  ok(await text(prod, 1001, "site/a.txt") === "боевой", "after adding a second service the main one's draft is where it was: nothing to move on the machine");
  const ready = await (await fetch(EXEC + "/health/ready")).json();
  ok(Array.isArray(ready.services) && ready.services.length === 2 && ready.services[0].id === "main" && ready.services[0].main === true && ready.services[0].maxConcurrent === 3
    && ready.services[1].id === "stand" && ready.services[1].url === stand.url && ready.services[1].maxConcurrent === 1 && keysFree(JSON.stringify(ready)),
    "health/ready: every service with its CRM and share, no keys");
  const nobody = await fetch(EXEC + "/runs/1", {headers: {"x-skeeks-ai-bridge": randomBytes(24).toString("hex")}});
  ok(nobody.status === 403, "a request with a key of no service is refused (403)");

  // The same run, chat and project numbers at both services, at the same time.
  const p2 = record(prod, 2, "Боевое #fwrite=site/b.txt:боевой #sleep=1.5");
  const s2 = record(stand, 2, "Стенд #fwrite=site/a.txt:стенд #fwrite=site/b.txt:стенд #sleep=1.5");
  const [dp, ds] = [await deliver(prod, p2), await deliver(stand, s2)];
  ok(dp.status === 202 && ds.status === 202, "run 2 of chat 1001, project 6 is accepted from both services: two different runs");
  const [stP, stS] = [await api(prod, "GET", "/runs/2"), await api(stand, "GET", "/runs/2")];
  ok(stP.data.lease === p2.lease && stS.data.lease === s2.lease && ["accepted", "running"].includes(stP.data.state) && ["accepted", "running"].includes(stS.data.state),
    "GET /runs/2 answers each service about its own run (its own lease)");
  await Promise.all([finished(p2), finished(s2)]);
  ok(!p2.finish.failed && !s2.finish.failed && !p2.fenced && !s2.fenced, "both runs finish; neither was fenced by the other's lease");
  ok(prod.foreign === 0 && stand.foreign === 0 && prod.calls.filter(c => c.run === 2).length > 2 && stand.calls.filter(c => c.run === 2).length > 2,
    "every bridge call went back to its own service with its own key and token (no call with another's)");
  ok(await text(prod, 1001, "site/a.txt") === "боевой" && await text(prod, 1001, "site/b.txt") === "боевой" && await text(stand, 1001, "site/a.txt") === "стенд" && await text(stand, 1001, "site/b.txt") === "стенд",
    "chat 1001 has its own draft at each service: the stand's run did not touch the main CRM's files");
  ok(existsSync(join(ROOT, "projects", "6", "chats", "1001", "work", "site", "b.txt")) && existsSync(join(ROOT, "services", "stand", "projects", "6", "chats", "1001", "work", "site", "b.txt")),
    "on disk: the main service in workspaces.root, the stand in workspaces.root/services/stand");
  ok(s2.index && Array.isArray(s2.index.changes) && s2.index.changes.some(c => c.path === "site/a.txt") && !JSON.stringify(s2.index).includes(ROOT.replace(/\\/g, "\\\\")),
    "the stand gets its own workspaceIndex, without machine paths");

  // A transfer at the stand reaches only the stand's project.
  const transfer = await api(stand, "POST", "/workspaces/6/chats/1001/transfer", {body: {user: 5}});
  ok(transfer.status === 200 && await text(stand, null, "site/a.txt") === "стенд" && await text(prod, null, "site/a.txt") === 404,
    "a transfer at the stand changes the stand's project 6 only; the main CRM's project 6 does not have the file");
  const pIndex = await api(prod, "GET", "/workspaces/6/index"), sIndex = await api(stand, "GET", "/workspaces/6/index");
  ok(pIndex.status === 200 && sIndex.status === 200 && JSON.stringify(sIndex.data).includes("site/a.txt") && !JSON.stringify(pIndex.data).includes("site/a.txt"),
    "the project index of each service lists its own files");

  // The store: an attachment of the stand is not readable with the main CRM's key, and the reverse.
  const bytes = Buffer.from("вложение стенда " + randomBytes(4).toString("hex"));
  const put = await api(stand, "PUT", "/store/6", {body: bytes});
  const sha = createHash("sha256").update(bytes).digest("hex");
  ok(put.status === 200 && put.data.key === "6/" + sha, "the stand stores an attachment of project 6");
  const fromProd = await api(prod, "GET", "/store/6/" + sha, {raw: true}), fromStand = await api(stand, "GET", "/store/6/" + sha, {raw: true});
  ok(fromProd.status === 404 && fromStand.status === 200 && fromStand.data.equals(bytes), "the same key at the main CRM's store: not found (404); the stand reads its bytes");
  const sweep = await api(prod, "POST", "/store/6/sweep", {body: {keep: []}});
  ok(sweep.status === 200 && (await api(stand, "GET", "/store/6/" + sha, {raw: true})).status === 200, "a store cleanup of the main CRM does not mark the stand's objects");

  // Run status: a number known only at one service is unknown to the other; a stand cannot fence or stop a main run.
  const p3 = record(prod, 3, "Долгое #sleep=3");
  ok((await deliver(prod, p3)).status === 202, "the main CRM starts run 3");
  ok((await api(stand, "GET", "/runs/3")).data.state === "unknown", "GET /runs/3 from the stand: unknown — it does not see the main CRM's run");
  const s3 = record(stand, 3, "Короткое");
  ok((await deliver(stand, s3)).status === 202, "the stand delivers its own run 3 with another lease while the main run 3 works");
  await Promise.all([finished(p3), finished(s3)]);
  ok(!p3.finish.failed && !p3.fenced && !s3.finish.failed, "the main run 3 is not fenced by the stand's delivery of the same number");

  // A stand's run aimed at the main CRM is refused: the target must be the stand's own.
  const wrongTarget = await deliver(stand, record(stand, 4, "Чужая цель"), {target: prod.url});
  ok(wrongTarget.status === 422, "a run of the stand aimed at the main CRM is refused (422): targets are the service's own");

  // The stand's share: one place; the main CRM keeps its places.
  const s5 = record(stand, 5, "Занимает место #sleep=2", {chat: 1002});
  ok((await deliver(stand, s5)).status === 202, "the stand takes its one place");
  const s6 = await deliver(stand, record(stand, 6, "Второе", {chat: 1003}));
  ok(s6.status === 429 && s6.body.reason === "busy" && /для этой CRM одновременно выполняется не больше 1/.test(s6.body.error), "a second stand run: 429 «busy» — the stand's share is full");
  const p6 = record(prod, 6, "Боевое", {chat: 1003});
  ok((await deliver(prod, p6)).status === 202, "the main CRM still gets a place while the stand's share is full");
  await Promise.all([finished(s5), finished(p6)]);

  // Deleting chat 1001 at the stand: its draft goes to the stand's chat trash, the main CRM's chat 1001 keeps its draft.
  const deleted = await api(stand, "DELETE", "/workspaces/6/chats/1001");
  ok(deleted.status === 200 && deleted.data.draft === true && !existsSync(join(ROOT, "services", "stand", "projects", "6", "chats", "1001"))
    && existsSync(join(ROOT, "projects", "6", "chats", "1001", "work", "site", "a.txt")) && await text(prod, 1001, "site/a.txt") === "боевой",
    "the stand deletes its chat 1001 (its draft to the stand's chat trash); the main CRM's chat 1001 keeps its draft");

  // The trash: the stand's project goes away, the main CRM's project 6 stays.
  const trashed = await api(stand, "POST", "/workspaces/6/trash", {body: {reason: "deleted", user: 5}});
  ok(trashed.status === 200, "the stand sends its project 6 to the trash");
  ok(await text(prod, 1001, "site/a.txt") === "боевой" && (await api(prod, "GET", "/workspaces/6/index")).status === 200, "the main CRM's project 6 and its drafts are untouched");
  const [tp, ts] = [await api(prod, "GET", "/trash"), await api(stand, "GET", "/trash")];
  ok(tp.data.items.length === 0 && ts.data.items.length === 1 && ts.data.items[0].project === 6, "GET /trash: each service sees its own trash only");
  ok(prod.foreign === 0 && stand.foreign === 0, "after everything: not one call of the executor reached a service with another's key or token");

  // The machine's cleanup goes over every service; it stays local-only.
  const hk = await api(prod, "POST", "/control/housekeeping");
  ok(hk.status === 200 && hk.data.services && hk.data.services.main && hk.data.services.stand && typeof hk.data.projects === "number",
    "/control/housekeeping: the main service's summary as before, every service under services");

  // The journal names the service of a run and carries no keys.
  const lines = journal.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  ok(lines.some(l => l.event === "run.accepted" && l.service === "stand" && l.run === 2) && lines.some(l => l.event === "run.accepted" && l.service === "main" && l.run === 2),
    "journal: run.accepted names the service — two runs number 2, «main» and «stand»");
  ok(keysFree(journal.join("\n")), "journal: no keys and no tokens");
  await stopExecutor();

  // --- the engine binding: a stand chat never meets the main one's engine session folder ---
  const {chatBinding} = await import("../src/executor/agent.mjs");
  const target = {rest: "https://crm.test/cms/rest-api"};
  ok(chatBinding({service: {id: "main", main: true}, target}, 7) === createHash("sha256").update("https://crm.test/cms/rest-api|7").digest("hex")
    && chatBinding({service: {id: "stand", main: false}, target}, 7) !== chatBinding({service: {id: "main", main: true}, target}, 7),
    "engine binding of a chat: unchanged for the main service (sessions continue), another one for every other service");

  console.log("OK: " + checks + " checks — several services: settings, folders of the old service in place, a request told by its key, the same numbers at two services, bridge calls to their own service, folders, store, trash and status apart, the service's share, health, check and journal without keys.");
} catch (error) {
  console.log(error.message);
  console.log(journal.slice(-30).join("\n"));
  process.exitCode = 1;
} finally {
  try { executor?.kill("SIGKILL"); } catch {}
  prod.server.close();
  stand.server.close();
  await sleep(300);
  rmSync(dir, {recursive: true, force: true});
}
