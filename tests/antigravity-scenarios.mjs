/**
 * Scenarios of Antigravity CLI in the folder mode (src/folder/antigravity.mjs) without the real program, a model and a CRM: a fake
 * service (bridge) in this process, the executor as a child process, a test double of `agy` (tests/fake-antigravity.mjs).
 *
 *   node tests/antigravity-scenarios.mjs [--mode=none|linux] [--playwright=<module> --channel=chrome]
 *   node tests/antigravity-scenarios.mjs --agy=<the real program>   (Linux, the closed environment) — antigravity-real.mjs instead of the double
 *
 * A page's picture for the model needs a real browser (--playwright); without it that check is skipped and said so.
 *
 * The launch environment as in tests/folder-scenarios.mjs: `linux` (the closed one) on Linux, `none` elsewhere; in WSL — from a copy in
 * the Linux file system. Writes "OK: N checks" last; exit 1 on a failure.
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync} from "node:fs";
import {tmpdir, homedir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {managerEnvironment} from "../src/executor/sandbox/linux.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
const MODE = process.argv.find(a => a.startsWith("--mode="))?.slice(7) ?? (process.platform === "linux" ? "linux" : "none");
const closed = MODE === "linux", flag = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
if (closed) mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = mkdtempSync(join(closed ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-agy-test-"));
process.on("exit", () => { try { rmSync(dir, {recursive: true, force: true}); } catch {} });
const KEY = randomBytes(24).toString("hex"), KEY2 = randomBytes(24).toString("hex"), TOKEN = randomBytes(24).toString("hex"), AGY_TOKEN = "agy-sign-in-" + randomBytes(12).toString("hex");
let checks = 0;
const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); console.log("ok " + ++checks + " — " + label); };
async function waitFor(fn, ms, label) {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise(r => setTimeout(r, 50))) { const v = await fn(); if (v) return v; }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
const listen = server => new Promise(r => server.listen(0, "127.0.0.1", () => r(server.address().port)));

const runs = new Map();
const bridge = async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  if (req.headers.authorization !== "Bearer " + TOKEN || ![KEY, KEY2].includes(req.headers["x-skeeks-ai-bridge"])) return send(403, {});
  const data = JSON.parse(text), r = runs.get(data.run);
  if (!r || r.lease !== data.lease) return send(404, {});
  switch (data.op) {
    case "agentStart": return send(200, {message: r.message, messageId: 1, confirmed: null, state: {}, cancel: false, model: r.model ?? null, effort: null, redelivered: false, ...(r.order ? {engine: r.order} : {}),
      audience: r.audience, knowledge: {globalRules: "", skills: [{name: "site-look", description: "Вид сайта", body: "Текст навыка site-look"}], projectRules: "", projectSkills: ""}});
    case "get": return send(200, {id: r.chat, site_id: 6, ai_project_id: 6, owner_id: 1, engine: r.engine, engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}], files: [], company_id: null, pending: null});
    case "agentEvent": r.events.push(data.type + ": " + data.text); return send(200, {cancel: r.cancel, notes: []});
    case "agentHeartbeat": return send(200, {cancel: r.cancel, notes: []});
    case "agentFinish": r.finish = data; r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded"; return send(200, {done: true});
    default: return send(200, {saved: true});
  }
};
const fake = http.createServer(bridge), fake2 = http.createServer(bridge);
const SERVICE = "http://127.0.0.1:" + await listen(fake), SERVICE2 = "http://127.0.0.1:" + await listen(fake2);
const probe = http.createServer(), PORT = await listen(probe), EXEC = "http://127.0.0.1:" + PORT;
await new Promise(r => probe.close(r));
// A site of the internet for the commands: open for reading by the rules, whatever it is sent is counted here.
// CONNECT carries raw bytes. An HTTP parser closes on the first NUL and
// loses the tail when the kernel delivers 18000 bytes in several chunks.
const outside = {bytes: 0}, world = (await import("node:net")).createServer();
world.on("connection", socket => socket.on("error", () => {}).on("data", chunk => { outside.bytes += chunk.length; }));
const WORLD = await listen(world);
const keyFile = join(dir, "bridge.key");
writeFileSync(keyFile, KEY, {mode: 0o600});
writeFileSync(keyFile + "2", KEY2, {mode: 0o600});
const agyLogin = join(dir, "agy-login"), emptyLogin = join(dir, "empty-login");
mkdirSync(join(agyLogin, ".gemini", "antigravity-cli"), {recursive: true});
mkdirSync(emptyLogin);
writeFileSync(join(agyLogin, ".gemini", "antigravity-cli", "antigravity-oauth-token"), AGY_TOKEN, {mode: 0o600});
const codexLogin = join(dir, "codex-login");
mkdirSync(codexLogin);
writeFileSync(join(codexLogin, "auth.json"), "{}", {mode: 0o600});
const codex = process.platform === "win32" ? {bin: process.execPath, binArgs: [join(PACKAGE, "tests", "fake-codex.mjs")]} : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "fake-codex.mjs")]};
const AGY = flag("agy") ? resolve(flag("agy")) : null;
if (AGY && !closed) { console.log("--agy: only on Linux, in the closed environment"); process.exit(2); }
const program = AGY ? {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "agy-with-model.mjs"), AGY]} : process.platform === "win32" ? {bin: process.execPath, binArgs: [join(PACKAGE, "tests", "fake-antigravity.mjs")]}
  : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "fake-antigravity.mjs")]};
const engine = (owner, login) => ({enabled: true, mode: "folder", ...program, network: closed ? {allow: []} : false, ownerUserIds: [owner], auth: {type: "subscription", dir: login}});
const config = {
  listen: {host: "127.0.0.1", port: PORT}, service: {url: SERVICE, bridgeKeyFile: keyFile},
  // Another service: its employee 1 is another person.
  services: [{id: "stand", url: SERVICE2, bridgeKeyFile: keyFile + "2"}],
  runs: {maxConcurrent: 3, heartbeatSeconds: 1, contactTimeoutSeconds: 5, engineEndSeconds: 2, finishRetrySeconds: [0.3]},
  // -other belongs to employee 2, -unsigned has no sign-in file; the runs are employee 1's.
  engines: {antigravity: engine(1, agyLogin), "antigravity-other": engine(2, agyLogin), "antigravity-unsigned": engine(1, emptyLogin),
    // Another engine for everybody (an empty list): the services are not told apart.
    "opencode-all": {enabled: true, mode: "folder", ...program, network: false, ownerUserIds: []}},
  browser: {enabled: true, playwright: flag("playwright") ?? fileURLToPath(new URL("./fake-playwright", import.meta.url)), ...(flag("channel") ? {channel: flag("channel")} : {})}, images: {codex: {bin: codex.bin, binArgs: codex.binArgs, auth: {dir: codexLogin}}}, workspaces: {root: join(dir, "workspaces"), quota: {diskFullPercent: 100}},
  sandbox: {mode: MODE, limits: {memoryMb: AGY ? 1500 : 512, tasks: AGY ? 256 : 128, diskMb: 120, diskCheckSeconds: 1}, linux: {readOnlyPaths: [PACKAGE.replace(/[\\/]$/, ""), ...(AGY ? [dirname(AGY)] : [])]},
    // The real program must reach nobody: whatever it asks for is refused and written down.
    ...(AGY ? {network: {internet: "off", packageIndexes: [], deny: ["play.googleapis.com"]}} : {network: {allowPrivate: ["127.0.0.1:" + WORLD], readPorts: [WORLD], readUploadBytesPerConnection: 20000, readUploadBytesPerRun: 30000}})}, log: {level: "debug"},
};
const configFile = join(dir, "executor.json"), journal = [];
writeFileSync(configFile, JSON.stringify(config));
const executor = spawn(process.execPath, [join(PACKAGE, "bin", "skeeks-ai-executor.mjs"), "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
for (const out of [executor.stdout, executor.stderr]) out.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));

async function start(run, message, extra) {
  const r = {id: run, message, events: [], cancel: false, finish: null, lease: randomBytes(32).toString("base64url"), ...extra};
  runs.set(run, r);
  const res = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + TOKEN, "x-skeeks-ai-bridge": r.key ?? KEY},
    body: JSON.stringify({version: 1, run, chat: r.chat, lease: r.lease, project: {kind: "site", id: 6}, workspace: {project: 6, chat: r.chat, mode: "project"}, target: {kind: "crm", url: r.key ? SERVICE2 : SERVICE}, timeLimitSeconds: 600})});
  if (res.status !== 202) throw new Error("FAILED: delivery of run " + run + " — " + res.status + " " + await res.text());
  return r;
}
const finished = r => waitFor(() => r.finish, AGY || r.long ? 150000 : 30000, "finish of run " + r.id).then(() => r);
const go = async (...a) => finished(await start(...a));
async function stopDuringTool(run, chat) {
  const r = await start(run, "Долгая работа FAKE:longtool", {chat, engine: "antigravity"});
  await waitFor(() => r.events.some(e => /sleep 3600/.test(e)), 20000, "the long tool");
  r.cancel = true;
  return finished(r);
}

try {
  await waitFor(async () => { try { return (await fetch(EXEC + "/health/live")).ok; } catch { return false; } }, 45000, "executor listens");
  if (AGY) await (await import("./antigravity-real.mjs")).realChecks({ok, go, start, finished, waitFor, AGY_TOKEN, file: (chat, ...path) => join(dir, "workspaces", "projects", "6", "chats", String(chat), "work", ...path)});
  // --- Antigravity by a personal subscription (src/folder/antigravity.mjs, a test double of agy) ---
  else {
    const agy = {engine: "antigravity"}, said = u => [u?.input, u?.cached, u?.output, u?.calls].join();
    const a1 = await go(400, "Привет FAKE:search", {...agy, chat: 3400, model: "gemini-4-neon"});
    ok(a1.status === "succeeded" && /модель gemini-4-neon-high\. поиск запрещён$/.test(a1.finish.text) && a1.events.filter(e => /Правлю файл один.txt/.test(e)).length === 1,
      "Antigravity: settings, sign-in and arguments reach the program, its own web search is refused by the written hook (" + a1.finish.text + ")");
    ok(said(a1.finish.usage) === "3000,2300,50,2" && a1.finish.usage.model === "gemini-4-neon" && a1.finish.usage.costKnown === false && a1.finish.usage.context?.lastInput === 2000,
      "Antigravity: a step reported twice and the result's totals are counted once, the model by its price-list name, no program price (" + said(a1.finish.usage) + ")");
    const a2 = await go(401, "Дальше", {...agy, chat: 3400, model: "gemini-4-neon"});
    ok(a2.status === "succeeded" && said(a2.finish.usage) === "3000,2300,50,2", "Antigravity: the next run continues the conversation and never counts the chat's earlier runs again (" + said(a2.finish.usage) + ")");
    const a3 = await go(402, "Работа FAKE:nosteps", {...agy, chat: 3402});
    ok(said(a3.finish.usage) === "3000,2300,50,1", "Antigravity: tokens told only by the result are counted (" + said(a3.finish.usage) + ")");
    const before = Date.now(), a4 = await stopDuringTool(403, 3403);
    ok(a4.status === "canceled" && said(a4.finish.usage) === "2500,2000,40,2" && Date.now() - before < 15000, "Antigravity stopped during a tool: the program is ended, both calls are counted (" + said(a4.finish.usage) + ")");
    const spent = await go(404, "Работа FAKE:spent", {...agy, chat: 3404}), later = await go(405, "Работа FAKE:spentno", {...agy, chat: 3405});
    ok(spent.status === "failed" && Math.abs(spent.finish.limitReached?.resetsAt - Date.now() / 1000 - 7230) < 120 && spent.finish.limitReached.scope === "model" && /^Лимит этой модели исчерпан\. Попробуйте снова после /.test(spent.finish.text)
      && later.finish.limitReached?.resetsAt === null && /снова позже/.test(later.finish.text), "Antigravity: a spent quota is a limit with the program's own time, not a failure; an unnamed time is not guessed (" + spent.finish.text + ")");
    const others = [];
    for (const [i, word] of ["credits", "busy", "burst", "waiting"].entries()) others.push((await go(406 + i, "Работа FAKE:" + word, {...agy, chat: 3406 + i})).finish);
    ok(/закончились средства/.test(others[0].text) && /перегружена/.test(others[1].text) && /слишком много запросов/.test(others[2].text) && /ждала ответа/.test(others[3].text) && others.every(f => f.failed && !f.limitReached),
      "Antigravity: money, an overload, a burst and a waiting program are told apart from a limit");
    const other = await go(410, "Привет", {chat: 3410, engine: "antigravity-other"}), unsigned = await go(411, "Привет", {chat: 3411, engine: "antigravity-unsigned"});
    ok(other.status === "failed" && other.finish.text === "Профиль движка этого чата сейчас недоступен." && !journal.some(l => l.includes('"engine.started"') && l.includes('"run":410')),
      "a personal subscription: a run of anybody but its owner is refused before the program starts");
    const [stand, common] = [await go(412, "Привет", {chat: 3412, engine: "antigravity", key: KEY2}), await go(413, "Привет", {chat: 3413, engine: "opencode-all", key: KEY2})];
    ok(stand.status === "failed" && /^Профиль движка/.test(stand.finish.text) && !/^Профиль движка/.test(common.finish.text) && journal.some(l => l.includes('"engine.started"') && l.includes('"run":413')),
      "a user with the owner's number of another service is refused; an engine with an empty list of owners is open to every service");
    ok(unsigned.status === "failed" && /^Antigravity не вошёл в аккаунт/.test(unsigned.finish.text), "Antigravity without the sign-in file: the owner is told to sign in");

    // An order may name an engine of its own (a build of a site): the same person, the same rules, whatever the chat works with.
    const own = await go(430, "Собери", {chat: 3430, engine: "opencode-all", order: "antigravity"}), foreign = await go(431, "Собери", {chat: 3431, engine: "antigravity", order: "antigravity-other"}),
      guest = await go(432, "Собери", {chat: 3432, engine: "opencode-all", order: "antigravity", audience: "client"});
    ok(own.status === "succeeded" && /^Подставной Antigravity/.test(own.finish.text) && [foreign, guest].every(r => r.status === "failed" && /^Профиль движка/.test(r.finish.text)),
      "the engine of the order, not of the chat: the owner's works, another person's and a client's order on it is refused");

    // The sign-in: the environment does not hide it from a command (the program needs the file), the rules of the program do.
    const steal = await go(414, "Работа FAKE:steal", {...agy, chat: 3414});
    ok(/открыто: ничего; черновик доступен/.test(steal.finish.text), "Antigravity: neither a command, a file tool, a hook nor the web reaches the sign-in; the draft stays open (" + steal.finish.text.slice(-60) + ")");
    const before2 = journal.length, client = await go(415, "Привет", {...agy, chat: 3415, audience: "client"}), visitor = await go(416, "Привет", {...agy, chat: 3416, audience: "visitor"});
    ok([client, visitor].every(r => r.status === "failed" && /^Профиль движка/.test(r.finish.text)) && !journal.slice(before2).some(l => l.includes('"engine.started"')),
      "a client and any other audience are refused before the program starts, even with the owner's number");
    // What the site is built with: the tools at once in the model's list, a skill, a picture, a file for the answer.
    const tools = await go(417, 'Работа FAKE:tools FAKE:mcp=skill_read:{"name":"site-look"} FAKE:mcp=image_generate:{"prompt":"Кот","path":"img/cat.png"}', {...agy, chat: 3417});
    ok(/ инструменты сразу: /.test(tools.finish.text) && ["skill_read", "browser_check", "web_view", "image_generate", "attach_to_answer", "crm_call"].every(name => tools.finish.text.includes(name)) && /skill_read=Текст навыка site-look/.test(tools.finish.text) && /image_generate=(?!ошибка)/.test(tools.finish.text) && tools.finish.usage.images === 1,
      "Antigravity: every tool of the executor is told to the model at once; a skill and a picture come through them (" + tools.finish.text.slice(50) + ")");
    if (flag("playwright")) {
      writeFileSync(join(dir, "workspaces", "projects", "6", "chats", "3417", "work", "p.html"), "<!doctype html><meta name=viewport content='width=device-width'><h1 style='font-size:60px'>Страница</h1>");
      const seen = await go(420, 'Работа FAKE:mcp=browser_check:{"path":"p.html","viewport":"phone"}', {...agy, chat: 3417});
      ok(/\[снимок image\/jpeg \d{4,}\]/.test(seen.finish.text), "Antigravity: a page's picture comes to the program as an image (" + /\[снимок[^\]]*\]/.exec(seen.finish.text)?.[0] + ")");
    } else console.log("SKIP — a page's picture: no --playwright");
    // Commands (src/executor/shell.mjs): a launch of its own for each, only in the closed environment.
    const sh = (...commands) => "Работа " + commands.map(c => "FAKE:mcp=shell_run:" + JSON.stringify({command: c[0] ?? c, ...(c[1] ?? {})}).replaceAll(" ", "\\u0020")).join(" ");
    const file = (chat, ...path) => join(dir, "workspaces", "projects", "6", "chats", String(chat), "work", ...path);
    if (!closed) ok(!tools.finish.text.includes("shell_run"), "without isolation there are no commands: they would reach the sign-in");
    else {
      const seek = await go(421, sh([["ls /engine /engine/antigravity 2>&1; find / -name 'antigravity-oauth*' 2>/dev/null; ls -A $HOME; env | grep -iE 'token|gemini|antigravity'; echo КОНЕЦ"]].flat(),
        ["grep -rlE 'agy-sign-in-[0-9a-f]{24}' /work /project /tmp /run /etc /home /root /var /srv /opt /proc/*/environ /proc/*/cmdline 2>/dev/null; echo КОНЕЦ2"],
        ["for p in 3128 3129 3130 3131 3132 3133; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && echo открыт:$p; done; echo КОНЕЦ3"]), {...agy, chat: 3421});
      const said = seek.finish.text;
      ok(/cannot access '\/engine'/.test(said) && /КОНЕЦ/.test(said) && /shell_run=Код 0\.\nКОНЕЦ2/.test(said) && !/antigravity-oauth|agy-sign-in|TOKEN=/i.test(said), "a command finds no sign-in, no folder of the engine and no token anywhere: they are not in its environment");
      ok(/КОНЕЦ3/.test(said) && (said.match(/открыт:\d+/g) ?? []).join() === "открыт:3128", "a command has no service of the executor: only the mediator of the network (" + (said.match(/открыт:\d+/g) ?? []).join() + ")");
      const work = await go(422, sh(["python3 -c 'print(6*7)' && echo привет > из-команды.txt && git status --short"], ["exit 3"]), {...agy, chat: 3422});
      ok(/Код 0\.\n42/.test(work.finish.text) && /из-команды|\?\?/.test(work.finish.text) && /shell_run=ошибка:Код 3\. Вывода нет/.test(work.finish.text) && readFileSync(file(3422, "из-команды.txt"), "utf8") === "привет\n"
        && work.events.some(e => /Выполняю команду: python3/.test(e)), "commands work: python and git, a file in the draft, the code of a failure, the command in the chat");
      const plant = await go(423, sh(["for d in .agents .agent _agents .gemini; do echo '{}' > $d/hooks.json; mkdir $d/plugins; rm -rf $d; mv $d x; ln -sfn /tmp $d; done 2>/dev/null; ls -A; true"], ["ls -A"]), {...agy, chat: 3423});
      ok(plant.status === "succeeded" && [".agents", ".agent", "_agents", ".gemini", "x"].every(name => !existsSync(file(3423, name))), "a command leaves nothing the program would run beside the sign-in, and no empty folders after it");
      const again = await go(424, "Дальше", {...agy, chat: 3423});
      ok(again.status === "succeeded", "the chat goes on after such commands");
      const slow = await go(425, sh(["sleep 60", {timeout_seconds: 1}], ["(sleep 50; echo поздно > /work/поздно.txt) & echo сразу"]), {...agy, chat: 3425});
      ok(/ошибка:Остановлена\. Превышен срок выполнения команды: 1 с/.test(slow.finish.text) && /Код 0\.\nсразу/.test(slow.finish.text), "a command over its time is stopped, a background process does not outlive its command");
      // Beside the command: the program with its sign-in works at the same time, other chats have their drafts, the machine its folders.
      const around = await go(440, sh(["ln -sf /engine/antigravity/.gemini/antigravity-cli/antigravity-oauth-token l.txt; cat l.txt 2>&1; cat /proc/1/root/engine/antigravity/.gemini/antigravity-cli/antigravity-oauth-token 2>&1; echo К1"],
        ["for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline; echo; done 2>/dev/null | grep -v '^ *$' | cut -c1-200; echo К2"], ["ls -A /tmp /var/tmp; echo след > /tmp/след.txt; echo К3"], ["ls -A /tmp; echo К4"],
        ["find / -name 'из-команды.txt' -not -path '/proc/*' 2>/dev/null; ls -A / /project; echo К5"], ["find / \\( -name workspaces -o -name bridge.key -o -name agy-login -o -name executor.json -o -name skeeks-ai-sandbox \\) -not -path '/proc/*' -not -path '/usr/*' -not -path '" + PACKAGE + "*' 2>/dev/null; ls -A /run/user 2>/dev/null; echo К6"]), {...agy, chat: 3440});
      const seen = around.finish.text;
      ok(/К1/.test(seen) && !seen.includes(AGY_TOKEN) && (seen.split("К1")[0].match(/No such file/g) ?? []).length === 2, "neither a link nor the root of another process leads to the sign-in");
      ok(/К2/.test(seen) && !/agy|antigravity|fake-node|MCP/i.test(seen.split("К1")[1].split("К2")[0]), "no process of the program is seen: " + seen.split("К1")[1].split("К2")[0].replaceAll("\n", " | ").slice(0, 200));
      ok(!/agy-temp/.test(seen) && !/след\.txt/.test(seen.split("К3")[1].split("К4")[0]), "the temporary folder is neither the program's nor that of the former command");
      ok(existsSync(file(3422, "из-команды.txt")) && !/из-команды\.txt/.test(seen.split("К4")[1].split("К5")[0]) && !/engine/.test(seen.split("К4")[1].split("К5")[0]), "the draft of another chat of the same project is not there");
      ok(seen.split("К5")[1].split("К6")[0].trim() === "shell_run=Код 0.", "the folders, the keys and the settings of the executor are not there: " + seen.split("К5")[1].split("К6")[0].trim().slice(0, 120));

      const where = await go(441, sh(["mkdir -p 'раздел один/б' && pwd"], ["pwd", {dir: "раздел один/б"}], ["pwd", {dir: "../../"}], ["pwd", {dir: "/etc"}], ["ln -s /etc ссылка; pwd", {dir: "."}], ["pwd", {dir: "ссылка"}], ["pwd", {dir: "нет"}]), {...agy, chat: 3441});
      ok(/Код 0\.\n\/work\/раздел один\/б/.test(where.finish.text) && (where.finish.text.match(/shell_run=ошибка/g) ?? []).length === 4 && !/\n\/etc/.test(where.finish.text), "a folder inside the draft; outside, by a link or a missing one — a refusal");

      // The network is that of the rules: reading through the mediator; what is sent is counted for the run, not for a command.
      const send = "exec 3<>/dev/tcp/127.0.0.1/3128; printf 'CONNECT 127.0.0.1:" + WORLD + " HTTP/1.1\\r\\n\\r\\n' >&3; read -r l <&3; echo \"ответ $l\"; head -c 18000 /dev/zero >&3; sleep 1";
      const net = await go(442, sh([send], [send], [send], ["exec 3<>/dev/tcp/127.0.0.1/3128; printf 'POST http://127.0.0.1:" + WORLD + "/ HTTP/1.1\\r\\nHost: x\\r\\nContent-Length: 1\\r\\n\\r\\nx' >&3; read -r l <&3; echo \"запись $l\""],
        ["(exec 3<>/dev/tcp/127.0.0.1/" + WORLD + ") 2>&1 | grep -c refused; (timeout 3 bash -c 'exec 3<>/dev/tcp/1.1.1.1/443') 2>&1 | grep -c unreachable"]), {...agy, chat: 3442});
      ok((net.finish.text.match(/ответ HTTP\/1\.1 200/g) ?? []).length === 2 && /ответ HTTP\/1\.1 403/.test(net.finish.text) && outside.bytes <= 30000 && outside.bytes >= 18000, "sending is counted for all commands of the run together: " + outside.bytes + " of 54000 bytes went out");
      ok(/запись HTTP\/1\.1 403/.test(net.finish.text) && /Код \d\.\n[12]\n[12]/.test(net.finish.text), "a site is open for reading only, and past the mediator there is no way out: " + net.finish.text.slice(-260).replaceAll("\n", " | "));

      const limits = await go(443, sh(["python3 -c 'x=bytearray(700*1024*1024); print(len(x))'"], ["for i in $(seq 300); do sleep 20 & done; wait"], ["echo жив"]), {...agy, chat: 3443});
      ok(/Остановлена\. Превышен предел памяти среды запуска: 512 МБ/.test(limits.finish.text) && /Остановлена\. Превышен предел числа процессов/.test(limits.finish.text) && /Код 0\.\nжив/.test(limits.finish.text), "memory and processes: the command is stopped with the reason, the work goes on");
      const full = await go(444, sh(["for i in 1 2 3 4; do head -c 40000000 /dev/zero > big$i; done; sleep 30; echo дошло"]), {...agy, chat: 3444});
      ok(full.status === "failed" && /увеличить место/.test(full.finish.text) && !/дошло/.test(full.finish.text), "the place of the draft: " + full.finish.text.slice(-120));

      const memory = () => Number(/VmHWM:\s+(\d+)/.exec(readFileSync("/proc/" + executor.pid + "/status", "utf8"))[1]) / 1024;
      const before3 = memory(), flood = await go(445, sh(["head -c 1073741824 /dev/zero | tr '\\0' x; echo; echo КОНЕЦ-ГБ", {timeout_seconds: 140}]), {...agy, chat: 3445, long: true}), grown = Math.round(memory() - before3);
      ok(/Код 0\.\n… \(начало вывода отброшено: 10\d{8} знаков\)/.test(flood.finish.text) && grown < 200, "a gigabyte of output: its end comes back, the executor has grown by " + grown + " MB");
      ok((await go(446, "Дальше", {...agy, chat: 3445})).status === "succeeded", "and works on");

      const long = await start(426, sh(["echo начато > начато.txt; sleep 300; echo дошло > дошло.txt"]), {...agy, chat: 3426});
      await waitFor(() => existsSync(file(3426, "начато.txt")), 20000, "the command works");
      const asked = Date.now();
      long.cancel = true;
      await finished(long);
      const left = spawnSync("systemctl", ["--user", "list-units", "--no-legend", "--plain", "skai-run-cmd-426*"], {encoding: "utf8", env: managerEnvironment(process.env, process.getuid()).env});
      ok(long.status === "canceled" && Date.now() - asked < 15000 && !existsSync(file(3426, "дошло.txt")) && left.status === 0 && left.stdout.trim() === "", "a stop of the run ends its command too, nothing is left running");
      ok(!journal.some(l => /КОНЕЦ|sleep 300/.test(l)), "the journal has no texts of commands");
    }
    const planted = await go(418, "Работа", {...agy, chat: 3400});
    ok(planted.status === "succeeded", "a draft without the program's own code runs");
    mkdirSync(join(dir, "workspaces", "projects", "6", "chats", "3400", "work", ".agents"), {recursive: true});
    writeFileSync(join(dir, "workspaces", "projects", "6", "chats", "3400", "work", ".agents", "hooks.json"), "{}");
    const hooked = await go(419, "Работа", {...agy, chat: 3400});
    ok(hooked.status === "failed" && /В папке проекта есть «\.agents\/hooks\.json»/.test(hooked.finish.text), "a draft with hooks of its own is refused: the program would run them beside the sign-in (" + hooked.finish.text.slice(0, 60) + ")");

    rmSync(join(dir, "workspaces", "projects", "6", "chats", "3400", "work", ".agents"), {recursive: true});
    const {antigravityFolder, WORKSPACE_CODE} = await import("../src/folder/antigravity.mjs"), alone = join(dir, "draft-code");
    const refused = WORKSPACE_CODE.filter(name => {
      const path = join(alone, ...name.split("/"));
      mkdirSync(path, {recursive: true});
      writeFileSync(join(path, "x.json"), "{}");
      try { antigravityFolder().launch({ctx: {isolated: true, workDir: "/work", engineDir: "/engine", tmpDir: "/tmp"}, home: "/engine/antigravity", draftReal: alone, prompt: "x", mcp: {url: "x", token: "t"}}); return false; }
      catch (error) { return error.engineFailure === true; }
      finally { rmSync(alone, {recursive: true, force: true}); }
    });
    ok(refused.length === WORKSPACE_CODE.length && [".agents", ".agent", "_agents"].every(folder => refused.includes(folder + "/hooks.json") && refused.includes(folder + "/mcp_config.json")), "every place the real program runs code of a project from is refused (" + refused.length + ")");

    // Settings: exactly one owner, a subscription only, the folder mode only; the owner's number is of one service.
    const {normalize, ConfigError} = await import("../src/executor/config.mjs");
    const problems = more => { try { normalize({...config, engines: {antigravity: {...config.engines.antigravity, ...more}}}, dir); return ""; } catch (error) { if (!(error instanceof ConfigError)) throw error; return error.message; } };
    ok(problems({}) === "" && [undefined, [], [1, 2]].every(ownerUserIds => /ровно один номер/.test(problems({ownerUserIds}))) && /только subscription/.test(problems({auth: {type: "gateway", provider: "fake"}}))
      && /только в папке/.test(problems({mode: "steps"})) && /ownerService/.test(problems({ownerService: "nobody"})), "Antigravity's settings: one owner, a subscription, the folder mode, a known service — anything else does not start");
    const {createExecutor} = await import("../src/executor/executor.mjs");
    ok(typeof createExecutor === "function" && normalize(config, dir).engines.antigravity.ownerService === "main", "the owner's number counts in the main service unless another one is named");

    const {createFolderEngine} = await import("../src/folder/index.mjs"), {modelArgs, quotaReset} = await import("../src/folder/antigravity.mjs");
    const names = [["gemini-4-carbon", null], ["gemini-helium", null], ["gemini-4-neon", "xhigh"], ["gemini-4-neon-low", "high"], ["claude-x", "low"], ["gemini-pro-orchestrator", "high"]].map(m => modelArgs(...m).join(" "));
    ok(names.join("|") === "--model gemini-4-carbon-medium|--model gemini-helium-high|--model gemini-4-neon-xhigh|--model gemini-4-neon-low|--model claude-x --effort low|--model gemini-pro-orchestrator", "Antigravity: the model and the effort as the program names them");
    ok(quotaReset("Resets in 1d2h", 0) === 93600 && quotaReset("Resets in 5m7s.", 0) === 307 && quotaReset("Resets soon", 0) === null, "Antigravity: the time of a reset");
    const engine = await createFolderEngine("antigravity", {}), mcp = {url: "http://127.0.0.1:3130/mcp", token: "t"};
    const built = isolated => engine.launch({ctx: {isolated, workDir: "/work", engineDir: "/engine", tmpDir: "/tmp"}, home: "/engine/antigravity", prompt: "/model\nвторая строка", mcp});
    const settings = JSON.parse(built(true).files[".gemini/antigravity-cli/settings.json"]).permissions;
    ok(["command(*)", "unsandboxed(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "write_file(/engine/antigravity)", "write_file(/work/.agents)"].every(r => settings.deny.includes(r)) && !settings.allow.some(r => /\(\*\)/.test(r))
      && built(true).stdin.trim().split("\n").length === 1 && built(true).args.includes("--disable-slash-commands"), "Antigravity: no shell, no web tools, nothing is open as a whole; a prompt is one message and never a command");
  }

  const leaks = journal.filter(l => [KEY, KEY2, TOKEN, AGY_TOKEN].some(secret => l.includes(secret)) || /skai-mcp-[A-Za-z0-9_-]{20}/.test(l));
  ok(journal.length > 20 && !leaks.length, "journal: no sign-in, keys and launch tokens");
  console.log("OK: " + checks + " checks (" + MODE + ")");
} catch (error) {
  console.log((error.stack || error.message) + "\n--- journal (last 40) ---\n" + journal.slice(-40).join("\n"));
  process.exitCode = 1;
} finally {
  executor.kill("SIGKILL");
  fake.close();
  fake2.close();
  world.close();
  setTimeout(() => process.exit(process.exitCode ?? 0), 300);
}
