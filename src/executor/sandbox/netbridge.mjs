/**
 * Runs INSIDE the launch environment, before the command, in every launch. It does two things:
 *
 *   network   the environment has its own empty network (loopback only); this program listens on loopback ports
 *             and passes every connection to a Unix socket of the executor mounted into the environment (the
 *             network mediator, the key gateway, the run's services);
 *   output    the command's stdout and stderr are files of a small private tmpfs, and this program passes what
 *             is written there to the executor (see `relay`).
 *
 * Then it starts the command, hands over its exit code and ends with it. The code goes through a file (EXIT) and this program
 * ends by SIGKILL to itself: process.exit() of Node hung for good twice (22 and 23.12.2026, once with V8's helper threads off),
 * waiting for a thread of its own while an engine had long given its answer. The shell that started it (linux.mjs) reads the code.
 *
 *   node netbridge.mjs [<port>=<socket> …] -- <command> [args…]
 *
 * No dependencies and no imports from the package: only this file is mounted into the environment.
 */
import net from "node:net";
import {fstatSync, ftruncateSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, watch, writeFileSync} from "node:fs";
import {spawn} from "node:child_process";

const OUT = "/run/skai/out", EXIT = OUT + "/exit";
/** The end without anything of Node's own: nothing is left to be waited for, what was written is with the executor. */
const leave = code => {
  try { writeFileSync(EXIT, code + "\n"); } catch { process.exit(code); }
  process.kill(process.pid, "SIGKILL");
};
const CHUNK = 256 * 1024;

const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const maps = argv.slice(0, split).map(item => { const at = item.indexOf("="); return [Number(item.slice(0, at)), item.slice(at + 1)]; });
const [command, ...args] = argv.slice(split + 1);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const listen = ([port, path]) => new Promise((resolve, reject) => {
  const server = net.createServer(client => {
    const upstream = net.connect(path);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => { server.unref(); resolve(); });
});

/** A stream file is emptied when it reaches this size: well below the launch's limit on one file (LimitFSIZE). */
const FULL = (() => {
  let limit = Infinity;
  try { limit = Number(/^Max file size\s+(\d+)/m.exec(readFileSync("/proc/self/limits", "utf8"))?.[1] ?? Infinity); } catch {}
  return Math.min(8 * 1048576, Math.max(65536, Math.floor(limit / 8)));
})();

let child = null, ended = false;
const signal = (pid, name) => { try { process.kill(pid, name); return true; } catch { return false; } };

/** Processes that may write into the file: the command itself and whoever inherited the descriptor from it. */
function writers(path) {
  const found = [];
  for (const name of readdirSync("/proc")) {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid === 1 || pid === process.pid) continue;
    let holds = pid === child?.pid;
    if (!holds) {
      try {
        holds = readdirSync("/proc/" + pid + "/fd").some(fd => { try { return readlinkSync("/proc/" + pid + "/fd/" + fd) === path; } catch { return false; } });
      } catch (error) { holds = error.code === "EACCES" || error.code === "EPERM"; } // a program that hides its descriptors (Codex does)
    }
    if (holds) found.push(pid);
  }
  return found;
}

/** Every thread is stopped (or the process is gone): no write is in progress and none can begin. */
function stopped(pid) {
  let threads;
  try { threads = readdirSync("/proc/" + pid + "/task"); } catch { return true; }
  return threads.every(id => {
    try { return "TtZX".includes(/\) (\S)/.exec(readFileSync("/proc/" + pid + "/task/" + id + "/stat", "utf8"))?.[1] ?? "X"); } catch { return true; }
  });
}

const held = new Map(); // pid → how many streams hold it stopped
const hold = pid => { held.set(pid, (held.get(pid) ?? 0) + 1); signal(pid, "SIGSTOP"); };
const letGo = pid => { const left = (held.get(pid) ?? 1) - 1; if (left > 0) held.set(pid, left); else { held.delete(pid); signal(pid, "SIGCONT"); } };

