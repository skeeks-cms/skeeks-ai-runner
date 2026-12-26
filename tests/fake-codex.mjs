#!/usr/bin/env node
/**
 * A test double of the Codex program for the image generator (tests/image-scenarios.mjs, folder-scenarios.mjs):
 * `--version`, and `exec --json … -C <dir> … - [-i <file>]…` with the prompt on stdin. What it does is chosen by a
 * word of the image request:
 *
 *   FAKE:ok (default)  result.png in the folder        FAKE:home      the picture only in CODEX_HOME/generated_images
 *   FAKE:nofile        no picture                      FAKE:notimage  result.png that is text
 *   FAKE:limit         a spent usage limit, exit 1     FAKE:login     not signed in, exit 1
 *   FAKE:refused       answers «REFUSED: …»            FAKE:sleep=N   waits N seconds first
 *   FAKE:memory        takes memory until stopped      FAKE:crash     exit 3 without output
 *   FAKE:scene=N       waits N seconds, then a real picture 1536 by 1024: the left half is one tone, the subject is on the right
 *
 * FAKE:propose={…} — in the folder mode: call memory_propose with this JSON (fake-propose.mjs).
 * FAKE:rate=<form> — the session journal keeps `rate_limits` in a form of a real Codex (see rateOf); in the folder mode
 * FAKE:unsigned — not signed in (exit 1); FAKE:spentmodel — the same as FAKE:spent for the limit of one model;
 * FAKE:spent — the subscription's limit is spent: the journal gets it, the turn fails, exit 1.
 *
 * Every launch first checks what the executor must give it: the sign-in file and config.toml with the image tool in its
 * own CODEX_HOME, nothing but the references in the folder, no variable of the executor's environment; a broken
 * promise is an error line and exit 2 (the scenario then sees «Codex завершился с ошибкой»). The picture's width is
 * the number of references + 1, so a scenario sees that they arrived.
 */
import {appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {deflateSync} from "node:zlib";
import {proposeMemory} from "./fake-propose.mjs";

const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("codex-cli 0.0.0-fake"); process.exit(0); }
const out = event => process.stdout.write(JSON.stringify(event) + "\n");
const sleep = s => new Promise(r => setTimeout(r, s * 1000));

const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, "latin1"), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
function png(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A picture with a subject: all the detail between 62 and 88 % across; heavy as a photo is. */
function scene(width, height) {
  const head = Buffer.alloc(13), raw = Buffer.alloc((width * 3 + 1) * height);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  let seed = 7;
  for (let y = 0, i = 0; y < height; y++) { i++; for (let x = 0; x < width; x++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const thing = x > width * 0.62 && x < width * 0.88 && y > height * 0.2 && y < height * 0.9, dark = thing && ((x >> 5) + (y >> 5)) % 2, n = thing ? (seed >> 16) % 60 : 0;
    raw[i++] = (dark ? 20 : thing ? 150 : 236) + n; raw[i++] = (dark ? 40 : thing ? 120 : 226) + n * (thing ? 1 : 0); raw[i++] = (dark ? 50 : thing ? 60 : 205) + n;
  } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, {level: 1})), chunk("IEND", Buffer.alloc(0))]);
}

