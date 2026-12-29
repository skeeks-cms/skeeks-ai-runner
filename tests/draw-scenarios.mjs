/**
 * Scenarios of drawing for another executor (src/executor/draw.mjs, src/images/executor.mjs): two executors as separate processes — «studio» with a test double of
 * Codex (fake-codex.mjs), «clients» without any subscription — and between them a relay that can lose answers and cut the link. A fake service gives the runs, so a
 * picture goes the whole way: the engine's tool, the permit of the service, the other machine, the draft, the count.
 *
 *   node tests/draw-scenarios.mjs [--mode=none|linux]        (`linux` — the studio draws in the closed environment; writes "OK: N checks" last; exit 1 on a failure)
 *
 * What is checked: the settings (no key shared with a service, https for another machine), the key opens drawing and nothing else and no other key opens it, what goes
 * over and what does not, samples, a repeat of the request, refusals, a lost answer, a cut link, a stop, one picture counted once, nothing left on the studio's disk, in
 * its memory and journal, a share of the generator, a forgotten request, a studio that is away and comes back. Nothing leaves this machine.
 */
import http from "node:http";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {deflateSync} from "node:zlib";
import {normalize} from "../src/executor/config.mjs";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const BIN = join(PACKAGE, "bin", "skeeks-ai-executor.mjs");
const MODE = process.argv.find(a => a.startsWith("--mode="))?.slice(7) ?? (process.platform === "linux" ? "linux" : "none");
if (MODE === "linux") mkdirSync(join(homedir(), "tmp"), {recursive: true, mode: 0o700});
const dir = mkdtempSync(join(MODE === "linux" ? join(homedir(), "tmp") : tmpdir(), "skeeks-ai-draw-test-"));
let checks = 0;
const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); console.log("ok " + ++checks + " — " + label); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const until = Date.now() + ms; while (Date.now() < until) { const v = await fn(); if (v) return v; await sleep(60); } throw new Error("FAILED (timeout): " + label); };
const secret = name => { const path = join(dir, name + ".key"), value = name + "-" + randomBytes(20).toString("hex"); writeFileSync(path, value, {mode: 0o600}); return {path, value}; };
const free = () => new Promise(r => { const s = http.createServer().listen(0, "127.0.0.1", () => { const {port} = s.address(); s.close(() => r(port)); }); });
function png(width, height) {
  const ihdr = Buffer.alloc(25); ihdr.writeUInt32BE(13, 0); ihdr.write("IHDR", 4, "latin1"); ihdr.writeUInt32BE(width, 8); ihdr.writeUInt32BE(height, 12);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, deflateSync(Buffer.alloc(4))]);
}

const bridge = {studio: secret("bridge-studio"), clients: secret("bridge-clients")}, draw = secret("draw"), other = secret("draw-other");
const login = join(dir, "login");
mkdirSync(login);
writeFileSync(join(login, "auth.json"), JSON.stringify({tokens: "not real"}), {mode: 0o600});
const FAKE = join(PACKAGE, "tests", "fake-codex.mjs");
const codex = process.platform === "win32" ? {bin: process.execPath, binArgs: [FAKE]} : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), FAKE]};

// ---------- the relay between the machines ----------
const relay = {cut: false, lose: 0, seen: [], to: 0};
const relayServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (relay.cut) return req.socket.destroy();
  relay.seen.push({method: req.method, url: req.url, headers: req.headers, body: body.toString("utf8")});
  const forward = http.request({host: "127.0.0.1", port: relay.to, method: req.method, path: req.url, headers: req.headers}, answer => {
    if (relay.lose > 0) { relay.lose--; answer.resume(); return req.socket.destroy(); }
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  forward.on("error", () => req.socket.destroy());
  forward.end(body);
});
await new Promise(r => relayServer.listen(0, "127.0.0.1", r));
const RELAY = "http://127.0.0.1:" + relayServer.address().port;

