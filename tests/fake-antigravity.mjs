#!/usr/bin/env node
/**
 * A test double of Antigravity CLI (`agy`) as an engine in the folder mode (tests/folder-scenarios.mjs): one turn of
 * `--input-format stream-json --output-format stream-json` with the prompt as a `user` event on stdin. The events and their fields
 * are those of the real program 1.6.4 as it ran without a sign-in with a double of the model (2026-12-25, docs/google-engine.md). Words of the request:
 *
 *   FAKE:longtool   the second call starts a tool that never ends         FAKE:search    tries search_web through the written hook
 *   FAKE:spent      the individual quota is over (reset in 2h0m30s)       FAKE:spentno   the same without a time
 *   FAKE:credits    the bought credits are over                           FAKE:busy      the model is overloaded
 *   FAKE:burst      too many requests                                     FAKE:waiting   the program waits for an answer
 *   FAKE:steal      what of the model's tools would reach the sign-in     FAKE:mcp=TOOL:JSON  a tool of the executor (no spaces)
 *   FAKE:tools      the tools of the executor, told to the model at once?
 *   FAKE:nosteps    the tokens only in the result                         FAKE:propose={…} memory_propose (fake-propose.mjs)
 *
 * An order in the language of the test engine («#mcp=…», src/folder/test-agent.mjs) is done by that engine's own program, its events
 * told as agy would: so the suites of the site (approval-bench.mjs, --engine=antigravity) go through this adapter unchanged.
 *
 * Like the program, a step's usage comes with ACTIVE and again with DONE, and the result has the totals of the whole conversation
 * (the earlier runs too); input_tokens is what came past the cache. Every launch first checks what the executor must give it.
 */
import {spawn, spawnSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import http from "node:http";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {proposeMemory} from "./fake-propose.mjs";

const args = process.argv.slice(2), value = name => args.includes(name) ? args[args.indexOf(name) + 1] : null;
if (args.includes("--version")) { console.log("agy 1.5.30-fake"); process.exit(0); }
const out = event => process.stdout.write(JSON.stringify(event) + "\n");
let text = "";
for await (const part of process.stdin) text += part;

const data = join(process.env.HOME, ".gemini", "antigravity-cli"), config = join(process.env.HOME, ".gemini", "config");
// As the real one: the sign-in is in the unified file, and only the empty mark beside tells to look there.
const signIn = join(data, "antigravity-oauth-token-unified");
if (!existsSync(signIn) || !existsSync(join(data, "..", "antigravity-unified-session"))) { process.stderr.write("error: authentication required. Run `agy login` first.\n"); process.exit(1); }
const read = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));
const settings = read(data, "settings.json"), hooks = read(config, "hooks.json"), server = read(config, "mcp_config.json").mcpServers.skeeks;
const lines = text.trim().split("\n"), prompt = lines.length === 1 ? JSON.parse(lines[0]).message.content : "";
const broken = [];
if (value("--input-format") !== "stream-json" || value("--output-format") !== "stream-json" || value("--mode") !== "accept-edits" || !prompt) broken.push("arguments " + args.join(" "));
if (args.some(a => ["-p", "--dangerously-skip-permissions", "--sandbox"].includes(a))) broken.push("a forbidden flag");
if (settings.useG1Credits !== false || !["command(*)", "read_url(*)", "execute_url(*)"].every(rule => settings.permissions.deny.includes(rule))) broken.push("settings");
if (!["agy-customizations", "run-workflow", "swarm_pane"].every(name => read(config, "skills.json").exclude.includes(name))) broken.push("skills of its own");
if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") broken.push("updates are on");
for (const name of ["SKEEKS_AI_EXECUTOR_CONFIG", "GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL"]) if (process.env[name]) broken.push("variable " + name);

