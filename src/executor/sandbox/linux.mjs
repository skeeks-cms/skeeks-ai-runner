import {spawn} from "node:child_process";
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, watch, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomBytes} from "node:crypto";
import {hostRule} from "./config.mjs";
import {createEgress} from "./egress.mjs";
import {createGateway} from "./gateway.mjs";
import {closeServices, launchLimits, supervise, validateSpec, SandboxError} from "./launch.mjs";

/**
 * The closed launch environment for Linux (technical project, section 1.4, variant A):
 *
 *   systemd-run   a transient service unit per launch: memory, CPU, process count and time limits (cgroup v2);
 *                 stopping the unit kills every process of the launch;
 *   bwrap         inside the unit: own mount, PID, IPC, UTS, user and network namespaces. Visible: /usr and
 *                 named programs read-only, the draft folder at /work (its .git read-only), the project
 *                 folder at /project read-only, the engine's service folder at /engine, a private /tmp;
 *   network       the environment has loopback only; node netbridge.mjs inside passes 127.0.0.1:3128 to the
 *                 executor's mediator (egress.mjs) and 127.0.0.1:3129 to the key gateway (gateway.mjs)
 *                 through Unix sockets mounted into the environment;
 *   output        the command writes stdout and stderr into files of a private tmpfs, the same netbridge.mjs
 *                 passes them on: a program that makes its output non-blocking cannot fail on a slow reader.
 *
 * `manager: "user"` — units of the executor user's own systemd manager, all projects under that user
 * (what an unprivileged executor can do by itself). `manager: "system"` — the root helper starts the unit
 * under the project's own user (ops/sandbox/skeeks-ai-sandbox-helper.sh).
 */
const BRIDGE = fileURLToPath(new URL("./netbridge.mjs", import.meta.url));
/** The ceiling of the output files inside the environment; netbridge.mjs keeps them near 8 MB each. */
const OUTPUT_MB = 128;
const PROXY_PORT = 3128, GATEWAY_PORT = 3129, SERVICE_PORT = 3130;
const ETC = ["/etc/ssl", "/etc/ca-certificates", "/etc/ca-certificates.conf", "/etc/pki", "/etc/alternatives", "/etc/ld.so.cache", "/etc/ld.so.conf",
  "/etc/ld.so.conf.d", "/etc/localtime", "/etc/mime.types", "/etc/protocols", "/etc/services",
  // Settings the ordinary tools of the engines read (README, «Средства движков»): fonts for drawing text, ImageMagick's
  // configuration and limits, the system Python's own files (/etc/python3.12/sitecustomize.py).
  "/etc/fonts", "/etc/ImageMagick-6", "/etc/ImageMagick-7",
  // Debian keeps the registry of LibreOffice here (a link from /usr/lib/libreoffice): without it soffice does not start.
  "/etc/libreoffice"];
/** /etc/python3 and /etc/python3.<minor> of this machine. */
const etcPython = () => { try { return readdirSync("/etc").filter(name => /^python3(\.\d+)?$/.test(name)).map(name => "/etc/" + name); } catch { return []; } };
const INSIDE_UID = 1000;

function exec(command, args, {timeout = 15000, env} = {}) {
  return new Promise(resolve => {
    let stdout = "", stderr = "";
    const child = spawn(command, args, {env, stdio: ["ignore", "pipe", "pipe"], timeout});
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", error => resolve({code: null, stdout, stderr: error.message}));
    child.once("close", code => resolve({code, stdout, stderr}));
  });
}

/**
 * The environment for `systemctl --user` / `systemd-run --user`: the runtime folder and the bus of THIS user.
 * Started through runuser or sudo -u from another user's session, the process inherits that user's XDG_RUNTIME_DIR
 * and DBUS_SESSION_BUS_ADDRESS: the manager then answers «Failed to connect to bus: Permission denied». A runtime
 * folder that is not this user's (/run/user/<another uid>, or owned by another user) is replaced by /run/user/<uid>;
 * a bus address is kept only when it points into the runtime folder in use, otherwise the tools find <runtime>/bus.
 */