// ---------- the service of the clients' machine ----------
const runs = new Map();
const crm = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  if (req.url !== "/ai-chat-store/index") return send(200, {success: true, tools: []});
  const data = JSON.parse(text), r = runs.get(data.run);
  if (!r || r.lease !== data.lease) return send(403, {});
  if (r.status === "over") return send(200, {done: true});
  switch (data.op) {
    case "agentStart": return send(200, {message: r.message, messageId: 1, confirmed: null, state: {}, cancel: false, model: null, effort: null, redelivered: false, audience: "client",
      pictures: {left: 5, why: "Картинки закончились.", ask: true}, knowledge: {globalRules: "", skills: [], projectRules: "", projectSkills: ""}});
    case "get": return send(200, {id: r.chat, site_id: 1, ai_project_id: 7, owner_id: 5, engine: "test", engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}], files: [], company_id: null, pending: null});
    case "agentPicture": r.asked.push(data.take ? "take" : "back"); return send(200, data.take ? {granted: true} : {back: true});
    case "agentEvent": r.events.push(data.text); return send(200, {cancel: r.cancel, notes: []});
    case "agentHeartbeat": return send(200, {cancel: r.cancel, notes: []});
    case "agentFinish": r.finish = data; r.status = "over"; return send(200, {done: true});
    default: return send(200, {ok: true, saved: true});
  }
});
await new Promise(r => crm.listen(0, "127.0.0.1", r));
const CRM = "http://127.0.0.1:" + crm.address().port;

// ---------- the executors ----------
const PORT = {studio: await free(), clients: await free()};
relay.to = PORT.studio;
const common = name => ({listen: {host: "127.0.0.1", port: PORT[name]}, service: {url: name === "studio" ? "http://127.0.0.1:9" : CRM, bridgeKeyFile: bridge[name].path}, browser: {enabled: false}, sandbox: {mode: "none"},
  runs: {maxConcurrent: 6, heartbeatSeconds: 1, contactTimeoutSeconds: 20, drainSeconds: 1}, workspaces: {root: join(dir, name), quota: {diskFullPercent: 100}, housekeeping: {intervalMinutes: 0}}, log: {level: "debug"}});
const settings = {
  studio: {...common("studio"), sandbox: {mode: MODE, ...(MODE === "linux" ? {linux: {readOnlyPaths: [PACKAGE]}} : {})}, engines: {test: {enabled: true}, codex: {enabled: true, mode: "folder", ...codex, auth: {type: "subscription", dir: login}}}, images: {parallel: 3, queue: 3},
    draw: {clients: [{id: "ru1", keyFile: draw.path, parallel: 2}, {id: "other", keyFile: other.path}], queue: 2, maxRequestMb: 1, keepSeconds: 5, forgottenSeconds: 5}},
  clients: {...common("clients"), engines: {test: {enabled: true, mode: "folder"}}, images: {provider: "executor", executor: {url: RELAY, keyFile: draw.path, pollMs: 100, lostSeconds: 2}, parallel: 6}},
};
const machines = {}, journal = {studio: [], clients: []};
const health = async name => { try { return await (await fetch("http://127.0.0.1:" + PORT[name] + "/health/ready")).json(); } catch { return null; } };
async function start(name) {
  const file = join(dir, name + ".json");
  writeFileSync(file, JSON.stringify(settings[name]));
  const machine = machines[name] = spawn(process.execPath, [BIN, "serve", "--config", file], {stdio: ["ignore", "pipe", "pipe"]});
  machine.stdout.setEncoding("utf8").on("data", d => journal[name].push(...d.split("\n").filter(Boolean)));
  machine.stderr.setEncoding("utf8").on("data", d => journal[name].push("STDERR " + d));
  await waitFor(() => health(name), 10000, name + " listens: " + journal[name].slice(-2).join(" "));
}
const kill = name => new Promise(r => { machines[name].once("exit", r); machines[name].kill("SIGKILL"); });
process.on("exit", () => { for (const m of Object.values(machines)) m.kill("SIGKILL"); try { rmSync(dir, {recursive: true, force: true}); } catch {} });

