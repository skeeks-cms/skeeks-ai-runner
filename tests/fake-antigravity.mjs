#!/usr/bin/env node
/**
 * A test double of Antigravity CLI (`agy`) as an engine in the folder mode (tests/folder-scenarios.mjs): one turn of
 * `--input-format stream-json --output-format stream-json` with the prompt as a `user` event on stdin. The events and their fields
 * are those of the publisher's documentation of 1.5.30 (2026-12-25), not a recording of the real program. Words of the request:
 *
 *   FAKE:longtool   the second call starts a command that never ends      FAKE:search    tries search_web through the written hook
 *   FAKE:spent      the individual quota is over (reset in 2h0m30s)       FAKE:spentno   the same without a time
 *   FAKE:credits    the bought credits are over                           FAKE:busy      the model is overloaded
 *   FAKE:burst      too many requests                                     FAKE:waiting   the program waits for an answer
 *   FAKE:nosteps    the tokens only in the result                         FAKE:propose={…} memory_propose (fake-propose.mjs)
 *
 * Like the program, a step's usage comes with ACTIVE and again with DONE, and the result has the totals of the whole conversation
 * (the earlier runs too: the worst reading of the documentation). Every launch first checks what the executor must give it.
 */
import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {proposeMemory} from "./fake-propose.mjs";

const args = process.argv.slice(2), value = name => args.includes(name) ? args[args.indexOf(name) + 1] : null;
if (args.includes("--version")) { console.log("agy 1.5.30-fake"); process.exit(0); }
const out = event => process.stdout.write(JSON.stringify(event) + "\n");
let text = "";
for await (const part of process.stdin) text += part;

const data = join(process.env.HOME, ".gemini", "antigravity-cli"), config = join(process.env.HOME, ".gemini", "config");
if (!existsSync(join(data, "antigravity-oauth-token"))) { process.stderr.write("error: authentication required. Run `agy login` first.\n"); process.exit(1); }
const read = (...path) => JSON.parse(readFileSync(join(...path), "utf8"));
const settings = read(data, "settings.json"), hooks = read(config, "hooks.json"), server = read(config, "mcp_config.json").mcpServers.skeeks;
const lines = text.trim().split("\n"), prompt = lines.length === 1 ? JSON.parse(lines[0]).message.content : "";
const broken = [];
if (value("--input-format") !== "stream-json" || value("--output-format") !== "stream-json" || value("--mode") !== "accept-edits" || !prompt) broken.push("arguments " + args.join(" "));
if (args.some(a => ["-p", "--dangerously-skip-permissions", "--sandbox"].includes(a))) broken.push("a forbidden flag");
if (settings.useG1Credits !== false || !["read_url(*)", "execute_url(*)"].every(rule => settings.permissions.deny.includes(rule))) broken.push("settings");
if (process.env.AGY_CLI_DISABLE_AUTO_UPDATE !== "true") broken.push("updates are on");
for (const name of ["SKEEKS_AI_EXECUTOR_CONFIG", "GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL"]) if (process.env[name]) broken.push("variable " + name);

const id = value("--conversation") ?? "11111111-2222-4333-8444-" + String(Date.now()).padStart(12, "0");
const usage = (input, cached, output) => ({input_tokens: input, output_tokens: output, thinking_tokens: Math.floor(output / 2), cache_read_tokens: cached, total_tokens: input + output});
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

say("", 1000, 800, 10);
const command = CommandLine => ({step_type: "tool", tool_name: "run_command", tool_info: {name: "run_command", parameters: {CommandLine}}});
step({state: "ACTIVE", ...command("echo один")});
step({state: "DONE", ...command("echo один")}); index++;
if (/FAKE:longtool/.test(prompt)) {
  say("Запускаю долгую команду sleep 3600", 1500, 1200, 30);
  step({state: "ACTIVE", ...command("sleep 3600")});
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
more += await proposeMemory(prompt, server.serverUrl, server.headers.Authorization.slice(7));
const answer = "Подставной Antigravity: готово, модель " + value("--model") + "." + more;
say(answer, 2000, 1500, 40);
end("SUCCESS", answer);
