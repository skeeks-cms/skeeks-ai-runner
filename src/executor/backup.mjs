import {spawn} from "node:child_process";
import {promises as fs, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {ENGINE_CACHES, ENGINE_FOLDERS} from "../folder/index.mjs";

/**
 * Backups of the working folders with restic (technical project ai-workspaces.md, sections 3.1–3.3; step З1в-6).
 *
 *   skeeks-ai-executor backup         one snapshot of the root, then the old snapshots are forgotten (keep.*)
 *   skeeks-ai-executor backup-check   restic check of the repository and its last snapshot; --restore-test also
 *                                     restores every project's repo.git of the last snapshot into a temporary
 *                                     folder and runs git fsck on it
 *
 * What goes in: projects/ (repo.git, drafts with their git, engine folders), store/, archive/, chats/ (which
 * project a chat belongs to), moves/ (chats on their way to another project) — of the main service and of every other one in services/<id>/ (README «Несколько
 * сервисов»): one snapshot of the root. What does not: current/ (it is main of repo.git and comes back from it), temporary
 * folders, the executor's own .executor/ (git settings, the restic cache), caches of engine programs (ENGINE_CACHES).
 *
 * Secrets: the repository password is a file (backup.passwordFile, given to restic as RESTIC_PASSWORD_FILE), the
 * keys of the storage are a file of NAME=value lines (backup.envFile: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, …)
 * passed to restic as its environment. Neither is ever put on the command line, into the journal or the output;
 * the repository address is not written either (it may carry a user name).
 *
 * The schedule and the remote storage are the machine's (step З1б); the commands are the same.
 */
export function normalizeBackup(raw, expand, problems, secretFile) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) { problems.push("backup — объект с настройками резервных копий"); return null; }
  if (raw.enabled === false) return null;
  const int = (value, fallback, label) => {
    if (value === undefined) return fallback;
    if (!Number.isInteger(value) || value < 0 || value > 10000) { problems.push("backup.keep." + label + " — целое число от 0 до 10000"); return fallback; }
    return value;
  };
  const config = {
    restic: typeof raw.restic === "string" && raw.restic ? (/[\\/]/.test(raw.restic) ? expand(raw.restic) : raw.restic) : "restic",
    // Arguments before restic's own (a wrapper program; the scenarios run a test double this way).
    resticArgs: Array.isArray(raw.resticArgs) && raw.resticArgs.every(a => typeof a === "string") ? raw.resticArgs : [],
    repository: typeof raw.repository === "string" && raw.repository.trim() ? raw.repository.trim() : "",
    passwordFile: typeof raw.passwordFile === "string" && raw.passwordFile ? expand(raw.passwordFile) : "",
    envFile: typeof raw.envFile === "string" && raw.envFile ? expand(raw.envFile) : "",
    keep: {hourly: int(raw.keep?.hourly, 48, "hourly"), daily: int(raw.keep?.daily, 30, "daily"), monthly: int(raw.keep?.monthly, 12, "monthly")},
    checkSubset: typeof raw.checkSubset === "string" && /^([0-9]{1,3}(\.[0-9]+)?%|[0-9]+\/[0-9]+)$/.test(raw.checkSubset) ? raw.checkSubset : "5%",
    tag: "skeeks-ai",
  };
  if (!config.repository) problems.push("backup.repository — хранилище копий restic: папка на этой машине или адрес (s3:…, rest:…, sftp:…)");
  // A local folder repository is written relative to the settings file, like the other paths.
  else if (!/^[a-z0-9]+:/i.test(config.repository) || /^[A-Za-z]:[\\/]/.test(config.repository)) config.repository = expand(config.repository);
  if (!config.passwordFile) problems.push("backup.passwordFile — файл с паролем хранилища копий (без него копии не прочитать — храните его и вне машины)");
  else secretFile(config.passwordFile, "backup.passwordFile", problems);
  if (config.envFile) {
    const text = secretFile(config.envFile, "backup.envFile", problems);
    if (text !== null && text !== undefined) {
      for (const line of text.split(/\r?\n/)) {
        if (line.trim() && !line.trim().startsWith("#") && !/^[A-Z][A-Z0-9_]*=/.test(line.trim())) { problems.push("backup.envFile — строки вида ИМЯ=значение"); break; }
      }
    }
  }
  return config;
}

/** The environment of restic: the password file, the repository and the storage keys, nothing printed. */
function environment(backup, root) {
  const env = {...process.env, RESTIC_REPOSITORY: backup.repository, RESTIC_PASSWORD_FILE: backup.passwordFile,
    RESTIC_CACHE_DIR: join(root, ".executor", "restic-cache"), RESTIC_PROGRESS_FPS: "0.016"};
  delete env.RESTIC_PASSWORD;
  delete env.RESTIC_PASSWORD_COMMAND;
  if (backup.envFile) {
    for (const line of readFileSync(backup.envFile, "utf8").split(/\r?\n/)) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (match) env[match[1]] = match[2];
    }
  }
  return env;
}

