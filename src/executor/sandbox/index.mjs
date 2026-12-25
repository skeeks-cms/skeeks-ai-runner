import {createLinuxSandbox} from "./linux.mjs";
import {createNoneSandbox} from "./none.mjs";

export {normalizeSandbox, MODES} from "./config.mjs";
export {SandboxError, REASONS} from "./launch.mjs";

/**
 * The launch environment of the executor: one entry — run a command in the environment of a run.
 * Implementations are replaceable parts chosen by `sandbox.mode` (README.md, «Среда запуска»):
 * `linux` — the closed environment of the execution machine, `none` — no isolation (stand, development).
 * Another system (Windows on a client's computer) is one more implementation of the same boundary.
 *
 *   const sandbox = createSandbox(config.sandbox, {log});
 *   const launch = await sandbox.run({
 *     command, args,              // args and env may be functions of ctx: paths differ between environments
 *     env,                        // the whole environment of the command; nothing of the executor's is inherited
 *     draftDir,                   // the run's folder, writable            → ctx.workDir
 *     projectDir,                 // the project's folder, read-only        → ctx.projectDir
 *     engineDir,                  // the engine's service folder, writable  → ctx.engineDir
 *     closed: [".name"],          // names of folders of the draft's root an empty read-only one stands in for (linux only)
 *     projectId, runId,
 *     limits: {timeoutSeconds, memoryMb, cpuPercent, tasks, diskMb, fileMb},   // not above the configured ones
 *     network: {allow: ["site.example"], internet: "read" | "off"} | false,
 *     sent: {bytes: 0},           // one budget of sending to hosts open for reading, for all launches given the same object
 *     signal,                     // AbortSignal: stops the whole process tree
 *   });
 *   launch.stdin / launch.stdout / launch.stderr / launch.pid / launch.ctx / launch.kill()
 *   const result = await launch.done;
 *   // {ok, code, signal, reason: exit|timeout|aborted|memory|tasks|disk|failed, error, seconds, mode, isolated, …}
 */
export function createSandbox(config, {log} = {}) {
  return config.mode === "linux" ? createLinuxSandbox(config, {log}) : createNoneSandbox(config, {log});
}

/**
 * Start of the service: checks the environment and writes its state to the journal. A closed environment
 * that cannot work is a startup failure (the executor must not silently run commands unprotected).
 */
export async function startSandbox(config, {log} = {}) {
  const sandbox = createSandbox(config, {log});
  const {problems, warnings, details} = await sandbox.check();
  for (const warning of warnings) log?.warn(sandbox.isolated ? "sandbox.warning" : "sandbox.none", {mode: sandbox.mode, warning});
  if (problems.length) throw new Error("Среда запуска (sandbox.mode: " + sandbox.mode + ") не работает:\n- " + problems.join("\n- "));
  await sandbox.cleanup();
  log?.info("sandbox.ready", {mode: sandbox.mode, isolated: sandbox.isolated, ...details});
  return sandbox;
}
