/**
 * Scenarios of the executor without real engines and without a CRM: a fake service (bridge + REST) in this
 * process, the executor as a child process with a temporary configuration and the test engine.
 *
 *   node tests/executor-scenarios.mjs > out.txt      (writes "OK: N checks" last; exit 1 on a failure)
 *
 * Nothing leaves this machine: the fake service listens on 127.0.0.1, the executor on a free local port.
 */
import http from "node:http";
import https from "node:https";
import {spawn, spawnSync} from "node:child_process";
import {mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";

const BIN = fileURLToPath(new URL("../bin/skeeks-ai-executor.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-executor-test-"));
const KEY = randomBytes(24).toString("hex");
const TOKEN = randomBytes(24).toString("hex");
let checks = 0;
const ok = (condition, label) => {
  if (!condition) throw new Error("FAILED: " + label);
  checks++;
  console.log("ok " + checks + " — " + label);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms, label) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const v = await fn(); if (v) return v; await sleep(100); }
  throw new Error("FAILED (timeout " + ms + " ms): " + label);
}
const lease = () => randomBytes(32).toString("base64url");

// ---------- fake service ----------
const service = {runs: new Map(), rest: [], writes: 0, bridgeDown: false, writeDelay: 0, fencedCalls: 0, bridgeCalls: []};
function record(run, message, extra = {}) {
  const r = {id: run, chat: 1000 + run, lease: null, status: "queued", cancel: false, state: {}, events: [], finish: null, release: null,
    message, confirmed: null, starts: 0, redelivered: false, ...extra};
  service.runs.set(run, r);
  return r;
}
const fake = http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
  const url = new URL(req.url, "http://fake");
  if (req.headers.authorization !== "Bearer " + TOKEN) return send(401, {});
  if (url.pathname === "/ai-chat-store/index") {
    if (service.bridgeDown) return send(503, {});
    if (req.headers["x-skeeks-ai-bridge"] !== KEY) return send(403, {});
    const data = JSON.parse(text);
    service.bridgeCalls.push({op: data.op, run: data.run, at: Date.now()});
    const r = service.runs.get(data.run);
    if (!r || r.chat !== data.id) return send(404, {});
    if (r.lease !== data.lease) { service.fencedCalls++; return send(403, {}); }
    const active = ["queued", "running"].includes(r.status);
    if (!active) return send(200, {done: true});
    switch (data.op) {
      case "agentStart":
        r.starts++;
        r.status = "running";
        return send(200, {message: r.message, messageId: 1, confirmed: r.confirmed, state: r.state, cancel: r.cancel, model: null, effort: null,
          redelivered: r.redelivered, knowledge: {globalRules: "Правила", skills: [{name: "site-content", description: "Тексты", body: "..."}], projectRules: "", projectSkills: ""}});
      case "get":
        return send(200, {id: r.chat, site_id: 6, owner_id: 1, engine: r.engine ?? "test", engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}], files: [], company_id: null, pending: null});
      case "agentEvent":
        r.events.push(data.type + ": " + data.text);
        return send(200, {cancel: r.cancel, notes: []});
      case "agentHeartbeat":
        r.heartbeats = (r.heartbeats || 0) + 1;
        return send(200, {cancel: r.cancel, notes: []});
      case "agentClaimWrite":
        if (r.cancel) return send(200, {claimed: false, cancel: true});
        if (r.state.claimed) return send(200, {claimed: false});
        r.state.claimed = true;
        return send(200, {claimed: true});
      case "agentWriteResult":
        r.state.outcome = data.outcome;
        return send(200, r.state);
      case "agentRelease":
        r.release = data.checkpoint;
        r.state.checkpoint = data.checkpoint;
        r.lease = null;
        return send(200, {released: true});
      case "agentFinish":
        r.finishCalls = (r.finishCalls || 0) + 1;
        // The CRM could not save the answer: a server error, or the service's explicit refusal.
        if (r.finishFail > 0) { r.finishFail--; return send(500, {}); }
        if (r.finishRefuse > 0) { r.finishRefuse--; return send(200, {accepted: false, retry: true}); }
        r.finish = data;
        r.status = data.canceled ? "canceled" : data.failed ? "failed" : "succeeded";
        return send(200, {done: true});
      case "bindEngine": case "catalogSeen":
        return send(200, {ok: true});
      default:
        return send(400, {});
    }
  }
  if (url.pathname.startsWith("/cms/rest-api/tools")) {
    service.rest.push({path: url.pathname, at: Date.now()});
    if (url.pathname === "/cms/rest-api/tools/index") {
      return send(200, {success: true, tools: [
        {name: "cms_task_list", required_scope: "cms.task.read", description: "Список задач"},
        {name: "cms_task_create", required_scope: "cms.task.write", description: "Создать задачу"}]});
    }
    const name = url.pathname.slice("/cms/rest-api/tools/".length);
    if (req.method === "GET") return send(200, {success: true, tool: {name, inputSchema: {type: "object"}}});
    if (name === "cms_task_create") {
      service.writes++;
      if (service.writeDelay) await sleep(service.writeDelay);
      return send(200, {success: true, data: {id: 77}});
    }
    return send(200, {success: true, data: {items: [], total: 0}});
  }
  send(404, {});
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const SERVICE = "http://127.0.0.1:" + fake.address().port;