/** Runs restic; the output is returned, never logged (it may name files of clients). */
function restic(backup, root, args, {timeoutMs = 6 * 3600000} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(backup.restic, [...backup.resticArgs, ...args], {env: environment(backup, root), windowsHide: true, stdio: ["ignore", "pipe", "pipe"]});
    const out = [], err = [];
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.stdout.on("data", d => out.push(d));
    child.stderr.on("data", d => err.push(d));
    child.on("error", error => { clearTimeout(timer); reject(Object.assign(new Error(error.code === "ENOENT" ? "программа restic не найдена (" + backup.restic + ")" : error.message), {code: error.code})); });
    child.on("close", code => { clearTimeout(timer); resolve({code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8")}); });
  });
}

/** The last restic message without paths of this machine and without the repository address. */
function reason(result, backup, root) {
  const text = (result.stderr || result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
  return text.split(backup.repository).join("<хранилище>").split(root).join("<папки>").slice(0, 300) || "код " + result.code;
}

const jsonLines = text => text.split(/\r?\n/).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);

/** The roots of the services' folders: the root itself (the main service) and services/<id> of every other one. */
export function serviceRoots(root) {
  const dir = join(root, "services");
  let names = [];
  try { names = readdirSync(dir, {withFileTypes: true}).filter(e => e.isDirectory() && /^[a-z][a-z0-9-]{0,23}$/.test(e.name)).map(e => e.name).sort(); } catch {}
  return [{id: null, root}, ...names.map(id => ({id, root: join(dir, id)}))];
}

/** What a snapshot holds: the root's folders that exist (and those of every service); what it leaves out. */
export function selection(root) {
  const paths = serviceRoots(root).flatMap(r => ["projects", "store", "archive", "chats", "moves"].map(name => join(r.root, name))).filter(path => existsSync(path));
  // restic patterns without a leading separator match the trailing part of a path, the same on Linux and Windows;
  // the root's own folder name keeps them off files of a draft.
  const name = basename(root);
  const excludes = ["skeeks-ai-index-*", "*.tmp-*", "*.bundle.tmp"];
  for (const prefix of [name, name + "/services/*"]) {
    excludes.push(prefix + "/projects/*/current", prefix + "/projects/*/tmp", prefix + "/projects/*/chats/*/tmp",
      // The drafts' Python environments (store.mjs PYTHON_ENV): rebuilt from the packages' names.
      prefix + "/projects/*/chats/*/work/.venv",
      // What engine programs rebuild by themselves (src/folder/index.mjs): sessions stay, caches do not.
      ...ENGINE_FOLDERS.flatMap(folder => ENGINE_CACHES.flatMap(cache => [prefix + "/projects/*/chats/*/" + folder + "/" + cache, prefix + "/archive/*/*/" + folder + "/" + cache])));
  }
  return {paths, excludes};
}

/** Initializes the repository when it does not exist yet (a local folder or an empty bucket). */
async function ensureRepository(backup, root) {
  const probe = await restic(backup, root, ["cat", "config", "--no-lock"]);
  if (probe.code === 0) return false;
  // restic 0.17+: exit code 10 — no repository; older versions say so in the message.
  if (probe.code !== 10 && !/does not exist|Is there a repository|unable to open config file/i.test(probe.stderr)) {
    throw new Error("хранилище копий недоступно: " + reason(probe, backup, root));
  }
  const init = await restic(backup, root, ["init"]);
  if (init.code !== 0) throw new Error("не удалось создать хранилище копий: " + reason(init, backup, root));
  return true;
}

/** One snapshot of the root and the cleanup of old snapshots; writes <root>/.executor/backup.json. */
export async function makeBackup({backup, root, log}) {
  const started = Date.now();
  const state = join(root, ".executor", "backup.json");
  await fs.mkdir(join(root, ".executor"), {recursive: true, mode: 0o700});
  try {
    const created = await ensureRepository(backup, root);
    const {paths, excludes} = selection(root);
    if (!paths.length) throw new Error("в папке рабочих папок нечего копировать");
    const result = await restic(backup, root, ["backup", "--json", "--tag", backup.tag, "--host", "skeeks-ai-executor",
      ...excludes.flatMap(e => ["--exclude", e]), ...paths]);
    // Exit code 3: some files could not be read; the snapshot is made anyway.
    if (result.code !== 0 && result.code !== 3) throw new Error("копия не сделана: " + reason(result, backup, root));
    const summary = jsonLines(result.stdout).find(m => m.message_type === "summary") ?? {};
    const keep = backup.keep;
    const forget = await restic(backup, root, ["forget", "--tag", backup.tag, "--host", "skeeks-ai-executor", "--prune",
      "--keep-hourly", String(keep.hourly), "--keep-daily", String(keep.daily), "--keep-monthly", String(keep.monthly)]);
    const done = {ok: true, at: Math.floor(Date.now() / 1000), snapshot: summary.snapshot_id ?? null, files: summary.total_files_processed ?? null,
      bytes: summary.total_bytes_processed ?? null, added: summary.data_added ?? null, partial: result.code === 3 || undefined,
      created: created || undefined, forgotten: forget.code === 0 ? true : "не удалось: " + reason(forget, backup, root), seconds: Math.round((Date.now() - started) / 1000)};
    await fs.writeFile(state, JSON.stringify(done));
    log?.info("backup.done", done);
    return done;
  } catch (error) {
    const failed = {ok: false, at: Math.floor(Date.now() / 1000), error: error.message};
    let last = null;
    try { last = JSON.parse(readFileSync(state, "utf8")); } catch {}
    // The last good snapshot stays known; the failure is written beside it.
    await fs.writeFile(state, JSON.stringify({...(last?.ok ? last : {}), lastFailure: failed}));
    log?.error("backup.failed", {error: error.message});
    throw error;
  }
}

/** Checks the repository and the last snapshot; with restoreTest restores every repo.git of it and runs git fsck. */
export async function checkBackup({backup, root, log, restoreTest = false, git = "git"}) {
  const check = await restic(backup, root, ["check", "--read-data-subset=" + backup.checkSubset]);
  if (check.code !== 0) throw new Error("проверка хранилища копий не прошла: " + reason(check, backup, root));
  const listed = await restic(backup, root, ["snapshots", "--json", "--tag", backup.tag, "--latest", "1"]);
  if (listed.code !== 0) throw new Error("список копий не получен: " + reason(listed, backup, root));
  let snapshots = [];
  try { snapshots = JSON.parse(listed.stdout); } catch {}
  const latest = Array.isArray(snapshots) ? snapshots.sort((a, b) => String(b.time).localeCompare(String(a.time)))[0] : null;
  if (!latest) throw new Error("в хранилище нет ни одной копии");
  // snapshotTime, not time: the journal line has its own time (log.mjs), a field must not replace it.
  const report = {ok: true, snapshot: latest.short_id ?? latest.id, snapshotTime: latest.time, checked: backup.checkSubset};
  if (restoreTest) {
    const target = mkdtempSync(join(tmpdir(), "skeeks-ai-restore-test-"));
    try {
      const restore = await restic(backup, root, ["restore", latest.id, "--target", target, "--include", join(root, "projects", "*", "repo.git"),
        "--include", join(root, "services", "*", "projects", "*", "repo.git")]);
      if (restore.code !== 0) throw new Error("восстановление из копии не удалось: " + reason(restore, backup, root));
      const restored = join(target, ...root.replace(/^[A-Za-z]:/, m => m[0]).split(/[\\/]/).filter(Boolean));
      const results = [];
      // Every service's projects: the main one's as before, another one's named «<service>/<project>».
      for (const {id, root: base} of serviceRoots(restored).map(r => ({...r, root: join(r.root, "projects")}))) {
        const projects = existsSync(base) ? await fs.readdir(base) : [];
        for (const name of projects) {
          const repo = join(base, name, "repo.git");
          if (!existsSync(join(repo, "HEAD"))) continue;
          const fsck = await new Promise(resolve => {
            const child = spawn(git, ["-c", "safe.directory=*", "--git-dir=" + repo, "fsck", "--no-progress", "--no-dangling"], {windowsHide: true, stdio: "ignore",
              env: {...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(target, ".gitconfig-empty")}});
            child.on("error", () => resolve(-1));
            child.on("close", resolve);
          });
          results.push({project: id ? id + "/" + name : Number(name) || name, fsck: fsck === 0});
        }
      }
      report.restored = results;
      report.ok = results.length > 0 && results.every(r => r.fsck);
      if (!results.length) report.note = "в копии нет ни одного repo.git проекта";
    } finally {
      rmSync(target, {recursive: true, force: true});
    }
  }
  log?.[report.ok ? "info" : "error"]("backup.checked", report);
  return report;
}

/** For `check`: is restic there, and how big the folders would be (no access to the repository). */
export async function backupProbe(backup, root) {
  const version = await restic(backup, root, ["version"]).catch(error => ({code: -1, stderr: error.message}));
  return {restic: version.code === 0 ? version.stdout.trim().split("\n")[0] : null, problem: version.code === 0 ? null : (version.stderr || "").trim().slice(0, 200),
    passwordFile: existsSync(backup.passwordFile) && statSync(backup.passwordFile).isFile(), paths: selection(root).paths.length};
}