/** `token_count.rate_limits` as the journals of 0.145–0.180 hold them; the account's texts and plan are left out. */
const hour = Math.floor(Date.now() / 1000) + 3600, week = hour + 500000;
function rateOf(form, spent = false) {
  const w = (used_percent, window_minutes, resets_at) => ({used_percent, window_minutes, resets_at});
  const limits = (primary, secondary = null, name = null) => ({limit_id: name ? "codex_other" : "codex", limit_name: name, primary, secondary, credits: null, plan_type: "plus", rate_limit_reached_type: null});
  switch (form) {
    case "two": return limits(w(spent ? 100 : 41.5, 300, hour), w(12, 10080, week));
    case "both": return limits(w(100, 300, hour), w(100, 10080, week));
    case "week": return limits(w(spent ? 100 : 3, 10080, week));
    // The refusal of one model: its own limit is spent, the subscription's is not.
    case "model": return limits(w(spent ? 100 : 20, 300, hour), null, "Some-Model");
    case "unknown": return limits(w(100, 300, null));
    case "junk": return {limit_id: "codex", limit_name: null, primary: w("41", 300, hour), secondary: w(7, 10080, "soon")};
    case "rubbish": return "none";
    case "other": return limits(w(0, 10080, week), null, "Another model");
    default: return null;
  }
}
/** The forms of FAKE:rate=a,b one after another, a record each. */
const forms = text => (/FAKE:rate=([\w,]+)/.exec(text)?.[1] ?? "").split(",").filter(Boolean);

let prompt = "";
for await (const part of process.stdin) prompt += part;
const dir = args[args.indexOf("-C") + 1];
const home = process.env.CODEX_HOME;
if (home && existsSync(join(home, "config.toml")) && readFileSync(join(home, "config.toml"), "utf8").includes("[mcp_servers.skeeks]")) await folderEngine();
const refs = args.flatMap((a, i) => a === "-i" ? [args[i + 1]] : []);
const mode = /FAKE:(\w+)(?:=(\d+))?/.exec(prompt) ?? [null, "ok"];

const broken = [];
if (!home || !existsSync(join(home, "auth.json"))) broken.push("no auth.json in CODEX_HOME");
if (!home || !/image_generation = true/.test(readFileSync(join(home, "config.toml"), "utf8"))) broken.push("no image_generation in config.toml");
if (!args.includes("exec") || !args.includes("--json") || args.at(refs.length ? args.indexOf("-i") - 1 : -1) !== "-") broken.push("bad arguments " + args.join(" "));
const listed = readdirSync(dir).sort();
if (listed.some(name => !/^reference-\d\.(png|jpg|webp)$/.test(name))) broken.push("the folder is not empty: " + listed.join(","));
if (refs.some(ref => !existsSync(ref))) broken.push("a reference is missing: " + refs.join(","));
for (const name of ["SKEEKS_AI_EXECUTOR_CONFIG", "SKEEKS_FAKE_SECRET", "SKEEKS_AI_MCP_TOKEN"]) if (process.env[name]) broken.push("the executor's variable " + name);
if (!prompt.includes("built-in image generation tool")) broken.push("the prompt does not ask for the image tool");
out({type: "thread.started", thread_id: "00000000-0000-4000-8000-000000000001"});
if (broken.length) { out({type: "error", message: "fake codex: " + broken.join("; ")}); process.exit(2); }

const usage = {input_tokens: 1200, cached_input_tokens: 200, output_tokens: 40, reasoning_output_tokens: 10};
if (forms(prompt).length) {
  mkdirSync(join(home, "sessions", "2026", "12", "24"), {recursive: true});
  writeFileSync(join(home, "sessions", "2026", "12", "24", "rollout-2026-12-24T10-00-00-00000000-0000-4000-8000-000000000001.jsonl"), forms(prompt).map(form =>
    JSON.stringify({timestamp: new Date().toISOString(), type: "event_msg", payload: {type: "token_count", info: null, rate_limits: rateOf(form, /FAKE:limit/.test(prompt))}}) + "\n").join(""));
}
const size = [refs.length + 1, /16:9/.test(prompt) ? 9 : 16];
switch (mode[1]) {
  case "scene": await sleep(Number(mode[2]) || 0); break;
  case "sleep": await sleep(Number(mode[2]) || 1); break;
  case "limit":
    out({type: "turn.failed", error: {message: "You've hit your usage limit. Upgrade to Plus or try again later."}});
    process.stderr.write("ERROR: usage limit reached; token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNlY3JldA\n");
    process.exit(1);
  case "login": out({type: "error", message: "401 Unauthorized: not logged in"}); process.exit(1);
  case "crash": process.exit(3);
  case "memory": { const hold = []; for (;;) { hold.push(Buffer.alloc(16 * 1048576, 1)); await sleep(0.02); } }
}
if (mode[1] === "refused") out({type: "item.completed", item: {type: "agent_message", text: "REFUSED: the request breaks the content policy"}});
else if (mode[1] === "nofile") out({type: "item.completed", item: {type: "agent_message", text: "Готово."}});
else if (mode[1] === "notimage") writeFileSync(join(dir, "result.png"), "not a picture");
else if (mode[1] === "home") { mkdirSync(join(home, "generated_images", "s1"), {recursive: true}); writeFileSync(join(home, "generated_images", "s1", "ig_1.png"), png(...size)); }
else writeFileSync(join(dir, "result.png"), mode[1] === "scene" ? scene(1536, 1024) : png(...size));
if (!["refused", "nofile"].includes(mode[1])) out({type: "item.completed", item: {type: "agent_message", text: "result.png " + size.join("x")}});
out({type: "turn.completed", usage});