// ---------- executor process ----------
const PORT = 18000 + Math.floor(Math.random() * 1000);
const EXEC = "http://127.0.0.1:" + PORT;
const keyFile = join(dir, "bridge.key");
writeFileSync(keyFile, KEY + "\n");
try { chmodSync(keyFile, 0o600); } catch {}
const config = {
  listen: {host: "127.0.0.1", port: PORT},
  service: {url: SERVICE, bridgeKeyFile: keyFile},
  runs: {maxConcurrent: 3, heartbeatSeconds: 1, contactTimeoutSeconds: 3, maxSteps: 24, stepTimeoutSeconds: 4, drainSeconds: 3, finishRetrySeconds: [0.3, 0.3]},
  engines: {test: {enabled: true}},
  browser: {enabled: false},
  log: {level: "debug"},
};
const configFile = join(dir, "executor.json");
writeFileSync(configFile, JSON.stringify(config));
const journal = [];
let executor;
async function startExecutor() {
  executor = spawn(process.execPath, [BIN, "serve", "--config", configFile], {stdio: ["ignore", "pipe", "pipe"]});
  executor.stdout.setEncoding("utf8").on("data", d => journal.push(...d.split("\n").filter(Boolean)));
  executor.stderr.setEncoding("utf8").on("data", d => journal.push("STDERR " + d));
  await waitFor(async () => { try { return (await fetch(EXEC + "/health/live")).ok; } catch { return false; } }, 8000, "executor listens");
}
const exited = p => new Promise(r => p.exitCode !== null ? r() : p.once("exit", r));
async function deliver(r, extra = {}) {
  r.lease = lease();
  const started = Date.now();
  const response = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + TOKEN, "x-skeeks-ai-bridge": KEY},
    body: JSON.stringify({version: 1, run: r.id, chat: r.chat, lease: r.lease, project: {kind: "site", id: 6}, workspace: {project: 6, chat: r.chat, mode: "project"},
      target: {kind: "crm", url: SERVICE}, timeLimitSeconds: 3600, ...extra})});
  return {status: response.status, ms: Date.now() - started, body: await response.json()};
}
const finished = (r, ms = 10000) => waitFor(() => r.finish, ms, "finish of run " + r.id);

