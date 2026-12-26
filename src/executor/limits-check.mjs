import http from "node:http";
import https from "node:https";
import {createInterface} from "node:readline";
import {mkdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {secretFile} from "./config.mjs";
import {loginBack, loginIn} from "./login.mjs";
import {pathsOf} from "../folder/index.mjs";

/**
 * What is left of every connection, asked without a run (README, «Проверка лимитов без поручения», POST /limits). Only what a supplier
 * offers for this and never a call to a model: a command of the unmodified program (`usageCheck` of its adapter: Codex, Antigravity) or
 * the documented address of the balance of an account paid in advance (sandbox.gateway.providers.<name>.balanceUrl: DeepSeek).
 * A supplier that offers neither is `unsupported`: nothing is read in a roundabout way and nothing is guessed.
 *
 * A check is a question, not a verdict: a failure of it closes nothing and stops no run. The service asks (by a schedule and by a
 * button); an answer is kept here for KEEP seconds, a fresh one is asked for not more often than once in AGAIN seconds, two askers at
 * once get one check. Runs come first: while they take every place, no program is started (`busy`). Neither the amounts, nor the words of a supplier or a program go to the journal: the state and the reason only.
 */
const KEEP = 600, AGAIN = 60;
/**
 * A program has SECONDS to answer and then a little to end by itself: a renewed sign-in must reach its file. Programs are asked one after
 * another (the machine is small and runs come first), so a whole check is not longer than TOTAL: one whose turn comes too late is not
 * started. The service waits 40 s (EngineCheck::WAIT): TOTAL and the end of a program must stay under it.
 */
const SECONDS = 13, END_SECONDS = 3, TOTAL = 34, HTTP_SECONDS = 10, OUTPUT = 262144;

const failed = reason => ({status: "failed", reason});

/** GET with the key of the supplier: {status, text}; throws {reason}. No redirect is followed: the key stays with its address. */
function get(address, provider, seconds) {
  return new Promise((resolve, reject) => {
    const key = secretFile(provider.keyFile, "limits", []);
    if (!key) return reject({reason: "key"});
    const url = new URL(address), parts = [];
    let size = 0;
    const end = (act, value) => { clearTimeout(timer); act(value); };
    const request = (url.protocol === "https:" ? https : http).request(url, {headers: {accept: "application/json", "user-agent": "skeeks-ai-runner", authorization: "Bearer " + key}}, answer => {
      answer.on("data", part => { size += part.length; if (size > 65536) { end(reject, {reason: "answer"}); request.destroy(); } else parts.push(part); });
      answer.on("end", () => end(resolve, {status: answer.statusCode, text: Buffer.concat(parts).toString("utf8")}));
      answer.on("error", () => end(reject, {reason: "network"}));
    });
    const timer = setTimeout(() => { reject({reason: "timeout"}); request.destroy(); }, seconds * 1000);
    request.on("error", () => end(reject, {reason: "network"}));
    request.end();
  });
}

/**
 * The balance as DeepSeek documents it (GET /user/balance): {is_available, balance_infos: [{currency, total_balance, …}]}. Amounts stay
 * text, as they came: money is not a floating number. Null — not an answer to be believed.
 */
export function readBalance(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (typeof data?.is_available !== "boolean" || !Array.isArray(data.balance_infos) || !data.balance_infos.length || data.balance_infos.length > 5) return null;
  const amounts = [];
  for (const info of data.balance_infos) {
    if (typeof info?.currency !== "string" || !/^[A-Z]{3}$/.test(info.currency) || typeof info.total_balance !== "string" || !/^-?\d{1,12}(?:\.\d{1,8})?$/.test(info.total_balance)) return null;
    if (amounts.some(a => a.currency === info.currency)) return null;
    amounts.push({currency: info.currency, total: info.total_balance});
  }
  return {available: data.is_available, amounts};
}

async function askBalance(provider, seconds) {
  let answer;
  try { answer = await get(provider.balanceUrl, provider, seconds); } catch (error) { return failed(error?.reason ?? "network"); }
  if (answer.status === 401 || answer.status === 403) return failed("key");
  if (answer.status === 429) return failed("rate");
  if (answer.status !== 200) return failed("network");
  const balance = readBalance(answer.text);
  return balance ? {status: "ok", balance} : failed("answer");
}

/** The program of the engine in the launch environment, in an empty folder of its own, with a copy of the sign-in. */
async function askProgram(engine, {sandbox, root, log, seconds}) {
  const check = engine.usageCheck, dir = join(root, engine.id), work = join(dir, "work"), engineDir = join(dir, "engine"), home = join(engineDir, engine.home);
  let copied = [];
  const over = new AbortController();
  // What a check broken by a restart has left (a copy of the sign-in is there) goes before the next one.
  await rm(dir, {recursive: true, force: true});
  try {
    await mkdir(work, {recursive: true, mode: 0o700});
    await mkdir(home, {recursive: true, mode: 0o700});
    copied = await loginIn(engine, home);
    if (!copied.length) return failed("login");
    let built;
    const launch = await sandbox.run({
      draftDir: work, engineDir, projectId: 1, runId: "limits", network: engine.network, gateway: false, signal: over.signal,
      limits: {timeoutSeconds: seconds + END_SECONDS + 5, memoryMb: 700, diskMb: 200},
      setup: async ctx => {
        built = check.launch({ctx, home: pathsOf(ctx).join(ctx.engineDir, engine.home)});
        for (const [name, content] of Object.entries(built.files ?? {})) {
          const path = join(home, ...name.split("/"));
          await mkdir(dirname(path), {recursive: true, mode: 0o700});
          await writeFile(path, content, {mode: 0o600});
        }
      },
      command: () => built.command, args: () => built.args, env: () => built.env,
    });
    let stdout = "", stderr = "", late = false, answered = null;
    const heard = new Promise(resolve => { answered = resolve; });
    launch.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-4000); });
    launch.stdin.on("error", () => {});
    const lines = createInterface({input: launch.stdout, crlfDelay: Infinity});
    const drained = new Promise(resolve => lines.once("close", resolve));
    lines.on("line", line => { if (stdout.length + line.length > OUTPUT) return; stdout += line + "\n"; if (check.answered?.(line)) answered(); });
    for (const line of built.input ?? []) launch.stdin.write(line + "\n");
    if (!check.answered) launch.stdin.end();
    const timer = setTimeout(() => { late = true; answered(); }, seconds * 1000);
    await Promise.race([heard, launch.done]);
    clearTimeout(timer);
    launch.stdin.end();
    const stop = setTimeout(() => over.abort(), late ? 0 : END_SECONDS * 1000);
    const done = await launch.done;
    clearTimeout(stop);
    await Promise.race([drained, new Promise(resolve => setTimeout(resolve, 1000))]);
    if (late) return failed("timeout");
    if (done.reason === "failed") return failed("program");
    const read = check.read({stdout, stderr, code: done.code, at: Date.now() / 1000});
    return read.windows?.length ? {status: "ok", windows: read.windows} : failed(read.reason ?? "answer");
  } finally {
    await loginBack(copied, log, "limits");
    await rm(dir, {recursive: true, force: true}).catch(error => log.warn("limits.cleanup", {engine: engine.id, error}));
  }
}