/**
 * Codex as an engine in the folder mode (the executor wrote config.toml with its MCP server): the session journal as Codex
 * 0.179 writes it — every model call is a `token_usage_record` (the thread's totals and the model) as soon as the answer
 * comes and a `token_count` (the same totals) only after the call's tools; the output names no model (a subscription).
 * The model is FAKE_MODEL. Words of the request: FAKE:longtool — the second call starts a command that never ends (a stop
 * or the deadline finds no token_count of it); FAKE:calls=N — a turn of N calls; otherwise one call and an answer. The session
 * continues after `resume <id>`.
 */
async function folderEngine() {
  const FAKE_MODEL = "gpt-fake-5";
  // The window as Codex 0.180 takes it: not above the model's own maximum; a model it does not know has only the ordinary one.
  const settings = readFileSync(join(home, "config.toml"), "utf8"), asked = Number(/^model_context_window = (\d+)/m.exec(settings)?.[1]) || 272000, fold = Number(/^model_auto_compact_token_limit = (\d+)/m.exec(settings)?.[1]) || Infinity;
  const raw = Math.min(asked, /model = "unknown/.test(settings) ? 272000 : 872000), WINDOW = Math.floor(raw * 0.95);
  let lastCall = null;
  const resumeAt = args.indexOf("resume");
  const session = resumeAt >= 0 ? args[resumeAt + 1] : "01fa4e00-0000-4000-8000-" + String(Date.now()).slice(-12).padStart(12, "0");
  const day = new Date().toISOString().slice(0, 10).split("-");
  const folder = join(home, "sessions", ...day);
  mkdirSync(folder, {recursive: true});
  const existing = readdirSync(folder).find(name => name.endsWith("-" + session + ".jsonl"));
  const journal = join(folder, existing ?? "rollout-" + new Date().toISOString().slice(0, 19).replaceAll(":", "-") + "-" + session + ".jsonl");
  const totals = {input_tokens: 0, cached_input_tokens: 0, output_tokens: 0};
  if (existing) for (const line of readFileSync(journal, "utf8").split("\n")) {
    try { const t = JSON.parse(line).payload?.thread_token_usage; if (t) Object.assign(totals, t); } catch {}
  }
  // FAKE:forgets — what a real Codex does after a stop: the cut answer is not in the totals of the resumed session.
  if (existing && /FAKE:forgets/.test(prompt)) totals.output_tokens = Math.max(0, totals.output_tokens - 45);
  const write = record => appendFileSync(journal, JSON.stringify({timestamp: new Date().toISOString(), ...record}) + "\n");
  if (!existing) write({type: "session_meta", payload: {id: session}});
  write({type: "turn_context", payload: {model: FAKE_MODEL}});
  out({type: "thread.started", thread_id: session});
  out({type: "turn.started"});
  const call = (input, cached, output) => {
    totals.input_tokens += input; totals.cached_input_tokens += cached; totals.output_tokens += output;
    lastCall = {input_tokens: input, cached_input_tokens: cached, output_tokens: output};
    write({type: "token_usage_record", payload: {thread_id: session, model: FAKE_MODEL, usage: {input_tokens: input, cached_input_tokens: cached, output_tokens: output}, thread_token_usage: {...totals}}});
  };
  const counted = () => {
    const usage = {total_token_usage: {...totals}, last_token_usage: lastCall, model_context_window: WINDOW}, rates = forms(prompt);
    if (!rates.length) return write({type: "event_msg", payload: {type: "token_count", info: usage}});
    for (const form of rates) write({type: "event_msg", payload: {type: "token_count", info: usage, rate_limits: rateOf(form)}});
  };
  if (/FAKE:unsigned/.test(prompt)) { out({type: "turn.failed", error: {message: "unexpected status 401 Unauthorized: Missing bearer"}}); process.exit(1); }
  if (/FAKE:spent/.test(prompt)) {
    // A refusal at the first call: no totals yet, the limits only (core/src/session/turn.rs: update_rate_limits).
    for (const form of forms(prompt)) write({type: "event_msg", payload: {type: "token_count", info: null, rate_limits: rateOf(form, true)}});
    const message = /FAKE:spentmodel/.test(prompt) ? "You\u2019ve hit your usage limit for Some-Model. Switch to another model now, or try again at 6:40 PM." : "You\u2019ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 6:40 PM.";
    out({type: "error", message});
    out({type: "turn.failed", error: {message}});
    process.exit(1);
  }
  // FAKE:size=N — the history of the session is N tokens from now on: every call carries it; above the point of folding up it is folded first.
  const sizeFile = join(home, "fake-size"), given = Number(/FAKE:size=(\d+)/.exec(prompt)?.[1]) || 0;
  let size = existsSync(sizeFile) ? Number(readFileSync(sizeFile, "utf8")) : 0;
  if (size >= Math.min(fold, Math.floor(raw * 0.9))) { write({type: "compacted", payload: {message: ""}}); size = 0; }
  if (given) size = given;
  writeFileSync(sizeFile, String(size));
  if (size) call(size, Math.floor(size / 2), 100); else call(1000, 800, 20);
  out({type: "item.started", item: {id: "item_1", type: "command_execution", command: "echo один"}});
  out({type: "item.completed", item: {id: "item_1", type: "command_execution", command: "echo один", exit_code: 0}});
  counted();
  // FAKE:calls=N — a turn of N model calls, a command after each but the last (as a real Codex works: one call per round of
  // tools); the output reports the turn once, in turn.completed.
  const rounds = Number(/FAKE:calls=(\d+)/.exec(prompt)?.[1]) || 0;
  for (let round = 2; round <= rounds; round++) {
    call(1000 + round, 800, 20);
    out({type: "item.started", item: {id: "item_r" + round, type: "command_execution", command: "echo " + round}});
    out({type: "item.completed", item: {id: "item_r" + round, type: "command_execution", command: "echo " + round, exit_code: 0}});
    counted();
  }
  if (/FAKE:longtool/.test(prompt)) {
    call(1500, 1200, 40);
    out({type: "item.started", item: {id: "item_2", type: "command_execution", command: "sleep 3600"}});
    await sleep(3600);
  }
  out({type: "item.completed", item: {id: "item_3", type: "agent_message", text: "Подставной Codex: готово." + await proposeMemory(prompt, /^url = "(.+)"$/m.exec(readFileSync(join(home, "config.toml"), "utf8"))[1], process.env.SKEEKS_AI_MCP_TOKEN)}});
  out({type: "turn.completed", usage: {input_tokens: totals.input_tokens, cached_input_tokens: totals.cached_input_tokens, output_tokens: totals.output_tokens}});
  // FAKE:lingers — the answer is given, the program never ends (23.12.2026).
  if (/FAKE:lingers/.test(prompt)) await sleep(3600);
  process.exit(0);
}
