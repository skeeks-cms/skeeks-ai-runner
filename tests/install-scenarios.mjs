/**
 * Scenarios of the service step of ops/install.sh (ops/service-code.sh): which code the service runs and the restart
 * after `git checkout` of another commit; and how the program reads its own commit (src/executor/revision.mjs).
 * A temporary git repository stands for the program folder, a fake `systemctl` records what was asked of it, a fake
 * service answers /health/ready. Needs bash and git (Git Bash on Windows).
 *
 *   node tests/install-scenarios.mjs > out.txt      (writes "OK: N checks" last; exit 1 on a failure)
 */
import http from "node:http";
import {spawn, spawnSync} from "node:child_process";
import {mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, mkdirSync, unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, delimiter} from "node:path";
import {fileURLToPath} from "node:url";
import {codeRevision} from "../src/executor/revision.mjs";

const SCRIPT = fileURLToPath(new URL("../ops/service-code.sh", import.meta.url)).replace(/\\/g, "/");
const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-install-test-"));
let checks = 0;
const ok = (condition, label) => {
  if (!condition) throw new Error("FAILED: " + label);
  checks++;
  console.log("ok " + checks + " — " + label);
};
const slash = p => p.replace(/\\/g, "/");
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {cwd, encoding: "utf8"});
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout.trim();
};

// ---------- the program folder: a git checkout ----------
const app = join(dir, "app");
mkdirSync(app);
git(app, "init", "-q", "-b", "main");
writeFileSync(join(app, "package.json"), JSON.stringify({name: "skeeks-ai-runner", version: "9.9.9"}));
git(app, "add", ".");
git(app, "commit", "-q", "-m", "first");
const first = git(app, "rev-parse", "HEAD");
const commit = message => { writeFileSync(join(app, "file.txt"), message); git(app, "add", "."); git(app, "commit", "-q", "-m", message); return git(app, "rev-parse", "HEAD"); };

// ---------- a fake systemctl: «active» is a file; every call is written down ----------
const bin = join(dir, "bin"), calls = join(dir, "systemctl.log"), active = join(dir, "active");
mkdirSync(bin);
writeFileSync(join(bin, "systemctl"), `#!/bin/sh
echo "$*" >> '${slash(calls)}'
case "$1" in
  is-active) [ "$2" = "--quiet" ] && shift; [ -f '${slash(active)}' ];;
  start|restart) : > '${slash(active)}';;
esac
`, {mode: 0o755});
const state = join(dir, "state");
mkdirSync(state);
const codeFile = join(state, "running-code");

// ---------- a fake service: /health/ready answers `reported` (a commit), {} (an older version) or nothing ----------
let reported = null, answer = true;
const fake = http.createServer((req, res) => {
  if (!answer) { req.socket.destroy(); return; }
  res.writeHead(200, {"content-type": "application/json"});
  res.end(JSON.stringify(reported ? {status: "ready", runs: 0, code: {version: "9.9.9", commit: reported, short: reported.slice(0, 7)}} : {status: "ready", runs: 0}));
});
await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
const READY = "http://127.0.0.1:" + fake.address().port + "/health/ready";

/** Runs the service step: `check` — service_code_check, else service_up. → {out, missing, calls: [systemctl args]} */
async function step({check = false, changed = 0, appDir = app, readyUrl = READY} = {}) {
  writeFileSync(calls, "");
  const program = `set -euo pipefail
missing=0
say() { printf '%s\\n' "$*"; }
have() { say "есть: $*"; }
need() { say "НЕТ: $*"; missing=$((missing + 1)); }
note() { say "ВНИМАНИЕ: $*"; }
. '${SCRIPT}'
if [ "$CHECK" = 1 ]; then service_code_check; else service_up; fi
echo "missing=$missing"`;
  const env = {...process.env, PATH: bin + delimiter + process.env.PATH, APP: slash(appDir), UNIT: "skeeks-ai-executor", NODE: slash(process.execPath),
    CODE_FILE: slash(codeFile), READY_URL: readyUrl, CHECK: check ? "1" : "0", changed: String(changed), SETTINGS_READY: "1"};
  const child = spawn("bash", ["-c", program], {env});
  let out = "", err = "";
  child.stdout.on("data", d => out += d);
  child.stderr.on("data", d => err += d);
  const code = await new Promise(resolve => child.on("close", resolve));
  if (code !== 0) throw new Error("bash exited " + code + ": " + err + out);
  const asked = readFileSync(calls, "utf8").split("\n").filter(Boolean).filter(line => !line.startsWith("is-active"));
  return {out, missing: Number(/missing=(\d+)/.exec(out)[1]), calls: asked};
}
const remembered = () => existsSync(codeFile) ? readFileSync(codeFile, "utf8").trim() : null;
const short = c => c.slice(0, 7);