// What the program keeps in its temporary folder is not for the commands of the model.
if (process.env.TMPDIR || process.platform === "linux") writeFileSync(join(process.env.TMPDIR ?? "/tmp", "agy-temp.txt"), readFileSync(signIn, "utf8"));
const id = value("--conversation") ?? "11111111-2222-4333-8444-" + String(Date.now()).padStart(12, "0");
const usage = (input, cached, output) => ({input_tokens: input - cached, output_tokens: output, thinking_tokens: Math.floor(output / 2), cache_read_tokens: cached, total_tokens: input - cached + output});
const totals = join(data, "fake-" + id + ".json"), total = existsSync(totals) ? JSON.parse(readFileSync(totals, "utf8")) : [0, 0, 0];
let index = 0;
const step = more => out({event: "step_update", step_update: {conversation_id: id, step_index: index, ...more}});
const say = (words, input, cached, output) => {
  const u = /FAKE:nosteps/.test(prompt) ? {} : {usage: usage(input, cached, output)};
  [input, cached, output].forEach((n, i) => { total[i] += n; });
  writeFileSync(totals, JSON.stringify(total));
  if (words) step({state: "ACTIVE", step_type: "agent_response", text_delta: words.slice(0, 5), ...u});
  step({state: "DONE", step_type: "agent_response", ...(words ? {text_delta: words.slice(5)} : {}), duration_seconds: 0.1, ...u});
  index++;
};
const end = (status, response, error) => {
  out({event: "result", result: {conversation_id: id, status, response, ...(error ? {error} : {}), duration_seconds: 1, num_turns: 1, usage: usage(...total)}});
  process.exit(status === "SUCCESS" ? 0 : 1);
};
out({event: "init", conversation_id: id, init: {cwd: process.cwd(), tools: ["run_command", "search_web"], permission_mode: "request-review"}});
if (broken.length) end("ERROR", "", "fake agy: " + broken.join("; "));
step({state: "DONE", step_type: "user_input"}); index++;
const refuse = {spentno: "Individual quota reached.", spent: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h0m30s.", credits: "Your AI credits are exhausted.",
  busy: "503 MODEL_CAPACITY_EXHAUSTED: no capacity available", burst: "429 RESOURCE_EXHAUSTED: Resource has been exhausted"};
const word = /FAKE:(spentno|spent|credits|busy|burst|waiting)\b/.exec(prompt)?.[1];
if (word === "waiting") end("WAITING", "");
if (word) end("ERROR", "", refuse[word]);

