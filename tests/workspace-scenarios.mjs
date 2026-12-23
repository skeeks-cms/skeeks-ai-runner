/**
 * Scenarios of the working folders (src/executor/workspace) without real engines and without a CRM: a fake
 * service (bridge + REST) in this process, the executor as a child process with `workspaces.root` in a
 * temporary folder and the test engine, whose #f… directives read and write files of the run's folder.
 *
 *   node tests/workspace-scenarios.mjs > out.txt      (writes "OK: N checks" last; exit 1 on a failure)
 *
 * Nothing leaves this machine: the fake service listens on 127.0.0.1, the executor on a free local port.
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {mkdtempSync, writeFileSync, chmodSync, rmSync, existsSync, readFileSync, mkdirSync, readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash, randomBytes} from "node:crypto";

const BIN = fileURLToPath(new URL("../bin/skeeks-ai-executor.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-workspace-test-"));
const ROOT = join(dir, "workspaces");
const OUTSIDE = join(dir, "outside");
mkdirSync(OUTSIDE);
writeFileSync(join(OUTSIDE, "secret.txt"), "секрет");
const KEY = randomBytes(24).toString("hex");
const TOKEN = randomBytes(24).toString("hex");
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

// ---------- fake service ----------
const service = {runs: new Map(), index: [], trees: []};
let nextRun = 100;
function record(chat, message, extra = {}) {
  const id = nextRun++;
  const r = {id, chat, site: 6, lease: null, status: "queued", cancel: false, state: {}, events: [], finish: null, release: null,
    message, starts: 0, redelivered: false, index: [], ...extra};
  service.runs.set(id, r);
  return r;
}
const fake = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  const url = new URL(req.url, "http://fake");
  if (req.headers.authorization !== "Bearer " + TOKEN) return send(401, {});
  if (url.pathname === "/ai-chat-store/index") {
    if (req.headers["x-skeeks-ai-bridge"] !== KEY) return send(403, {});
    const data = JSON.parse(text);
    const r = service.runs.get(data.run);
    if (!r || r.chat !== data.id) return send(404, {});
    if (r.lease !== data.lease) return send(403, {});
    if (!["queued", "running"].includes(r.status)) return send(200, {done: true});
    switch (data.op) {
      case "agentStart":
        r.starts++;
        r.status = "running";
        return send(200, {message: r.message, messageId: 1, confirmed: null, state: r.state, cancel: r.cancel, model: null, effort: null,
          redelivered: r.redelivered, knowledge: {globalRules: "", skills: [], projectRules: "", projectSkills: ""}});
      case "get":
        return send(200, {id: r.chat, site_id: r.crmSite ?? r.site, ...(r.project ? {ai_project_id: "answered" in r ? r.answered : r.project} : {}), project_id: 77, owner_id: 5, engine: "test", engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}],
          files: (r.files ?? []).map(({content, ...f}) => f), company_id: null, pending: null});
      case "file": {
        // An attachment kept in the executor's store comes as its key, an older one with its bytes.
        const f = (r.files ?? []).find(x => x.id === data.fileId);
        if (!f) return send(404, {});
        return send(200, f.key ? {name: f.name, key: f.key} : {name: f.name, base64: Buffer.from(f.content).toString("base64")});
      }
      case "agentEvent":
        r.events.push(data.type + ": " + data.text);
        return send(200, {cancel: r.cancel, notes: []});
      case "agentHeartbeat":
        return send(200, {cancel: r.cancel, notes: []});
      case "agentRelease":
        r.release = data.checkpoint;
        r.state.checkpoint = data.checkpoint;
        r.lease = null;
        return send(200, {released: true});
      case "workspaceIndex":
        r.index.push(data);
        service.index.push(text);
        return send(200, {saved: true});
      case "agentFinish":
        r.finish = data;
        r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded";
        return send(200, {done: true});
      case "bindEngine": case "catalogSeen":
        return send(200, {ok: true});
      default:
        return send(400, {});
    }
  }
  if (url.pathname === "/cms/rest-api/tools/index") return send(200, {success: true, tools: [{name: "cms_task_list", required_scope: "cms.task.read", description: "Список задач"},
    {name: "cms_tree_list", required_scope: "cms.tree.read", description: "Разделы"}]});
  if (url.pathname === "/cms/rest-api/tools/cms_tree_list" && req.method === "POST") { service.trees.push(JSON.parse(text)); return send(200, {success: true, data: {items: [], total: 0}}); }
  send(404, {});
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const SERVICE = "http://127.0.0.1:" + fake.address().port;

// ---------- executor process ----------
const PORT = 19000 + Math.floor(Math.random() * 1000);
const EXEC = "http://127.0.0.1:" + PORT;
const keyFile = join(dir, "bridge.key");
writeFileSync(keyFile, KEY + "\n");
try { chmodSync(keyFile, 0o600); } catch {}
const config = {
  listen: {host: "127.0.0.1", port: PORT},
  service: {url: SERVICE, bridgeKeyFile: keyFile},
  runs: {maxConcurrent: 4, heartbeatSeconds: 1, contactTimeoutSeconds: 3, maxSteps: 24, stepTimeoutSeconds: 6, drainSeconds: 3},
  engines: {test: {enabled: true}},
  browser: {enabled: false},
  workspaces: {root: ROOT, maxFileMb: 1, maxAttachmentMb: 1, quota: {diskFullPercent: 100}, housekeeping: {intervalMinutes: 0}},
  log: {level: "debug"},
};
const configFile = join(dir, "executor.json");
writeFileSync(configFile, JSON.stringify(config));
const journal = [];
let executor;
async function startExecutor() {
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  executor.stdout.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  executor.stderr.setEncoding("utf8").on("data", d => journal.push("STDERR " + d));
  await waitFor(async () => { try { return (await fetch(EXEC + "/health/live")).ok; } catch { return false; } }, 8000, "executor listens");
}
const exited = p => new Promise(r => p.exitCode !== null ? r() : p.once("exit", r));
async function deliver(r) {
  r.lease = lease();
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + TOKEN, "x-skeeks-ai-bridge": KEY},
    body: JSON.stringify({version: 1, run: r.id, chat: r.chat, lease: r.lease, project: r.project ? {kind: "project", id: r.project} : {kind: "site", id: r.site}, workspace: {project: r.project ?? r.site, chat: r.chat, mode: "project"},
      target: {kind: "crm", url: SERVICE}, timeLimitSeconds: 3600})});
  return response.status;
}
const finished = (r, ms = 15000) => waitFor(() => r.finish, ms, "finish of run " + r.id);
async function runOnce(chat, message, extra) {
  const r = record(chat, message, extra);
  await deliver(r);
  await finished(r);
  return r;
}
const H = {"x-skeeks-ai-bridge": KEY};
async function api(method, path, {body, headers = {}, raw = false} = {}) {
  const response = await fetch(EXEC + path, {method, headers: {...H, ...headers, ...(body !== undefined && !Buffer.isBuffer(body) ? {"content-type": "application/json"} : {})},
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body)});
  const data = raw ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => null);
  return {status: response.status, data, headers: response.headers};
}
const fileUrl = (chat, path, project = 6) => "/workspaces/" + project + (chat ? "/chats/" + chat : "") + "/files?path=" + encodeURIComponent(path);

// Git of the folders, read by the test itself with the same isolation from the user's configuration.
const gitEnv = {...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(dir, "empty-gitconfig"), LC_ALL: "C"};
writeFileSync(gitEnv.GIT_CONFIG_GLOBAL, "");
const draftGit = chat => join(ROOT, "projects", "6", "chats", String(chat), "git");
const draftDir = chat => join(ROOT, "projects", "6", "chats", String(chat), "work");
const repoGit = join(ROOT, "projects", "6", "repo.git");
const git = (gitDir, ...args) => {
  const r = spawnSync("git", ["-c", "safe.directory=*", "--git-dir=" + gitDir, ...args], {encoding: "utf8", env: gitEnv});
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout;
};
const subjects = (gitDir, ref = "HEAD") => git(gitDir, "log", "--format=%s", ref).trim().split("\n");

try {
  await startExecutor();

  // --- 1. first run of a chat creates its draft ---
  const r1 = await runOnce(1, "Создай страницу #fwrite=site/index.html:Привет");
  ok(r1.status === "succeeded" && readFileSync(join(draftDir(1), "site", "index.html"), "utf8") === "Привет", "first run: the draft of chat 1 is created and the engine wrote site/index.html in it");
  ok(existsSync(join(repoGit, "HEAD")) && existsSync(join(ROOT, "projects", "6", "current", ".gitignore")) && !existsSync(join(ROOT, "projects", "6", "current", "site")),
    "project folder created (repo.git, current/ with .gitignore); the project does not get the draft's file by itself");
  ok(!existsSync(join(draftDir(1), ".git")) && existsSync(join(draftGit(1), "HEAD")) && git(draftGit(1), "rev-parse", "--abbrev-ref", "HEAD").trim() === "chat/1",
    "the draft's git lives outside the engine's folder, branch chat/1");
  ok(subjects(draftGit(1))[0] === "Поручение №" + r1.id + " — Создай страницу #fwrite=site/index.html:Привет", "commit for the run: «Поручение №N — first words»");
  ok(git(draftGit(1), "log", "-1", "--format=%an|%B").includes("user 5|") && git(draftGit(1), "log", "-1", "--format=%B").includes("Skeeks-AI-Run: " + r1.id),
    "commit author is the employee (user 5), the run number is in the commit");
  const idx1 = r1.index[0];
  ok(idx1?.scope === "draft" && idx1.changes.length === 1 && idx1.changes[0].path === "site/index.html" && idx1.changes[0].op === "add" &&
    idx1.changes[0].size === Buffer.byteLength("Привет") && /^[0-9a-f]{40}$/.test(idx1.changes[0].sha) && idx1.changed === 1, "workspaceIndex sent to the service: path, size, sha, files differing from the project");
  ok(service.index.every(t => !t.includes(ROOT) && !t.includes(ROOT.replace(/\\/g, "\\\\")) && !t.includes(dir.replace(/\\/g, "\\\\"))), "the service gets project paths only, never a folder of this machine");

  // --- 2. second run of the same chat continues the draft ---
  const r2 = await runOnce(1, "Дополни #fread=site/index.html #fwrite=site/style.css:body{}");
  ok(/site\/index.html=Привет/.test(r2.finish.text) && subjects(draftGit(1)).length === 3, "second run sees the first run's file; one more commit (" + subjects(draftGit(1)).length + " in the branch with the project's first)");
  const r3 = await runOnce(1, "Просто ответь");
  ok(subjects(draftGit(1)).length === 3 && r3.index[0]?.commit === null && r3.index[0].changes.length === 0, "a run without changes makes no commit");

  // --- 3. paths outside the folder are refused ---
  for (const bad of ["../x.txt", "/etc/passwd", "C:/Windows/win.ini", "site\\index.html", ".git/config", "site/../../x", "a/./b", ""]) {
    const res = await api("GET", fileUrl(1, bad));
    if (bad === "") { ok(res.status === 200 && res.data.type === "dir", "root of the draft lists the folder"); continue; }
    ok(res.status === 400, "path «" + bad + "» refused with 400");
  }
  ok((await fetch(EXEC + fileUrl(1, "site/index.html"))).status === 403, "file operations need the bridge key");
  ok((await api("GET", fileUrl(1, "site/index.html", 7))).status === 404, "a chat is not reachable through another project");

  // A link created by the agent (junction on Windows) is never followed, stored or transferred.
  const r4 = await runOnce(1, "#flink=out:" + OUTSIDE + " #fwrite=site/about.html:О_нас");
  ok(existsSync(join(draftDir(1), "out", "secret.txt")), "the agent created a link to a folder outside its draft");
  ok((await api("GET", fileUrl(1, "out/secret.txt"))).status === 403 && (await api("GET", fileUrl(1, "out"))).status === 403, "reading through the link — 403");
  ok((await api("PUT", fileUrl(1, "out/new.txt"), {body: Buffer.from("x"), headers: {"x-skeeks-ai-user": "5"}})).status === 403 &&
    !existsSync(join(OUTSIDE, "new.txt")), "writing through the link — 403, nothing written outside");
  ok(!git(draftGit(1), "ls-tree", "-r", "--name-only", "HEAD").includes("out/") && r4.index[0].links === 1, "the link and the files behind it are not committed");
  const listing = await api("GET", fileUrl(1, ""));
  ok(listing.data.entries.some(e => e.name === "out" && e.type === "link"), "the draft listing shows the link as a link, without its content");

  // --- 4. transfer into the project ---
  const t1 = await api("POST", "/workspaces/6/chats/1/transfer", {body: {user: 5}});
  ok(t1.status === 200 && t1.data.state === "transferred" && t1.data.fastForward === true &&
    t1.data.changes.map(c => c.path).sort().join() === "site/about.html,site/index.html,site/style.css", "transfer: fast-forward, the changes for the service index");
  ok(readFileSync(join(ROOT, "projects", "6", "current", "site", "index.html"), "utf8") === "Привет" && !existsSync(join(ROOT, "projects", "6", "current", "out")),
    "current/ shows the project with the transferred files, without the link");
  const read = await api("GET", fileUrl(null, "site/index.html"), {raw: true});
  ok(read.status === 200 && read.data.toString("utf8") === "Привет" && read.headers.get("x-skeeks-ai-sha") === t1.data.changes.find(c => c.path === "site/index.html").sha,
    "project file read through the API (bytes and the same sha as in the index)");
  const pindex = await api("GET", "/workspaces/6/index");
  ok(pindex.data.files.map(f => f.path).sort().join() === ".gitignore,site/about.html,site/index.html,site/style.css", "project index lists the files of main");
  const d1 = await api("GET", "/workspaces/6/chats/1/diff");
  ok(d1.data.files.length === 0 && d1.data.diverged.length === 0 && d1.data.head === d1.data.main, "after the transfer the draft equals the project");
  ok((await api("POST", "/workspaces/6/chats/1/transfer", {body: {user: 5}})).data.state === "nothing", "repeated transfer — nothing to transfer");
  const zip = await api("GET", "/workspaces/6/archive?path=site", {raw: true});
  ok(zip.status === 200 && zip.data.subarray(0, 2).toString() === "PK", "ZIP of a project folder");

  // --- 5. two chats of one project work side by side ---
  const a = record(2, "#fwrite=site/a.html:A #steps=3 #sleep=0.5"), b = record(3, "#fwrite=site/b.html:B #steps=3 #sleep=0.5");
  await Promise.all([deliver(a), deliver(b)]);
  await Promise.all([finished(a), finished(b)]);
  ok(existsSync(join(draftDir(2), "site", "a.html")) && !existsSync(join(draftDir(2), "site", "b.html")) &&
    existsSync(join(draftDir(3), "site", "b.html")) && !existsSync(join(draftDir(3), "site", "a.html")), "two chats ran at once, each in its own draft");
  ok(existsSync(join(draftDir(2), "site", "index.html")), "a new chat's draft starts from the project");
  const ta = await api("POST", "/workspaces/6/chats/2/transfer", {body: {user: 5}});
  const tb = await api("POST", "/workspaces/6/chats/3/transfer", {body: {user: 7}});
  ok(ta.data.state === "transferred" && tb.data.state === "transferred" && tb.data.fastForward === false &&
    subjects(repoGit, "main")[0] === "Перенос из чата №3", "different files: both transferred without questions (the second one merged)");

  // --- 6. divergence on transfer: the same file changed in the project and in the draft ---
  const c4 = await runOnce(4, "#fwrite=site/index.html:Версия_чата_4");
  const c5 = await runOnce(5, "#fwrite=site/index.html:Версия_чата_5 #fwrite=site/c5.html:C5");
  ok((await api("POST", "/workspaces/6/chats/4/transfer", {body: {user: 5}})).data.state === "transferred", "chat 4 transferred its index.html");
  const busyRun = record(5, "#hang");
  await deliver(busyRun);
  await waitFor(() => busyRun.status === "running", 5000, "run in chat 5 started");
  await sleep(500);
  const busy = await api("POST", "/workspaces/6/chats/5/transfer", {body: {user: 5}});
  ok(busy.status === 409, "transfer while the chat runs — 409");
  busyRun.cancel = true;
  await finished(busyRun);
  const div = await api("POST", "/workspaces/6/chats/5/transfer", {body: {user: 5}});
  ok(div.data.state === "diverged" && div.data.files.length === 1 && div.data.files[0].path === "site/index.html" && div.data.files[0].project.chat === 4 &&
    div.data.files[0].project.user === 5, "divergence: the file, who changed it in the project (chat 4, user 5)");
  ok(readFileSync(join(ROOT, "projects", "6", "current", "site", "index.html"), "utf8") === "Версия_чата_4", "nothing transferred while diverged");
  const diff5 = await api("GET", "/workspaces/6/chats/5/diff?path=site/index.html");
  ok(diff5.data.diverged.includes("site/index.html") && /\+Версия_чата_5/.test(diff5.data.patch), "diff of the draft shows the overlap and the text change");
  const keepProject = await api("POST", "/workspaces/6/chats/5/transfer", {body: {user: 5, resolution: "project"}});
  ok(keepProject.data.state === "transferred" && readFileSync(join(ROOT, "projects", "6", "current", "site", "index.html"), "utf8") === "Версия_чата_4" &&
    readFileSync(join(ROOT, "projects", "6", "current", "site", "c5.html"), "utf8") === "C5", "«Оставить проектные»: index.html of the project kept, other files transferred");
  ok(readFileSync(join(draftDir(5), "site", "index.html"), "utf8") === "Версия_чата_4", "the draft continues from the project after the transfer");
  await runOnce(6, "#fwrite=site/index.html:Версия_чата_6");
  await runOnce(4, "#fwrite=site/index.html:Ещё_версия_4");
  await api("POST", "/workspaces/6/chats/4/transfer", {body: {user: 5}});
  const keepMine = await api("POST", "/workspaces/6/chats/6/transfer", {body: {user: 9, resolution: "mine"}});
  ok(keepMine.data.state === "transferred" && readFileSync(join(ROOT, "projects", "6", "current", "site", "index.html"), "utf8") === "Версия_чата_6",
    "«Оставить мои»: the draft's version replaces the project's");

  // --- 7. refresh the draft from the project ---
  const c7 = await runOnce(7, "#fread=site/index.html");
  ok(/site\/index.html=Версия_чата_6/.test(c7.finish.text), "a new chat reads the project as it is now");
  await api("PUT", fileUrl(null, "site/new.html"), {body: Buffer.from("Новое"), headers: {"x-skeeks-ai-user": "5", "x-skeeks-ai-expect": "none"}});
  const c7b = await runOnce(7, "#fread=site/new.html");
  ok(/site\/new.html=Новое/.test(c7b.finish.text), "a draft without own changes is brought up to the project at the start of a run");
  await runOnce(7, "#fwrite=site/index.html:Версия_чата_7");
  await runOnce(8, "#fwrite=site/index.html:Версия_чата_8");
  await api("POST", "/workspaces/6/chats/8/transfer", {body: {user: 5}});
  const rdiv = await api("POST", "/workspaces/6/chats/7/refresh", {body: {user: 5}});
  ok(rdiv.data.state === "diverged" && rdiv.data.files[0].path === "site/index.html" && rdiv.data.files[0].project.chat === 8, "refresh: divergence in the other direction");
  const agent = await api("POST", "/workspaces/6/chats/7/refresh", {body: {user: 5, resolution: "agent"}});
  const marked = readFileSync(join(draftDir(7), "site", "index.html"), "utf8");
  ok(agent.data.state === "merged" && marked.includes("<<<<<<<") && marked.includes("Версия_чата_7") && marked.includes("Версия_чата_8") &&
    readFileSync(join(draftDir(7), "site", "new.html"), "utf8") === "Новое", "«Поручить агенту совместить»: both versions marked in the draft, other files updated");
  await runOnce(9, "#fwrite=site/style.css:draft9");
  await api("PUT", fileUrl(null, "site/style.css"), {body: Buffer.from("project"), headers: {"x-skeeks-ai-user": "5"}});
  const rmine = await api("POST", "/workspaces/6/chats/9/refresh", {body: {user: 5, resolution: "mine"}});
  ok(rmine.data.state === "merged" && readFileSync(join(draftDir(9), "site", "style.css"), "utf8") === "draft9", "refresh «mine»: the draft keeps its version");
  await runOnce(10, "#fwrite=site/style.css:draft10");
  await api("PUT", fileUrl(null, "site/style.css"), {body: Buffer.from("project2"), headers: {"x-skeeks-ai-user": "5"}});
  const rproj = await api("POST", "/workspaces/6/chats/10/refresh", {body: {user: 5, resolution: "project"}});
  ok(rproj.data.state === "merged" && readFileSync(join(draftDir(10), "site", "style.css"), "utf8") === "project2", "refresh «project»: the draft takes the project's version");
  const fresh = await api("POST", "/workspaces/6/chats/10/refresh", {body: {user: 5}});
  ok(fresh.data.state === "current", "refresh of an up-to-date draft — nothing to do");

  // --- 8. uploads and deletes by an employee ---
  const stale = await api("PUT", fileUrl(null, "site/new.html"), {body: Buffer.from("x"), headers: {"x-skeeks-ai-user": "5", "x-skeeks-ai-expect": "0".repeat(40)}});
  ok(stale.status === 409 && /^[0-9a-f]{40}$/.test(stale.data.sha), "upload over a changed file — 409 with the current sha");
  const big = await api("PUT", fileUrl(null, "big.bin"), {body: Buffer.alloc(1024 * 1024 + 1), headers: {"x-skeeks-ai-user": "5"}});
  ok(big.status === 413, "upload above workspaces.maxFileMb — 413");
  const del = await api("DELETE", fileUrl(null, "site/new.html"), {headers: {"x-skeeks-ai-user": "5"}});
  ok(del.status === 200 && del.data.changes[0].op === "delete" && subjects(repoGit, "main")[0] === "Удалено: site/new.html", "delete from the project is a commit, reported as a change");

  // --- 9. restart in the middle of a run ---
  const crash = record(11, "#fwrite=site/crash.html:до_падения #hang");
  await deliver(crash);
  await waitFor(() => existsSync(join(draftDir(11), "site", "crash.html")), 5000, "the engine wrote before the crash");
  executor.kill("SIGKILL");
  await exited(executor);
  await startExecutor();
  ok(git(draftGit(11), "--work-tree=" + draftDir(11), "status", "--porcelain").includes("site/"), "after the crash the change is in the draft, not committed");
  const after = await runOnce(11, "Продолжай #fread=site/crash.html");
  ok(/site\/crash.html=до_падения/.test(after.finish.text) && subjects(draftGit(11))[0] === "Поручение №" + crash.id + " прервано", "next run: the interrupted run's changes committed «прервано», the work goes on");
  ok(spawnSync("git", ["-c", "safe.directory=*", "--git-dir=" + draftGit(11), "fsck", "--no-progress", "--no-dangling"], {env: gitEnv}).status === 0, "the draft's repository is intact (fsck)");
  ok(!readdirSync(draftGit(11)).some(n => n.endsWith(".lock")), "no lock files left after the crash");

  const again = record(12, "#fwrite=site/again.html:один_раз #steps=4 #sleep=1");
  await deliver(again);
  await waitFor(() => existsSync(join(draftDir(12), "site", "again.html")), 5000, "written before the crash");
  await sleep(1200);
  executor.kill("SIGKILL");
  await exited(executor);
  await startExecutor();
  again.redelivered = true;
  await deliver(again);
  await finished(again);
  ok(again.status === "succeeded" && subjects(draftGit(12))[0] === "Поручение №" + again.id + " — #fwrite=site/again.html:один_раз #steps=4 #sleep=1" &&
    !subjects(draftGit(12)).some(s => s.includes("прервано")), "the same run delivered again after a crash continues on the draft and commits once");

  const drained = record(13, "#fwrite=site/drain.html:x #steps=5 #sleep=1");
  await deliver(drained);
  await sleep(2200);
  await fetch(EXEC + "/control/drain", {method: "POST", headers: H});
  await exited(executor);
  ok(drained.release && !drained.finish && !subjects(draftGit(13)).some(s => s.startsWith("Поручение №" + drained.id)),
    "graceful restart: the run is released, nothing committed yet");
  await startExecutor();
  await deliver(drained);
  await finished(drained);
  ok(drained.status === "succeeded" && subjects(draftGit(13))[0].startsWith("Поручение №" + drained.id + " — "), "continued after the restart and committed once");

  // --- 10. the chat belongs to one project ---
  const other = await runOnce(1, "#fwrite=x.txt:y", {site: 7});
  ok(other.status === "failed" && /другому проекту/.test(other.finish.text) && !existsSync(join(ROOT, "projects", "7", "chats", "1")), "the same chat delivered for another project is refused");

  // --- 11. the CRM side of the folders (З1в-5): the store of attachments, attachments in the draft, selective transfer ---
  const stored = await api("PUT", "/store/6", {body: Buffer.from("Бриф: сайт для пекарни")});
  ok(stored.status === 200 && stored.data.key === "6/" + stored.data.sha256 && stored.data.size === Buffer.byteLength("Бриф: сайт для пекарни"), "store: an attachment is kept by project and content, the answer is its key");
  const again2 = await api("PUT", "/store/6", {body: Buffer.from("Бриф: сайт для пекарни")});
  const back = await api("GET", "/store/6/" + stored.data.sha256, {raw: true});
  ok(again2.data.key === stored.data.key && back.status === 200 && back.data.toString("utf8") === "Бриф: сайт для пекарни", "store: the same bytes are kept once and read back unchanged");
  ok((await api("GET", "/store/7/" + stored.data.sha256)).status === 404 && (await api("PUT", "/store/6", {body: Buffer.alloc(1024 * 1024 + 1)})).status === 413
    && (await fetch(EXEC + "/store/6/" + stored.data.sha256)).status === 403, "store: another project's key — 404, above the limit — 413, without the bridge key — 403");
  const brief = await runOnce(20, "#fread=.attachments/501-бриф.txt #fread=.attachments/502-old.txt #fwrite=sel/a.txt:A #fwrite=sel/b.txt:B", {
    files: [{id: 501, name: "бриф.txt", size: 30, message_id: 1, role: "user", key: stored.data.key}, {id: 502, name: "old.txt", size: 3, message_id: 1, role: "user", content: "old"},
      {id: 503, name: "preview-1-phone.jpg", size: 3, message_id: 2, role: "assistant", content: "jpg"}]});
  ok(brief.finish.text.includes(".attachments/501-бриф.txt=Бриф: сайт для пекарни") && brief.finish.text.includes(".attachments/502-old.txt=old") && !existsSync(join(draftDir(20), ".attachments", "503-preview-1-phone.jpg")),
    "the employee's attachments are in the draft as .attachments/<id>-<name> (from the store and an older one from the service), the agent's are not");
  ok(!git(draftGit(20), "ls-tree", "-r", "--name-only", "HEAD").includes(".attachments") && !(await api("GET", fileUrl(20, ""))).data.entries.some(e => e.name === ".attachments")
    && !(await api("GET", "/workspaces/6/chats/20/index")).data.files.some(f => f.path.startsWith(".attachments")), "attachments are not committed, listed or indexed");
  const bad = await api("POST", "/workspaces/6/chats/20/transfer", {body: {user: 5, files: ["sel/zzz.txt"]}});
  ok(bad.status === 400 && /не менялись/.test(bad.data.error), "transfer of a file the draft did not change — 400");
  const part = await api("POST", "/workspaces/6/chats/20/transfer", {body: {user: 5, files: ["sel/a.txt"]}});
  ok(part.data.state === "transferred" && part.data.partial === true && part.data.changes.map(c => c.path).join() === "sel/a.txt" && subjects(repoGit, "main")[0] === "Перенос из чата №20 (выбранные файлы)"
    && existsSync(join(ROOT, "projects", "6", "current", "sel", "a.txt")) && !existsSync(join(ROOT, "projects", "6", "current", "sel", "b.txt")) && existsSync(join(draftDir(20), "sel", "b.txt")),
    "selective transfer: only the chosen file goes to the project, the draft keeps the other one");
  ok(part.data.draft.changed === 1 && part.data.draft.state === "active", "the answer carries the draft's state: one file still differs from the project");
  const diff20 = await api("GET", "/workspaces/6/chats/20/diff");
  ok(diff20.data.files.find(f => f.path === "sel/a.txt")?.same === true && !diff20.data.files.find(f => f.path === "sel/b.txt")?.same && !diff20.data.diverged.length,
    "diff: the transferred file is marked the same as the project, no divergence");
  const rest = await api("POST", "/workspaces/6/chats/20/transfer", {body: {user: 5}});
  ok(rest.data.state === "transferred" && rest.data.changes.map(c => c.path).join() === "sel/b.txt" && rest.data.draft.changed === 0, "the rest is transferred later without a false divergence");
  await runOnce(21, "#fwrite=both/x.txt:x21 #fwrite=both/y.txt:y21");
  await runOnce(22, "#fwrite=both/x.txt:x22 #fwrite=both/y.txt:y22 #fwrite=both/z.txt:z22");
  await api("POST", "/workspaces/6/chats/21/transfer", {body: {user: 5}});
  const d22 = await api("POST", "/workspaces/6/chats/22/transfer", {body: {user: 7, resolutions: {"both/x.txt": "mine"}}});
  ok(d22.data.state === "diverged" && d22.data.files.length === 2 && d22.data.unresolved.join() === "both/y.txt", "per-file resolutions: a file without a decision keeps the divergence");
  const t22 = await api("POST", "/workspaces/6/chats/22/transfer", {body: {user: 7, resolutions: {"both/x.txt": "mine", "both/y.txt": "project"}}});
  const cur = name => readFileSync(join(ROOT, "projects", "6", "current", "both", name), "utf8");
  ok(t22.data.state === "transferred" && cur("x.txt") === "x22" && cur("y.txt") === "y21" && cur("z.txt") === "z22" && t22.data.resolved["both/y.txt"] === "project",
    "per-file resolutions: «mine» for one file, «project» for another, the rest transferred");
  await runOnce(23, "#fwrite=both/x.txt:x23");
  await runOnce(24, "#fwrite=both/x.txt:x24");
  await api("POST", "/workspaces/6/chats/24/transfer", {body: {user: 5}});
  const r23 = await api("POST", "/workspaces/6/chats/23/refresh", {body: {user: 5, resolutions: {"both/x.txt": "project"}}});
  ok(r23.data.state === "merged" && readFileSync(join(draftDir(23), "both", "x.txt"), "utf8") === "x24" && r23.data.draft.changed === 0, "refresh with a per-file resolution, the draft's state in the answer");

  // --- 12. storage (З1в-6): usage, the store's cleanup by the CRM's list, archive of drafts, housekeeping, quotas, disk ---
  const MB = 1048576;
  const usage = await api("GET", "/workspaces/6/usage?fresh=1");
  ok(usage.status === 200 && usage.data.used > 0 && usage.data.quota === 2048 * MB && usage.data.parts.repo > 0 && usage.data.parts.drafts > 0 && usage.data.parts.store > 0
    && usage.data.chats.some(c => c.chat === 1 && c.state === "active" && c.bytes > 0), "usage: the project's parts, its quota by default (2 ГБ) and its chats");
  ok(!JSON.stringify(usage.data).includes(dir.replace(/\\/g, "\\\\")) && !JSON.stringify(usage.data).includes(dir), "usage carries numbers only, no folder of this machine");
  const live = await api("PUT", "/store/6", {body: Buffer.from("живое вложение")});
  const dead = await api("PUT", "/store/6", {body: Buffer.from("вложение удалённого чата")});
  const again3 = await api("PUT", "/store/6", {body: Buffer.from("снова сохранённое")});
  const blob = sha => join(ROOT, "store", "6", sha.slice(0, 2), sha);
  const allLive = [stored.data.sha256, live.data.sha256];
  ok((await api("POST", "/store/6/sweep", {body: {keep: ["../x"]}})).status === 400, "sweep: a malformed list — 400");
  const s1 = await api("POST", "/store/6/sweep", {body: {keep: []}});
  ok(s1.status === 200 && s1.data.removed === 0 && existsSync(blob(dead.data.sha256)) && existsSync(blob(stored.data.sha256)),
    "sweep: one list (even an empty, wrong one) only marks — nothing is removed");
  const old = new Date(Date.now() - 3 * 86400000);
  const { utimesSync } = await import("node:fs");
  for (const sha of [dead.data.sha256, again3.data.sha256]) utimesSync(blob(sha), old, old);
  const marksFile = join(ROOT, "store", "6", ".sweep.json");
  const marks = JSON.parse(readFileSync(marksFile, "utf8"));
  for (const sha of Object.keys(marks)) marks[sha] = Date.now() - 2 * 86400000;
  writeFileSync(marksFile, JSON.stringify(marks));
  await api("PUT", "/store/6", {body: Buffer.from("снова сохранённое")});
  const s2 = await api("POST", "/store/6/sweep", {body: {keep: allLive}});
  ok(s2.data.removed === 1 && !existsSync(blob(dead.data.sha256)) && existsSync(blob(live.data.sha256)) && existsSync(blob(stored.data.sha256)),
    "sweep: an object unlisted at two cleanups a day apart is removed, listed ones stay");
  ok(existsSync(blob(again3.data.sha256)), "sweep: an object stored again after its mark is kept (the mark starts over)");
  ok((await api("GET", "/store/6/" + live.data.sha256, {raw: true})).data.toString("utf8") === "живое вложение", "a live attachment reads back after the cleanup");

  // Archive of a draft not used for a long time, and its return on the next use.
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine", "session.txt"), "сессия движка");
  mkdirSync(join(ROOT, "projects", "6", "chats", "1", "engine-site", "codex", "cache"), {recursive: true});
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine-site", "session.txt"), "сессия без CRM");
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine-site", "codex", "cache", "x"), "кеш");
  // Caches the engine program rebuilds by itself (src/folder/index.mjs ENGINE_CACHES) do not go into the archive.
  mkdirSync(join(ROOT, "projects", "6", "chats", "1", "engine", "codex", "plugins", "cache", "remote"), {recursive: true});
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine", "codex", "plugins", "cache", "remote", "SKILL.md"), "кеш дополнений");
  mkdirSync(join(ROOT, "projects", "6", "chats", "1", "engine", "codex", "sessions"), {recursive: true});
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine", "codex", "sessions", "rollout.jsonl"), "сессия");
  mkdirSync(join(ROOT, "projects", "6", "chats", "1", "engine", "opencode", "cache"), {recursive: true});
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "engine", "opencode", "cache", "models.json"), "кеш");
  const filesBefore = (await api("GET", "/workspaces/6/chats/1/index")).data.files.map(f => f.path + ":" + f.sha).sort().join();
  const commitsBefore = subjects(draftGit(1)).length;
  const long = new Date(Date.now() - 40 * 86400000);
  writeFileSync(join(ROOT, "projects", "6", "chats", "1", "used"), "0");
  utimesSync(join(ROOT, "projects", "6", "chats", "1", "used"), long, long);
  mkdirSync(join(ROOT, "archive", "6", "999"), {recursive: true});
  writeFileSync(join(ROOT, "archive", "6", "999", "draft.bundle.tmp"), "незаконченный архив");
  mkdirSync(join(ROOT, "projects", "6", "tmp"), {recursive: true});
  writeFileSync(join(ROOT, "projects", "6", "tmp", "upload-old"), "x");
  utimesSync(join(ROOT, "projects", "6", "tmp", "upload-old"), old, old);
  writeFileSync(join(ROOT, "projects", "6", "tmp", "upload-fresh"), "x");
  const hk = await api("POST", "/control/housekeeping");
  ok(hk.status === 200 && hk.data.archived === 1 && !existsSync(join(ROOT, "projects", "6", "chats", "1")) && existsSync(join(ROOT, "archive", "6", "1", "state.json"))
    && existsSync(join(ROOT, "archive", "6", "1", "draft.bundle")), "housekeeping: a draft unused for 40 days is packed into the archive and taken off the disk");
  ok(existsSync(join(OUTSIDE, "secret.txt")), "the agent's link in that draft was removed, not walked through: the folder outside is intact");
  ok(existsSync(join(ROOT, "archive", "6", "1", "engine", "codex", "sessions", "rollout.jsonl")) && !existsSync(join(ROOT, "archive", "6", "1", "engine", "codex", "plugins", "cache"))
    && !existsSync(join(ROOT, "archive", "6", "1", "engine", "opencode", "cache")) && existsSync(join(ROOT, "archive", "6", "1", "engine-site", "session.txt")) && !existsSync(join(ROOT, "archive", "6", "1", "engine-site", "codex", "cache")), "the archive keeps the engine's sessions and drops the caches its program rebuilds by itself");
  ok(hk.data.unfinishedArchives === 1 && !existsSync(join(ROOT, "archive", "6", "999")) && hk.data.temporary >= 1 && !existsSync(join(ROOT, "projects", "6", "tmp", "upload-old"))
    && existsSync(join(ROOT, "projects", "6", "tmp", "upload-fresh")), "housekeeping: an unfinished archive and old temporary files are removed, fresh ones kept");
  ok(hk.data.gc >= 1 && existsSync(join(ROOT, "projects", "6", ".gc")) && (await api("POST", "/control/housekeeping")).data.gc === 0, "housekeeping: git gc of the repository and drafts, then not again before gcDays");
  ok((await api("GET", "/workspaces/6/usage?fresh=1")).data.chats.some(c => c.chat === 1 && c.state === "archived"), "usage shows the chat's draft as archived");
  const filesAfter = (await api("GET", "/workspaces/6/chats/1/index")).data.files.map(f => f.path + ":" + f.sha).sort().join();
  ok(filesAfter === filesBefore && subjects(draftGit(1)).length === commitsBefore && !existsSync(join(ROOT, "archive", "6", "1"))
    && readFileSync(join(ROOT, "projects", "6", "chats", "1", "engine", "session.txt"), "utf8") === "сессия движка" && readFileSync(join(ROOT, "projects", "6", "chats", "1", "engine-site", "session.txt"), "utf8") === "сессия без CRM", "first use restores the draft: same files, same history, the engine's session back");
  const back1 = await runOnce(1, "#fread=site/index.html #fwrite=after-archive.txt:ok");
  ok(back1.status === "succeeded" && /site\/index.html=/.test(back1.finish.text) && git(draftGit(1), "rev-parse", "--abbrev-ref", "HEAD").trim() === "chat/1", "a run in the restored draft works on branch chat/1");
  // A crash after the archive was written but before the draft was removed: the archive wins, nothing is lost.
  writeFileSync(join(ROOT, "projects", "6", "chats", "2", "used"), "0");
  utimesSync(join(ROOT, "projects", "6", "chats", "2", "used"), long, long);
  await api("POST", "/control/housekeeping");
  mkdirSync(join(draftDir(2), "half"), {recursive: true});
  writeFileSync(join(draftDir(2), "half", "junk.txt"), "остаток");
  const restored2 = await api("GET", "/workspaces/6/chats/2/index");
  ok(restored2.status === 200 && restored2.data.files.some(f => f.path === "site/a.html") && !existsSync(join(draftDir(2), "half")), "a half-removed draft with its archive in place is restored from the archive");
  ok(spawnSync("git", ["-c", "safe.directory=*", "--git-dir=" + draftGit(2), "fsck", "--no-progress", "--no-dangling"], {env: gitEnv}).status === 0, "the restored draft's repository is intact (fsck)");

  // Quotas: the project's quota for uploads, the store and runs; the draft's limit; deletes always work.
  const restart = async workspaces => {
    writeFileSync(configFile, JSON.stringify({...config, workspaces: {...config.workspaces, ...workspaces}}));
    executor.kill("SIGKILL");
    await exited(executor);
    await startExecutor();
  };
  const used6 = (await api("GET", "/workspaces/6/usage?fresh=1")).data.used;
  await restart({quota: {diskFullPercent: 100, projectMb: (used6 + 300 * 1024) / MB}});
  ok((await api("PUT", fileUrl(null, "quota/small.txt"), {body: Buffer.alloc(1024, 65), headers: {"x-skeeks-ai-user": "5"}})).status === 200, "quota: a small upload fits");
  const over = await api("PUT", fileUrl(null, "quota/big.bin"), {body: Buffer.alloc(400 * 1024, 66), headers: {"x-skeeks-ai-user": "5"}});
  ok(over.status === 507 && over.data.reason === "quota" && over.data.scope === "project" && /В проекте занято .* из .*Удалите ненужные файлы/.test(over.data.error) && over.data.quota > 0,
    "quota: an upload above the project's quota — 507 with what is full and what to do");
  const overStore = await api("PUT", "/store/6", {body: Buffer.alloc(600 * 1024, 67)});
  ok(overStore.status === 507 && overStore.data.reason === "quota", "quota: an attachment above the project's quota — 507");
  await restart({quota: {diskFullPercent: 100, projectMb: Math.max(1, used6 / MB - 0.2)}});
  const full = await runOnce(1, "#fwrite=z.txt:z");
  ok(full.status === "failed" && /^В проекте занято .* из .*попросите администратора увеличить место/.test(full.finish.text) && !existsSync(join(draftDir(1), "z.txt")),
    "quota: a run in a full project is refused before it starts, with the same text in the chat");
  ok((await api("DELETE", fileUrl(null, "quota/small.txt"), {headers: {"x-skeeks-ai-user": "5"}})).status === 200, "quota: a delete works in a full project");
  await restart({quota: {diskFullPercent: 100, draftMb: 1}});
  for (const n of [1, 2]) await api("PUT", fileUrl(1, "big/part" + n + ".bin"), {body: Buffer.alloc(700 * 1024, 68), headers: {"x-skeeks-ai-user": "5"}});
  const draftFull = await runOnce(1, "#fwrite=y.txt:y");
  ok(draftFull.status === "failed" && /^Черновик чата занимает .* предел для черновика/.test(draftFull.finish.text), "quota: a draft at its limit (the project's files + draftMb) — the run is refused with what to do");
  await restart({quota: {diskFullPercent: 0}});
  const refused = record(30, "#fwrite=d.txt:d");
  const status = await deliver(refused);
  const ready = await fetch(EXEC + "/health/ready").then(r => r.json());
  ok(status === 507 && ready.status === "disk-full" && ready.disk.limit === 0 && journal.some(l => l.includes('"disk.full"')), "disk above quota.diskFullPercent: new runs refused (507), readiness «disk-full», journal «disk.full»");
  await restart({quota: {diskFullPercent: 100}});

  // --- 13. life cycle (З1в-7): files Git does not keep and the archive, deleted chats, the project trash and its term ---
  const DAY = 86400000;
  const draft7 = chat => join(ROOT, "projects", "7", "chats", String(chat), "work");
  const r70 = await runOnce(70, "#fwrite=site/a.txt:A #fwrite=node_modules/pkg/x.js:X #fwrite=dist/b.js:B", {site: 7});
  ok(r70.status === "succeeded" && existsSync(join(draft7(70), "node_modules", "pkg", "x.js")), "project 7: a draft with files Git does not keep (node_modules, dist)");
  writeFileSync(join(ROOT, "projects", "7", "chats", "70", "used"), "0");
  utimesSync(join(ROOT, "projects", "7", "chats", "70", "used"), long, long);
  await api("POST", "/control/housekeeping");
  const packed70 = JSON.parse(readFileSync(join(ROOT, "archive", "7", "70", "state.json"), "utf8"));
  ok(packed70.dropped?.entries.includes("node_modules") && packed70.dropped.entries.includes("dist") && !packed70.dropped.entries.some(e => e.startsWith(".attachments")) && packed70.dropped.bytes > 0,
    "archive: files Git does not keep are not packed, their top folders and size are written down");
  const r70b = await runOnce(70, "#fread=site/a.txt", {site: 7});
  ok(r70b.status === "succeeded" && /site\/a.txt=A/.test(r70b.finish.text) && !existsSync(join(draft7(70), "node_modules")) &&
    r70b.events.some(e => /возвращён из архива.*node_modules/.test(e)), "return from the archive: kept files are back, the run is told that node_modules/dist were not kept");
  const r70c = await runOnce(70, "#fread=site/a.txt", {site: 7});
  ok(!r70c.events.some(e => /возвращён из архива/.test(e)), "the note about dropped files is told once");

  // A deleted chat: refused while it runs; then its draft, archive and branch leave, the chat gets a new folder never.
  await runOnce(71, "#fwrite=site/c71.txt:C", {site: 7});
  await api("POST", "/workspaces/7/chats/71/transfer", {body: {user: 5, files: ["site/c71.txt"]}});
  ok(git(join(ROOT, "projects", "7", "repo.git"), "branch", "--list", "chat/71").trim() !== "", "chat 71 has its branch in the project's repository after a transfer");
  const busy71 = record(71, "#sleep=2", {site: 7});
  await deliver(busy71);
  await waitFor(() => busy71.status === "running", 5000, "run of chat 71 started");
  await sleep(300);
  const delBusy = await api("DELETE", "/workspaces/7/chats/71");
  ok(delBusy.status === 409 && /выполняется поручение/.test(delBusy.data.error) && existsSync(draft7(71)), "delete chat: refused (409) while its run holds the draft, nothing removed");
  await finished(busy71);
  mkdirSync(join(ROOT, "archive", "7", "71"), {recursive: true});
  writeFileSync(join(ROOT, "archive", "7", "71", "leftover.txt"), "x");
  const del71 = await api("DELETE", "/workspaces/7/chats/71");
  const trashed71 = readdirSync(join(ROOT, "trash", "chats")).find(n => n.startsWith("7-71-"));
  ok(del71.status === 200 && del71.data.deleted && !existsSync(join(ROOT, "projects", "7", "chats", "71")) && !existsSync(join(ROOT, "archive", "7", "71"))
    && !existsSync(join(ROOT, "chats", "71.json")) && trashed71 && existsSync(join(ROOT, "trash", "chats", trashed71, "draft", "work", "site", "c71.txt")),
    "delete chat: draft, engine folder and archive leave the project (to the chat trash), its mapping is removed");
  ok(git(join(ROOT, "projects", "7", "repo.git"), "branch", "--list", "chat/71").trim() === "" && readFileSync(join(ROOT, "projects", "7", "current", "site", "c71.txt"), "utf8") === "C",
    "delete chat: its branch leaves repo.git, what was transferred stays in the project");
  ok((await api("GET", "/workspaces/7/chats/71/index")).status === 404 && (await api("DELETE", "/workspaces/7/chats/71")).status === 200, "a deleted chat has no draft; a repeated delete is harmless");
  const u7 = await api("GET", "/workspaces/7/usage?fresh=1");
  ok(!u7.data.chats.some(c => c.chat === 71), "a deleted chat no longer counts in the project's place");
  const hkKeep = await api("POST", "/control/housekeeping");
  ok(hkKeep.data.purgedChats === 0 && existsSync(join(ROOT, "trash", "chats", trashed71)), "the chat trash is kept until deletedChatDays (one request never removes it for good)");
  const chatState = join(ROOT, "trash", "chats", trashed71, "state.json");
  writeFileSync(chatState, JSON.stringify({...JSON.parse(readFileSync(chatState, "utf8")), purgeAt: Date.now() - 1000}));
  const hkChat = await api("POST", "/control/housekeeping");
  ok(hkChat.data.purgedChats === 1 && !existsSync(join(ROOT, "trash", "chats", trashed71)), "housekeeping removes a deleted chat's folders after their term");

  // The project trash.
  const stored7 = await api("PUT", "/store/7", {body: Buffer.from("вложение проекта 7")});
  const busy72 = record(72, "#fwrite=site/c72.txt:D #sleep=2", {site: 7});
  await deliver(busy72);
  await waitFor(() => busy72.status === "running", 5000, "run of chat 72 started");
  await sleep(300);
  const trashBusy = await api("POST", "/workspaces/7/trash", {body: {user: 5}});
  ok(trashBusy.status === 409 && /выполняются поручения/.test(trashBusy.data.error) && trashBusy.data.chats.includes(72) && existsSync(join(ROOT, "projects", "7")),
    "trash: refused (409, which chats) while a run of the project holds a draft; nothing moved");
  const other6 = record(3, "#fwrite=site/other.txt:O #sleep=1");
  await deliver(other6);
  await finished(busy72);
  const t7 = await api("POST", "/workspaces/7/trash", {body: {user: 5, reason: "deleted"}});
  const id7 = t7.data.trash?.id;
  ok(t7.status === 200 && t7.data.state === "trashed" && /^7-[0-9]{13}$/.test(id7) && !existsSync(join(ROOT, "projects", "7")) && !existsSync(join(ROOT, "store", "7")) && !existsSync(join(ROOT, "archive", "7"))
    && existsSync(join(ROOT, "trash", "projects", id7, "project", "repo.git", "HEAD")) && t7.data.trash.chats.includes(70) && t7.data.trash.chats.includes(72),
    "trash: folder, archive and store of the project move to the trash; the answer lists its chats");
  ok(t7.data.trash.purgeAt - t7.data.trash.trashedAt === 30 * DAY && t7.data.trash.bytes > 0 && !JSON.stringify(t7.data).includes(dir.replace(/\\/g, "\\\\")), "trash: kept 30 days by default; numbers only, no folder of this machine");
  await finished(other6);
  ok(other6.status === "succeeded", "a run of another project was not disturbed by the trash");
  const list7 = await api("GET", "/trash?project=7");
  ok(list7.status === 200 && list7.data.items.length === 1 && list7.data.items[0].id === id7 && list7.data.items[0].reason === "deleted", "trash list: the entry, its reason and dates");
  const gone72 = await runOnce(72, "#fread=site/c72.txt", {site: 7});
  ok(gone72.status === "failed" && /^Файлы этого чата удалены вместе с проектом/.test(gone72.finish.text), "a run of a chat of the trashed project: the files are gone — said as it is");
  const idx72 = await api("GET", "/workspaces/7/chats/72/index");
  ok(idx72.status === 410 && idx72.data.reason === "removed", "file operations of such a chat: 410 «removed»");
  ok((await api("GET", "/store/7/" + stored7.data.sha256)).status === 404, "attachments of the trashed project are not served");
  const fresh7 = await api("GET", "/workspaces/7/index");
  ok(fresh7.status === 200 && fresh7.data.files.every(f => f.path === ".gitignore"), "the project's number is free: a listing opens a new, empty project");
  const back7 = await api("POST", "/trash/" + id7 + "/restore");
  ok(back7.status === 200 && back7.data.state === "restored" && readFileSync(join(ROOT, "projects", "7", "current", "site", "c71.txt"), "utf8") === "C"
    && existsSync(join(draft7(72), "site", "c72.txt")) && (await api("GET", "/trash?project=7")).data.items.length === 0,
    "restore: an empty project opened meanwhile gives its place back; files, drafts and the store return");
  ok((await api("GET", "/store/7/" + stored7.data.sha256, {raw: true})).data.toString("utf8") === "вложение проекта 7" && (await runOnce(72, "#fread=site/c72.txt", {site: 7})).status === "succeeded",
    "after the restore attachments read again and the chats work with their drafts");
  ok((await api("POST", "/trash/" + id7 + "/restore")).status === 404 && (await api("POST", "/trash/x/restore")).status === 404, "restore of an entry no longer in the trash: 404");
  // A new project with files after the trash blocks the restore (nothing is overwritten).
  const t7b = await api("POST", "/workspaces/7/trash", {body: {user: 5}});
  await api("PUT", fileUrl(null, "new.txt", 7), {body: Buffer.from("новый"), headers: {"x-skeeks-ai-user": "5"}});
  const blocked = await api("POST", "/trash/" + t7b.data.trash.id + "/restore");
  ok(blocked.status === 409 && /появились новые файлы/.test(blocked.data.error) && readFileSync(join(ROOT, "projects", "7", "current", "new.txt"), "utf8") === "новый",
    "restore refused (409, what to do) when the project got new files after the trash; the new files are untouched");
  const hkTrash = await api("POST", "/control/housekeeping");
  ok(hkTrash.data.purgedProjects === 0 && existsSync(join(ROOT, "trash", "projects", t7b.data.trash.id)), "the trash is kept until its term: no request removes it for good");
  const st7b = join(ROOT, "trash", "projects", t7b.data.trash.id, "state.json");
  writeFileSync(st7b, JSON.stringify({...JSON.parse(readFileSync(st7b, "utf8")), purgeAt: Date.now() - 1000}));
  const hkPurge = await api("POST", "/control/housekeeping");
  ok(hkPurge.data.purgedProjects === 1 && !existsSync(join(ROOT, "trash", "projects", t7b.data.trash.id)) && readdirSync(join(ROOT, "trash")).every(n => !n.startsWith(".purge-")),
    "housekeeping removes a trashed project for good after its term");
  ok((await api("GET", "/workspaces/7/chats/72/index")).status === 410, "chats of a project removed by its term keep answering «files removed»");

  // A crash in the middle of a trash and of a restore: finished forward when the executor starts — never half a project.
  await runOnce(80, "#fwrite=site/p8.txt:P", {site: 8});
  await api("PUT", "/store/8", {body: Buffer.from("вложение проекта 8")});
  const crashId = "8-" + Date.now();
  mkdirSync(join(ROOT, "trash", "projects", crashId), {recursive: true});
  writeFileSync(join(ROOT, "trash", "projects", crashId, "state.json"), JSON.stringify({state: "trashing", project: 8, id: crashId, trashedAt: Date.now(), purgeAt: Date.now() + 30 * DAY, reason: "site_deleted", chats: [80]}));
  const {renameSync} = await import("node:fs");
  renameSync(join(ROOT, "projects", "8"), join(ROOT, "trash", "projects", crashId, "project"));
  mkdirSync(join(ROOT, "trash", "projects", "8-1000000000000"), {recursive: true});
  await restart({});
  ok(!existsSync(join(ROOT, "store", "8")) && existsSync(join(ROOT, "trash", "projects", crashId, "store")) && JSON.parse(readFileSync(join(ROOT, "trash", "projects", crashId, "state.json"), "utf8")).state === "trashed"
    && JSON.parse(readFileSync(join(ROOT, "chats", "80.json"), "utf8")).removed === crashId, "crash during a trash (folder moved, store not): finished at start — store moved, chat marked, state «trashed»");
  const st8 = join(ROOT, "trash", "projects", crashId, "state.json");
  writeFileSync(st8, JSON.stringify({...JSON.parse(readFileSync(st8, "utf8")), state: "restoring"}));
  renameSync(join(ROOT, "trash", "projects", crashId, "project"), join(ROOT, "projects", "8"));
  await restart({});
  ok(existsSync(join(ROOT, "projects", "8", "repo.git", "HEAD")) && existsSync(join(ROOT, "store", "8")) && !existsSync(join(ROOT, "trash", "projects", crashId))
    && !JSON.parse(readFileSync(join(ROOT, "chats", "80.json"), "utf8")).removed, "crash during a restore (folder back, store not): finished at start — store back, chat unmarked, entry gone");
  ok((await runOnce(80, "#fread=site/p8.txt", {site: 8})).status === "succeeded", "after both crashes the project works with its draft");
  await api("POST", "/control/housekeeping");
  const junk = join(ROOT, "trash", "projects", "8-1000000000000");
  ok(existsSync(junk), "a trash folder without a journal younger than an hour is left (it may be one being written)");
  utimesSync(junk, old, old);
  const hkJunk = await api("POST", "/control/housekeeping");
  ok(!existsSync(junk) && hkJunk.data.unfinished === 1, "an older trash folder without a journal holds nothing and is removed");

  // Files from the old CRM database: one commit, existing files kept, repeating changes nothing.
  await api("PUT", fileUrl(null, "design/x.css", 9), {body: Buffer.from("у сотрудника"), headers: {"x-skeeks-ai-user": "5"}});
  const b64 = t => Buffer.from(t).toString("base64");
  const imp = await api("POST", "/workspaces/9/import", {body: {user: 5, files: [{path: "design/x.css", base64: b64("из базы")}, {path: "design/y.html", base64: b64("<p>y</p>")}]}});
  const repo9 = join(ROOT, "projects", "9", "repo.git"), cur9 = n => readFileSync(join(ROOT, "projects", "9", "current", ...n.split("/")), "utf8");
  ok(imp.status === 200 && imp.data.state === "imported" && imp.data.added.includes("design/y.html") && imp.data.conflicts[0]?.savedAs === "from-database/design/x.css"
    && cur9("design/x.css") === "у сотрудника" && cur9("from-database/design/x.css") === "из базы" && subjects(repo9, "main")[0] === "Перенос из базы CRM",
    "import: one commit «Перенос из базы CRM»; a file already in the project is kept, the database's version goes to from-database/");
  const imp2 = await api("POST", "/workspaces/9/import", {body: {user: 5, files: [{path: "design/x.css", base64: b64("из базы")}, {path: "design/y.html", base64: b64("<p>y</p>")}]}});
  ok(imp2.status === 200 && imp2.data.state === "nothing" && imp2.data.same.length === 2 && subjects(repo9, "main")[0] === "Перенос из базы CRM", "import repeated: nothing changes");
  ok((await api("POST", "/workspaces/9/import", {body: {files: [{path: "../x", base64: b64("x")}]}})).status === 400, "import: paths are checked like any other");

  // --- a project with its own number (service 1.3.0): the folder by the project, the CRM's content by the chat's site ---
  const OWN = 1000001, own = (chat, message, extra = {}) => runOnce(chat, message, {project: OWN, crmSite: 6, ...extra});
  const p1 = await own(900, "Страница #fwrite=own.txt:своё #read=site_template_examples");
  ok(p1.status === "succeeded" && readFileSync(join(ROOT, "projects", String(OWN), "chats", "900", "work", "own.txt"), "utf8") === "своё"
    && !existsSync(join(ROOT, "projects", "6", "chats", "900")), "project.kind «project»: the draft lies under the project's own number, not under the site");
  ok(service.trees.length === 1 && service.trees[0].cms_site_id === 6, "the CRM's content is read by the chat's real site, not by the number of the project");
  const p2 = await own(901, "x #fwrite=a.txt:1", {answered: 1000002});
  ok(p2.status === "failed" && /другому проекту/.test(p2.finish.text) && !existsSync(join(ROOT, "projects", String(OWN), "chats", "901")), "the chat is in another project of the service: refused without steps");
  const p3 = await own(902, "x", {project: 6, answered: null});
  ok(p3.status === "failed", "a chat without ai_project_id never passes for a project whose number is the site's");
  const shaOf = createHash("sha256").update("файл").digest("hex");
  await api("PUT", "/store/" + OWN, {body: Buffer.from("файл")});
  const slow = record(900, "Долго #sleep=2", {project: OWN, crmSite: 6});
  await deliver(slow);
  await waitFor(() => slow.status === "running", 5000, "the slow run works");
  const during = await api("POST", "/workspaces/" + OWN + "/chats/900/move", {body: {project: 1000003, user: 5, attachments: []}});
  ok(during.status === 409 && during.data.reason === "busy", "POST …/move during a run: 409, reason busy");
  await finished(slow);
  await sleep(300);
  const mv = await api("POST", "/workspaces/" + OWN + "/chats/900/move", {body: {project: 1000003, user: 5, attachments: [shaOf]}});
  ok(mv.status === 200 && mv.data.state === "moved" && mv.data.attachments === 1 && mv.data.draft.changed === 1, "POST …/move: the draft and the attachments go to the other project");
  ok((await api("GET", "/workspaces/" + OWN + "/chats/900/index")).status === 404 && (await api("GET", fileUrl(900, "own.txt", 1000003), {raw: true})).data.toString() === "своё"
    && (await api("GET", "/store/1000003/" + shaOf, {raw: true})).data.toString() === "файл", "the files answer at the new project only");
  const p4 = await runOnce(900, "Дальше #fread=own.txt", {project: 1000003, crmSite: 6});
  ok(p4.status === "succeeded" && /своё/.test(p4.finish.text), "the next run works in the new project on the same files");
  ok((await api("POST", "/workspaces/1000003/chats/900/move", {body: {project: "x"}})).status === 400, "POST …/move without a project: 400");

  const leaks = journal.filter(l => l.includes(KEY) || l.includes(TOKEN) || l.includes("Привет") || l.includes("#fwrite"));
  ok(leaks.length === 0, "journal: no keys, tokens, file contents or message texts");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks — first run creates the draft, next run continues it, commit per run, paths and links refused, transfer, two chats side by side, divergence with «mine»/«project», refresh from the project (fast-forward, divergence, «agent», «mine», «project»), uploads and deletes, the store of attachments, attachments in the draft, selective transfer, per-file resolutions, crash and graceful restart in the middle of a run, one project per chat, storage (usage, two-pass store cleanup, draft archive and return, housekeeping, quotas, disk), life cycle (dropped ignored files told after the archive, deleted chats, project trash, restore, term, crash in the middle, import from the database), journal.");
} catch (error) {
  console.log(error.message);
  console.log("--- journal (last 40) ---\n" + journal.slice(-40).join("\n"));
  executor?.kill("SIGKILL");
  process.exitCode = 1;
} finally {
  fake.close();
  await sleep(300);
  rmSync(dir, {recursive: true, force: true});
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
