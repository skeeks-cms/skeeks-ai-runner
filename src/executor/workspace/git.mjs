import {spawn} from "node:child_process";
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";

/**
 * Git for the workspaces: every call runs with a fixed, executor-owned configuration.
 *
 * - System and user configuration are not read (GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL → an empty file):
 *   autocrlf, hooks, signing or aliases of the machine's user never change the files or run anything.
 * - Hooks point to an empty folder, fsmonitor is off, gc runs never by itself.
 * - The git dir and the work tree are always given explicitly (--git-dir, --work-tree): a `.git`
 *   file or folder that an agent creates inside its draft is never used.
 * - Output is parsed with -z where paths are involved; LC_ALL=C.
 */
export class GitError extends Error {
  constructor(args, code, stderr) {
    super("git " + args.filter(a => !a.startsWith("-c")).slice(0, 3).join(" ") + " завершился с кодом " + code + ": " + String(stderr).trim().slice(0, 400));
    this.code = code;
    this.stderr = stderr;
  }
}

const DROP = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CEILING_DIRECTORIES|COMMON_DIR|CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|EXEC_PATH|SSH|SSH_COMMAND|ASKPASS|EDITOR|PAGER|EXTERNAL_DIFF|TRACE.*)$/;

export function createGit({bin = "git", home}) {
  const hooks = join(home, "hooks-empty");
  const globalConfig = join(home, "gitconfig-empty");
  mkdirSync(hooks, {recursive: true});
  writeFileSync(globalConfig, "");
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!DROP.test(key)) env[key] = value;
  Object.assign(env, {GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: globalConfig, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", LANG: "C"});
  const fixed = ["core.hooksPath=" + hooks, "core.fsmonitor=false", "core.autocrlf=false", "core.safecrlf=false", "core.quotepath=false",
    "core.longpaths=true", "commit.gpgsign=false", "tag.gpgsign=false", "gc.auto=0", "maintenance.auto=false", "init.defaultBranch=main",
    "advice.detachedHead=false", "safe.directory=*", "protocol.file.allow=always", "merge.renames=false", "diff.renames=false",
    "user.name=SkeekS AI", "user.email=executor@skeeks-ai.invalid"].flatMap(c => ["-c", c]);

  /**
   * Runs git. `repo` = {gitDir, workTree?, bare?}; `input` goes to stdin; `ok` lists exit codes that are not errors.
   * Returns {code, stdout (Buffer), text (stdout as UTF-8)}.
   */
  function git(repo, args, {input, ok = [0], indexFile, extraEnv, author} = {}) {
    const full = [...fixed];
    if (repo) {
      if (repo.workTree) full.push("-c", "core.bare=false");
      full.push("--git-dir=" + repo.gitDir);
      if (repo.workTree) full.push("--work-tree=" + repo.workTree);
    }
    full.push(...args);
    const childEnv = {...env, ...(extraEnv ?? {})};
    if (indexFile) childEnv.GIT_INDEX_FILE = indexFile;
    if (author) Object.assign(childEnv, {GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email});
    return new Promise((resolve, reject) => {
      const child = spawn(bin, full, {env: childEnv, cwd: repo?.workTree ?? home, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]});
      const out = [], err = [];
      child.stdout.on("data", d => out.push(d));
      child.stderr.on("data", d => err.push(d));
      child.on("error", reject);
      child.on("close", code => {
        const stdout = Buffer.concat(out), stderr = Buffer.concat(err).toString("utf8");
        if (!ok.includes(code)) return reject(new GitError(args, code, stderr));
        resolve({code, stdout, text: stdout.toString("utf8"), stderr});
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input ?? undefined);
    });
  }

  /** A streaming git (archive): returns the child process; the caller pipes stdout. */
  function stream(repo, args) {
    const full = [...fixed, "--git-dir=" + repo.gitDir, ...args];
    return spawn(bin, full, {env, cwd: home, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]});
  }

  return {git, stream, bin};
}

/** Splits NUL-separated output, dropping the empty tail. */
export const zsplit = buffer => buffer.toString("utf8").split("\0").filter(Boolean);
