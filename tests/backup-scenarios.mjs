/**
 * Scenarios of the backups (src/executor/backup.mjs, commands backup and backup-check) with a test double of restic
 * (tests/fake-restic.mjs): what goes into a snapshot and what not, the repository created on first use, old
 * snapshots forgotten by the keep settings, secrets only in files and the environment, the check with a restore of
 * every repo.git and git fsck, failures that keep the last good snapshot known. A real restic is NOT run here —
 * with one installed, point backup.restic to it and repeat by hand (README, «Резервные копии»).
 *
 *   node tests/backup-scenarios.mjs        (writes "OK: N checks" last; exit 1 on a failure)
 */
import {spawnSync} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash, randomBytes} from "node:crypto";

const BIN = fileURLToPath(new URL("../bin/skeeks-ai-executor.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-restic.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-backup-test-"));
const ROOT = join(dir, "workspaces"), REPO = join(dir, "backups");
const PASSWORD = "пароль-" + randomBytes(12).toString("hex"), SECRET = "s3-" + randomBytes(16).toString("hex");
let checks = 0;
const ok = (condition, label) => {
  if (!condition) throw new Error("FAILED: " + label);
  checks++;
  console.log("ok " + checks + " — " + label);
};
const gitEnv = {...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(dir, "empty-gitconfig"), LC_ALL: "C"};
writeFileSync(gitEnv.GIT_CONFIG_GLOBAL, "");
const git = (args, cwd) => {
  const r = spawnSync("git", ["-c", "safe.directory=*", "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], {encoding: "utf8", env: gitEnv, cwd});
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout;
};

// A root like the executor's: a project with its repository, current/, a draft, the store, a chat mapping.
const repoGit = join(ROOT, "projects", "6", "repo.git"), current = join(ROOT, "projects", "6", "current");
mkdirSync(current, {recursive: true});
git(["init", "-q", "--bare", repoGit]);
writeFileSync(join(current, "index.html"), "<h1>Проект</h1>");
git(["--git-dir=" + repoGit, "--work-tree=" + current, "add", "-A"], current);
git(["--git-dir=" + repoGit, "--work-tree=" + current, "commit", "-q", "-m", "first"], current);
mkdirSync(join(ROOT, "projects", "6", "chats", "7", "work"), {recursive: true});
writeFileSync(join(ROOT, "projects", "6", "chats", "7", "work", "draft.txt"), "черновик");
// The draft's Python environment (store.mjs PYTHON_ENV): rebuilt from the packages' names, never in a snapshot.
mkdirSync(join(ROOT, "projects", "6", "chats", "7", "work", ".venv", "lib"), {recursive: true});
writeFileSync(join(ROOT, "projects", "6", "chats", "7", "work", ".venv", "lib", "numpy.py"), "пакет");
mkdirSync(join(ROOT, "projects", "6", "tmp"), {recursive: true});
writeFileSync(join(ROOT, "projects", "6", "tmp", "upload-1"), "временный");
const sha = createHash("sha256").update("вложение").digest("hex");
mkdirSync(join(ROOT, "store", "6", sha.slice(0, 2)), {recursive: true});
writeFileSync(join(ROOT, "store", "6", sha.slice(0, 2), sha), "вложение");
writeFileSync(join(ROOT, "store", "6", sha.slice(0, 2), sha + ".tmp-abc"), "недописанный");
mkdirSync(join(ROOT, "chats"), {recursive: true});
writeFileSync(join(ROOT, "chats", "7.json"), JSON.stringify({project: 6}));
// The chat's engine folder: a session to keep, caches the programs rebuild by themselves (src/folder/index.mjs ENGINE_CACHES).
const engineDir = join(ROOT, "projects", "6", "chats", "7", "engine");
const siteEngine = join(ROOT, "projects", "6", "chats", "7", "engine-site");
mkdirSync(join(siteEngine, "codex", "cache"), {recursive: true});
mkdirSync(join(siteEngine, "codex", "sessions"), {recursive: true});
writeFileSync(join(siteEngine, "codex", "cache", "x"), "x");
writeFileSync(join(siteEngine, "codex", "sessions", "s.jsonl"), "s");
for (const [path, text] of [["codex/sessions/2026/12/20/rollout-1.jsonl", "сессия"], ["codex/state_5.sqlite", "указатель"], ["codex/plugins/cache/openai-curated-remote/x/1.0/SKILL.md", "кеш"],
  ["codex/cache/remote_plugin_catalog/a.json", "кеш"], ["codex/.tmp/plugins/x", "кеш"], ["claude/projects/-work/s.jsonl", "сессия"], ["claude/cache/x", "кеш"],
  ["opencode/data/opencode/opencode.db", "сессия"], ["opencode/tmp/x", "временный"]]) {
  mkdirSync(join(engineDir, ...path.split("/").slice(0, -1)), {recursive: true});
  writeFileSync(join(engineDir, ...path.split("/")), text);
}

// A second service (README «Несколько сервисов»): its folders in services/stand, the same project number 6.
const STAND = join(ROOT, "services", "stand");
const standRepo = join(STAND, "projects", "6", "repo.git"), standCurrent = join(STAND, "projects", "6", "current");
mkdirSync(standCurrent, {recursive: true});
git(["init", "-q", "--bare", standRepo]);
writeFileSync(join(standCurrent, "index.html"), "<h1>Стенд</h1>");
git(["--git-dir=" + standRepo, "--work-tree=" + standCurrent, "add", "-A"], standCurrent);
git(["--git-dir=" + standRepo, "--work-tree=" + standCurrent, "commit", "-q", "-m", "stand"], standCurrent);
mkdirSync(join(STAND, "projects", "6", "chats", "7", "work"), {recursive: true});
writeFileSync(join(STAND, "projects", "6", "chats", "7", "work", "draft.txt"), "черновик стенда");
mkdirSync(join(STAND, "projects", "6", "tmp"), {recursive: true});
writeFileSync(join(STAND, "projects", "6", "tmp", "upload-1"), "временный");
mkdirSync(join(STAND, "store", "6", sha.slice(0, 2)), {recursive: true});
writeFileSync(join(STAND, "store", "6", sha.slice(0, 2), sha), "вложение");
mkdirSync(join(STAND, ".executor"), {recursive: true});
writeFileSync(join(STAND, ".executor", "gitconfig"), "");

const passwordFile = join(dir, "restic.password"), envFile = join(dir, "restic.env"), keyFile = join(dir, "bridge.key");
writeFileSync(passwordFile, PASSWORD + "\n");
writeFileSync(envFile, "# ключи хранилища\nAWS_ACCESS_KEY_ID=AKTEST\nAWS_SECRET_ACCESS_KEY=" + SECRET + "\n");
writeFileSync(keyFile, randomBytes(24).toString("hex") + "\n");
for (const f of [passwordFile, envFile, keyFile]) try { chmodSync(f, 0o600); } catch {}
const base = {
  service: {url: "http://127.0.0.1:9", bridgeKeyFile: keyFile},
  engines: {test: {enabled: true}},
  browser: {enabled: false},
  workspaces: {root: ROOT, housekeeping: {intervalMinutes: 0}},
  backup: {restic: process.execPath, resticArgs: [FAKE], repository: REPO, passwordFile, envFile, keep: {hourly: 48, daily: 30, monthly: 12}},
  log: {level: "info"},
};
const run = (command, overrides = {}, extra = []) => {
  const file = join(dir, "executor-" + randomBytes(3).toString("hex") + ".json");
  writeFileSync(file, JSON.stringify({...base, ...overrides}));
  return spawnSync(process.execPath, [BIN, command, ...extra, "--config", file], {encoding: "utf8", timeout: 120000});
};
const secretFree = text => !text.includes(PASSWORD) && !text.includes(SECRET) && !text.includes(REPO) && !text.includes(REPO.replace(/\\/g, "\\\\"));

try {
  // --- permissions of secret files (config.mjs) ---
  const {secretModeProblem} = await import("../src/executor/config.mjs");
  ok(secretModeProblem({mode: 0o100600, gid: 5}, [7]) === null && secretModeProblem({mode: 0o100640, gid: 7}, [3, 7]) === null && secretModeProblem({mode: 0o100400, gid: 5}, [7]) === null,
    "secret files: 600, 400 and 640 with a group of the service (primary or supplementary) are accepted");
  ok(/в которой служба не состоит/.test(secretModeProblem({mode: 0o100640, gid: 9}, [7])) && /менять/.test(secretModeProblem({mode: 0o100660, gid: 7}, [7]))
    && /другим пользователям/.test(secretModeProblem({mode: 0o100644, gid: 7}, [7])) && /другим пользователям/.test(secretModeProblem({mode: 0o100604, gid: 7}, [7])),
    "secret files: reading by a foreign group, writing by the group and any access of others are refused with a precise text");
  if (process.platform !== "win32") {
    const groupRead = join(dir, "group.key");
    writeFileSync(groupRead, "ключ\n");
    chmodSync(groupRead, 0o640);
    const accepted = run("check", {service: {...base.service, bridgeKeyFile: groupRead}});
    chmodSync(groupRead, 0o660);
    const refused = run("check", {service: {...base.service, bridgeKeyFile: groupRead}});
    ok(!/bridgeKeyFile/.test(accepted.stderr) && refused.status === 78 && /группа может его менять/.test(refused.stderr),
      "the service's key file: 640 with the service's group starts the executor, 660 is a settings error (78)");
  }

  // --- settings ---
  const noPassword = run("check", {backup: {...base.backup, passwordFile: undefined}});
  ok(noPassword.status === 78 && /backup\.passwordFile/.test(noPassword.stderr), "settings: a backup without the password file is refused (78)");
  const noFolders = run("backup", {workspaces: undefined, engines: {test: {enabled: true}}});
  ok(noFolders.status === 78 && /backup требует раздел workspaces/.test(noFolders.stderr), "settings: backups need the working folders");
  const badEnv = join(dir, "bad.env");
  writeFileSync(badEnv, "это не переменная\n");
  try { chmodSync(badEnv, 0o600); } catch {}
  ok(run("check", {backup: {...base.backup, envFile: badEnv}}).status === 78, "settings: the storage keys file must be NAME=value lines");
  const checked = run("check");
  ok(/Резервные копии: restic 0\.0\.0-fake .*файл пароля на месте; хранение 48 ежечасных, 30 ежедневных, 12 ежемесячных/.test(checked.stdout) && /Хранение: проект до 2 ГБ/.test(checked.stdout),
    "check: restic, the password file, the keep settings and the storage limits are reported");
  ok(secretFree(checked.stdout + checked.stderr), "check prints no password, key or repository address");

  // --- backup ---
  const first = run("backup");
  ok(first.status === 0 && /^Копия сделана: /m.test(first.stdout), "backup: a snapshot is made (" + first.stdout.trim().split("\n").pop().slice(0, 80) + ")");
  const report = JSON.parse(first.stdout.trim().split("\n").pop().replace(/^Копия сделана: /, ""));
  ok(report.ok && report.created === true && /^[0-9a-f]{64}$/.test(report.snapshot) && report.forgotten === true, "backup: the repository is created on first use, old snapshots are forgotten");
  const snap = join(REPO, "snapshots", report.snapshot, "data");
  const inSnap = (...parts) => {
    const plain = ROOT.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1").split("/").filter(Boolean);
    return existsSync(join(snap, ...plain, ...parts));
  };
  ok(inSnap("projects", "6", "repo.git", "HEAD") && inSnap("projects", "6", "chats", "7", "work", "draft.txt") && inSnap("store", "6", sha.slice(0, 2), sha) && inSnap("chats", "7.json"),
    "a snapshot holds the project's repository, the drafts, the store and the chat mapping");
  ok(!inSnap("projects", "6", "current") && !inSnap("projects", "6", "tmp") && !inSnap("store", "6", sha.slice(0, 2), sha + ".tmp-abc") && !inSnap(".executor"),
    "a snapshot leaves out current/ (it comes from repo.git), temporary files and the executor's own folder");
  ok(!inSnap("projects", "6", "chats", "7", "work", ".venv"), "a snapshot leaves out the draft's Python environment (.venv)");
  ok(inSnap("services", "stand", "projects", "6", "repo.git", "HEAD") && inSnap("services", "stand", "projects", "6", "chats", "7", "work", "draft.txt") && inSnap("services", "stand", "store", "6", sha.slice(0, 2), sha)
    && !inSnap("services", "stand", "projects", "6", "current") && !inSnap("services", "stand", "projects", "6", "tmp") && !inSnap("services", "stand", ".executor"),
    "another service's folders (services/stand) are in the same snapshot by the same rules: repositories, drafts, the store — without current/, tmp and .executor");
  ok(inSnap("projects", "6", "chats", "7", "engine", "codex", "sessions", "2026", "12", "20", "rollout-1.jsonl") && inSnap("projects", "6", "chats", "7", "engine", "codex", "state_5.sqlite")
    && inSnap("projects", "6", "chats", "7", "engine", "claude", "projects", "-work", "s.jsonl") && inSnap("projects", "6", "chats", "7", "engine", "opencode", "data", "opencode", "opencode.db"),
    "a snapshot holds the engines' sessions: without them a chat does not continue");
  ok(inSnap("projects", "6", "chats", "7", "engine-site", "codex", "sessions", "s.jsonl") && !inSnap("projects", "6", "chats", "7", "engine-site", "codex", "cache"), "the engine folder of runs without the CRM is kept by the same rules");
  ok(!inSnap("projects", "6", "chats", "7", "engine", "codex", "plugins", "cache") && !inSnap("projects", "6", "chats", "7", "engine", "codex", "cache") && !inSnap("projects", "6", "chats", "7", "engine", "codex", ".tmp")
    && !inSnap("projects", "6", "chats", "7", "engine", "claude", "cache") && !inSnap("projects", "6", "chats", "7", "engine", "opencode", "tmp") && inSnap("projects", "6", "chats", "7", "engine", "codex", "plugins"),
    "a snapshot leaves out the caches engine programs rebuild by themselves (Codex plugins/cache, cache, .tmp; XDG caches; OpenCode tmp)");
  const calls = readFileSync(join(REPO, "calls.log"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  ok(calls.every(c => !c.args.join(" ").includes(PASSWORD) && !c.args.join(" ").includes(SECRET) && !c.args.join(" ").includes(passwordFile)) && calls.every(c => c.env.includes("RESTIC_PASSWORD_FILE") && c.env.includes("RESTIC_REPOSITORY")),
    "the password and the storage keys never travel on the command line: restic gets the password file and the repository by environment");
  ok(calls.some(c => c.secretFromEnvFile === createHash("sha256").update(SECRET).digest("hex")), "the storage keys of backup.envFile reach restic as its environment");
  const forget = calls.find(c => c.args[0] === "forget");
  ok(forget && forget.args.join(" ").includes("--keep-hourly 48 --keep-daily 30 --keep-monthly 12") && forget.args.includes("--prune") && forget.args.includes("skeeks-ai"),
    "old snapshots: forget --prune with 48 hourly, 30 daily, 12 monthly, only the executor's tag");
  const state = JSON.parse(readFileSync(join(ROOT, ".executor", "backup.json"), "utf8"));
  ok(state.ok && state.snapshot === report.snapshot && state.at > 0, "the last backup is written for the executor (usage answers it to the service)");
  ok(secretFree(first.stdout + first.stderr), "backup prints no password, key or repository address");

  // --- check ---
  const second = run("backup");
  ok(second.status === 0 && !JSON.parse(second.stdout.trim().split("\n").pop().replace(/^Копия сделана: /, "")).created, "a second backup uses the existing repository");
  const verify = run("backup-check", {}, ["--restore-test"]);
  const verdict = JSON.parse(verify.stdout.trim().split("\n").pop().replace(/^Копия в порядке: /, ""));
  ok(verify.status === 0 && verdict.ok && verdict.checked === "5%" && verdict.restored.length === 2 && verdict.restored[0].project === 6 && verdict.restored[1].project === "stand/6" && verdict.restored.every(r => r.fsck === true),
    "backup-check --restore-test: the repository checked, every repo.git of the last snapshot (another service's too, «stand/6») restored and git fsck passed");
  const checkedLine = verify.stdout.split("\n").map(l => { try { return JSON.parse(l); } catch { return null; } }).find(l => l?.event === "backup.checked");
  ok(checkedLine && checkedLine.snapshotTime === verdict.snapshotTime && verdict.snapshotTime && verdict.time === undefined && Math.abs(Date.parse(checkedLine.time) - Date.now()) < 120000,
    "backup.checked: the snapshot's time is snapshotTime, the journal line keeps its own time");
  writeFileSync(join(REPO, "broken"), "");
  const broken = run("backup-check");
  ok(broken.status === 1 && /проверка хранилища копий не прошла/.test(broken.stderr) && secretFree(broken.stdout + broken.stderr), "a damaged repository: backup-check fails with a clear text, no secrets");
  rmSync(join(REPO, "broken"));

  // --- failures ---
  const wrong = join(dir, "wrong.password");
  writeFileSync(wrong, "не тот\n");
  try { chmodSync(wrong, 0o600); } catch {}
  const failed = run("backup", {backup: {...base.backup, passwordFile: wrong}});
  ok(failed.status === 1 && /хранилище копий недоступно/.test(failed.stderr) && !failed.stderr.includes(REPO), "a wrong password: backup fails, the message hides the repository address");
  const after = JSON.parse(readFileSync(join(ROOT, ".executor", "backup.json"), "utf8"));
  ok(after.ok && after.snapshot && after.lastFailure && after.lastFailure.ok === false, "after a failure the last good snapshot stays known, the failure is written beside it");
  const missing = run("backup", {backup: {...base.backup, restic: join(dir, "no-restic"), resticArgs: []}});
  ok(missing.status === 1 && /restic не найдена/.test(missing.stderr), "no restic on the machine: a clear text");

  console.log("OK: " + checks + " checks — settings, what a snapshot holds and leaves out, repository on first use, forget by keep, secrets in files and environment only, check with restore and git fsck, a damaged repository, a wrong password, no restic. Test double of restic, not restic itself.");
} catch (error) {
  console.log(error.message);
  process.exitCode = 1;
} finally {
  rmSync(dir, {recursive: true, force: true});
}
