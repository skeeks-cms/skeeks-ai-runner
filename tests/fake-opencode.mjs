#!/usr/bin/env node
/**
 * A test double of OpenCode 2 as an engine in the folder mode (tests/folder-scenarios.mjs): `run --format json … [--session
 * <id>]` with the prompt on stdin. Like the program, every model call is saved as an `assistant` message with its tokens and
 * cost in its session database (XDG_DATA_HOME/opencode/opencode.db) when the call ends, while the step's line with the
 * tokens reaches the output only after the step's tools. Words of the request: FAKE:longtool — the second call starts a
 * tool that never ends (a stop finds its tokens only in the database); otherwise one call and an answer.
 * FAKE:spent — the free limit is spent: the program's `error` line with `retryAfterMs`, exit 1.
 * FAKE:propose={…} — call memory_propose with this JSON (fake-propose.mjs).
 * Needs node:sqlite (Node 22.13 or newer).
 */
import {mkdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {proposeMemory} from "./fake-propose.mjs";

const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.4.6-fake"); process.exit(0); }
const out = event => process.stdout.write(JSON.stringify(event) + "\n");
let prompt = "";
for await (const part of process.stdin) prompt += part;
const session = args.includes("--session") ? args[args.indexOf("--session") + 1] : "ses_fake" + Date.now();
const folder = join(process.env.XDG_DATA_HOME, "opencode");
mkdirSync(folder, {recursive: true});
const db = new DatabaseSync(join(folder, "opencode.db"));
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS session_v2 (id text PRIMARY KEY, parent_id text);" +
  "CREATE TABLE IF NOT EXISTS session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, time_created integer NOT NULL, data text NOT NULL);" +
  "CREATE TABLE IF NOT EXISTS account (id text PRIMARY KEY, access_token text NOT NULL)");
db.prepare("INSERT OR IGNORE INTO session_v2 VALUES (?, NULL)").run(session);
if (/FAKE:spent/.test(prompt)) {
  out({type: "error", sessionID: session, error: {type: "provider.free-limit", status: 429, retryAfterMs: 7200000,
    message: "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models."}});
  process.exit(1);
}
let n = 0;
const call = (input, read, output, cost) => {
  const tokens = {input, output, reasoning: 0, cache: {read, write: 0}};
  db.prepare("INSERT INTO session_message VALUES (?, ?, 'assistant', ?, ?)").run("msg_" + Date.now() + "_" + (++n), session, Date.now(),
    JSON.stringify({tokens, cost, model: {id: "fake-free", providerID: "opencode"}, finish: "tool-calls"}));
  return {tokens, cost};
};
out({type: "step_start", sessionID: session, part: {type: "step-start", sessionID: session}});
const first = call(200, 800, 10, 0.001);
out({type: "tool_use", sessionID: session, part: {type: "tool", tool: "bash", sessionID: session, state: {status: "completed", input: {command: "echo один"}}}});
out({type: "step_finish", sessionID: session, part: {type: "step-finish", sessionID: session, ...first}});
if (/FAKE:longtool/.test(prompt)) {
  out({type: "step_start", sessionID: session, part: {type: "step-start", sessionID: session}});
  call(300, 1200, 30, 0.002);
  out({type: "tool_use", sessionID: session, part: {type: "tool", tool: "bash", sessionID: session, state: {status: "running", input: {command: "sleep 3600"}}}});
  await new Promise(resolve => setTimeout(resolve, 3600 * 1000));
}
const server = JSON.parse(readFileSync(join(process.env.XDG_CONFIG_HOME, "opencode", "opencode.json"), "utf8")).mcp.servers.skeeks;
out({type: "text", sessionID: session, part: {id: "t1", type: "text", text: "Подставной OpenCode: готово." + await proposeMemory(prompt, server.url, server.headers.Authorization.slice(7))}});
db.close();
process.exit(0);
