/**
 * Scenarios of the launch environment (src/executor/sandbox). No engines, no CRM, nothing leaves this
 * machine: "sites" and the "model provider" are HTTP servers of this process on 127.0.0.1.
 *
 *   node tests/sandbox-scenarios.mjs            (writes "OK: N checks" last; exit 1 on a failure)
 *
 * On every system: settings and the environment without isolation (`none`).
 * On Linux also the closed environment (`linux`, the executor user's systemd manager): what a command sees,
 * what it can write, limits, network, the key gateway, interruption, leftovers, and the cost of a launch.
 * Needs bubblewrap and a systemd user session; run it from a Linux file system, not from /mnt/c.
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {createSandbox, normalizeSandbox, startSandbox} from "../src/executor/sandbox/index.mjs";
import {managerEnvironment, managerHint} from "../src/executor/sandbox/linux.mjs";

const LINUX = process.platform === "linux";
let checks = 0;
const ok = (condition, label, detail = "") => {
  if (!condition) throw new Error("FAILED: " + label + (detail ? "\n" + detail : ""));
  checks++;
  console.log("ok " + checks + " — " + label);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const settings = raw => { const problems = []; const config = normalizeSandbox(raw, process.cwd(), problems); return {config, problems}; };
const events = [];
const log = {debug() {}, info: (event, fields) => events.push({level: "info", event, ...fields}), warn: (event, fields) => events.push({level: "warn", event, ...fields}),
  error: (event, fields) => events.push({level: "error", event, ...fields})};

// An optional program that is not there is neither a trouble nor a false in /health/ready (the CRM tells the administrators of those); an ordinary one is.
{
  const {probeTools, ENGINE_TOOLS} = await import("../src/executor/sandbox/tools.mjs"), {Readable, Writable} = await import("node:stream");
  const probe = lack => probeTools({isolated: true, run: async () => ({stdout: Readable.from(ENGINE_TOOLS.map(t => t.name + " " + (lack.includes(t.name) ? 0 : 1) + "\n")), stderr: Readable.from([]), stdin: new Writable({write(c, e, n) { n(); }}),
    done: new Promise(r => setTimeout(() => r({reason: "exit"}), 30))})});
  const small = await probe(["soffice"]), poor = await probe(["tesseract"]);
  ok(small.ok && !("soffice" in small.found) && !/LibreOffice/.test(small.text) && !poor.ok && poor.found.tesseract === false && poor.found.soffice === true, "an optional program that is not there is not named, an ordinary one is");
}

/** Starts a command in the environment and collects its output. */
async function launch(sandbox, spec) {
  const started = await sandbox.run(spec);
  let stdout = "", stderr = "";
  started.stdout.on("data", chunk => { stdout += chunk; });
  started.stderr.on("data", chunk => { stderr += chunk; });
  if (spec.input !== undefined) started.stdin.end(spec.input); else started.stdin.end();
  const result = await started.done;
  return {...result, stdout, stderr, ctx: started.ctx, unit: started.unit};
}

const root = mkdtempSync(join(LINUX ? homedir() : tmpdir(), LINUX ? ".skeeks-ai-sandbox-test-" : "skeeks-ai-sandbox-test-"));
// The folder goes away on any end: a failed check or a failed start of the environment throws out of the scenario.
process.on("exit", () => { try { rmSync(root, {recursive: true, force: true}); } catch {} });
const made = name => { const dir = join(root, name); mkdirSync(dir, {recursive: true}); return dir; };
process.env.SKAI_TEST_SECRET = "executor-environment-secret";