export function managerEnvironment(env, uid, owner = path => { try { return statSync(path).uid; } catch { return null; } }) {
  const own = "/run/user/" + uid;
  let runtime = env.XDG_RUNTIME_DIR;
  const foreign = runtime && (/^\/run\/user\/\d+\/?$/.test(runtime) ? runtime.replace(/\/$/, "") !== own : owner(runtime) !== uid);
  if (!runtime || foreign) runtime = own;
  const result = {PATH: env.PATH ?? "/usr/bin:/bin", XDG_RUNTIME_DIR: runtime};
  const bus = env.DBUS_SESSION_BUS_ADDRESS;
  if (bus && bus === "unix:path=" + runtime.replace(/\/$/, "") + "/bus") result.DBUS_SESSION_BUS_ADDRESS = bus;
  return {env: result, replaced: [...(foreign ? ["XDG_RUNTIME_DIR"] : []), ...(bus && !result.DBUS_SESSION_BUS_ADDRESS ? ["DBUS_SESSION_BUS_ADDRESS"] : [])]};
}

/** A hint for a failed call of the user manager: which of the two «permission denied» it is. */
export function managerHint(text, uid) {
  if (/Failed to connect to (user scope )?bus|connect to bus|\$DBUS_SESSION_BUS_ADDRESS|XDG_RUNTIME_DIR/i.test(text)) {
    return " — не удалось связаться с менеджером systemd пользователя по его шине /run/user/" + uid + "/bus: " +
      (/Permission denied/i.test(text) ? "адрес шины или XDG_RUNTIME_DIR достались от другого пользователя (запуск через runuser/sudo -u из чужого сеанса); запускать с XDG_RUNTIME_DIR=/run/user/" + uid + " без DBUS_SESSION_BUS_ADDRESS"
        : "шина не отвечает (сокета нет или его никто не слушает: менеджер запущен без dbus-user-session) — нужен пакет dbus-user-session и перезапуск user@" + uid + ".service (ops/sandbox/install.sh)");
  }
  if (/uid map|Permission denied|RTM_NEWADDR|Operation not permitted|user namespace/i.test(text)) {
    return " — похоже, пространства имён пользователя закрыты для bwrap (AppArmor: установить профиль ops/apparmor/skeeks-ai-bwrap)";
  }
  return "";
}

