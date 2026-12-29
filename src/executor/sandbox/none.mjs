import {spawn, spawnSync} from "node:child_process";
import {existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {createGateway} from "./gateway.mjs";
import {closeServices, launchLimits, supervise, validateSpec, SandboxError} from "./launch.mjs";

/**
 * No isolation: the command runs in the draft folder as the executor's own user and sees everything that
 * user sees. For the Windows stand and development only; `sandbox.requireIsolation` forbids it.
 * The same entry and the same result as the closed environment: time limit, interruption of the whole
 * process tree, the size watch of the draft folder. Memory, process count and network are not limited.
 */
const WINDOWS_ENV = ["SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH", "ProgramFiles", "ProgramData"];
const POSIX_ENV = ["HOME", "LANG", "TMPDIR", "USER"];

export function createNoneSandbox(config, {log} = {}) {
  const windows = process.platform === "win32";

  /** The environment of the command is explicit: system variables needed to start a program plus what the caller gives. */
  function baseEnv() {
    const env = {PATH: process.env.PATH ?? process.env.Path ?? ""};
    for (const name of windows ? WINDOWS_ENV : POSIX_ENV) if (process.env[name] !== undefined) env[name] = process.env[name];
    return env;
  }

  function killTree(child) {
    if (!child.pid) return;
    if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {windowsHide: true, stdio: "ignore"});
    else { try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} } }
  }

  async function run(spec) {
    validateSpec(spec);
    if (!existsSync(spec.draftDir)) throw new SandboxError("Нет папки поручения: " + spec.draftDir);
    const limits = launchLimits(config.limits, spec.limits);
    const providers = config.gateway.providers;
    const gateway = Object.keys(providers).length ? createGateway({providers, log, run: spec.runId, pass: spec.pass}) : null;
    const address = gateway ? await gateway.listen({host: "127.0.0.1", port: 0}) : null;
    const services = {}, started = [];
    const release = async () => { await gateway?.close(); await closeServices(started); };
    try {
      for (const service of spec.services ?? []) {
        const at = await service.listen({host: "127.0.0.1", port: 0});
        started.push(service);
        services[service.name] = {url: "http://127.0.0.1:" + at.port};
      }
    } catch (error) { await release(); throw error; }
    const ctx = {
      mode: "none", isolated: false,
      workDir: spec.draftDir, projectDir: spec.projectDir ?? null, engineDir: spec.engineDir ?? null, tmpDir: tmpdir(),
      node: process.execPath, proxyUrl: null,
      gateway: gateway ? {url: "http://127.0.0.1:" + address.port, token: gateway.token} : null,
      services,
      // Without isolation there is no read-only mount: the draft's git stays outside the command's reach.
      git: false,
    };
    try { await spec.setup?.(ctx); } catch (error) { await release(); throw error; }
    const args = typeof spec.args === "function" ? spec.args(ctx) : spec.args ?? [];
    const env = {...baseEnv(), ...(typeof spec.env === "function" ? spec.env(ctx) : spec.env ?? {})};
    const child = spawn(typeof spec.command === "function" ? spec.command(ctx) : spec.command, args, {cwd: spec.draftDir, env, windowsHide: true, detached: !windows, stdio: ["pipe", "pipe", "pipe"]});
    return supervise({
      child, limits, signal: spec.signal,
      kill: () => killTree(child),
      finish: async () => { await release(); return {stats: gateway ? {gateway: gateway.stats} : {}}; },
      watchDirs: [spec.draftDir],
      handle: {ctx},
      result: {mode: "none", isolated: false},
    });
  }

  return {
    mode: "none", isolated: false,
    /** Nothing to install; the warning goes to the journal at start. */
    check: async () => ({problems: [], warnings: ["Среда запуска выключена (sandbox.mode: none): команды движков работают без изоляции, с правами исполнителя. Только для стенда и разработки."], details: {}}),
    cleanup: async () => {},
    run,
  };
}