// ---------- settings ----------
{
  ok(settings(undefined).config.mode === "none" && !settings(undefined).problems.length, "без раздела sandbox среда — none, настройки принимаются");
  const forbidden = settings({mode: "none", requireIsolation: true});
  ok(forbidden.problems.some(p => p.includes("requireIsolation")), "requireIsolation запрещает среду none (ошибка настроек)");
  ok(settings({mode: "docker"}).problems.length === 1, "неизвестная среда — ошибка настроек");
  ok(settings({mode: "linux", linux: {manager: "system"}}).problems.some(p => p.includes("helper")), "manager system без помощника — ошибка настроек");
  ok(settings({mode: "linux", network: {allow: ["bad host"]}}).problems.length === 1, "некорректный узел в списке сети — ошибка настроек");
  ok(settings({gateway: {providers: {x: {baseUrl: "ftp://x", keyFile: ""}}}}).problems.length === 2, "поставщик шлюза без адреса и файла ключа — ошибки настроек");
  const hosts = raw => settings(raw).config.network.allow.map(r => r.host).join(",");
  ok(hosts({}) === "pypi.org,files.pythonhosted.org" && hosts({network: {packageIndexes: ["pypi"]}}) === hosts({}) && hosts({network: {packageIndexes: []}}) === ""
    && hosts({network: {packageIndexes: ["npm"], allow: ["site.example"]}}) === "site.example,registry.npmjs.org"
    && settings({network: {packageIndexes: ["cpan"]}}).problems.length === 1,
    "PyPI открыт движкам по умолчанию (pypi.org, files.pythonhosted.org), выключается packageIndexes: [], неизвестный реестр — ошибка настроек");
  // The user manager's environment: only this user's runtime folder and bus (a session of another user must not leak in).
  const owners = {"/run/user/1001": 1001, "/home/other/run": 1002};
  const own = managerEnvironment({PATH: "/usr/bin", XDG_RUNTIME_DIR: "/run/user/1001", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1001/bus"}, 1001, p => owners[p] ?? null);
  const foreign = managerEnvironment({XDG_RUNTIME_DIR: "/run/user/1000", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus"}, 1001, p => owners[p] ?? null);
  const strayBus = managerEnvironment({XDG_RUNTIME_DIR: "/run/user/1001", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus"}, 1001, p => owners[p] ?? null);
  const notOwned = managerEnvironment({XDG_RUNTIME_DIR: "/home/other/run"}, 1001, p => owners[p] ?? null);
  ok(own.env.DBUS_SESSION_BUS_ADDRESS === "unix:path=/run/user/1001/bus" && !own.replaced.length
    && foreign.env.XDG_RUNTIME_DIR === "/run/user/1001" && !foreign.env.DBUS_SESSION_BUS_ADDRESS && foreign.replaced.length === 2
    && strayBus.env.XDG_RUNTIME_DIR === "/run/user/1001" && !strayBus.env.DBUS_SESSION_BUS_ADDRESS
    && notOwned.env.XDG_RUNTIME_DIR === "/run/user/1001" && managerEnvironment({}, 1001).env.XDG_RUNTIME_DIR === "/run/user/1001",
    "менеджер пользователя: своя шина остаётся, чужие XDG_RUNTIME_DIR и адрес шины (runuser/sudo -u из другого сеанса) не передаются");
  ok(/от другого пользователя/.test(managerHint("Failed to connect to bus: Permission denied", 1001)) && /dbus-user-session/.test(managerHint("Failed to connect to bus: No such file or directory", 1001))
    && /AppArmor/.test(managerHint("bwrap: setting up uid map: Permission denied", 1001)),
    "подсказка различает чужую шину, отсутствие шины и закрытые пространства имён");
  const started = await startSandbox(settings({mode: "none"}).config, {log});
  ok(started.mode === "none" && events.some(e => e.level === "warn" && e.event === "sandbox.none"), "запуск службы со средой none пишет предупреждение в журнал");
}

// ---------- none: the same entry without isolation ----------
{
  const sandbox = createSandbox(settings({mode: "none", limits: {timeoutSeconds: 30}}).config, {log});
  const draft = made("none/draft");
  const node = ctx => ctx.node;
  let r = await launch(sandbox, {command: node, args: ["-e", "process.stdout.write(process.cwd() + '|' + (process.env.SKAI_TEST_SECRET ?? '') + '|' + process.env.GIVEN)"],
    env: {GIVEN: "yes"}, draftDir: draft, projectId: 1});
  const [cwd, secret, given] = r.stdout.split("|");
  ok(r.ok && r.reason === "exit" && statSync(cwd).ino === statSync(draft).ino, "none: команда запускается в папке поручения");
  ok(secret === "" && given === "yes", "none: окружение исполнителя не наследуется, переданные переменные доходят");
  ok(r.isolated === false && r.mode === "none", "none: итог честно говорит, что изоляции нет");
  r = await launch(sandbox, {command: node, args: ["-e", "process.stdin.pipe(process.stdout); process.stdin.on('end', () => process.exit(7))"], input: "привет", draftDir: draft, projectId: 1});
  ok(r.stdout === "привет" && r.code === 7 && !r.ok && r.reason === "exit" && r.error === null, "none: потоки и код завершения передаются");
  const tree = "const {spawn} = require('child_process'); const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});" +
    "require('fs').writeFileSync('child.pid', String(c.pid)); setInterval(() => {}, 1000)";
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let t = Date.now();
  r = await launch(sandbox, {command: node, args: ["-e", tree], draftDir: draft, projectId: 1, limits: {timeoutSeconds: 1}});
  ok(r.reason === "timeout" && /срок/.test(r.error) && Date.now() - t < 6000, "none: превышение времени обрывает команду с понятной ошибкой", JSON.stringify(r));
  await sleep(300);
  ok(!alive(Number(readFileSync(join(draft, "child.pid"), "utf8"))), "none: по сроку убит и дочерний процесс");
  rmSync(join(draft, "child.pid"));
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 700);
  r = await launch(sandbox, {command: node, args: ["-e", tree], draftDir: draft, projectId: 1, signal: abort.signal});
  await sleep(300);
  ok(r.reason === "aborted" && /прервано/.test(r.error) && !alive(Number(readFileSync(join(draft, "child.pid"), "utf8"))), "none: прерывание сигналом убивает всё дерево процессов");
  r = await launch(sandbox, {command: "skeeks-ai-no-such-program", draftDir: draft, projectId: 1});
  ok(r.reason === "failed" && /не запустилась/.test(r.error), "none: несуществующая программа — понятная ошибка");
}

// ---------- linux: the closed environment ----------
if (LINUX) {
  // Two projects, the executor's own files next to them, and local servers playing a site, the CRM and a provider.
  const a = {draft: made("projects/1/chats/10"), project: made("projects/1/current"), engine: made("projects/1/engine/10")};
  const b = {draft: made("projects/2/chats/20")};
  writeFileSync(join(a.draft, "page.html"), "<h1>draft</h1>");
  mkdirSync(join(a.draft, ".git"));
  writeFileSync(join(a.draft, ".git", "HEAD"), "ref: refs/heads/chat/10\n");
  writeFileSync(join(a.project, "README.md"), "project file");
  writeFileSync(join(b.draft, "secret.txt"), "other-project-secret");
  symlinkSync(join(b.draft, "secret.txt"), join(a.draft, "link-to-other"));
  made("etc");
  writeFileSync(join(root, "etc", "executor.json"), '{"service": "settings"}');
  writeFileSync(join(root, "etc", "bridge.key"), "bridge-key-secret", {mode: 0o600});
  writeFileSync(join(root, "etc", "provider.key"), "REAL-PROVIDER-KEY", {mode: 0o600});

  const received = [];
  const serve = handler => new Promise(resolve => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => resolve(s)); });
  const site = await serve(async (req, res) => { let body = ""; for await (const c of req) body += c; received.push({to: "site", method: req.method, url: req.url, body}); res.end("site-ok"); });
  const other = await serve(async (req, res) => { let body = ""; for await (const c of req) body += c; received.push({to: "other", method: req.method, url: req.url, bytes: body.length}); res.end("other-ok"); });
  const provider = await serve(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    received.push({to: "provider", url: req.url, auth: req.headers.authorization, body});
    res.writeHead(req.headers.authorization === "Bearer REAL-PROVIDER-KEY" ? 200 : 401, {"content-type": "application/json"});
    res.end('{"answer":"model-ok"}');
  });
  const P1 = site.address().port, P2 = other.address().port, P3 = provider.address().port;
  const resolveHost = async () => [{address: "127.0.0.1", family: 4}];

  const {config, problems} = settings({
    mode: "linux", requireIsolation: true,
    limits: {timeoutSeconds: 60, memoryMb: 512, tasks: 256, diskMb: 512, fileMb: 64, tmpMb: 64, diskCheckSeconds: 1},
    network: {deny: ["crm.test"], internet: "read", readPorts: [443, P2], readUploadBytesPerConnection: 4096, readUploadBytesPerRun: 8192, readUrlLength: 200,
      // The test hosts live on this machine; a real installation never lists private addresses.
      allowPrivate: ["site.test:" + P1, "news.test:" + P2, "crm.test:" + P2]},
    gateway: {providers: {fake: {baseUrl: "http://127.0.0.1:" + P3 + "/v1", keyFile: join(root, "etc", "provider.key")}}},
  });
  ok(!problems.length, "настройки закрытой среды принимаются", problems.join("; "));
  const sandbox = await startSandbox(config, {log});
  ok(sandbox.isolated && events.some(e => e.event === "sandbox.ready" && e.mode === "linux"), "проверка среды при запуске службы проходит (пробный запуск /usr/bin/true)");
  {
    // Started through runuser/sudo -u from another user's session: that user's runtime folder and bus are in the environment.
    const saved = {XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS};
    const other = process.getuid() + 4242;
    Object.assign(process.env, {XDG_RUNTIME_DIR: "/run/user/" + other, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/" + other + "/bus"});
    const stray = [];
    let checked;
    try {
      checked = await createSandbox(config, {log: {...log, warn: (event, fields) => stray.push({event, ...fields})}}).check();
    } finally {
      for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    ok(!checked.problems.length && stray.some(e => e.event === "sandbox.environment") && checked.warnings.some(w => w.includes("чужой")),
      "чужие XDG_RUNTIME_DIR и шина в окружении: среда берёт шину своего пользователя, пробный запуск проходит, в журнале и check — предупреждение", checked.problems.join("; "));
  }

  const base = {draftDir: a.draft, projectDir: a.project, engineDir: a.engine, projectId: 1, runId: "t", resolveHost};
  const sh = (script, extra = {}) => launch(sandbox, {...base, command: "/bin/sh", args: ["-c", script], ...extra});
  const fails = (r, label) => ok(r.code !== 0 && r.reason === "exit", label, r.stdout + r.stderr);

  // --- what the command sees ---
  let r = await sh("id -un; pwd; ls -a /work; cat /work/page.html; cat /project/README.md; ls /");
  ok(r.ok && r.stdout.startsWith("skai\n/work\n") && r.stdout.includes("<h1>draft</h1>") && r.stdout.includes("project file"), "видны папка поручения (/work) и проект (/project)", r.stdout + r.stderr);
  ok(!/home|srv|root|mnt|opt|boot|sys/.test(r.stdout.split("project file")[1]), "в корне среды нет /home, /srv, /root, /mnt, /opt", r.stdout);
  fails(await sh("cat " + join(b.draft, "secret.txt")), "файл чужого проекта по его настоящему пути недоступен");
  fails(await sh("ls " + root + " || ls " + join(root, "projects")), "папка с проектами по настоящему пути недоступна");
  fails(await sh("cat /work/link-to-other"), "символическая ссылка на файл чужого проекта не читается");
  fails(await sh("ls " + homedir()), "домашний каталог пользователя исполнителя недоступен");
  fails(await sh("cat " + join(root, "etc", "executor.json") + " || cat " + join(root, "etc", "bridge.key") + " || cat " + join(root, "etc", "provider.key")), "настройки исполнителя и файлы ключей недоступны");
  fails(await sh("cat /etc/shadow || ls /etc/skeeks-ai || ls /etc/skeeks-ai-executor || ls /etc/ssh"), "системные секреты (/etc/shadow, /etc/ssh, настройки службы) недоступны");
  r = await sh("env; cat /proc/1/cmdline | tr '\\0' ' '; echo; grep -c . /etc/passwd; ls /proc | grep -c '^[0-9]'; grep Cap /proc/self/status");
  ok(r.ok && !r.stdout.includes("executor-environment-secret") && !r.stdout.includes("SKAI_TEST_SECRET"), "окружение исполнителя в среду не попадает", r.stdout);
  ok(!r.stdout.includes(root) && !r.stdout.includes(homedir()), "в списке процессов среды нет путей машины", r.stdout);
  ok(/CapEff:\t0+\n/.test(r.stdout) && Number(/^(\d+)$/m.exec(r.stdout.split("\n").slice(-8).join("\n"))?.[1] ?? 99) < 20, "нет привилегий (capabilities), видны только свои процессы", r.stdout);
  fails(await sh("unshare -Ur true"), "вложенные пространства имён пользователя запрещены");

  // --- what the command can write ---
  fails(await sh("echo changed > /project/README.md"), "файл проекта не изменить (только чтение)");
  fails(await sh("touch /project/new.txt || rm /project/README.md"), "в папке проекта нельзя создавать и удалять файлы");
  ok(readFileSync(join(a.project, "README.md"), "utf8") === "project file" && readdirSync(a.project).length === 1, "папка проекта снаружи не изменилась");
  fails(await sh("touch /usr/x || touch /etc/x || touch /x || touch /run/x || touch /var/x"), "запись вне папки поручения (/usr, /etc, /, /run, /var) невозможна");
  fails(await sh("echo x > /work/.git/HEAD || touch /work/.git/hook"), ".git черновика только для чтения");
  r = await sh("echo result > /work/out.txt && echo tmp > /tmp/only-inside && echo session > /engine/session.json && cat /tmp/only-inside");
  ok(r.ok && readFileSync(join(a.draft, "out.txt"), "utf8") === "result\n" && readFileSync(join(a.engine, "session.json"), "utf8") === "session\n", "запись в папку поручения и служебную папку движка работает");
  ok(!existsSync("/tmp/only-inside") && readFileSync(join(a.draft, ".git", "HEAD"), "utf8").startsWith("ref:"), "/tmp у среды свой: на машине файла нет");

  // --- streams and exit code ---
  r = await sh("cat; echo err >&2; exit 7", {input: "через stdin"});
  ok(r.stdout === "через stdin" && r.stderr.includes("err") && r.code === 7 && !r.ok && r.error === null, "потоки и код завершения передаются");
  ok(r.stderr === "err\n", "мост среды завершается сам и ничего не добавляет к потокам команды", JSON.stringify(r.stderr));
  r = await launch(sandbox, {...base, command: ctx => ctx.node, args: ["-e", "process.kill(process.pid, 'SIGKILL')"]});
  ok(r.reason === "exit" && r.code === 137 && r.stderr === "", "команда, снятая сигналом, — код 128 и номер сигнала", JSON.stringify(r));
  const codes = [];
  for (let i = 0; i < 40; i++) codes.push(sh("echo " + i + "; exit " + (i % 5)).then(one => one.code === i % 5 && one.stdout === i + "\n" && one.stderr === "" && one.seconds < 20));
  ok((await Promise.all(codes)).every(Boolean), "сорок коротких запусков подряд: у каждого свой код и вывод, ни один не завис");
  r = await launch(sandbox, {...base, command: "/usr/bin/skeeks-ai-no-such-program"});
  ok(!r.ok && r.reason === "exit" && r.code === 127 && r.started === true, "несуществующая программа — отказ с кодом 127, а не зависание", JSON.stringify(r));
  // A command that started and failed printing «bwrap: …» itself (Codex tries its own sandbox inside ours) is not «not started».
  r = await sh("echo 'bwrap: No permissions to create a new namespace' >&2; exit 1");
  ok(r.reason === "exit" && r.code === 1 && r.started === true && r.error === null, "команда, сама написавшая «bwrap: …» и упавшая, — запустилась и завершилась с кодом 1", JSON.stringify(r));
  {
    // The environment itself refused (bwrap cannot mount a path): «failed», the command never started.
    const broken = createSandbox(settings({mode: "linux", linux: {readOnlyPaths: [join(root, "no-such-folder")]}}).config, {log});
    r = await launch(broken, {...base, command: "/bin/true"});
    ok(r.reason === "failed" && r.started === false && /не запустилась в среде: .*no-such-folder/.test(r.error), "отказ самой среды (bwrap не смонтировал путь) — «не запустилась» с причиной bwrap", JSON.stringify(r));
  }
  {
    // Ordinary tools of the engines: what the machine has is what the environment shows (README, «Средства движков»).
    const {probeTools} = await import("../src/executor/sandbox/tools.mjs");
    const tools = await probeTools(sandbox);
    const host = name => spawnSync("python3", ["-c", "import " + name], {stdio: "ignore"}).status === 0;
    const hostMagick = spawnSync("sh", ["-c", "command -v magick || command -v convert"], {stdio: "ignore"}).status === 0;
    ok(!tools.skipped && !!tools.found.python3 === (spawnSync("python3", ["-V"]).status === 0) && tools.found.numpy === host("numpy") && tools.found.PIL === host("PIL")
      && tools.found.venv === host("ensurepip") && tools.found.magick === hostMagick
      && ["docx", "openpyxl", "pypdf", "weasyprint"].every(name => tools.found[name] === host(name))
      && tools.found.pdftotext === (spawnSync("sh", ["-c", "command -v pdftotext && command -v pdftoppm"], {stdio: "ignore"}).status === 0)
      && tools.found.tesseract === (spawnSync("sh", ["-c", "tesseract --list-langs 2>/dev/null | grep -qx rus"], {stdio: "ignore"}).status === 0) && (tools.ok || /поставить на машине: /.test(tools.text)),
      "средства движков видны в среде так же, как на машине (" + tools.text + ")");
    r = await sh("python3 -c 'import sys; print(sys.prefix)' && echo $PATH");
    ok(r.ok && r.stdout.startsWith("/usr\n"), "системный Python запускается в среде", r.stdout + r.stderr);
  }

  // --- big output and a slow executor ---
  // A program like Codex: it makes its own stdout and stderr non-blocking when they are sockets or pipes (touching
  // process.stdout does exactly that) and prints with plain writes; EAGAIN is fatal, exit 101 (Rust println!).
  writeFileSync(join(a.draft, "loud.mjs"), `
import {writeSync} from "node:fs";
process.stdout; process.stderr;
const [lines, kb, code, pause] = process.argv.slice(2).map(Number);
const wait = ms => ms && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const print = (fd, text) => { let b = Buffer.from(text); while (b.length) b = b.subarray(writeSync(fd, b)); };
try {
  for (let i = 0; i < lines; i++) { print(1, i + ":" + "я".repeat(kb * 512) + "\\n"); if (i % 4 === 0) print(2, "e" + i + ":" + "x".repeat(kb * 1024) + "\\n"); wait(pause); }
} catch (error) { process.stdout._handle?.setBlocking?.(true); console.error("PANIC " + error.code); process.exit(101); }
process.exit(code);
`);
  const loud = async (lines, kb, code, pause, {delay = 0, step = 0, ...extra} = {}) => {
    const started = await sandbox.run({...base, command: ctx => ctx.node, args: ["/work/loud.mjs", ...[lines, kb, code, pause].map(String)], ...extra});
    started.stdin.end();
    // The executor reads late and slowly; every line is checked as it comes, nothing is kept.
    const read = (stream, prefix, every, length) => new Promise(resolve => {
      let next = 0, rest = [], broken = null;
      const line = text => { if (text === prefix + next + ":" + (prefix ? "x" : "я").repeat(length)) next += every; else broken ??= text.slice(0, 80); };
      const hold = ms => { stream.pause(); setTimeout(() => stream.resume(), ms); };
      stream.on("data", chunk => {
        let from = 0;
        for (let at; (at = chunk.indexOf(10, from)) >= 0; from = at + 1) { rest.push(chunk.subarray(from, at)); line(Buffer.concat(rest).toString("utf8")); rest = []; }
        rest.push(chunk.subarray(from));
        if (step) hold(step);
      });
      stream.on("end", () => resolve({next, broken: broken ?? (Buffer.concat(rest).length ? "хвост без конца строки" : null)}));
      if (delay) hold(delay);
    });
    const [out, err, result] = await Promise.all([read(started.stdout, "", 1, kb * 512), read(started.stderr, "e", 4, kb * 1024), started.done]);
    return {...result, out, err, whole: out.next === lines && err.next === Math.ceil(lines / 4) * 4 && !out.broken && !err.broken};
  };
  const about = r => JSON.stringify({code: r.code, reason: r.reason, out: r.out, err: r.err, peak: r.memoryPeakBytes});
  r = await loud(8, 512, 0, 0, {delay: 700});
  ok(r.ok && r.whole, "вывод: программа с неблокирующим stdout и stderr не падает на больших событиях, пока исполнитель не читает", about(r));
  r = await loud(90, 1024, 0, 3, {delay: 300, step: 1, limits: {memoryMb: 320}});
  ok(r.ok && r.whole && r.memoryPeakBytes < 220 * 1048576, "вывод: 113 МБ при медленном чтении доходят без потерь — больше предела на файл (64 МБ) и без роста памяти (пик " + Math.round(r.memoryPeakBytes / 1048576) + " МБ)", about(r));
  r = await loud(6, 512, 9, 0, {delay: 400});
  ok(r.code === 9 && r.reason === "exit" && r.whole, "вывод: написанное перед самым завершением доходит целиком, код завершения сохраняется", about(r));
  {
    // Nobody reads at all: the program is held back; a stop ends it at once.
    const abort = new AbortController();
    const started = await sandbox.run({...base, command: ctx => ctx.node, args: ["/work/loud.mjs", "400", "1024", "0", "3"], signal: abort.signal, limits: {memoryMb: 320}});
    await sleep(2500);
    const at = Date.now();
    abort.abort();
    started.stdout.resume(); started.stderr.resume();
    r = await started.done;
    ok(r.reason === "aborted" && Date.now() - at < 3000 && r.memoryPeakBytes < 220 * 1048576, "вывод: никто не читает — программа придержана, память не растёт, остановка срабатывает сразу (" + (Date.now() - at) + " мс)", JSON.stringify(r));
  }
  rmSync(join(a.draft, "loud.mjs"));

  // --- limits ---
  const leftovers = () => spawnSync("pgrep", ["-f", "sleep 31[0-9][0-9][0-9]"], {encoding: "utf8"}).stdout.trim();
  // The scenario asks the manager itself with the same environment as the executor (managerEnvironment), not the one it was
  // started with: through runuser/sudo -u without env -i that is another user's bus. A failed call is a failure, not «no units».
  const units = () => {
    const r = spawnSync("systemctl", ["--user", "list-units", "--all", "--no-legend", "--plain", "skai-run-*"], {encoding: "utf8", env: managerEnvironment(process.env, process.getuid()).env});
    if (r.status !== 0) throw new Error("systemctl --user list-units: " + (r.stderr || r.error?.message || "код " + r.status).trim());
    return r.stdout.trim();
  };
  let t = Date.now();
  r = await launch(sandbox, {...base, command: ctx => ctx.node, args: ["-e", "const a = []; for (;;) a.push(Buffer.alloc(8 * 1048576, 1))"], limits: {memoryMb: 96}});
  ok(r.reason === "memory" && /предел памяти среды запуска: 96 МБ/.test(r.error) && r.code === null, "превышение памяти обрывает команду с понятной ошибкой (" + (Date.now() - t) + " мс)", JSON.stringify(r));
  t = Date.now();
  r = await sh("i=0; while [ $i -lt 400 ]; do sleep 31001 & i=$((i+1)); done; wait", {limits: {tasks: 48}});
  ok(r.reason === "tasks" && /числа процессов среды запуска: 48/.test(r.error), "превышение числа процессов обрывает команду с понятной ошибкой (" + (Date.now() - t) + " мс)", JSON.stringify(r));
  t = Date.now();
  r = await sh("sleep 31002 & sleep 31003", {limits: {timeoutSeconds: 1}});
  ok(r.reason === "timeout" && /срок выполнения команды: 1 с/.test(r.error) && Date.now() - t < 5000, "превышение времени обрывает команду с понятной ошибкой (" + (Date.now() - t) + " мс)", JSON.stringify(r));
  r = await sh("dd if=/dev/zero of=/work/big.bin bs=1M count=8 2>&1; ls -l /work/big.bin", {limits: {fileMb: 2}});
  ok(statSync(join(a.draft, "big.bin")).size <= 2 * 1048576 && /File size limit|File too large/.test(r.stdout + r.stderr), "файл больше предела на файл не записать (" + statSync(join(a.draft, "big.bin")).size + " байт)", r.stdout + r.stderr);
  rmSync(join(a.draft, "big.bin"));
  r = await sh("dd if=/dev/zero of=/tmp/big.bin bs=1M count=32 2>&1", {limits: {tmpMb: 8}});
  ok(r.code !== 0 && /No space left/.test(r.stdout + r.stderr), "/tmp среды ограничен по размеру", r.stdout + r.stderr);
  t = Date.now();
  r = await sh("i=0; while [ $i -lt 30 ]; do dd if=/dev/zero of=/work/part$i.bin bs=1M count=2 2>/dev/null; i=$((i+1)); sleep 0.2; done; sleep 31004", {limits: {diskMb: 10, diskCheckSeconds: 0.5}});
  ok(r.reason === "disk" && /предел места рабочей папки: 10 МБ/.test(r.error), "превышение места в папке поручения обрывает команду с понятной ошибкой (" + (Date.now() - t) + " мс)", JSON.stringify(r));
  for (const name of readdirSync(a.draft)) if (/^part\d+\.bin$/.test(name)) rmSync(join(a.draft, name));

  // --- interruption and leftovers ---
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 800);
  t = Date.now();
  r = await sh("sleep 31005 & (sh -c 'sleep 31006 & sleep 31007') & nohup setsid sleep 31008 >/dev/null 2>&1 & wait", {signal: abort.signal});
  ok(r.reason === "aborted" && /прервано/.test(r.error) && Date.now() - t < 4000, "прерывание сигналом останавливает команду (" + (Date.now() - t) + " мс)", JSON.stringify(r));
  await sleep(200);
  ok(leftovers() === "", "после прерывания и превышений не осталось ни одного процесса дерева", leftovers());
  r = await sh("nohup setsid sleep 31009 >/dev/null 2>&1 & echo started");
  await sleep(200);
  ok(r.ok && r.stdout === "started\n" && leftovers() === "", "фоновый процесс, оставленный командой, не переживает запуск");
  const long = await sandbox.run({...base, command: "/bin/sh", args: ["-c", "sleep 31010"]});
  long.stdout.resume(); long.stderr.resume();
  await sleep(600);
  ok(units().includes(long.unit), "идущий запуск — временная служба systemd " + long.unit);
  await createSandbox(config, {log}).cleanup();
  r = await long.done;
  await sleep(200);
  ok(!r.ok && leftovers() === "", "очистка при старте службы гасит запуски, оставшиеся от прежнего процесса", JSON.stringify(r));

  // --- network ---
  // The request program is written into the draft: an HTTP proxy request or a tunnel, by hand, no curl needed.
  writeFileSync(join(a.draft, "net.mjs"), `
import http from "node:http"; import net from "node:net";
const [mode, method, url, size] = process.argv.slice(2);
const proxy = new URL(process.env.HTTP_PROXY ?? "http://127.0.0.1:3128");
const out = text => { process.stdout.write(String(text)); process.exit(0); };
if (mode === "proxy") {
  const req = http.request({host: proxy.hostname, port: proxy.port, method, path: url, headers: {host: new URL(url).host}}, res => { let b = ""; res.on("data", c => b += c); res.on("end", () => out(res.statusCode + " " + b.trim())); });
  req.on("error", e => out("ERR " + e.code)); req.end(method === "POST" ? "x".repeat(Number(size || 10)) : undefined);
} else if (mode === "tunnel") {
  const target = new URL(url); const s = net.connect(Number(proxy.port), proxy.hostname); let b = "";
  s.on("connect", () => s.write("CONNECT " + target.host + " HTTP/1.1\\r\\nHost: " + target.host + "\\r\\n\\r\\n"));
  s.on("data", c => { b += c;
    if (b.endsWith("\\r\\n\\r\\n") && !b.includes("site-ok") && !b.includes("other-ok")) {
      if (!b.startsWith("HTTP/1.1 200")) return out(b.split("\\r\\n")[0]);
      b = ""; const body = "x".repeat(Number(size || 0));
      s.write(method + " / HTTP/1.1\\r\\nHost: " + target.host + "\\r\\nConnection: close\\r\\nContent-Length: " + body.length + "\\r\\n\\r\\n" + body);
    }});
  s.on("close", () => out(b.includes("-ok") ? "TUNNEL " + b.trim().split("\\r\\n").pop() : "CUT")); s.on("error", () => {});
} else {
  const [host, port] = url.split(":"); const s = net.connect({host, port: Number(port), timeout: 3000});
  s.on("connect", () => out("CONNECTED")); s.on("timeout", () => out("ERR TIMEOUT")); s.on("error", e => out("ERR " + e.code));
}
`);
  const net = (args, extra = {}) => launch(sandbox, {...base, command: ctx => ctx.node, args: ["/work/net.mjs", ...args], network: {allow: ["site.test:" + P1]}, ...extra});
  r = await net(["proxy", "POST", "http://site.test:" + P1 + "/publish", "5000"]);
  ok(r.stdout === "200 site-ok" && received.some(x => x.to === "site" && x.method === "POST" && x.body.length === 5000), "сеть: на сайт-цель запуска отправка разрешена", r.stdout + r.stderr);
  r = await net(["tunnel", "POST", "http://site.test:" + P1, "5000"]);
  ok(r.stdout === "TUNNEL site-ok", "сеть: туннель (HTTPS CONNECT) на сайт-цель работает", r.stdout + r.stderr);
  r = await net(["proxy", "GET", "http://news.test:" + P2 + "/article"]);
  ok(r.stdout === "200 other-ok", "сеть: посторонний сайт открыт на чтение (GET)", r.stdout + r.stderr);
  r = await net(["proxy", "POST", "http://news.test:" + P2 + "/upload", "5000"]);
  ok(r.stdout.startsWith("403") && /только чтение/.test(r.stdout), "сеть: отправка (POST) на посторонний сайт запрещена", r.stdout);
  r = await net(["proxy", "GET", "http://news.test:" + P2 + "/?leak=" + "a".repeat(400)]);
  ok(r.stdout.startsWith("403"), "сеть: длинный адрес (данные в строке запроса) на посторонний сайт запрещён", r.stdout);
  r = await net(["tunnel", "GET", "http://news.test:" + P2, "0"]);
  ok(r.stdout === "TUNNEL other-ok", "сеть: туннель на посторонний сайт для чтения работает", r.stdout + r.stderr);
  const before = received.filter(x => x.to === "other" && x.bytes > 4000).length;
  r = await net(["tunnel", "POST", "http://news.test:" + P2, "20000"]);
  ok(r.stdout === "CUT" && received.filter(x => x.to === "other" && x.bytes > 4000).length === before, "сеть: туннель на посторонний сайт обрывается при превышении объёма отправки", r.stdout);
  ok(r.network.denied >= 1 && r.network.readBytesSent > 0, "сеть: отказы и объём отправки попадают в итог запуска", JSON.stringify(r.network));
  r = await net(["proxy", "GET", "http://crm.test:" + P2 + "/"]);
  ok(r.stdout.startsWith("403") && /запрещён настройками/.test(r.stdout), "сеть: узел из списка запрещённых (CRM) недоступен", r.stdout);
  r = await net(["proxy", "GET", "http://127.0.0.1:" + P2 + "/"]);
  const r2 = await net(["proxy", "GET", "http://internal.test:" + P1 + "/"]);
  ok(r.stdout.startsWith("403") && r2.stdout.startsWith("403") && /частный или локальный/.test(r.stdout + r2.stdout), "сеть: локальные и внутренние адреса недоступны, даже по имени", r.stdout + r2.stdout);
  r = await net(["proxy", "GET", "http://news.test:" + P2 + "/"], {network: {allow: ["site.test:" + P1], internet: "off"}});
  ok(r.stdout.startsWith("403") && /не входит в список/.test(r.stdout), "сеть: при закрытом интернете доступны только адреса списка", r.stdout);
  r = await net(["direct", "-", "127.0.0.1:" + P2]);
  const r3 = await net(["direct", "-", "1.1.1.1:443"]);
  ok(r.stdout === "ERR ECONNREFUSED" && /^ERR (ENETUNREACH|EHOSTUNREACH|ECONNREFUSED)$/.test(r3.stdout), "сеть: в обход посредника соединений нет (своя пустая сеть)", r.stdout + " " + r3.stdout);
  r = await net(["direct", "-", "127.0.0.1:3128"], {network: false});
  ok(r.stdout === "ERR ECONNREFUSED", "сеть: запуск без сети не получает и посредника", r.stdout);
  ok(events.some(e => e.event === "sandbox.net.denied" && e.host === "crm.test"), "сеть: отказ записан в журнал (узел, причина, без содержимого)");

  // --- key gateway ---
  writeFileSync(join(a.draft, "model.mjs"), `
const r = await fetch(process.env.MODEL_URL + "/fake/chat", {method: "POST", headers: {authorization: "Bearer " + process.argv[2], "content-type": "application/json"}, body: '{"q":1}'});
process.stdout.write(r.status + " " + await r.text() + " " + JSON.stringify(process.env));
`);
  const model = token => launch(sandbox, {...base, command: ctx => ctx.node, args: ctx => ["/work/model.mjs", token ?? ctx.gateway.token], env: ctx => ({MODEL_URL: ctx.gateway.url})});
  r = await model();
  const call = received.find(x => x.to === "provider");
  ok(r.stdout.startsWith('200 {"answer":"model-ok"}') && call?.auth === "Bearer REAL-PROVIDER-KEY" && call.url === "/v1/chat" && call.body === '{"q":1}', "шлюз ключей: запрос с маркером запуска уходит поставщику с настоящим ключом", r.stdout + r.stderr);
  ok(!r.stdout.includes("REAL-PROVIDER-KEY") && r.ctx.gateway.token !== "REAL-PROVIDER-KEY", "шлюз ключей: настоящего ключа в среде нет");
  ok(r.gateway.fake.requests === 1 && r.gateway.fake.statuses[200] === 1 && r.gateway.fake.bytesSent === 7, "шлюз ключей: запросы и объём учтены в итоге запуска", JSON.stringify(r.gateway));
  const count = received.filter(x => x.to === "provider").length;
  r = await model("wrong-token");
  ok(r.stdout.startsWith("401") && received.filter(x => x.to === "provider").length === count, "шлюз ключей: чужой маркер отклоняется, запрос поставщику не уходит", r.stdout);

  // --- nothing is left ---
  await sleep(300);
  ok(units() === "", "не осталось временных единиц systemd", units());
  ok(leftovers() === "", "не осталось процессов", leftovers());
  ok(readdirSync(sandbox.runtimeRoot).filter(name => name !== "etc").length === 0, "не осталось сокетов и служебных папок запусков", readdirSync(sandbox.runtimeRoot).join(" "));

  // --- cost of a launch ---
  const median = list => [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)];
  const time = async fn => { const list = []; for (let i = 0; i < 15; i++) { const s = process.hrtime.bigint(); await fn(); list.push(Number(process.hrtime.bigint() - s) / 1e6); } return median(list); };
  const plain = await time(() => new Promise(resolve => spawn("/usr/bin/true", {stdio: "ignore"}).on("close", resolve)));
  const closed = await time(async () => (await sandbox.run({...base, command: "/usr/bin/true", network: false, gateway: false})).done);
  const full = await time(async () => (await sandbox.run({...base, command: "/usr/bin/true"})).done);
  console.log("# запуск /usr/bin/true, медиана из 15: без среды " + plain.toFixed(1) + " мс; среда без сети " + closed.toFixed(1) + " мс; среда с посредником и шлюзом " + full.toFixed(1) + " мс");
  ok(closed < 2000 && full < 3000, "накладные расходы запуска среды измерены");

  for (const server of [site, other, provider]) server.close();
} else {
  console.log("# закрытая среда (linux) проверяется только на Linux; здесь — " + process.platform);
}

rmSync(root, {recursive: true, force: true});
console.log("OK: " + checks + " checks");
process.exit(0);