let number = 0;
async function go(message) {
  const run = ++number, r = {run, chat: 100 + run, lease: randomBytes(32).toString("base64url"), message, status: "going", events: [], asked: [], cancel: false};
  runs.set(run, r);
  const answer = await fetch("http://127.0.0.1:" + PORT.clients + "/runs", {method: "POST", headers: {"content-type": "application/json", "x-skeeks-ai-bridge": bridge.clients.value, authorization: "Bearer link"},
    body: JSON.stringify({version: 2, run, chat: r.chat, lease: r.lease, project: {kind: "project", id: 7}, workspace: {project: 7, chat: r.chat, mode: "project"}, targets: [], timeLimitSeconds: 120})});
  if (answer.status !== 202) throw new Error("the run is not taken: " + answer.status + " " + await answer.text());
  r.done = waitFor(() => r.finish, 60000, "run " + run + " ends: " + message);
  return r;
}
const finished = async message => { const r = await go(message); await r.done; return r; };
// The test engine reads its directives by words: a space of the request is written as JSON may write it.
const picture = (prompt, more = "") => '#mcp=image_generate:{"prompt":"' + prompt.replaceAll(" ", "\\u0020") + '"' + more + "}";
const ask = async (method, path, {key = draw.value, header = "x-skeeks-ai-draw", body} = {}) => {
  const response = await fetch("http://127.0.0.1:" + PORT.studio + path, {method, headers: {[header]: key, "content-type": "application/json"}, ...(body ? {body: JSON.stringify(body)} : {})});
  return {status: response.status, data: await response.json().catch(() => null)};
};
const order = (prompt, more = {}) => ({version: 1, id: randomBytes(16).toString("hex"), prompt, references: [], ...more});
const tmp = () => existsSync(join(dir, "studio", "draw")) ? readdirSync(join(dir, "studio", "draw")).length : 0;

