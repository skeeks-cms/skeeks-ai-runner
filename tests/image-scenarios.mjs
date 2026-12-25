/**
 * Scenarios of the shared image generator (src/executor/images.mjs, src/images) with a test double of Codex
 * (tests/fake-codex.mjs): settings, the check, the result found and checked by its bytes, references, refusals with
 * the provider's output in the journal (secrets masked), the queue of one generation at a time, stops; and the
 * service's `check` and /health/ready. The engine's tool end to end is in folder-scenarios.mjs.
 *
 *   node tests/image-scenarios.mjs [--mode=none|linux]
 *
 * `linux` (the closed environment) on Linux, `none` elsewhere; in WSL run it from a copy in the Linux file system.
 * Writes "OK: N checks" last; exit 1 on a failure.
 */
import {spawn, spawnSync} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {deflateSync} from "node:zlib";
import {createImages, normalizeImages, ImageFailure} from "../src/executor/images.mjs";
import {imageInfo} from "../src/images/index.mjs";
import {normalizeSandbox, startSandbox} from "../src/executor/sandbox/index.mjs";
import {normalize} from "../src/executor/config.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const MODE = process.argv.find(a => a.startsWith("--mode="))?.slice(7) ?? (process.platform === "linux" ? "linux" : "none");
const closed = MODE === "linux";
if (closed) mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = mkdtempSync(join(closed ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-image-test-"));
process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
let checks = 0;
const ok = (condition, label) => {
  if (!condition) throw new Error("FAILED: " + label);
  checks++;
  console.log("ok " + checks + " — " + label);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The double is started by an interpreter, never as a program of its own (the package folder on the execution machine belongs
// to root, no chmod there): node with the script on Windows; on Linux /bin/sh with tests/fake-node, which finds the node seen
// inside the environment.
const FAKE = join(PACKAGE, "tests", "fake-codex.mjs");
const bin = process.platform === "win32" ? process.execPath : "/bin/sh";
const binArgs = process.platform === "win32" ? [FAKE] : [join(PACKAGE, "tests", "fake-node"), FAKE];
const login = join(dir, "login"), tmpRoot = join(dir, "tmp");
mkdirSync(login, {recursive: true}); mkdirSync(tmpRoot, {recursive: true});
writeFileSync(join(login, "auth.json"), JSON.stringify({auth_mode: "chatgpt", tokens: {access_token: "secret-" + randomBytes(8).toString("hex")}}), {mode: 0o600});
const authBefore = readFileSync(join(login, "auth.json"), "utf8");
process.env.SKEEKS_FAKE_SECRET = "must-not-reach-codex";

const journal = [];
const log = Object.fromEntries(["debug", "info", "warn", "error"].map(level => [level, (event, data = {}) => journal.push({level, event, ...data})]));
const sandboxProblems = [];
const sandbox = await startSandbox(normalizeSandbox({mode: MODE, limits: {memoryMb: 512, tasks: 128}, linux: {readOnlyPaths: [PACKAGE]}}, PACKAGE, sandboxProblems), {log});
const settings = {authDir: login, bin, binArgs, network: {allow: []}, model: null};
const cfg = (extra = {}) => ({provider: "codex", settings, engine: null, timeoutSeconds: 60, memoryMb: 400, queue: 3, queueWaitSeconds: 60, maxMb: 20, ...extra});
const images = await createImages(cfg(), {sandbox, log});
const job = (prompt, extra = {}) => ({prompt, references: [], tmpRoot, projectId: 6, runId: 77, ...extra});
const failure = async promise => { try { await promise; return null; } catch (error) { return error; } };

function jpeg(width, height) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
}
const webp = (width, height) => { const b = Buffer.alloc(30); b.write("RIFF", 0, "latin1"); b.write("WEBP", 8, "latin1"); b.write("VP8X", 12, "latin1"); b.writeUIntLE(width - 1, 24, 3); b.writeUIntLE(height - 1, 27, 3); return b; };
function png(width, height) {
  const ihdr = Buffer.alloc(25); ihdr.writeUInt32BE(13, 0); ihdr.write("IHDR", 4, "latin1"); ihdr.writeUInt32BE(width, 8); ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, deflateSync(Buffer.alloc(4))]);
}

try {
  // --- settings ---
  const engines = {codex: {kind: "codex", mode: "folder", bin: "/usr/local/bin/codex", auth: {type: "subscription", dir: "/var/lib/x/login/codex"}, network: {allow: ["chatgpt.com"]}},
    opencode: {kind: "opencode", mode: "folder", auth: {type: "none"}}};
  const norm = (raw, list = engines) => { const problems = []; return {value: normalizeImages(raw, list, v => v, problems), problems}; };
  const borrowed = norm(undefined).value;
  ok(borrowed?.provider === "codex" && borrowed.engine === "codex" && borrowed.settings.bin === "/usr/local/bin/codex" && borrowed.settings.authDir === "/var/lib/x/login/codex"
    && borrowed.settings.network.allow[0] === "chatgpt.com" && borrowed.timeoutSeconds === 300 && borrowed.memoryMb === 700 && borrowed.queue === 3,
    "settings: without a section the generator takes the program, sign-in and hosts of the Codex engine with a subscription");
  ok(norm(undefined, {opencode: engines.opencode}).value === null && norm({enabled: false}).value === null, "settings: off without a Codex engine and with enabled: false");
  ok(borrowed.account === "codex" && norm({codex: {auth: {dir: "/srv/login"}}}).value.account === null, "settings: the connection whose limit is spent is the engine's; a sign-in of its own is nobody's");
  const strict = norm({enabled: true}, {opencode: engines.opencode});
  ok(strict.value === null && /images: нет входа для codex/.test(strict.problems[0]), "settings: enabled without a sign-in is a settings error naming what to set");
  const own = norm({codex: {bin: "/opt/codex", auth: {dir: "/srv/login"}, network: {allow: ["*.chatgpt.com"]}}, timeoutSeconds: 240, memoryMb: 900, queue: 1});
  ok(own.value.settings.bin === "/opt/codex" && own.value.settings.authDir === "/srv/login" && own.value.settings.network.allow[0] === "*.chatgpt.com" && own.value.timeoutSeconds === 240
    && own.value.memoryMb === 900 && own.value.queue === 1, "settings: images.codex names its own program, sign-in folder and hosts");
  const bad = norm({provider: "dalle"}), bad2 = norm({codex: {network: {allow: ["no hosts"]}}, timeoutSeconds: 5, engine: "opencode"});
  ok(/images.provider/.test(bad.problems[0]) && bad2.problems.some(p => /network.allow/.test(p)) && bad2.problems.some(p => /timeoutSeconds/.test(p)) && bad2.problems.some(p => /images.engine/.test(p)),
    "settings: an unknown provider, a bad host, a bad limit and a wrong engine are settings errors");
  const keyFile = join(dir, "bridge.key");
  writeFileSync(keyFile, "k".repeat(40), {mode: 0o600});
  const whole = normalize({service: {url: "https://crm.example", bridgeKeyFile: keyFile}, workspaces: {root: join(dir, "ws")},
    engines: {codex: {enabled: true, mode: "folder", bin: bin, auth: {type: "subscription", dir: login}}}}, dir);
  ok(whole.images?.settings.authDir === login && whole.images.settings.bin === bin, "settings: the executor's settings get the generator from the Codex engine");

  // --- what a picture is ---
  ok(imageInfo(png(640, 480))?.format === "png" && imageInfo(png(640, 480)).width === 640 && imageInfo(jpeg(300, 200))?.height === 200 && imageInfo(jpeg(300, 200)).width === 300
    && imageInfo(webp(1254, 941))?.width === 1254 && imageInfo(Buffer.from("<html>not a picture</html>")) === null && imageInfo(Buffer.from("GIF89a" + "\0".repeat(20))) === null,
    "a picture is told by its bytes: PNG, JPEG and WebP with their sizes; text and other formats are not");

  // --- the check ---
  ok(images.check().ok && images.check().version === "codex-cli 0.0.0-fake", "check: the program answers and the sign-in file is there");
  const noLogin = await createImages(cfg({settings: {...settings, authDir: join(dir, "nowhere")}}), {sandbox, log});
  ok(/нет входа Codex \(подписка ChatGPT\): в .*nowhere нет auth\.json/.test(noLogin.check().problem), "check: no sign-in file — the problem names the folder and the file");
  const noProgram = await createImages(cfg({settings: {...settings, bin: join(dir, "no-codex"), binArgs: []}}), {sandbox, log});
  ok(/программа .*no-codex не запускается/.test(noProgram.check().problem), "check: a missing program");
  const refusedNoLogin = await failure(noLogin.generate(job("Кот")));
  ok(refusedNoLogin instanceof ImageFailure && /Создание картинок недоступно: нет входа/.test(refusedNoLogin.message) && readdirSync(tmpRoot).length === 0, "generate: without a sign-in — refused before a launch");

  // --- a picture ---
  const made = await images.generate(job("Светлая гостиная с диваном, FAKE:ok", {aspect: "16:9"}));
  ok(made.format === "png" && made.width === 1 && made.height === 9 && made.bytes === made.content.length && imageInfo(made.content)?.format === "png", "generate: the picture of the folder, checked by its bytes (16:9 reached the provider)");
  ok(made.usage?.input === 1200 && made.usage.cached === 200 && made.usage.output === 40 && typeof made.seconds === "number", "generate: the provider's tokens (the reasoning is a part of the output, not added twice) and the seconds are counted");
  ok(readdirSync(tmpRoot).length === 0 && readFileSync(join(login, "auth.json"), "utf8") === authBefore, "generate: the temporary folder is removed; the sign-in file is unchanged");
  const logged = journal.find(e => e.event === "image.generated");
  ok(logged?.provider === "codex" && logged.width === 1 && logged.input === 1200 && journal.some(e => e.event === "image.started" && e.mode === MODE), "journal: image.started and image.generated with the size and tokens");
  const fromHome = await images.generate(job("FAKE:home"));
  ok(fromHome.format === "png" && fromHome.width === 1, "generate: a picture left only in the provider's own home is found there");
  const withRefs = await images.generate(job("По образцам FAKE:ok", {references: [{name: "a.png", content: png(10, 10)}, {name: "b.jpg", content: jpeg(5, 5)}]}));
  ok(withRefs.width === 3 && withRefs.height === 16, "generate: references are copied into the folder and attached (-i), not taken as the result");

  // --- refusals ---
  const cases = [
    ["FAKE:nofile", "no-file", /закончил работу, но файла картинки нет \(ответ: Готово\.\)/],
    ["FAKE:notimage", "no-file", /файла картинки нет/],
    ["FAKE:limit", "refused", /: лимит подключения, через которое создаются картинки, исчерпан\. Попробуйте снова позже\.$/],
    ["FAKE:login", "login", /не вошёл в аккаунт ChatGPT/],
    ["FAKE:refused", "refused", /отказал — the request breaks the content policy/],
    ["FAKE:crash", "error", /завершился с ошибкой \(код 3\)/],
  ];
  for (const [prompt, reason, text] of cases) {
    const error = await failure(images.generate(job(prompt)));
    ok(error instanceof ImageFailure && error.reason === reason && text.test(error.message) && error.message.startsWith("Картинка не создана"), "refusal " + prompt + ": " + (error?.message ?? "нет отказа"));
  }
  const limitLine = journal.filter(e => e.event === "image.failed").find(e => /usage limit/.test(e.output));
  ok(limitLine && /\[скрыто\]/.test(limitLine.output) && !/c2lnbmF0dXJl/.test(limitLine.output), "journal: the tail of the provider's output is written with tokens masked");
  // The limits of the generator's connection: whatever the end was, before its folder is removed.
  const spent = [];
  await images.generate(job("FAKE:ok FAKE:rate=two", {onLimits: windows => spent.push(windows)}));
  await images.generate(job("FAKE:ok", {onLimits: windows => spent.push(windows)}));
  const full = await failure(images.generate(job("FAKE:limit FAKE:rate=two", {onLimits: windows => spent.push(windows)})));
  const halt = new AbortController();
  const halted = failure(images.generate(job("FAKE:sleep=20 FAKE:rate=week", {signal: halt.signal, onLimits: windows => spent.push(windows)})));
  await sleep(1500);
  halt.abort(new Error("stop"));
  await halted;
  ok(spent.map(list => list.map(w => w.window + ":" + w.usedPercent).join()).join(" ") === "300:41.5,10080:12 300:100,10080:12 10080:3" && /исчерпан\. Попробуйте снова после .* по московскому времени\.$/.test(full.message),
    "limits: told after a picture, a refusal (with the time) and a stop; a session without them tells nothing");
  ok(readdirSync(tmpRoot).length === 0, "refusals leave no temporary folders");
  const quick = await createImages(cfg({timeoutSeconds: 2}), {sandbox, log});
  const late = await failure(quick.generate(job("FAKE:sleep=30")));
  ok(late?.reason === "timeout" && /не уложился в 2 с/.test(late.message) && readdirSync(tmpRoot).length === 0, "refusal: the time limit stops the provider");
  if (closed) {
    const small = await createImages(cfg({memoryMb: 128}), {sandbox, log});
    const heavy = await failure(small.generate(job("FAKE:memory")));
    ok(heavy?.reason === "memory" && /не хватило памяти \(128 МБ\)/.test(heavy.message), "refusal: the memory limit of the launch (closed environment)");
  }

  // --- the queue: one generation at a time ---
  const order = [], queued = [];
  const started = Date.now();
  const three = [1, 2, 3].map(n => images.generate(job("FAKE:sleep=1 #" + n, {onQueue: ahead => queued.push(n + ":" + ahead)})).then(r => { order.push({n, at: Date.now() - started, waited: r.waited}); return r; }));
  await Promise.all(three);
  ok(order.map(o => o.n).join() === "1,2,3" && order[1].at - order[0].at >= 900 && order[2].at - order[1].at >= 900 && order[2].waited > order[1].waited && order[1].waited > 500,
    "queue: generations go one after another, each waits for the previous one");
  ok(queued.join() === "2:1,3:2", "queue: the waiting ones are told how many are ahead");
  const narrow = await createImages(cfg({queue: 1}), {sandbox, log});
  const first = narrow.generate(job("FAKE:sleep=2")), second = narrow.generate(job("FAKE:ok"));
  const third = await failure(narrow.generate(job("FAKE:ok")));
  ok(third?.reason === "queue" && /одна картинка создаётся и ещё 1 ждут очереди/.test(third.message), "queue: a full line refuses at once");
  ok((await first).format === "png" && (await second).format === "png", "queue: the ones in line still get their pictures");
  const patient = await createImages(cfg({queueWaitSeconds: 1}), {sandbox, log});
  const long = patient.generate(job("FAKE:sleep=3"));
  const waitedOut = await failure(patient.generate(job("FAKE:ok")));
  ok(waitedOut?.reason === "queue" && /занято больше 1 с/.test(waitedOut.message), "queue: the wait in line is bounded");
  await long;
  const ahead = images.generate(job("FAKE:sleep=2"));
  const stopper = new AbortController();
  const stoppedInLine = failure(images.generate(job("FAKE:ok", {signal: stopper.signal})));
  const afterIt = images.generate(job("FAKE:ok"));
  stopper.abort(new Error("run stopped"));
  ok((await stoppedInLine)?.message === "run stopped", "queue: a stopped run leaves the line with its stop reason");
  await ahead;
  ok((await afterIt).format === "png", "queue: the next one goes on after a run left the line");
  const running = new AbortController();
  const stoppedRunning = failure(images.generate(job("FAKE:sleep=20", {signal: running.signal})));
  await sleep(1500);
  running.abort(new Error("stop during generation"));
  const stopAt = Date.now();
  ok((await stoppedRunning)?.message === "stop during generation" && Date.now() - stopAt < 8000 && readdirSync(tmpRoot).length === 0, "a stop during a generation ends the provider and removes its folder");
  ok((await images.generate(job("FAKE:ok"))).format === "png", "the generator works after a stop");

  // --- the service: check and /health/ready ---
  const key = join(dir, "bridge.key");
  const configFile = join(dir, "executor.json");
  const PORT = 19900 + Math.floor(Math.random() * 90);
  const base = {listen: {host: "127.0.0.1", port: PORT}, service: {url: "http://127.0.0.1:9", bridgeKeyFile: key}, browser: {enabled: false},
    engines: {test: {enabled: true}}, sandbox: {mode: MODE, linux: {readOnlyPaths: [PACKAGE]}}, workspaces: {root: join(dir, "ws"), quota: {diskFullPercent: 100}},
    images: {codex: {bin, binArgs, auth: {dir: login}}}};
  writeFileSync(configFile, JSON.stringify(base));
  const check = spawnSync(process.execPath, [join(PACKAGE, "bin", "skeeks-ai-executor.mjs"), "check", "--config", configFile], {encoding: "utf8"});
  ok(/Картинки \(image_generate\): готово — Codex \(подписка ChatGPT\) codex-cli 0\.0\.0-fake, вход из .*; до 3 сразу, срок 300 с, память 700 МБ, очередь 3; узлы поставщика не заданы/.test(check.stdout),
    "check: the generator is ready, with its limits, and the missing provider hosts are named");
  writeFileSync(configFile, JSON.stringify({...base, images: {codex: {bin, binArgs, auth: {dir: join(dir, "nowhere")}}}}));
  const serve = spawn(process.execPath, [join(PACKAGE, "bin", "skeeks-ai-executor.mjs"), "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  const lines = [];
  serve.stdout.setEncoding("utf8").on("data", d => lines.push(...d.split("\n").filter(Boolean)));
  try {
    let state = null;
    for (let i = 0; i < 100 && !state; i++) { await sleep(150); try { state = await (await fetch("http://127.0.0.1:" + PORT + "/health/ready")).json(); } catch {} }
    ok(state?.status === "ready" && /^не работает: нет входа Codex/.test(state.images) && lines.some(l => l.includes('"images.unavailable"')),
      "serve: a generator without a sign-in does not stop the service; /health/ready and the journal say why");
  } finally { serve.kill(); }
  writeFileSync(configFile, JSON.stringify({...base, images: {enabled: false}}));
  ok(/Картинки \(image_generate\): выключено/.test(spawnSync(process.execPath, [join(PACKAGE, "bin", "skeeks-ai-executor.mjs"), "check", "--config", configFile], {encoding: "utf8"}).stdout),
    "check: the generator switched off is shown as off");

  console.log("OK: " + checks + " checks (" + MODE + ")");
} catch (error) {
  console.error(error);
  console.error(journal.filter(e => e.level !== "debug").slice(-15).map(e => JSON.stringify(e)).join("\n"));
  process.exitCode = 1;
}