try {
  // --- the program reads its own commit ---
  let rev = codeRevision(app);
  ok(rev.commit === first && rev.short === short(first) && rev.ref === "main" && rev.version === "9.9.9", "the program reads its commit and version from the files of .git (a branch)");
  git(app, "pack-refs", "--all");
  ok(codeRevision(app).commit === first, "a branch moved to packed-refs is still read");
  git(app, "tag", "v9", first);
  git(app, "checkout", "-q", "v9");
  rev = codeRevision(app);
  ok(rev.commit === first && rev.ref === null, "a tag checked out (detached HEAD): the commit, no branch");
  git(app, "checkout", "-q", "main");
  const linked = join(dir, "linked");
  git(app, "worktree", "add", "-q", "-b", "other", slash(linked));
  ok(codeRevision(linked).commit === first && codeRevision(linked).ref === "other", "a linked worktree (.git is a file): its own branch");
  const plain = join(dir, "plain");
  mkdirSync(plain);
  writeFileSync(join(plain, "package.json"), JSON.stringify({version: "9.9.9"}));
  rev = codeRevision(plain);
  ok(rev.commit === null && rev.short === null && rev.version === "9.9.9", "outside git: the version, no commit");

  // --- the first start: the commit is remembered ---
  reported = null; answer = false;
  let r = await step();
  ok(r.calls.includes("start skeeks-ai-executor") && remembered() === first && r.out.includes("запущена на коде " + short(first)), "a stopped service is started and the commit it runs is remembered next to its data");

  // --- nothing changed: no restart ---
  reported = first; answer = true;
  r = await step();
  ok(r.calls.length === 0 && r.out.includes("работает на коде " + short(first)), "the same code and settings: the service is not restarted");
  r = await step({check: true});
  ok(r.missing === 0 && r.calls.length === 0 && r.out.includes("работает на коде " + short(first) + " — он же в папке программы"), "check: the service runs the code of the folder");

  // --- git checkout of a new commit: the service still runs the old one ---
  const second = commit("second");
  r = await step({check: true});
  ok(r.missing === 1 && r.calls.length === 0 && remembered() === first &&
    r.out.includes("служба skeeks-ai-executor работает на прежней версии кода (" + short(first) + "; в папке программы — " + short(second) + "), нужен перезапуск"),
    "check after git checkout: «работает на прежней версии кода, нужен перезапуск», nothing restarted, nothing written");
  r = await step();
  ok(r.calls.includes("restart skeeks-ai-executor") && remembered() === second &&
    r.out.includes("перезапущена на новом коде " + short(second) + " (работала на " + short(first) + "; идущие поручения отданы сервису и продолжатся)"),
    "install after git checkout: the service is restarted on the new code (runs handed to the service) and the new commit remembered");
  reported = second;
  r = await step();
  ok(r.calls.length === 0, "the second install after the restart changes nothing");

  // --- the service does not answer: the remembered commit decides ---
  answer = false;
  r = await step();
  ok(r.calls.length === 0 && r.out.includes("работает на коде " + short(second)), "no answer from the service: the remembered commit is the current one — no restart");
  const third = commit("third");
  r = await step();
  ok(r.calls.includes("restart skeeks-ai-executor") && remembered() === third, "no answer from the service and a new checkout: restarted by the remembered commit");

  // --- a service of an older version (no «code» in /health/ready) and nothing remembered: the 1.0.0 case ---
  unlinkSync(codeFile);
  answer = true; reported = null;
  r = await step({check: true});
  ok(r.missing === 1 && r.calls.length === 0 && /прежней версии кода \(неизвестной — запущена до того, как установка стала её запоминать; в папке программы — /.test(r.out),
    "check: a service that does not report its code and nothing remembered — an older version, restart needed");
  r = await step();
  ok(r.calls.includes("restart skeeks-ai-executor") && remembered() === third && r.out.includes("(работала на прежнем; идущие поручения отданы сервису и продолжатся)"),
    "install: such a service is restarted once and the commit remembered");

  // --- the service's own answer wins over the file (it was restarted by hand) ---
  writeFileSync(codeFile, first + "\n");
  reported = third;
  r = await step();
  ok(r.calls.length === 0 && remembered() === third, "the service reports the current code although the file is old (a restart by hand): no restart, the file is corrected");

  // --- the unit or the dependencies changed, the code did not: the restart as before ---
  r = await step({changed: 1});
  ok(r.calls.includes("restart skeeks-ai-executor") && r.out.includes("служба skeeks-ai-executor перезапущена (идущие поручения отданы сервису и продолжатся)"),
    "the unit or the dependencies changed: restarted with the same message as before");

  // --- not a git checkout: nothing to compare ---
  r = await step({check: true, appDir: plain});
  ok(r.missing === 0 && r.out.includes("не папка git"), "check outside git: said that the code cannot be followed, not a failure");
  r = await step({appDir: plain});
  ok(r.calls.length === 0 && r.out.includes("служба skeeks-ai-executor работает"), "install outside git: a running service is left alone");

  console.log("OK: " + checks + " checks — the program's own commit (branch, packed refs, tag, linked worktree, no git), start, no change, restart after git checkout, check «на прежней версии кода», a service without an answer, an older service, a restart by hand, changed unit, no git.");
} catch (error) {
  console.log(error.message);
  process.exitCode = 1;
} finally {
  fake.close();
  rmSync(dir, {recursive: true, force: true});
}
