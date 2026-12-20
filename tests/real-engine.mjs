/**
 * A manual check of a REAL engine in the folder mode, without a CRM: a fake service (bridge + two REST
 * operations) in this process, the executor as a child process, one chat. Not part of the counted scenarios:
 * it needs the engine's program, its sign-in and the network, and spends the account's limit.
 *
 *   node tests/real-engine.mjs --engine=<key> --settings=<file.json> [--mode=none|linux] [--keep=<folder>] "message" ["second message" …]
 *
 * <file.json> — the settings of the engine as in executor.json, e.g.
 *   {"mode": "folder", "bin": "/usr/local/bin/codex", "auth": {"type": "subscription", "dir": "~/.codex"}, "network": {"allow": ["chatgpt.com"]}}
 * An optional key "sandbox" in the same file is merged into the sandbox section (gateway providers, readOnlyPaths).
 * Every message is one run of the same chat. Prints the progress events, the answer, the usage, the commits of
 * the draft and its files. The folders stay in --keep (default: a temporary folder that is removed).
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync, mkdirSync} from "node:fs";
import {tmpdir, homedir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";

const arg = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
const messages = process.argv.slice(2).filter(a => !a.startsWith("--"));
const engineKey = arg("engine"), settingsFile = arg("settings");
if (!engineKey || !settingsFile || !messages.length) { console.log("usage: node tests/real-engine.mjs --engine=<key> --settings=<file.json> \"message\" …"); process.exit(2); }
const MODE = arg("mode") ?? (process.platform === "linux" ? "linux" : "none");
const BIN = fileURLToPath(new URL("../bin/skeeks-ai-executor.mjs", import.meta.url));
const keep = arg("keep") ? resolve(arg("keep")) : null;
if (keep) mkdirSync(keep, {recursive: true});
// In the closed environment the folders lie in ~/tmp (not on a tmpfs of another user), created when missing.
if (!keep && MODE === "linux") mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = keep ?? mkdtempSync(join(MODE === "linux" ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-real-"));
if (!keep) process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
const KEY = randomBytes(24).toString("hex"), TOKEN = randomBytes(24).toString("hex");
const {sandbox: sandboxExtra = {}, ...engineSettings} = JSON.parse(readFileSync(settingsFile, "utf8"));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const runs = new Map();
const tasks = [{id: 501, name: "Обновить главную страницу", status: "в работе"}, {id: 502, name: "Проверить форму заявки", status: "новая"}];
const fake = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  const url = new URL(req.url, "http://fake");
  if (req.headers.authorization !== "Bearer " + TOKEN) return send(401, {});
  if (url.pathname === "/ai-chat-store/index") {
    const data = JSON.parse(text), r = runs.get(data.run);
    if (!r || r.lease !== data.lease) return send(403, {});
    if (r.finish) return send(200, {done: true});
    switch (data.op) {
      case "agentStart": return send(200, {message: r.message, messageId: 1, confirmed: r.confirmed ?? null, state: r.state, cancel: false, model: arg("model") ?? null, effort: null, redelivered: false,
        knowledge: {globalRules: "Отвечай кратко.", skills: [], projectRules: "", projectSkills: ""}});
      case "get": return send(200, {id: 1, site_id: 6, owner_id: 1, engine: engineKey, engine_sessions: {}, catalog_revs: {}, history: [], files: [], company_id: null, pending: null});
      case "agentEvent": console.log("  · " + data.type + ": " + data.text); return send(200, {cancel: false, notes: []});
      case "agentHeartbeat": return send(200, {cancel: false, notes: []});
      case "agentClaimWrite": if (r.state.claimed) return send(200, {claimed: false}); r.state.claimed = true; return send(200, {claimed: true});
      case "agentWriteResult": r.state.outcome = data.outcome; return send(200, r.state);
      case "workspaceIndex": console.log("  · изменено в черновике: " + data.changes.map(c => c.op + " " + c.path).join(", ")); return send(200, {saved: true});
      case "bindEngine": console.log("  · сессия движка привязана к чату"); return send(200, {ok: true});
      case "agentFinish": r.finish = data; return send(200, {done: true});
      default: return send(200, {});
    }
  }
  if (url.pathname.startsWith("/cms/rest-api/tools")) {
    const name = url.pathname.slice("/cms/rest-api/tools/".length);
    console.log("  · REST " + req.method + " " + name);
    if (name === "index") return send(200, {success: true, tools: [
      {name: "cms_task_list", required_scope: "cms.task.read", description: "Список задач сотрудника"},
      {name: "cms_task_create", required_scope: "cms.task.write", description: "Создать задачу"}]});
    if (req.method === "GET") return send(200, {success: true, tool: {name, description: "", inputSchema: {type: "object", properties: {name: {type: "string"}, limit: {type: "integer"}}}}});
    if (name === "cms_task_list") return send(200, {success: true, data: {items: tasks, total: tasks.length}});
    if (name === "cms_task_create") { const id = 600 + tasks.length; tasks.push({id, ...JSON.parse(text || "{}"), status: "новая"}); return send(200, {success: true, data: {id}}); }
    if (name === "cms_ai_current_user_get") return send(200, {success: true, data: {id: 1, name: "Проверяющий"}});
    return send(404, {});
  }
  send(404, {});
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const SERVICE = "http://127.0.0.1:" + fake.address().port;
const PORT = 19900 + Math.floor(Math.random() * 90);
const keyFile = join(dir, "bridge.key");
writeFileSync(keyFile, KEY + "\n");
try { chmodSync(keyFile, 0o600); } catch {}
const config = {
  listen: {host: "127.0.0.1", port: PORT}, service: {url: SERVICE, bridgeKeyFile: keyFile},
  runs: {maxConcurrent: 1, heartbeatSeconds: 5, contactTimeoutSeconds: 60, drainSeconds: 5},
  engines: {[engineKey]: {enabled: true, ...engineSettings}}, browser: {enabled: false},
  workspaces: {root: join(dir, "workspaces")},
  sandbox: {mode: MODE, ...sandboxExtra},
  log: {level: arg("log") ?? "info"},
};
writeFileSync(join(dir, "executor.json"), JSON.stringify(config, null, 2));
const journal = [];
const executor = spawn(process.execPath, [BIN, "serve", "--config", join(dir, "executor.json")], {stdio: ["ignore", "pipe", "pipe"]});
executor.stdout.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
executor.stderr.setEncoding("utf8").on("data", d => journal.push("STDERR " + d));
let code = 0;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch("http://127.0.0.1:" + PORT + "/health/live")).ok) break; } catch {} await sleep(150); if (executor.exitCode !== null) throw new Error("исполнитель не запустился"); }
  let pending = null, id = 0;
  for (const message of messages) {
    const r = {id: ++id, lease: randomBytes(32).toString("base64url"), message: message === "CONFIRM" ? runs.get(id - 1).message : message, state: {}, confirmed: message === "CONFIRM" ? pending : null, finish: null};
    runs.set(r.id, r);
    console.log("\n=== поручение " + r.id + ": " + (message === "CONFIRM" ? "подтверждение действия " + pending?.tool : message));
    const started = Date.now();
    const response = await fetch("http://127.0.0.1:" + PORT + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + TOKEN, "x-skeeks-ai-bridge": KEY},
      body: JSON.stringify({version: 1, run: r.id, chat: 1, lease: r.lease, project: {kind: "site", id: 6}, workspace: {project: 6, chat: 1, mode: "project"}, target: {kind: "crm", url: SERVICE},
        timeLimitSeconds: Number(arg("limit")) || 600})});
    if (response.status !== 202) throw new Error("передача: " + response.status + " " + await response.text());
    while (!r.finish) { await sleep(300); if (executor.exitCode !== null) throw new Error("исполнитель завершился"); }
    const f = r.finish;
    console.log("--- " + (f.canceled ? "остановлено" : f.failed ? "ошибка" : "готово") + " за " + Math.round((Date.now() - started) / 1000) + " с" + (f.pending ? "; ждёт подтверждения: " + f.pending.tool + " " + JSON.stringify(f.pending.args) : ""));
    console.log(f.text);
    if (f.usage) console.log("--- расход: вызовов " + f.usage.calls + ", инструментов " + f.usage.tools + ", вход " + f.usage.input + " (из кеша " + f.usage.cached + "), выход " + f.usage.output + ", модель " + (f.usage.model || "?") + (f.usage.costKnown ? ", $" + f.usage.costUsd : ""));
    pending = f.pending ?? null;
    if (f.failed) code = 1;
  }
  const chatDir = join(dir, "workspaces", "projects", "6", "chats", "1");
  console.log("\n=== Git черновика\n" + spawnSync("git", ["--git-dir=" + join(chatDir, "git"), "log", "--format=%h %s", "--name-status"], {encoding: "utf8"}).stdout.trim());
} catch (error) {
  console.log("СБОЙ: " + error.message);
  code = 1;
} finally {
  if (code || arg("journal")) console.log("--- журнал исполнителя (конец)\n" + journal.slice(-25).join("\n"));
  await fetch("http://127.0.0.1:" + PORT + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": KEY}}).catch(() => {});
  await sleep(800);
  executor.kill("SIGKILL");
  fake.close();
  if (!keep) { await sleep(300); try { rmSync(dir, {recursive: true, force: true}); } catch {} } else console.log("\nПапки оставлены: " + dir);
  setTimeout(() => process.exit(code), 200);
}
