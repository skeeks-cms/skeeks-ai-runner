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
 *
 * Every launch first checks what the executor must give it: the sign-in file and config.toml with the image tool in its
 * own CODEX_HOME, nothing but the references in the folder, no variable of the executor's environment; a broken
 * promise is an error line and exit 2 (the scenario then sees «Codex завершился с ошибкой»). The picture's width is
 * the number of references + 1, so a scenario sees that they arrived.
 */
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {deflateSync} from "node:zlib";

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

let prompt = "";
for await (const part of process.stdin) prompt += part;
const dir = args[args.indexOf("-C") + 1];
const home = process.env.CODEX_HOME;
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
const size = [refs.length + 1, /16:9/.test(prompt) ? 9 : 16];
switch (mode[1]) {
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
else writeFileSync(join(dir, "result.png"), png(...size));
if (!["refused", "nofile"].includes(mode[1])) out({type: "item.completed", item: {type: "agent_message", text: "result.png " + size.join("x")}});
out({type: "turn.completed", usage});