/**
 * One output stream of the command: a file it writes, passed on to `sink` (the executor) as it grows.
 *
 * Why not simply inherit the socket. O_NONBLOCK belongs to the open description shared by everybody who has the
 * stream, and any program may set it: Codex does it to its own stdout and stderr, Node to the ones it inherited.
 * A program that prints with plain writes (Rust println!) then fails with EAGAIN as soon as the executor reads
 * slower than it writes. Clearing the flag before the start or a pipe in between does not help — the program sets
 * it again on what it was given. A write to a regular file never returns EAGAIN, whatever the flags.
 *
 * What a file lacks is done here: a reader that is behind must hold the writer back, and the file must not grow.
 * At FULL bytes the writers are stopped (SIGSTOP), the rest is passed on, the file is emptied and the writers go on.
 * The file is opened for appending, so the next write lands at its new end.
 */
function relay(name, sink) {
  const path = OUT + "/" + name;
  const fd = openSync(path, "a", 0o600), input = openSync(path, "r");
  let offset = 0, wake = () => {}, holding = null, watcher = null;
  const size = () => fstatSync(input).size;
  // Found by file events, looked at from time to time as well: the size is checked while the sink is waited for, too.
  const look = () => {
    if (!holding && !ended && size() >= FULL) { holding = new Set(); more(); }
    wake();
  };
  const more = () => { let added = false; for (const pid of writers(path)) if (!holding.has(pid)) { holding.add(pid); hold(pid); added = true; } return added; };
  try { watcher = watch(path, look); watcher.on("error", () => {}); } catch {}
  const timer = setInterval(look, watcher ? 100 : 10);

  const pass = async () => {
    const buffer = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      if (size() < offset) offset = 0; // emptied by the command itself (> /dev/stdout)
      const n = readSync(input, buffer, 0, CHUNK, offset);
      if (!n) return;
      offset += n;
      await new Promise(resolve => sink.write(buffer.subarray(0, n), resolve));
    }
  };
  const empty = async () => {
    // A writer started meanwhile by another one is found by the second look; whoever cannot be stopped keeps the file.
    let quiet = false;
    for (let i = 0; i < 200 && !quiet && !ended; i++) { quiet = !more() && [...holding].every(stopped); if (!quiet) await sleep(2); }
    await pass();
    if (quiet) { ftruncateSync(fd, 0); offset = 0; }
    for (const pid of holding) letGo(pid);
    holding = null;
  };
  const finished = (async () => {
    for (;;) {
      const last = ended;
      const changed = new Promise(resolve => { wake = resolve; });
      if (holding) await empty(); else await pass();
      if (last) break;
      if (!holding && !ended && size() <= offset) await changed;
    }
    clearInterval(timer);
    watcher?.close();
  })();
  return {fd, end: () => { wake(); return finished; }};
}

const say = text => new Promise(resolve => process.stderr.write(text, resolve));
let out, err;
try {
  await Promise.all(maps.map(listen));
  out = relay("stdout", process.stdout);
  err = relay("stderr", process.stderr);
} catch (error) {
  await say("skeeks-ai: мост среды не запустился: " + error.message + "\n");
  leave(125);
}
const finish = async code => { ended = true; await Promise.all([out.end(), err.end()]); leave(code); };
child = spawn(command, args, {stdio: ["inherit", out.fd, err.fd]});
// A stopped command gets the signal only after it goes on.
const pass = name => { child.kill(name); child.kill("SIGCONT"); };
for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, () => pass(name));
// Nobody reads any more (the executor died): the output is dropped and the command is left alone. A signal here could
// come in the middle of a write to its session file. Without the executor it has no model, no network and no tools, and
// the next start of the executor stops the launches left behind (cleanup).
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
child.on("error", async error => {
  await say("skeeks-ai: команда не запустилась: " + (error.code === "ENOENT" ? "нет программы " + command : error.message) + "\n");
  await finish(error.code === "ENOENT" ? 127 : 126);
});
child.on("exit", (code, name) => finish(name ? 128 + (({SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15})[name] ?? 0) : code ?? 0));