/**
 * `engines` — executor's map id → {engine, options}, `problems` — engines that did not start, `providers` — sandbox.gateway.providers,
 * `talk` — the provider a talk with a guest spends: the service counts it with the connection of the same key.
 */
export function createLimitsCheck({engines, problems = {}, providers = {}, talk = null, sandbox, root = null, log, busy = () => false, seconds = SECONDS, totalSeconds = TOTAL, httpSeconds = HTTP_SECONDS, now = () => Date.now()}) {
  const kept = new Map(), going = new Map(), told = new Map();
  let line = Promise.resolve();

  /** The program in its turn. Every place of runs taken, or no time left for it — not started: the figures it told last, with their own time. */
  function inTurn(engine) {
    const until = Date.now() + (totalSeconds - seconds - END_SECONDS) * 1000;
    const turn = line.then(() => busy() || Date.now() > until ? {status: "busy", ...(told.has(engine.id) ? {windows: told.get(engine.id)} : {})}
      : askProgram(engine, {sandbox, root: folder, log, seconds}));
    line = turn.catch(() => {});
    return turn;
  }
  const folder = join(root ?? tmpdir(), root ? "limits" : "skeeks-ai-limits-" + process.pid);

  const providerOf = engine => engine?.auth?.type === "gateway" ? providers[engine.auth.provider] ?? null : null;

  async function ask(id) {
    if (!engines.has(id)) return failed("program");
    const {engine} = engines.get(id), provider = providerOf(engine);
    let result;
    try {
      if (provider?.balanceUrl) result = await askBalance(provider, httpSeconds);
      else if (engine.usageCheck && engine.auth?.type === "subscription" && sandbox) result = await inTurn(engine);
      else result = {status: "unsupported"};
    } catch (error) {
      // Its message may name a path of the machine: for the journal of the machine only.
      log.warn("limits.failed", {engine: id, error});
      result = failed("program");
    }
    if (result.status === "ok" && result.windows) told.set(id, result.windows);
    log[result.status === "failed" ? "warn" : "info"]("limits.checked", {engine: id, state: result.status, reason: result.reason});
    return {...result, at: Math.floor(now() / 1000), ...(talk && engine.auth?.type === "gateway" && engine.auth.provider === talk ? {talk: true} : {})};
  }

  function one(id, fresh) {
    const last = kept.get(id), age = last ? now() / 1000 - last.at : Infinity;
    // A failure is not kept for long: the next question is a new try.
    if (last && age < (fresh || ["failed", "busy"].includes(last.status) ? AGAIN : KEEP)) return last;
    if (!going.has(id)) going.set(id, ask(id).then(result => { const full = {at: Math.floor(now() / 1000), ...result}; kept.set(id, full); return full; }).finally(() => going.delete(id)));
    return going.get(id);
  }

  return {
    /** {connections: {id: {status: ok|unsupported|failed|busy, at, reason?, windows?, balance?, talk?}}} for one service: an engine kept for a person of another one is not named. */
    async check(service, fresh = false) {
      const ids = [...new Set([...engines.keys(), ...Object.keys(problems)])].filter(id => { const owner = engines.get(id)?.options?.ownerService; return !owner || owner === service; });
      return {version: 1, connections: Object.fromEntries(await Promise.all(ids.map(async id => [id, await one(id, fresh === true)])))};
    },
  };
}
