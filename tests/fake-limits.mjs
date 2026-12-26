#!/usr/bin/env node
/**
 * A test double of the programs asked for their limits without a run (tests/limits-scenarios.mjs): `app-server` answers as Codex does (the
 * shape — its own schema of 0.180), `usage --json` as Antigravity CLI. What it does is written in the sign-in file: {"do": "ok" | "silent" |
 * "junk" | "signedout" | "old" | "crash" | "other" | "renew", …}. Every launch is counted in {"log"} and checks that nothing of the executor's is given to it.
 */
import {appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {createInterface} from "node:readline";

const args = process.argv.slice(2), codex = args[0] === "app-server";
if (args.includes("--version")) { console.log("fake 1"); process.exit(0); }
const login = codex ? join(process.env.CODEX_HOME, "auth.json") : join(process.env.HOME, ".gemini", "antigravity-cli", "antigravity-oauth-token");
const plan = JSON.parse(readFileSync(login, "utf8")), now = Math.floor(Date.now() / 1000);
const broken = [process.env.SKEEKS_FAKE_SECRET ? "a variable of the executor" : "", readdirSync(process.cwd()).length ? "the folder is not empty" : "", codex || JSON.stringify(args) === '["usage","--json"]' ? "" : "arguments", codex && !readFileSync(join(process.env.CODEX_HOME, "config.toml"), "utf8").includes("plugins = false") ? "config" : ""].filter(Boolean);
if (plan.log) appendFileSync(plan.log, (codex ? "codex " : "agy ") + (broken.join(", ") || "ok") + "\n");
const say = value => process.stdout.write((typeof value === "string" ? value : JSON.stringify(value)) + "\n");
if (plan.do === "crash") { process.stderr.write("panic: token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNlY3JldA owner@example.org\n"); process.exit(3); }
if (plan.do === "silent") setInterval(() => {}, 1000);
else if (codex) {
  const w = (usedPercent, windowDurationMins, resetsAt) => ({usedPercent, windowDurationMins, resetsAt});
  const own = {limitId: "codex", limitName: null, primary: w(plan.used ?? 7, 300, now + 3600), secondary: w(41, 10080, now + 90000), planType: "plus"};
  for await (const line of createInterface({input: process.stdin})) {
    const m = JSON.parse(line);
    if (m.id === 1) { say({id: 1, result: {userAgent: "fake"}}); say({method: "remoteControl/status/changed", params: {}}); }
    if (m.id !== 2 || m.method !== "account/rateLimits/read") continue;
    if (plan.do === "signedout") say({error: {code: -32600, message: "codex account authentication required to read rate limits"}, id: 2});
    else if (plan.do === "old") say({error: {code: -32600, message: "Invalid request: unknown variant `account/rateLimits/read`"}, id: 2});
    else if (plan.do === "junk") say({id: 2, result: {rateLimits: {limitId: "codex", primary: w("7", 300, now), secondary: w(5, null, null)}}});
    else if (plan.do === "other") say({id: 2, result: {rateLimits: {...own, limitId: "codex_other", limitName: "Another"}, rateLimitsByLimitId: {codex_other: own, codex: {...own, primary: w(100, 300, now + 60), secondary: null}}}});
    else { if (plan.do === "renew") writeFileSync(login, JSON.stringify({...plan, do: "ok", renewed: true})); say({id: 2, result: {accountId: "acc-SECRET", rateLimits: own, rateLimitsByLimitId: null}}); }
  }
} else {
  const bucket = (id, window, left, at) => ({id, name: id, window, remaining_fraction: left, reset_time: at});
  const time = s => new Date((now + s) * 1000).toISOString();
  if (plan.do === "signedout") { process.stderr.write("Error: authentication required. Run `agy login` first.\n"); process.exit(1); }
  if (plan.do === "old") { process.stderr.write('Error: unexpected argument "usage".\n'); process.exit(1); }
  if (plan.do === "junk") { say("Gemini 62% left"); process.exit(0); }
  say({status: "SUCCESS", command: {name: "usage", data: {groups: [{name: "Gemini Models", buckets: [bucket("gemini-5h", "5h", 0.624, time(3000)), bucket("gemini-weekly", "weekly", 1, "1970-01-01T00:00:00Z"), {id: "gemini-image", window: "daily", remaining_fraction: 1}, {id: "gemini-x", window: "5h"}]},
    {name: "Third-party", buckets: [bucket("3p-5h", "5h", 0, time(50))]}]}}});
}