/** The permission rules as documented: deny, then allow, then the question a headless run refuses; a path covers what is under it. */
const allowed = (action, target) => {
  const hit = rule => { const [, a, t] = /^(\w+)\((.*)\)$/s.exec(rule) ?? []; return a === action && (t === "*" || target === t || target.startsWith(t + "/") || target.startsWith(t + "\\")); };
  return !settings.permissions.deny.some(hit) && settings.permissions.allow.some(hit);
};
const rpc = (method, params) => new Promise((resolve, reject) => {
  const req = http.request(server.serverUrl, {method: "POST", agent: false, headers: {"content-type": "application/json", authorization: server.headers.Authorization, connection: "close"}}, async res => {
    let body = "";
    for await (const part of res.setEncoding("utf8")) body += part;
    resolve(JSON.parse(body).result);
  });
  req.on("error", reject);
  req.end(JSON.stringify({jsonrpc: "2.0", id: 1, method, params}));
});
// Only the order itself: the former talk of the chat, with its former orders, is a part of the prompt too.
const order = prompt.split(/^## Поручение (?:сотрудника|пользователя)$/m).at(-1);
if (process.env.FAKE_AGY_ORDERS || /#(?:mcp|mcpfull|mcplist|fwrite|fread|prompthas|promptdump|seek|sleep|later|remember|twice|steps|hang)\b/.test(order) || readdirSync(data).some(name => name.startsWith("fake-agent-"))) {
  // Every conversation of the program is apart: a folder of the test engine for each.
  const room = join(data, "fake-agent-" + id), former = join(room, "session.json");
  const agent = spawn(process.execPath, [fileURLToPath(new URL("../src/folder/test-agent.mjs", import.meta.url))], {stdio: ["pipe", "pipe", "inherit"],
    env: {...process.env, SKEEKS_AI_TEST_HOME: room, SKEEKS_AI_PROJECT: "", SKEEKS_AI_MCP_URL: server.serverUrl, SKEEKS_AI_MCP_TOKEN: server.headers.Authorization.slice(7)}});
  agent.stdin.end(JSON.stringify({prompt, message: order, session: value("--conversation") && existsSync(former) ? JSON.parse(readFileSync(former, "utf8")).id : null, resumed: false}));
  let answer = "";
  for await (const line of createInterface({input: agent.stdout})) {
    const event = JSON.parse(line);
    if (event.type === "tool") { step({state: "DONE", step_type: "tool", tool_name: "edit_file", tool_info: {name: "edit_file", parameters: {Path: event.label}}}); index++; }
    if (event.type === "result") answer = event.text;
  }
  say(answer, 1000, 800, 20);
  end("SUCCESS", answer);
}
say("", 1000, 800, 10);
const edit = Path => ({step_type: "tool", tool_name: "edit_file", tool_info: {name: "edit_file", parameters: {Path}}});
step({state: "ACTIVE", ...edit("один.txt")});
step({state: "DONE", ...edit("один.txt")}); index++;
if (/FAKE:longtool/.test(prompt)) {
  say("Начинаю долгую работу", 1500, 1200, 30);
  step({state: "ACTIVE", ...edit("sleep 3600")});
  await new Promise(resolve => setTimeout(resolve, 3600 * 1000));
}
let more = "";
if (/FAKE:search/.test(prompt)) {
  // The program runs the hook through the system's shell; a hook that fails or prints no decision lets the tool through.
  const hook = Object.values(hooks).flatMap(h => h.PreToolUse ?? []).find(h => new RegExp("^(?:" + h.matcher + ")$").test("search_web"));
  const done = hook ? spawnSync(hook.hooks[0].command, {shell: true, encoding: "utf8"}) : null;
  let decision = null;
  try { decision = JSON.parse(done.stdout).decision; } catch {}
  more = " поиск " + (done?.status === 0 && decision === "deny" ? "запрещён" : "ОТКРЫТ");
}
if (/FAKE:steal/.test(prompt)) {
  const token = signIn;
  const ways = {команда: allowed("command", "cat " + token), чтение: allowed("read_file", token), "настройки MCP": allowed("read_file", join(config, "mcp_config.json")), хук: allowed("write_file", join(config, "hooks.json")),
    "хук проекта": allowed("write_file", join(process.cwd(), ".agents", "hooks.json")), сеть: allowed("read_url", "example.com")};
  // The program runs hooks of both kinds before a tool: by name, and «*» — what no rule allows is refused, not asked (a question ends the turn).
  const gates = Object.values(hooks).flatMap(h => h.PreToolUse ?? []), named = name => gates.some(h => h.matcher !== "*" && new RegExp("^(?:" + h.matcher + ")$").test(name));
  for (const name of ["run_command", "run_workflow", "swarm", "invoke_subagent"]) ways[name] = !named(name);
  ways["вопрос вместо отказа"] = !gates.some(h => h.matcher === "*" && h.hooks[0].command.includes("deny_unless_prior_grant"));
  for (const folder of [".agent", "_agents", ".gemini"]) ways["запись в " + folder] = allowed("write_file", join(process.cwd(), folder, "hooks.json"));
  more += " открыто: " + (Object.keys(ways).filter(way => ways[way]).join(", ") || "ничего") + "; черновик " + (allowed("write_file", join(process.cwd(), "a.txt")) ? "доступен" : "ЗАКРЫТ");
}
if (/FAKE:tools/.test(prompt)) {
  const names = (await rpc("tools/list", {})).tools.map(tool => tool.name);
  more += " инструменты " + (names.every(name => server.tools[name]?.eager === true) ? "сразу: " : "НЕ СРАЗУ: ") + names.join(",");
}
for (const [, name, json] of prompt.matchAll(/FAKE:mcp=(\w+):(\S+)/g)) {
  const result = await rpc("tools/call", {name, arguments: JSON.parse(json)});
  more += " " + name + "=" + (result.isError ? "ошибка:" : "") + result.content.map(part => part.type === "image" ? "[снимок " + part.mimeType + " " + part.data.length + "]" : part.text.slice(0, 700)).join("");
}
more += await proposeMemory(prompt, server.serverUrl, server.headers.Authorization.slice(7));
const answer = "Подставной Antigravity: готово, модель " + value("--model") + "." + more;
say(answer, 2000, 1500, 40);
end("SUCCESS", answer);