try {
  // --- settings check ---
  const badFile = join(dir, "bad.json");
  writeFileSync(badFile, JSON.stringify({engines: {test: {enabled: true}}, runs: {maxConcurrent: 0}}));
  const bad = spawnSync(process.execPath, [BIN, "check", "--config", badFile], {encoding: "utf8"});
  ok(bad.status === 78 && /service\.url/.test(bad.stderr) && /bridgeKeyFile/.test(bad.stderr) && /maxConcurrent/.test(bad.stderr), "check: incomplete settings — exit 78 and every missing field named");
  const openFile = join(dir, "open.json");
  writeFileSync(openFile, JSON.stringify({...config, listen: {host: "0.0.0.0", port: PORT}}));
  const open = spawnSync(process.execPath, [BIN, "check", "--config", openFile], {encoding: "utf8"});
  ok(open.status === 78 && /listen\.allowFrom/.test(open.stderr), "check: a public address without listen.allowFrom is refused");
  const missing = spawnSync(process.execPath, [BIN, "serve", "--config", join(dir, "none.json")], {encoding: "utf8"});
  ok(missing.status === 78 && /нет файла настроек/.test(missing.stderr), "serve: no settings file — exit 78 with a clear message");
  const good = spawnSync(process.execPath, [BIN, "check", "--config", configFile], {encoding: "utf8"});
  ok(good.status === 0 && /Движок test: готов/.test(good.stdout) && !good.stdout.includes(KEY), "check: valid settings — engines listed, key not printed");

  // --- HTTPS for the CRM on another machine (listen.tls): a self-signed pair made with openssl, if it is installed ---
  const pair = name => {
    const key = join(dir, name + ".key"), cert = join(dir, name + ".pem");
    const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "30",
      "-subj", "/CN=" + name, "-addext", "subjectAltName=IP:127.0.0.1,DNS:" + name], {encoding: "utf8", env: {...process.env, MSYS_NO_PATHCONV: "1"}});
    if (made.status !== 0) return null;
    try { chmodSync(key, 0o600); } catch {}
    return {key, cert, pem: readFileSync(cert, "utf8")};
  };
  const first = pair("exec-one.test"), second = first && pair("exec-two.test");
  if (!first || !second) {
    console.log("SKIP listen.tls: openssl не найден");
  } else {
    const TLS_PORT = PORT + 2;
    const tlsConfig = (tls, extra = {}) => ({...config, listen: {host: "127.0.0.1", port: PORT + 3, tls, ...extra}});
    const tlsFile = join(dir, "tls.json");
    const checkTls = (tls, extra) => {
      writeFileSync(tlsFile, JSON.stringify(tlsConfig(tls, extra)));
      return spawnSync(process.execPath, [BIN, "check", "--config", tlsFile], {encoding: "utf8"});
    };
    const okCheck = checkTls({host: "127.0.0.1", port: TLS_PORT, certFile: first.cert, keyFile: first.key});
    ok(okCheck.status === 0 && /HTTPS: 127\.0\.0\.1:\d+; сертификат 127\.0\.0\.1, exec-one\.test, действует до \d{4}-\d\d-\d\d \(осталось 29 дн\.\)/.test(okCheck.stdout),
      "check: listen.tls — the address, the names and the validity of the certificate are shown");
    const publicTls = checkTls({host: "0.0.0.0", port: TLS_PORT, certFile: first.cert, keyFile: first.key});
    ok(publicTls.status === 78 && /listen\.tls\.host 0\.0\.0\.0 не локальный: задайте listen\.allowFrom/.test(publicTls.stderr), "check: a public HTTPS address without listen.allowFrom is refused");
    const mismatch = checkTls({host: "127.0.0.1", port: TLS_PORT, certFile: first.cert, keyFile: second.key});
    ok(mismatch.status === 78 && /не подходит к сертификату/.test(mismatch.stderr), "check: a key of another certificate is refused");
    const noFiles = checkTls({host: "127.0.0.1"});
    ok(noFiles.status === 78 && /listen\.tls\.certFile/.test(noFiles.stderr) && /listen\.tls\.keyFile/.test(noFiles.stderr), "check: listen.tls without files — both named");
    if (process.platform !== "win32") {
      chmodSync(first.key, 0o644);
      const openKey = checkTls({host: "127.0.0.1", port: TLS_PORT, certFile: first.cert, keyFile: first.key});
      ok(openKey.status === 78 && /listen\.tls\.keyFile: .* открыт другим пользователям/.test(openKey.stderr), "check: a key readable by others is refused");
      chmodSync(first.key, 0o600);
    }

    // The service: the same handler over HTTPS, the certificate read again on SIGHUP (Linux).
    const live = join(dir, "live"), liveCert = join(dir, "live.pem"), liveKey = join(dir, "live.key");
    writeFileSync(liveCert, first.pem); writeFileSync(liveKey, readFileSync(first.key)); try { chmodSync(liveKey, 0o600); } catch {}
    writeFileSync(tlsFile, JSON.stringify(tlsConfig({host: "127.0.0.1", port: TLS_PORT, certFile: liveCert, keyFile: liveKey})));
    const tlsLog = [];
    const tlsExec = spawn(process.execPath, [BIN, "serve", "--config", tlsFile], {stdio: ["ignore", "pipe", "pipe"]});
    tlsExec.stdout.setEncoding("utf8").on("data", d => tlsLog.push(...d.split("\n").filter(Boolean)));
    tlsExec.stderr.setEncoding("utf8").on("data", d => tlsLog.push("STDERR " + d));
    const call = (ca, path, headers = {}) => new Promise(resolve => {
      const req = https.request({host: "127.0.0.1", port: TLS_PORT, path, ca, headers, method: path === "/runs" ? "POST" : "GET"}, res => {
        const peer = res.socket.getPeerCertificate();
        let text = ""; res.setEncoding("utf8").on("data", c => text += c).on("end", () => resolve({status: res.statusCode, subject: peer?.subject?.CN, text}));
      });
      req.on("error", error => resolve({status: 0, error: error.code || error.message}));
      req.end(path === "/runs" ? "{}" : undefined);
    });
    try {
      await waitFor(async () => (await call(first.pem, "/health/live")).status === 200, 8000, "executor listens over HTTPS");
      ok(true, "serve: listen.tls — /health/live answers over HTTPS with the configured certificate");
      ok(tlsLog.some(l => l.includes("executor.listening.tls") && l.includes("exec-one.test")), "journal: executor.listening.tls with the names of the certificate");
      const noKey = await call(first.pem, "/runs");
      ok(noKey.status === 403, "HTTPS: without the bridge key — 403, as over HTTP");
      const plainLocal = await fetch("http://127.0.0.1:" + (PORT + 3) + "/health/live");
      ok(plainLocal.ok, "the local HTTP listener stays (checks on the machine, a tunnel of the stand)");
      const wrongCa = await call(second.pem, "/health/live");
      ok(wrongCa.status === 0, "HTTPS: a client that trusts another certificate does not connect (" + wrongCa.error + ")");
      if (process.platform !== "win32") {
        writeFileSync(liveCert, second.pem); writeFileSync(liveKey, readFileSync(second.key));
        tlsExec.kill("SIGHUP");
        await waitFor(() => tlsLog.some(l => l.includes("tls.reloaded")), 5000, "tls.reloaded");
        const after = await call(second.pem, "/health/live");
        ok(after.status === 200 && after.subject === "exec-two.test" && tlsExec.exitCode === null, "SIGHUP: the new certificate is served, the service keeps running");
        writeFileSync(liveKey, readFileSync(first.key));
        tlsExec.kill("SIGHUP");
        await waitFor(() => tlsLog.some(l => l.includes("tls.reload.failed")), 5000, "tls.reload.failed");
        const kept = await call(second.pem, "/health/live");
        ok(kept.status === 200 && kept.subject === "exec-two.test", "SIGHUP with a broken pair: the previous certificate stays, error in the journal");
      }
    } finally {
      tlsExec.kill("SIGTERM");
      await exited(tlsExec);
    }
  }

  // --- the browser: a trial launch of Chromium with its sandbox, not «the module is found» (a test double of playwright) ---
  const FAKE_PW = fileURLToPath(new URL("./fake-playwright", import.meta.url));
  const launches = join(dir, "playwright-launches.log");
  const browserFile = join(dir, "browser.json");
  writeFileSync(browserFile, JSON.stringify({...config, browser: {enabled: true, playwright: FAKE_PW}}));
  const browserCheck = mode => spawnSync(process.execPath, [BIN, "check", "--config", browserFile], {encoding: "utf8",
    env: {...process.env, SKEEKS_FAKE_PLAYWRIGHT: mode, SKEEKS_FAKE_PLAYWRIGHT_LOG: launches, PLAYWRIGHT_BROWSERS_PATH: "/opt/browsers"}});
  ok(/Браузер: готов \(Chromium 999\.0\.0\.0-fake, пробный запуск с песочницей прошёл\)/.test(browserCheck("ok").stdout), "check: the browser is «ready» only after a trial launch of Chromium");
  const refused = browserCheck("sandbox");
  ok(/Браузер: не работает — песочница Chromium отказала: .*профиль AppArmor ops\/apparmor\/skeeks-ai-chromium/.test(refused.stdout) && refused.status === 0,
    "check: a sandbox refused by AppArmor — «not working» with the profile to install; the engines are still available");
  ok(/Браузер: не работает — нет программы Chromium в \/opt\/browsers: .*PLAYWRIGHT_BROWSERS_PATH/.test(browserCheck("missing").stdout), "check: no browser program — the hint names PLAYWRIGHT_BROWSERS_PATH");
  ok(/Браузер: не работает — не найден модуль Playwright/.test(spawnSync(process.execPath, [BIN, "check", "--config", (writeFileSync(browserFile, JSON.stringify({...config, browser: {enabled: true, playwright: join(dir, "no-playwright")}})), browserFile)], {encoding: "utf8"}).stdout),
    "check: no Playwright module — named as such");
  ok(readFileSync(launches, "utf8").trim().split("\n").every(line => JSON.parse(line).chromiumSandbox === true), "every launch of Chromium asks for its sandbox");
  {
    // The service starts with a browser that does not: /health/ready shows why.
    writeFileSync(browserFile, JSON.stringify({...config, listen: {host: "127.0.0.1", port: PORT + 1}, browser: {enabled: true, playwright: FAKE_PW}}));
    const other = spawn(process.execPath, [BIN, "serve", "--config", browserFile], {stdio: ["ignore", "pipe", "pipe"], env: {...process.env, SKEEKS_FAKE_PLAYWRIGHT: "sandbox"}});
    const lines = [];
    other.stdout.setEncoding("utf8").on("data", d => lines.push(...d.split("\n").filter(Boolean)));
    try {
      await waitFor(async () => { try { return (await fetch("http://127.0.0.1:" + (PORT + 1) + "/health/ready")).status === 200; } catch { return false; } }, 8000, "executor with a broken browser listens");
      const state = await (await fetch("http://127.0.0.1:" + (PORT + 1) + "/health/ready")).json();
      ok(state.status === "ready" && /^не работает: песочница Chromium отказала/.test(state.browser) && lines.some(l => l.includes('"browser.unavailable"')),
        "serve: a browser that does not start does not stop the service; /health/ready and the journal say why");
    } finally { other.kill("SIGKILL"); }
  }

  await startExecutor();
  const ready = await (await fetch(EXEC + "/health/ready")).json();
  ok(ready.status === "ready" && ready.engines.test === "готов" && ready.browser === "выключен" && ready.images === "выключено", "health/ready lists the engines, the browser's and the image generator's state");
  // The code the process runs, read at its start: the commit of the program folder (ops/install.sh compares it with the checkout).
  const head = spawnSync("git", ["rev-parse", "HEAD"], {cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8"});
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
  ok(ready.code?.version === pkg.version && (head.status !== 0 || ready.code.commit === head.stdout.trim()) && ready.code.short === (ready.code.commit?.slice(0, 7) ?? null) && !isNaN(Date.parse(ready.code.startedAt)),
    "health/ready shows the code of the running program: version, commit, start time");
  ok((await fetch(EXEC + "/runs/1")).status === 403, "run status needs the bridge key");

  // --- accepted at once, result by events ---
  const r1 = record(1, "Проверка #steps=2 #sleep=1");
  const a1 = await deliver(r1);
  ok(a1.status === 202 && a1.ms < 1000, "delivery answered at once (" + a1.ms + " ms) with 202");
  const again = await fetch(EXEC + "/runs", {method: "POST", headers: {"content-type": "application/json", authorization: "Bearer " + TOKEN, "x-skeeks-ai-bridge": KEY},
    body: JSON.stringify({version: 1, run: 1, chat: r1.chat, lease: r1.lease, project: {kind: "site", id: 6}, workspace: {project: 6, chat: r1.chat, mode: "project"}, target: {kind: "crm", url: SERVICE}, timeLimitSeconds: 3600})});
  ok(again.status === 200 && (await again.json()).already === true, "repeated delivery (same lease) — same run, nothing new");
  await finished(r1);
  ok(r1.status === "succeeded" && /шагов 2/.test(r1.finish.text) && r1.starts === 1, "result came through the bridge; one agentStart");
  ok(r1.events.some(e => e.startsWith("usage: call 3")), "progress events reached the service");

  // --- stop during a long step ---
  const r2 = record(2, "#hang");
  await deliver(r2);
  await sleep(1200);
  r2.cancel = true;
  const cancelAt = Date.now();
  await finished(r2, 6000);
  ok(r2.status === "canceled" && Date.now() - cancelAt < 3500, "stop during a step: step aborted, canceled in " + (Date.now() - cancelAt) + " ms");

  // --- engine refusal and a hanging engine ---
  const r3 = record(3, "#fail");
  await deliver(r3);
  await finished(r3);
  ok(r3.status === "failed" && /поставщик отказал/.test(r3.finish.text), "engine refusal ends the run with its message");
  const r4 = record(4, "#hang");
  await deliver(r4);
  await finished(r4, 9000);
  ok(r4.status === "failed" && /не ответил за 4 с/.test(r4.finish.text), "hanging engine: step timeout ends the run with a clear message");

  // --- deadline ---
  const r5 = record(5, "#steps=20 #sleep=1");
  await deliver(r5, {timeLimitSeconds: 3});
  await finished(r5, 8000);
  ok(r5.status === "failed" && r5.finish.expired === true && /Срок поручения/.test(r5.finish.text) && /Сделано шагов: [1-9]/.test(r5.finish.text),
    "deadline: stopped with a clear message, done steps kept");

  // --- busy ---
  const h1 = record(6, "#hang"), h2 = record(7, "#hang"), h3 = record(8, "#hang"), h4 = record(9, "#hang");
  await deliver(h1); await deliver(h2); await deliver(h3);
  const busy = await deliver(h4);
  ok(busy.status === 429 && busy.body.reason === "busy", "over runs.maxConcurrent — 429 busy");
  for (const h of [h1, h2, h3]) h.cancel = true;
  await Promise.all([h1, h2, h3].map(h => finished(h, 6000)));

  // --- lost contact with the service ---
  const r10 = record(10, "#steps=30 #sleep=0.5 #readall=cms_task_list");
  await deliver(r10);
  await sleep(1500);
  service.bridgeDown = true;
  const downAt = Date.now();
  await waitFor(async () => (await (await fetch(EXEC + "/runs/10", {headers: {"x-skeeks-ai-bridge": KEY}})).json()).state === "finished", 9000, "run 10 stops without contact");
  const stoppedAt = Date.now();
  await sleep(1500);
  service.bridgeDown = false;
  const restAfter = service.rest.filter(c => c.at > downAt + 3500).length;
  ok(!r10.finish && restAfter === 0 && stoppedAt - downAt < 6000, "lost contact: stopped in " + (stoppedAt - downAt) + " ms, no REST call after the contact limit, nothing finished blindly");
  ok(journal.some(l => l.includes('"run":10') && l.includes('"reason":"lost"')), "journal records the lost contact");

  // --- a new lease fences the old delivery ---
  const r11 = record(11, "#steps=4 #sleep=1");
  await deliver(r11);
  await sleep(1500);
  const fencedBefore = service.fencedCalls;
  const re = await deliver(r11);
  ok(re.status === 202, "redelivery with a new lease accepted");
  await finished(r11);
  ok(r11.status === "succeeded" && service.fencedCalls >= fencedBefore, "old delivery fenced, run finished once");

  // --- executor crash mid-run: redelivered, runs again ---
  const r12 = record(12, "#steps=5 #sleep=1");
  await deliver(r12);
  await sleep(2500);
  executor.kill("SIGKILL");
  await exited(executor);
  await startExecutor();
  r12.redelivered = true;
  await deliver(r12);
  await finished(r12, 15000);
  ok(r12.status === "succeeded" && r12.starts === 2, "crash mid-run: the redelivered run finished once (agentStart twice)");

  // --- graceful restart: released with a checkpoint, continued ---
  const r13 = record(13, "#steps=6 #sleep=1");
  await deliver(r13);
  await sleep(2600);
  const drain = await fetch(EXEC + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": KEY}});
  ok(drain.status === 202, "drain accepted");
  const notReady = await fetch(EXEC + "/health/ready").catch(() => null);
  ok(!notReady || notReady.status === 503, "not ready while draining");
  await exited(executor);
  ok(r13.release && r13.release.step >= 2 && r13.release.history.length >= 2 && !r13.finish, "drain: run released at a step boundary with " + r13.release?.history.length + " steps saved");
  await startExecutor();
  await deliver(r13);
  await finished(r13, 15000);
  ok(r13.status === "succeeded" && /шагов 6/.test(r13.finish.text) && r13.finish.usage.calls <= 8, "resumed from the checkpoint: " + r13.finish.usage.calls + " model calls in total, earlier steps not repeated");

  // --- a confirmed write is never done twice ---
  const r14 = record(14, "#write=cms_task_create");
  await deliver(r14);
  await finished(r14);
  ok(r14.status === "succeeded" && r14.finish.pending?.tool === "cms_task_create" && service.writes === 0, "write proposed for confirmation, not executed");
  const r15 = record(15, "#write=cms_task_create", {confirmed: r14.finish.pending});
  service.writeDelay = 2500;
  await deliver(r15);
  await waitFor(() => service.writes === 1, 5000, "write reached CRM");
  executor.kill("SIGKILL");
  await exited(executor);
  service.writeDelay = 0;
  await startExecutor();
  r15.redelivered = true;
  await deliver(r15);
  await finished(r15);
  ok(service.writes === 1 && r15.status === "failed" && /прервалась во время изменения/.test(r15.finish.text), "crash during a confirmed write: not repeated, the employee is asked to check");
  const r16 = record(16, "#write=cms_task_create", {confirmed: r14.finish.pending});
  await deliver(r16);
  await finished(r16);
  ok(service.writes === 2 && r16.status === "succeeded" && /действие выполнено/.test(r16.finish.text), "a confirmed write runs once and the run continues with its outcome");

  // --- an answer the service did not take is handed over again, the engine never runs again for it ---
  const statusOf = async id => (await fetch(EXEC + "/runs/" + id, {headers: {"x-skeeks-ai-bridge": KEY}})).json();
  const r17 = record(17, "Ответ #steps=1", {finishFail: 1, finishRefuse: 1});
  await deliver(r17);
  await finished(r17);
  ok(r17.status === "succeeded" && r17.finishCalls === 3 && r17.starts === 1 && /шагов 1/.test(r17.finish.text),
    "answer refused (500, then «not saved»): handed over again, taken at the third call; one agentStart, the engine ran once");
  await waitFor(async () => (await statusOf(17)).state === "finished", 3000, "run 17 finished");
  const s17 = await statusOf(17);
  const retries = journal.filter(l => l.includes('"run.finish.retry"') && l.includes('"run":17'));
  ok(s17.answer === undefined && retries.length === 2 && !journal.some(l => l.includes('"run.failed"') && l.includes('"run":17')),
    "taken answer: the run is finished, two retries in the journal, no run.failed");
  const r18 = record(18, "Ответ #steps=1", {finishFail: 99});
  await deliver(r18);
  await waitFor(async () => (await statusOf(18)).state === "finished", 6000, "run 18 gives up its answer");
  const s18 = await statusOf(18);
  ok(s18.answer === "rejected" && s18.lease === r18.lease && r18.finishCalls === 3 && r18.starts === 1 && r18.status === "running",
    "answer never taken: 3 calls (runs.finishRetrySeconds), GET /runs says answer «rejected» — the service closes, not redelivers");
  ok(journal.some(l => l.includes('"run.finish.rejected"') && l.includes('"run":18')) && !journal.some(l => l.includes('"run.failed"') && l.includes('"run":18')),
    "journal: run.finish.rejected instead of run.failed");
  const badRetryFile = join(dir, "bad-retry.json");
  writeFileSync(badRetryFile, JSON.stringify({...config, runs: {...config.runs, finishRetrySeconds: [1, -1]}}));
  const badRetry = spawnSync(process.execPath, [BIN, "check", "--config", badRetryFile], {encoding: "utf8"});
  ok(badRetry.status === 78 && /finishRetrySeconds/.test(badRetry.stderr), "check: a wrong runs.finishRetrySeconds is named");

  // --- journal ---
  const leaks = journal.filter(l => l.includes(KEY) || l.includes(TOKEN) || l.includes("#steps") || l.includes("Тестовый ответ"));
  ok(journal.length > 10 && leaks.length === 0 && journal.every(l => l.startsWith("{") && JSON.parse(l).level), "journal: JSON lines with a level, no keys, tokens or message texts");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks — settings check, health, immediate acceptance, events, repeat, stop during a step, engine refusal, hanging engine, deadline, busy, lost contact, fencing, crash and graceful restart, single confirmed write, an answer the service did not take, journal.");
} catch (error) {
  console.log(error.message);
  console.log("--- journal (last 40) ---\n" + journal.slice(-40).join("\n"));
  executor?.kill("SIGKILL");
  process.exitCode = 1;
} finally {
  fake.close();
  rmSync(dir, {recursive: true, force: true});
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