try {
  // ---------- settings ----------
  const problems = change => { try { normalize(change, dir); return []; } catch (error) { return error.problems; } };
  ok(!problems(settings.studio).length && !problems(settings.clients).length, "settings: both machines are in order");
  ok(problems({...settings.studio, draw: {clients: [{id: "ru1", keyFile: bridge.studio.path}]}}).some(p => /ключ рисования совпадает/.test(p)), "settings: the key of a service is no key for drawing");
  ok(problems({...settings.studio, draw: {clients: [{id: "a", keyFile: draw.path}, {id: "a", keyFile: draw.path}]}}).length === 2, "settings: two machines with one key and one name are refused");
  ok(problems({...settings.clients, draw: settings.studio.draw}).some(p => /свой генератор/.test(p)), "settings: a machine that has its pictures drawn draws for nobody");
  ok(problems({...settings.clients, images: {provider: "executor", executor: {url: "http://ai.example:18765", keyFile: draw.path}}}).some(p => /https/.test(p)), "settings: the key does not go to another machine over http");
  ok(problems({...settings.clients, images: {provider: "executor", executor: {}}}).length === 2, "settings: no address and no key are named");

  await start("studio");
  await start("clients");
  const ready = await health("clients");
  ok(/^готово \(студийный сервер/.test(ready.images) && (await health("studio")).draw.clients.map(c => c.id + c.parallel).join() === "ru12,other2", "health: the clients' machine has pictures, the studio's one says whom it draws for");
  ok(ready.backup === null && !JSON.stringify([ready, await health("studio")]).includes(draw.value), "health: no backup is set up, and no key is shown");
  // Not spawnSync: the relay lives in this process.
  const check = await new Promise(r => { let text = ""; const p = spawn(process.execPath, [BIN, "check", "--config", join(dir, "clients.json")]); p.stdout.setEncoding("utf8").on("data", d => { text += d; }); p.on("close", () => r(text)); });
  ok(/Картинки \(image_generate\): готово — рисует студийный сервер/.test(check), "check: says who draws");

  // ---------- keys ----------
  const closed = await Promise.all([ask("GET", "/draw", {key: "x"}), ask("GET", "/draw", {key: bridge.studio.value}), ask("GET", "/draw", {key: bridge.studio.value, header: "x-skeeks-ai-bridge"}), ask("POST", "/draw", {key: "", body: order("Кот")})]);
  ok(closed.every(a => a.status === 403), "keys: neither a wrong key nor the key of the CRM draws");
  const open = await Promise.all(["/runs/1", "/workspaces/7/index", "/store/7/" + "a".repeat(64), "/trash", "/limits"].flatMap(path => [ask(path === "/limits" ? "POST" : "GET", path, {body: path === "/limits" ? {version: 1} : undefined}),
    ask(path === "/limits" ? "POST" : "GET", path, {header: "x-skeeks-ai-bridge", body: path === "/limits" ? {version: 1} : undefined})]));
  ok(open.every(a => a.status === 403), "keys: the key of drawing opens neither runs nor files nor limits, in either header");

  // ---------- a picture, all the way ----------
  const one = await finished(picture("Светлая гостиная FAKE:ok", ',"aspect":"16:9","path":"pics/room.png"') + " #fread=.none");
  ok(/"path":"pics\/room\.png","format":"png","width":1,"height":9/.test(one.finish.text) && one.finish.usage.images === 1 && one.asked.join() === "take", "a picture drawn by the studio lies in the draft of the chat; counted once, the permit is not given back");
  const sent = relay.seen.filter(r => r.method === "POST"), words = JSON.parse(sent[0].body);
  ok(sent.length === 1 && Object.keys(words).sort().join() === "aspect,id,prompt,references,version" && words.prompt === "Светлая гостиная FAKE:ok" && !words.references.length, "only the words go over: no run, chat, project or person");
  ok(relay.seen.every(r => !r.headers["x-skeeks-ai-bridge"] && !r.headers.authorization && r.url.startsWith("/draw")), "no key of the CRM and no key of the run goes to the studio");
  await waitFor(async () => (await ask("GET", "/draw/" + words.id)).status === 404, 3000, "the request is forgotten");
  ok(relay.seen.at(-1).method === "DELETE" && tmp() === 0, "after it the studio has neither the request nor a file");
  ok(!journal.studio.concat(journal.clients.filter(l => l.includes('"image.'))).some(l => /гостиная/.test(l)), "the words of the request are in no journal of the drawing");

  // ---------- samples ----------
  mkdirSync(join(dir, "samples"));
  const sample = order("По образцу FAKE:ok", {references: [png(30, 20).toString("base64")]});
  const [first, again] = [await ask("POST", "/draw", {body: sample}), await ask("POST", "/draw", {body: sample})];
  const drawn = await waitFor(async () => { const a = await ask("GET", "/draw/" + sample.id); return a.data.state === "done" && a.data; }, 10000, "a picture with a sample");
  ok(first.status === 202 && again.status === 202 && drawn.width === 2 && journal.studio.filter(l => l.includes('"draw.accepted"') && l.includes(sample.id.slice(0, 8))).length === 1, "a sample arrives; the same request sent twice is one picture");
  ok((await ask("GET", "/draw/" + sample.id, {key: other.value})).status === 404 && (await ask("GET", "/draw/" + sample.id + "/file", {key: other.value})).status === 404, "another machine does not see the request");
  ok((await ask("DELETE", "/draw/" + sample.id)).status === 200 && (await ask("GET", "/draw/" + sample.id + "/file")).status === 404 && tmp() === 0, "taken back: neither the picture nor the sample is left");
  const bad = await Promise.all([order("x"), {...order("Кот"), id: "1"}, {...order("Кот"), aspect: "5:1"}, order("Кот", {references: [Buffer.from("<svg/>").toString("base64")]}), order("Кот", {references: Array(5).fill(png(2, 2).toString("base64"))})].map(body => ask("POST", "/draw", {body})));
  ok(bad.every(a => a.status === 400), "a request that is not one, a sample that is no picture and a fifth sample are refused");
  ok((await ask("POST", "/draw", {body: order("Кот", {references: [Buffer.concat([png(3, 3), Buffer.alloc(1100000)]).toString("base64")]})})).status === 413, "samples above the bound are refused");
  const own = await finished("#fwrite=a.txt:x " + picture("Кот FAKE:ok", ',"path":"a.png"') + " " + picture("Кот FAKE:ok", ',"references":["a.png"],"path":"b.png"'));
  ok(own.finish.usage.images === 2 && /"path":"b\.png","format":"png","width":2/.test(own.finish.text), "a file of the draft named as a sample goes to the studio, two pictures are two");

  // ---------- refusals ----------
  const limit = await finished(picture("FAKE:limit FAKE:rate=two"));
  ok(/создание картинок сейчас на паузе/i.test(limit.finish.text) && !limit.finish.usage.images && limit.asked.join() === "take,back", "a spent limit of the studio is told as ever; not counted, the permit is given back");
  ok(limit.finish.limits?.some(w => w.engine === "codex" && w.window === 300 && w.usedPercent === 100), "the CRM learns how much of the studio's connection is spent");
  const signed = await finished(picture("FAKE:login"));
  ok(/временно недоступно/.test(signed.finish.text) && !/auth|вход|login/i.test(signed.finish.text) && signed.asked.join() === "take,back", "how the studio is signed in is told to nobody");

  // ---------- the link ----------
  relay.lose = 1;
  const lostAnswer = await finished(picture("Кот FAKE:ok потеря"));
  const repeated = relay.seen.filter(r => r.method === "POST" && r.body.includes("потеря")).map(r => JSON.parse(r.body).id);
  ok(lostAnswer.finish.usage.images === 1 && repeated.length === 2 && repeated[0] === repeated[1] && journal.studio.filter(l => l.includes('"draw.accepted"') && l.includes(repeated[0].slice(0, 8))).length === 1,
    "the answer to the request is lost: asked again by the same number, drawn once, counted once");
  const cut = await go(picture("FAKE:sleep=20 обрыв"));
  await waitFor(() => journal.studio.some(l => l.includes('"image.started"') && l.includes("draw-ru1")) && relay.seen.some(r => r.body.includes("обрыв")), 25000, "drawing");
  await sleep(500);
  relay.cut = true;
  await cut.done;
  ok(/связь со студийным сервером прервалась/.test(cut.finish.text) && !cut.finish.usage.images && cut.asked.join() === "take,back", "the link is cut in the middle: refused in words, not counted, the permit is given back");
  await waitFor(async () => (await health("studio")).draw.clients[0].drawing === 0 && tmp() === 0, 12000, "the studio stops what nobody asks about");
  ok(journal.studio.some(l => l.includes('"draw.dropped"') && l.includes("forgotten")), "the studio stops a request nobody asks about and removes its folder");
  await waitFor(async () => /не работает/.test((await health("clients")).images), 5000, "the link is known to be cut");
  const away = await finished(picture("Кот FAKE:ok"));
  ok(/временно недоступно|недоступно/.test(away.finish.text) && away.finish.usage.images === 0 && !away.finish.failed, "while the studio is away a run goes on without the picture");
  relay.cut = false;
  await kill("clients");
  await start("clients");
  ok((await finished(picture("Кот FAKE:ok"))).finish.usage.images === 1, "the link is back: pictures are drawn again");

  // ---------- a stop and the share ----------
  const stopped = await go(picture("FAKE:sleep=30 стоп"));
  await waitFor(() => relay.seen.some(r => r.body.includes("стоп")), 25000, "sent");
  stopped.cancel = true;
  await stopped.done;
  await waitFor(async () => (await health("studio")).draw.clients[0].drawing === 0 && tmp() === 0, 8000, "stopped at the studio too");
  ok(stopped.finish.canceled === true && !stopped.finish.usage?.images && relay.seen.at(-1).method === "DELETE", "a stopped run stops the drawing at the studio and is not counted");
  const many = [];
  for (let i = 0; i < 5; i++) many.push(await ask("POST", "/draw", {body: order("FAKE:sleep=3 №" + i)}));
  const share = (await health("studio")).draw.clients[0], foreign = await ask("POST", "/draw", {key: other.value, body: order("FAKE:ok")});
  ok(share.drawing === 2 && share.waiting === 2 && many[4].status === 429, "one machine has its share of the generator and a bounded line");
  await waitFor(async () => (await ask("GET", "/draw/" + foreign.data.id, {key: other.value})).data.state === "done", 2800, "the place left to others");
  ok((await health("studio")).draw.clients[0].drawing === 2, "the place left is free for the others while the first two are drawn");
  await waitFor(async () => (await ask("GET", "/draw/" + many[3].data.id)).data.state === "done", 12000, "the waiting ones");
  ok(true, "the waiting ones are drawn in their turn");
  await waitFor(async () => (await ask("GET", "/draw/" + many[0].data.id)).status === 404, 12000, "not taken");
  ok(journal.studio.some(l => l.includes("not taken")) && tmp() === 0, "a picture nobody takes does not stay");
  ok(!journal.studio.concat(journal.clients).some(l => l.includes(draw.value) || l.includes(other.value)), "no key is in a journal");
  console.log("OK: " + checks + " checks (" + MODE + ") — drawing for another executor.");
  process.exit(0);
} catch (error) {
  console.log(String(error?.stack ?? error));
  console.log(JSON.stringify([...runs.values()].slice(-1).map(r => ({finish: r.finish, events: r.events, asked: r.asked}))).slice(0, 1500));
  console.log(journal.studio.slice(-8).join("\n") + "\n---\n" + journal.clients.slice(-8).join("\n"));
  process.exit(1);
}