export function createLinuxSandbox(config, {log} = {}) {
  const cfg = config.linux;
  const uid = process.getuid?.() ?? 0;
  const system = cfg.manager === "system";
  const manager = managerEnvironment(process.env, uid);
  const managerEnv = manager.env;
  if (manager.replaced.length && !system) log?.warn?.("sandbox.environment", {ignored: manager.replaced, runtime: managerEnv.XDG_RUNTIME_DIR});
  const runtimeRoot = cfg.runtimeDir || (process.env.RUNTIME_DIRECTORY ? join(process.env.RUNTIME_DIRECTORY.split(":")[0], "sandbox")
    : process.env.XDG_RUNTIME_DIR && existsSync(managerEnv.XDG_RUNTIME_DIR) ? join(managerEnv.XDG_RUNTIME_DIR, "skeeks-ai-sandbox") : join(tmpdir(), "skeeks-ai-sandbox-" + uid));
  const cgroupBase = system ? "/sys/fs/cgroup/" + cfg.slice + ".slice"
    : "/sys/fs/cgroup/user.slice/user-" + uid + ".slice/user@" + uid + ".service/" + cfg.slice + ".slice";
  let features = null, prepared = false;

  const systemctl = args => system ? exec(cfg.helper[0], [...cfg.helper.slice(1), ...args], {env: managerEnv})
    : exec(cfg.systemctl, ["--user", ...args], {env: managerEnv});

  /** What this bwrap can do (the options differ between 0.9 of Ubuntu 24.04 and newer ones). */
  async function bwrapFeatures() {
    if (features) return features;
    const help = await exec(cfg.bwrap, ["--help"]);
    const text = help.stdout + help.stderr;
    return features = {found: help.code === 0, tmpfsSize: text.includes("--size"), disableUserns: text.includes("--disable-userns")};
  }

  /** Files of /etc that the environment gets instead of the machine's own: no names of real users, no DNS. */
  function prepare() {
    if (prepared) return;
    mkdirSync(join(runtimeRoot, "etc"), {recursive: true, mode: system ? 0o711 : 0o700});
    chmodSync(runtimeRoot, system ? 0o711 : 0o700);
    chmodSync(join(runtimeRoot, "etc"), system ? 0o755 : 0o700);
    mkdirSync(join(runtimeRoot, "etc", "empty"), {recursive: true});
    chmodSync(join(runtimeRoot, "etc", "empty"), 0o555);
    const files = {
      passwd: "skai:x:" + INSIDE_UID + ":" + INSIDE_UID + ":SkeekS AI:/tmp:/usr/sbin/nologin\nnobody:x:65534:65534:nobody:/:/usr/sbin/nologin\n",
      group: "skai:x:" + INSIDE_UID + ":\nnogroup:x:65534:\n",
      hosts: "127.0.0.1 localhost\n::1 localhost\n",
      "resolv.conf": "# No DNS inside the environment: requests go through the mediator at 127.0.0.1:" + PROXY_PORT + "\n",
      "nsswitch.conf": "passwd: files\ngroup: files\nhosts: files\n",
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(runtimeRoot, "etc", name), text, {mode: 0o644});
    prepared = true;
  }

  function bwrapArgs({spec, ctx, limits, sockets, feat, startedFile}) {
    const args = ["--unshare-user", "--unshare-ipc", "--unshare-pid", "--unshare-net", "--unshare-uts", "--unshare-cgroup-try",
      "--uid", String(INSIDE_UID), "--gid", String(INSIDE_UID), "--die-with-parent", "--new-session", "--hostname", "skai", "--clearenv"];
    // Engines' own sandboxes are switched off inside ours, so nothing inside needs to create namespaces.
    if (!cfg.nestedUserNamespaces && feat.disableUserns) args.push("--disable-userns");
    args.push("--ro-bind", "/usr", "/usr");
    for (const name of ["bin", "sbin", "lib", "lib64", "lib32", "libx32"]) {
      let info;
      try { info = lstatSync("/" + name); } catch { continue; }
      if (info.isSymbolicLink()) args.push("--symlink", "usr/" + name, "/" + name); else args.push("--ro-bind", "/" + name, "/" + name);
    }
    args.push("--proc", "/proc", "--dev", "/dev");
    if (feat.tmpfsSize) args.push("--size", String(limits.tmpMb * 1048576));
    args.push("--tmpfs", "/tmp", "--dir", "/run/skai", "--dir", "/var/tmp");
    for (const path of cfg.etcPaths ?? [...ETC, ...etcPython()]) args.push("--ro-bind-try", path, path);
    for (const name of ["passwd", "group", "hosts", "resolv.conf", "nsswitch.conf"]) args.push("--ro-bind", join(runtimeRoot, "etc", name), "/etc/" + name);
    for (const path of cfg.readOnlyPaths) args.push("--ro-bind", path, path);
    args.push(spec.readOnlyDraft ? "--ro-bind" : "--bind", spec.draftDir, "/work");
    // The draft's git kept outside the draft (spec.gitDir) is shown read-only as /work/.git: status, diff and
    // log work inside, a commit does not — the executor commits outside. A `.git` of the draft itself is read-only too.
    if (spec.gitDir) args.push("--ro-bind", spec.gitDir, "/work/.git");
    else if (cfg.protectGit && existsSync(join(spec.draftDir, ".git"))) args.push("--ro-bind", join(spec.draftDir, ".git"), "/work/.git");
    // Folders of the draft closed for this command: an empty read-only one in the place of each (spec.closed).
    for (const name of spec.closed ?? []) args.push("--ro-bind", join(runtimeRoot, "etc", "empty"), "/work/" + name);
    if (spec.projectDir) args.push("--ro-bind", spec.projectDir, "/project");
    if (spec.engineDir) args.push("--bind", spec.engineDir, "/engine");
    // The mark of a started command (see `started` in run): the only file of the runtime folder writable inside.
    args.push("--bind", startedFile, "/run/skai/started");
    // Node (the bridge needs it, engines too): the executor's own binary, mounted alone when it lives outside /usr.
    if (ctx.node !== process.execPath) args.push("--ro-bind", process.execPath, ctx.node);
    const node = ctx.node;
    args.push("--ro-bind", BRIDGE, "/run/skai/netbridge.mjs");
    for (const socket of sockets) args.push("--ro-bind", socket.path, "/run/skai/" + socket.name);
    // The command's stdout and stderr: files that netbridge.mjs passes on (why not the socket itself — see there).
    if (feat.tmpfsSize) args.push("--size", String(OUTPUT_MB * 1048576));
    args.push("--tmpfs", "/run/skai/out");
    args.push("--remount-ro", "/", "--chdir", "/work");
    const env = {PATH: cfg.path, HOME: spec.engineDir ? "/engine" : "/tmp", USER: "skai", LOGNAME: "skai", LANG: "C.UTF-8", TMPDIR: "/tmp"};
    if (ctx.proxyUrl) Object.assign(env, {HTTP_PROXY: ctx.proxyUrl, HTTPS_PROXY: ctx.proxyUrl, http_proxy: ctx.proxyUrl, https_proxy: ctx.proxyUrl,
      NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", NODE_USE_ENV_PROXY: "1"});
    Object.assign(env, typeof spec.env === "function" ? spec.env(ctx) : spec.env ?? {});
    for (const [name, value] of Object.entries(env)) if (value !== undefined && value !== null) args.push("--setenv", name, String(value));
    // The first thing inside the environment is a mark «bwrap set it up, the command starts»: a failure of the
    // environment and a command that started and failed are told apart by it, not by the command's own output
    // (an engine may print «bwrap: …» itself — Codex tries its own sandbox).
    // The bridge writes the exit code into a file and kills itself: Node may hang in process.exit() (see there). The shell gives
    // the code on; what it would say of the killed program itself goes nowhere.
    // --v8-pool-size=0: the small program inside does not need V8's helper threads.
    const command = ["/bin/sh", "-c", 'echo 1 > /run/skai/started; exec 3>&2 2>/dev/null; (exec "$@" 2>&3 3>&-); c=$?; read -r e < /run/skai/out/exit && c=$e; exit "$c"', "skai-start",
      node, "--v8-pool-size=0", "/run/skai/netbridge.mjs", ...sockets.map(socket => socket.port + "=/run/skai/" + socket.name), "--"];
    command.push(typeof spec.command === "function" ? spec.command(ctx) : spec.command, ...(typeof spec.args === "function" ? spec.args(ctx) : spec.args ?? []));
    return {options: args, command};
  }

  /** The command that starts the unit: systemd-run of the user manager, or the root helper for the system one. */
  function unitCommand({unit, spec, limits, optionsFile, command}) {
    // bwrap reads its options from a file: the process list inside the environment does not show the machine's paths.
    // The shell around it writes the exit code next to that file: a launch without this record did not end
    // by itself (the unit was stopped), whatever systemd-run reports.
    const inner = ["-c", 'f="$1"; shift; "$0" --args 3 -- "$@" 3<"$f"; c=$?; echo "$c" > "$f.exit"; exit "$c"', cfg.bwrap, optionsFile, ...command];
    const memory = limits.memoryMb * 1048576, file = limits.fileMb * 1048576;
    // The unit's own time limit is a backstop: the executor stops the launch itself at timeoutSeconds.
    const runtime = Math.ceil(limits.timeoutSeconds) + 15;
    if (system) {
      return [cfg.helper[0], [...cfg.helper.slice(1), "run", String(spec.projectId), unit, String(memory), String(limits.cpuPercent), String(limits.tasks),
        String(runtime), String(file), optionsFile, "--", ...command]];
    }
    return [cfg.systemdRun, ["--user", "--quiet", "--pipe", "--wait", "--service-type=exec", "--slice=" + cfg.slice, "--unit=" + unit,
      "-p", "MemoryMax=" + memory, "-p", "MemorySwapMax=0", "-p", "TasksMax=" + limits.tasks, "-p", "CPUQuota=" + limits.cpuPercent + "%",
      "-p", "RuntimeMaxSec=" + runtime, "-p", "LimitFSIZE=" + file, "-p", "LimitCORE=0", "-p", "OOMPolicy=kill", "-p", "KillMode=control-group",
      "-p", "TimeoutStopSec=3", "--", "/bin/sh", ...inner]];
  }

  const readCounter = (file, name) => {
    try { return Number(new RegExp("^" + name + " (\\d+)$", "m").exec(readFileSync(file, "utf8"))?.[1] ?? 0); } catch { return null; }
  };

  async function run(spec) {
    validateSpec(spec);
    for (const [label, dir] of [["папки поручения", spec.draftDir], ["папки проекта", spec.projectDir], ["служебной папки движка", spec.engineDir], ["Git черновика", spec.gitDir]]) {
      if (dir && !existsSync(dir)) throw new SandboxError("Нет " + label + ": " + dir);
    }
    const feat = await bwrapFeatures();
    if (!feat.found) throw new SandboxError("Среда запуска недоступна: не найдена программа " + cfg.bwrap);
    prepare();
    const limits = launchLimits(config.limits, spec.limits);
    const unit = "skai-run-" + String(spec.runId ?? "x").toLowerCase().replace(/[^a-z0-9-]/g, "-") + "-" + randomBytes(4).toString("hex");
    const runDir = mkdtempSync(join(runtimeRoot, "run-"));
    if (system) chmodSync(runDir, 0o711);

    // Network of the launch: the configured lists plus the launch's own hosts (the target site).
    const network = spec.network === false ? null : spec.network ?? {};
    const sockets = [], started = [];
    let egress = null, gateway = null;
    try {
      if (network) {
        const own = (network.allow ?? []).map(text => { const rule = hostRule(text); if (!rule) throw new SandboxError("Некорректный узел в списке сети запуска: " + text); return rule; });
        const policy = {...config.network, allow: [...config.network.allow, ...own], internet: network.internet === "off" ? "off" : config.network.internet};
        if (policy.allow.length || policy.internet !== "off") {
          egress = createEgress({policy, log, run: spec.runId, resolveHost: spec.resolveHost, sent: spec.sent});
          sockets.push({name: "proxy.sock", path: join(runDir, "proxy.sock"), port: PROXY_PORT});
          await egress.listen(sockets.at(-1).path);
        }
      }
      if (Object.keys(config.gateway.providers).length && spec.gateway !== false) {
        gateway = createGateway({providers: config.gateway.providers, log, run: spec.runId, pass: spec.pass});
        sockets.push({name: "gateway.sock", path: join(runDir, "gateway.sock"), port: GATEWAY_PORT});
        await gateway.listen(sockets.at(-1).path);
      }
      for (const [index, service] of (spec.services ?? []).entries()) {
        sockets.push({name: service.name + ".sock", path: join(runDir, service.name + ".sock"), port: SERVICE_PORT + index, service: service.name});
        await service.listen(sockets.at(-1).path);
        started.push(service);
      }
      if (system) for (const socket of sockets) chmodSync(socket.path, 0o666);
    } catch (error) {
      await egress?.close(); await gateway?.close(); await closeServices(started);
      rmSync(runDir, {recursive: true, force: true});
      throw error;
    }
    const ctx = {
      mode: "linux", isolated: true,
      workDir: "/work", projectDir: spec.projectDir ? "/project" : null, engineDir: spec.engineDir ? "/engine" : null, tmpDir: "/tmp",
      node: process.execPath.startsWith("/usr/") || cfg.readOnlyPaths.some(path => process.execPath.startsWith(path + "/")) ? process.execPath : "/run/skai/node",
      proxyUrl: egress ? "http://127.0.0.1:" + PROXY_PORT : null,
      gateway: gateway ? {url: "http://127.0.0.1:" + GATEWAY_PORT, token: gateway.token} : null,
      services: Object.fromEntries(sockets.filter(socket => socket.service).map(socket => [socket.service, {url: "http://127.0.0.1:" + socket.port}])),
      git: !!spec.gitDir || (cfg.protectGit && existsSync(join(spec.draftDir, ".git"))),
    };
    // bwrap creates the mount point of /work/.git in the draft: an empty folder that is removed after the launch.
    const gitPoint = spec.gitDir && !existsSync(join(spec.draftDir, ".git")) ? join(spec.draftDir, ".git") : null;
    const closedPoints = (spec.closed ?? []).map(name => join(spec.draftDir, name)).filter(path => !existsSync(path));
    const release = async () => {
      await egress?.close(); await gateway?.close(); await closeServices(started);
      for (const point of [gitPoint, ...closedPoints]) if (point) { try { rmdirSync(point); } catch {} }
      rmSync(runDir, {recursive: true, force: true});
    };
    try { await spec.setup?.(ctx); } catch (error) { await release(); throw error; }
    const startedFile = join(runDir, "started");
    writeFileSync(startedFile, "", {mode: system ? 0o666 : 0o600});
    if (system) chmodSync(startedFile, 0o666);
    const inner = bwrapArgs({spec, ctx, limits, sockets, feat, startedFile});
    const optionsFile = join(runDir, "bwrap.args");
    writeFileSync(optionsFile, inner.options.join("\0") + "\0", {mode: system ? 0o644 : 0o600});
    // Under the system manager the shell of the unit is the project's user: the record of the exit code must be writable for it.
    if (system) { writeFileSync(optionsFile + ".exit", ""); chmodSync(optionsFile + ".exit", 0o666); }
    const [command, args] = unitCommand({unit, spec, limits, optionsFile, command: inner.command});
    const cgroup = join(cgroupBase, unit + ".service");
    const stats = {unit, memoryPeakBytes: null};
    let lastError = "", exceeded = null;
    const child = spawn(command, args, {env: managerEnv, stdio: ["pipe", "pipe", "pipe"]});
    child.stderr.on("data", chunk => { lastError = (lastError + chunk).slice(-600); });

    const kill = () => {
      try { writeFileSync(join(cgroup, "cgroup.kill"), "1"); return; } catch {}
      // Not started yet, already gone, or not ours to write (the system manager): ask the manager.
      systemctl(system ? ["kill", unit] : ["kill", "--kill-whom=all", "--signal=SIGKILL", unit]);
    };

    return supervise({
      child, limits, signal: spec.signal, kill,
      // The kernel does not end a process that reached the process limit, and it ends only one process on
      // a memory overrun: watch the unit's counters and stop the whole launch with a clear reason.
      // A command may hit a limit and end by itself within milliseconds, so the counters are watched by
      // file events (the kernel reports every change of them), not only read from time to time.
      onStart: stop => {
        const watchers = [];
        const hit = why => { exceeded ??= why; stop(why); };
        const check = () => {
          try { stats.memoryPeakBytes = Number(readFileSync(join(cgroup, "memory.peak"), "utf8")) || stats.memoryPeakBytes; } catch {}
          if (readCounter(join(cgroup, "memory.events"), "oom_kill") > 0) hit("memory");
          else if (readCounter(join(cgroup, "pids.events"), "max") > 0) hit("tasks");
        };
        let timer = setInterval(() => {
          if (!existsSync(cgroup)) return;
          clearInterval(timer);
          try {
            watchers.push(watch(join(cgroup, "pids.events"), type => { const max = readCounter(join(cgroup, "pids.events"), "max"); if (max > 0 || (max === null && type === "change")) hit("tasks"); }));
            watchers.push(watch(join(cgroup, "memory.events"), check));
          } catch {}
          check();
          timer = setInterval(check, 250);
        }, 15);
        return () => { clearInterval(timer); for (const watcher of watchers) watcher.close(); };
      },
      finish: async ({code, reason}) => {
        const found = {stats: {...stats, network: egress?.stats ?? null, gateway: gateway?.stats ?? null}};
        const recorded = (() => { try { const text = readFileSync(optionsFile + ".exit", "utf8").trim(); return text === "" ? null : Number(text); } catch { return null; } })();
        if (recorded !== null) found.code = code = recorded;
        // Did the command itself start: the mark written inside (bwrapArgs) before the command, not a guess from stderr.
        const began = (() => { try { return readFileSync(startedFile, "utf8").trim() === "1"; } catch { return false; } })();
        found.started = began;
        if (code !== 0 && !reason) await new Promise(resolve => setTimeout(resolve, 30));
        if (exceeded) found.reason = exceeded;
        if (code !== 0 || reason || recorded === null) {
          // A unit that failed stays loaded until reset: ask it why, then let it go.
          const show = await systemctl(system ? ["result", unit] : ["show", unit, "-p", "LoadState", "-p", "Result"]);
          const result = /^Result=(.*)$/m.exec(show.stdout)?.[1];
          if (!reason && !exceeded) {
            if (result === "oom-kill") found.reason = "memory";
            else if (result === "timeout") found.reason = "timeout";
            else if (!began && (/^LoadState=not-found$/m.test(show.stdout) || show.code !== 0)) { found.reason = "failed"; found.detail = (lastError.trim().split("\n").pop() ?? "") + managerHint(lastError, uid); }
            else if (!began && code !== 0) { found.reason = "failed"; found.detail = /^bwrap: (.*)$/m.exec(lastError)?.[1] ?? ((lastError.trim().split("\n").pop() ?? "") + managerHint(lastError, uid)); }
            else if (recorded === null) { found.reason = "aborted"; found.detail = "служба запуска остановлена"; }
          }
          if (!system) {
            if (existsSync(cgroup)) await systemctl(["stop", unit]);
            await systemctl(["reset-failed", unit]);
          }
        }
        await release();
        return found;
      },
      watchDirs: [spec.draftDir, spec.engineDir],
      handle: {ctx, unit},
      result: {mode: "linux", isolated: true},
    });
  }

  /** Units left by an executor that died: nothing of a previous process may keep running. */
  async function cleanup() {
    if (system) { await systemctl(["cleanup"]); return; }
    await systemctl(["stop", "skai-run-*.service"]);
    await systemctl(["reset-failed", "skai-run-*.service"]);
    // Sockets and option files of launches whose executor died (one executor per user: the units above were all its own).
    try { for (const name of readdirSync(runtimeRoot)) if (name.startsWith("run-")) rmSync(join(runtimeRoot, name), {recursive: true, force: true}); } catch {}
  }

  /** Can this machine run the environment: programs, namespaces, limits. Starts a real launch of /usr/bin/true. */
  async function check() {
    const problems = [], warnings = [], details = {manager: cfg.manager};
    if (process.platform !== "linux") return {problems: ["среда linux работает только на Linux; на этой системе — sandbox.mode: none"], warnings, details};
    const feat = await bwrapFeatures();
    if (!feat.found) problems.push("нет программы " + cfg.bwrap + " (пакет bubblewrap)");
    const version = await exec(cfg.bwrap, ["--version"]);
    details.bwrap = version.stdout.trim();
    if (feat.found && !feat.disableUserns) warnings.push("эта версия bwrap не умеет --disable-userns: вложенные пространства имён в среде не запрещены");
    if (feat.found && !feat.tmpfsSize) warnings.push("эта версия bwrap не умеет --size: /tmp среды ограничен только пределом памяти запуска");
    try { if (readFileSync("/sys/fs/cgroup/cgroup.controllers", "utf8").trim() === "") throw Error(); } catch { problems.push("нет cgroup v2 (/sys/fs/cgroup/cgroup.controllers): пределы памяти и числа процессов не работают"); }
    if (!system) {
      const controllers = (() => { try { return readFileSync("/sys/fs/cgroup/user.slice/user-" + uid + ".slice/user@" + uid + ".service/cgroup.controllers", "utf8"); } catch { return null; } })();
      if (controllers === null) problems.push("у пользователя службы нет своего менеджера systemd (нужно: loginctl enable-linger и XDG_RUNTIME_DIR=/run/user/" + uid + " в окружении службы; ops/sandbox/install.sh)");
      else {
        for (const name of ["memory", "pids"]) if (!controllers.split(/\s+/).includes(name)) problems.push("менеджеру systemd пользователя не передан контроллер " + name);
        // The manager runs, but without dbus-user-session (a minimal image) it has no bus, and systemctl --user cannot reach it.
        const bus = join(managerEnv.XDG_RUNTIME_DIR, "bus");
        if (!existsSync(bus)) problems.push("менеджер systemd пользователя запущен, но его шины " + bus + " нет: нужен пакет dbus-user-session и перезапуск user@" + uid +
          ".service (ops/sandbox/install.sh)" + (managerEnv.XDG_RUNTIME_DIR !== "/run/user/" + uid ? "; или XDG_RUNTIME_DIR службы не /run/user/" + uid : ""));
      }
      if (manager.replaced.length) warnings.push("в окружении был чужой " + manager.replaced.join(" и ") + " (запуск через runuser/sudo -u из другого сеанса) — не используется, взята шина /run/user/" + uid + "/bus");
    }
    if (problems.length) return {problems, warnings, details};
    prepare();
    const dir = mkdtempSync(join(runtimeRoot, "check-"));
    try {
      let stderr = "";
      const launch = await run({command: "/usr/bin/true", draftDir: dir, projectId: 1, runId: "check", limits: {timeoutSeconds: 20}, network: false, gateway: false});
      launch.stderr.on("data", chunk => { stderr += chunk; });
      launch.stdout.resume();
      const result = await launch.done;
      if (!result.ok) {
        const text = (result.error ?? "код " + result.code) + " " + stderr.trim().slice(-300);
        // The launch's own error may already carry the hint (launch failed before bwrap): not twice.
        problems.push("пробный запуск в среде не прошёл: " + text.trim() + (text.includes(" — ") ? "" : managerHint(text, uid)));
      }
    } catch (error) {
      problems.push("пробный запуск в среде не прошёл: " + error.message + managerHint(error.message, uid));
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
    return {problems, warnings, details};
  }

  return {mode: "linux", isolated: true, check, cleanup, run, runtimeRoot};
}
