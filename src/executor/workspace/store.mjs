import {promises as fs, existsSync} from "node:fs";
import {join, resolve} from "node:path";
import {randomBytes} from "node:crypto";
import {createGit, zsplit} from "./git.mjs";
import {WorkspaceError, cleanPath, resolveInside, openFile, blobSha, kindOf, findLinks} from "./paths.mjs";
import {Blobs} from "./blobs.mjs";
import {Storage, normalizeStorage} from "./storage.mjs";
import {Spaces} from "./spaces.mjs";
import {Lifecycle} from "./lifecycle.mjs";
import {Moves} from "./move.mjs";

/**
 * Working folders of projects and chats (технический проект ai-workspaces.md, раздел 2).
 *
 *   <root>/projects/<project>/repo.git            central repository of the project (bare); main = the project
 *   <root>/projects/<project>/current/            work tree of main (only the executor writes here)
 *   <root>/projects/<project>/chats/<chat>/work/  draft of the chat: a clone of repo.git, branch chat/<chat>
 *   <root>/projects/<project>/chats/<chat>/git/   git dir of the draft, outside the folder the engine works in
 *   <root>/projects/<project>/chats/<chat>/engine/ service folder of the chat's engine (sessions, settings)
 *   <root>/projects/<project>/chats/<chat>/engine-site/ the same for runs without the CRM («Подтверждать за меня»)
 *   <root>/projects/<project>/tmp/                uploads before they are moved in place
 *   <root>/chats/<chat>.json                      which project the chat belongs to
 *   <root>/store/<project>/…                      attachments and screenshots by content (blobs.mjs)
 *   <root>/archive/<project>/<chat>/              drafts not used for a long time, packed (storage.mjs)
 *   <root>/trash/                                 deleted chats and projects until their term (lifecycle.mjs)
 *   <root>/moves/<chat>/                          a chat on its way to another project (move.mjs)
 *
 * Attachments of the chat's messages are put into the draft as `.attachments/<id>-<name>` before a run; that
 * folder is never committed, listed, archived or transferred.
 *
 * Only this executor process works under the root. Operations of one project that change repo.git run one
 * after another (lock "p<project>"), operations of one chat's draft too (lock "c<chat>"); a run holds its
 * chat's gate for its whole duration, so a transfer or an upload into a busy draft is refused (409) and a
 * second run of the same chat waits. Anything a crash left behind (lock files, a half-done merge, a
 * half-created clone) is repaired when the folder is taken next time.
 */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const MB = 1024 * 1024;
export const DEFAULT_GITIGNORE = ["node_modules/", "dist/", ".cache/", "*.log", ".attachments/"];
/** The folder of the chat's attachments inside a draft: excluded from commits even without .gitignore. */
export const ATTACHMENTS = ".attachments";
/**
 * The draft's Python environment (python3 -m venv .venv): an engine installs packages only there (PIP_REQUIRE_VIRTUALENV,
 * src/folder/index.mjs homeEnv). It is rebuilt from the packages' names, so it is excluded like the attachments: no commit,
 * no listing, no transfer, no backup (backup.mjs); an archived draft drops it and tells the next run.
 */
export const PYTHON_ENV = ".venv";
const DRAFT_EXCLUDES = ["/" + ATTACHMENTS + "/", "/" + PYTHON_ENV + "/"];
const RESOLUTIONS = {transfer: ["mine", "project"], refresh: ["mine", "project", "agent"]};
/** An attachment name for the draft: no path separators nor characters Windows cannot store. */
const fileName = name => String(name ?? "").replace(/[<>:"|?*\\/\u0000-\u001f\u007f]/g, "_").replace(/[. ]+$/, "").slice(0, 120) || "file";

/** Settings section `workspaces`; null when absent or disabled (runs then work without a folder). */
export function normalizeWorkspaces(raw, expand, problems) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) { problems.push("workspaces — объект с настройками рабочих папок"); return null; }
  if (raw.enabled === false) return null;
  const root = typeof raw.root === "string" && raw.root.trim() ? resolve(expand(raw.root.trim())) : "";
  if (!root) problems.push("workspaces.root — папка, где исполнитель хранит рабочие папки проектов и чатов");
  const size = (value, fallback, label) => {
    if (value === undefined) return fallback;
    if (!Number.isInteger(value) || value < 1) { problems.push(label + " — размер в мегабайтах, целое число больше 0"); return fallback; }
    return value * MB;
  };
  const gitignore = raw.gitignore === undefined ? DEFAULT_GITIGNORE
    : Array.isArray(raw.gitignore) && raw.gitignore.every(l => typeof l === "string" && !/[\r\n]/.test(l)) ? raw.gitignore
    : (problems.push("workspaces.gitignore — список строк .gitignore нового проекта"), DEFAULT_GITIGNORE);
  return {root, git: typeof raw.git === "string" && raw.git ? raw.git : "git",
    maxFileBytes: size(raw.maxFileMb, 50 * MB, "workspaces.maxFileMb"), maxArchiveBytes: size(raw.maxArchiveMb, 200 * MB, "workspaces.maxArchiveMb"),
    maxAttachmentBytes: size(raw.maxAttachmentMb, 25 * MB, "workspaces.maxAttachmentMb"), gitignore,
    // Quota, retention terms and the executor's own cleanup (storage.mjs, step З1в-6).
    storage: normalizeStorage(raw, problems)};
}

const id = (value, label) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new WorkspaceError(400, "Некорректный номер " + label + ".");
  return n;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const author = user => Number.isSafeInteger(user) && user > 0 ? {name: "user " + user, email: "user-" + user + "@skeeks-ai.invalid"} : null;
const literal = path => ":(literal)" + path;
/** First words of the employee's message for a commit subject: one line, up to 72 characters. */
export const words = text => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > 72 ? line.slice(0, 71).replace(/\s+\S*$/, "") + "…" : line || "без текста";
};
const message = (subject, {run, chat} = {}) =>
  subject + ((run || chat) ? "\n\n" + (run ? "Skeeks-AI-Run: " + run + "\n" : "") + (chat ? "Skeeks-AI-Chat: " + chat + "\n" : "") : "\n");

export class Workspaces {
  constructor(config, log) {
    this.config = config;
    this.root = config.root;
    this.log = log;
    this.locks = new Map();
    this.gates = new Map();
    this.storage = new Storage(this);
    // The place of a company: all projects of a client's service together.
    this.spaces = new Spaces(this);
    // Deleted chats, the project trash and its term, files moved in from the CRM database (step З1в-7).
    this.lifecycle = new Lifecycle(this);
    // Chats moved to another project.
    this.moves = new Moves(this);
    // The store counts towards the project's quota; a put and the store's cleanup share the lock "s<project>".
    this.blobs = new Blobs(this.root, config.maxAttachmentBytes ?? 25 * MB, {
      lock: (key, fn) => this.lock(key, fn),
      room: (project, bytes, options) => this.storage.room(project, bytes, "места для файла " + Math.max(1, Math.round(bytes / 1024)) + " КБ нет", options),
      failed: project => this.storage.cache.delete(project),
    });
  }

  async init() {
    await fs.mkdir(join(this.root, "projects"), {recursive: true, mode: 0o700});
    await fs.mkdir(join(this.root, "chats"), {recursive: true, mode: 0o700});
    await fs.mkdir(join(this.root, "store"), {recursive: true, mode: 0o700});
    await fs.mkdir(join(this.root, "archive"), {recursive: true, mode: 0o700});
    const home = join(this.root, ".executor");
    await fs.mkdir(home, {recursive: true, mode: 0o700});
    this.g = createGit({bin: this.config.git, home});
    const version = await this.g.git(null, ["--version"]).catch(error => { throw new WorkspaceError(503, "Git недоступен для рабочих папок: " + error.message); });
    this.gitVersion = version.text.trim();
    // A trash or a restore interrupted by a crash is finished before anything is served.
    await this.lifecycle.init();
    await this.moves.init();
    return this;
  }

  // ---------- layout, locks, gates ----------

  paths(project, chat) {
    const dir = join(this.root, "projects", String(project));
    const p = {project, dir, repo: join(dir, "repo.git"), current: join(dir, "current"), tmp: join(dir, "tmp")};
    p.bare = {gitDir: p.repo};
    p.main = {gitDir: p.repo, workTree: p.current};
    if (chat) {
      p.chat = chat;
      p.chatDir = join(dir, "chats", String(chat));
      p.draft = join(p.chatDir, "work");
      p.draftGit = join(p.chatDir, "git");
      p.engine = join(p.chatDir, "engine");
      p.engineSite = join(p.chatDir, "engine-site");
      p.d = {gitDir: p.draftGit, workTree: p.draft};
      p.marker = join(p.draftGit, "skeeks-ai-run.json");
    }
    return p;
  }

  async lock(key, fn) {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise(r => { release = r; });
    const chain = previous.then(() => mine);
    this.locks.set(key, chain);
    await previous;
    try { return await fn(); } finally { release(); if (this.locks.get(key) === chain) this.locks.delete(key); }
  }

  /** A run takes its chat's gate for its whole duration; a second run of the chat waits for it. */
  async enter(chat, owner, stopped) {
    for (;;) {
      const gate = this.gates.get(chat);
      if (!gate) break;
      if (stopped?.()) throw new WorkspaceError(409, "Поручение остановлено, пока ждало черновик чата.");
      await Promise.race([gate.done, sleep(250)]);
    }
    let resolve;
    const gate = {owner, done: new Promise(r => { resolve = r; })};
    gate.open = resolve;
    this.gates.set(chat, gate);
    return gate;
  }

  /** A file operation on a draft: refused while the chat runs anything. */
  enterNow(chat, owner) {
    if (this.gates.has(chat)) throw new WorkspaceError(409, "В этом чате сейчас выполняется поручение — дождитесь его окончания.");
    return this.enter(chat, owner);
  }

  leave(chat, gate) {
    if (this.gates.get(chat) === gate) { this.gates.delete(chat); gate.open(); }
  }

  busy(chat) { return this.gates.has(chat); }

  // ---------- git helpers ----------

  git(repo, args, options) { return this.g.git(repo, args, options); }

  async rev(repo, ref) {
    const r = await this.git(repo, ["rev-parse", "-q", "--verify", ref + "^{commit}"], {ok: [0, 1, 128]});
    return r.code === 0 ? r.text.trim() : null;
  }

  async mergeBase(repo, a, b) {
    const r = await this.git(repo, ["merge-base", a, b], {ok: [0, 1]});
    return r.code === 0 ? r.text.trim() : null;
  }

  /** Lock files left by an interrupted git (only this process uses the root, so any of them is stale here). */
  async clearLocks(gitDir) {
    for (const name of ["index.lock", "HEAD.lock", "packed-refs.lock", "config.lock", "shallow.lock", "ORIG_HEAD.lock", "FETCH_HEAD.lock"]) {
      await fs.rm(join(gitDir, name), {force: true});
    }
    const walk = async dir => {
      let entries;
      try { entries = await fs.readdir(dir, {withFileTypes: true}); } catch { return; }
      for (const e of entries) {
        const path = join(dir, e.name);
        if (e.isDirectory()) await walk(path);
        else if (e.name.endsWith(".lock")) await fs.rm(path, {force: true});
      }
    };
    await walk(join(gitDir, "refs"));
  }

  /** Links an agent left in a draft are never kept: they are removed before the executor writes the draft. */
  async removeLinks(workTree) {
    const links = await findLinks(workTree);
    for (const link of links) await fs.rm(join(workTree, link), {force: true}).catch(() => fs.rmdir(join(workTree, link)).catch(() => {}));
    return links;
  }

  /** git add -A of a work tree without its links (git on Windows walks into a junction). */
  async stage(repo, indexFile) {
    const links = await findLinks(repo.workTree);
    const specs = [".", ...links.map(l => ":(exclude,literal)" + l)];
    await this.git(repo, ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], {input: specs.join("\0"), indexFile});
    return links;
  }

  /** Commits everything changed in the work tree; returns the new commit or null when nothing changed. */
  async commitAll(repo, {subject, user, run, chat}) {
    const links = await this.stage(repo);
    const staged = await this.git(repo, ["diff", "--cached", "--quiet"], {ok: [0, 1]});
    if (staged.code === 0) return {commit: null, links};
    await this.git(repo, ["commit", "-q", "--no-verify", "-F", "-"], {input: message(subject, {run, chat}), author: author(user) ?? undefined});
    return {commit: await this.rev(repo, "HEAD"), links};
  }

  /** The tree of the work tree as it is now (uncommitted changes included), without touching the real index. */
  async workingTree(repo) {
    const index = join(repo.gitDir, "skeeks-ai-index-" + randomBytes(6).toString("hex"));
    try {
      await this.git(repo, ["read-tree", "HEAD"], {indexFile: index});
      await this.stage(repo, index);
      return (await this.git(repo, ["write-tree"], {indexFile: index})).text.trim();
    } finally {
      await fs.rm(index, {force: true});
    }
  }

  async names(repo, from, to) {
    return zsplit((await this.git(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-only", from ?? EMPTY_TREE, to])).stdout);
  }

  /**
   * Divergence: paths changed since `base` on both sides whose contents differ now. The same change made
   * on both sides (a file transferred selectively earlier) is not a divergence.
   */
  async overlap(repo, base, a, b, paths) {
    const theirs = new Set(await this.names(repo, base, b));
    const differ = new Set(await this.names(repo, a, b));
    return (paths ?? await this.names(repo, base, a)).filter(path => theirs.has(path) && differ.has(path));
  }

  /** Changes between two commits or trees: [{path, op: add|modify|delete, size, sha, kind}]. */
  async changes(repo, from, to) {
    const parts = zsplit((await this.git(repo, ["diff-tree", "-r", "-z", "--no-renames", from ?? EMPTY_TREE, to])).stdout);
    const items = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [, srcMode, dstMode, , sha, status] = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(parts[i]) ?? [];
      const path = parts[i + 1];
      const op = status === "A" ? "add" : status === "D" ? "delete" : "modify";
      const linkMode = (op === "delete" ? srcMode : dstMode) === "120000";
      items.push({path, op, sha: op === "delete" ? null : sha, size: 0, kind: linkMode ? "link" : kindOf(path)});
    }
    const wanted = items.filter(i => i.sha);
    if (wanted.length) {
      const sizes = (await this.git(repo, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], {input: wanted.map(i => i.sha).join("\n") + "\n"})).text.split("\n");
      const bySha = new Map(sizes.filter(Boolean).map(l => l.split(" ")).map(([s, n]) => [s, Number(n)]));
      for (const item of wanted) item.size = bySha.get(item.sha) ?? 0;
    }
    return items;
  }

  /** Entries of a tree: [{path, name, type: file|dir|link|module, size, sha, kind}]. */
  async tree(repo, treeish, {dir = "", recursive = false} = {}) {
    const spec = dir ? treeish + ":" + dir : treeish;
    const r = await this.git(repo, ["ls-tree", "-z", "-l", ...(recursive ? ["-r"] : []), spec], {ok: [0, 128]});
    if (r.code !== 0) return null;
    return zsplit(r.stdout).map(line => {
      const [, mode, type, sha, size, name] = /^(\d+) (\w+) ([0-9a-f]+)\s+(\S+)\t([\s\S]*)$/.exec(line);
      const path = dir ? dir + "/" + name : name;
      const kindType = mode === "120000" ? "link" : type === "tree" ? "dir" : type === "commit" ? "module" : "file";
      return {path, name: name.split("/").pop(), type: kindType, size: size === "-" ? 0 : Number(size), sha,
        ...(kindType === "file" ? {kind: kindOf(path)} : {})};
    });
  }

  /** The entry at `path` of a tree, or null. */
  async entry(repo, treeish, path) {
    const slash = path.lastIndexOf("/");
    const list = await this.tree(repo, treeish, {dir: slash < 0 ? "" : path.slice(0, slash)});
    return list?.find(e => e.path === path) ?? null;
  }

  async exists(repo, treeish, path) {
    return (await this.git(repo, ["cat-file", "-e", treeish + ":" + path], {ok: [0, 1, 128]})).code === 0;
  }

  /** Puts the version of `path` from `commit` into the work tree and index (or removes it, if absent there). */
  async take(repo, commit, path) {
    if (await this.exists(repo, commit, path)) await this.git(repo, ["checkout", commit, "--", literal(path)]);
    else await this.git(repo, ["rm", "-q", "-f", "--ignore-unmatch", "--", literal(path)]);
  }

  /** For divergence: who last changed each path in the project since the draft's base. */
  async describe(repo, base, main, paths) {
    const files = [];
    for (const path of paths) {
      const r = await this.git(repo, ["log", "-1", "-z", "--format=%H%x00%an%x00%at%x00%B", base + ".." + main, "--", literal(path)]);
      const [commit, name, at, body = ""] = r.text.split("\0");
      const user = /^user (\d+)$/.exec(name ?? "")?.[1];
      files.push({path, project: commit ? {commit, user: user ? Number(user) : null, at: Number(at) || null,
        chat: Number(/Skeeks-AI-Chat: (\d+)/.exec(body)?.[1]) || null, run: Number(/Skeeks-AI-Run: (\d+)/.exec(body)?.[1]) || null} : null});
    }
    return files;
  }

  // ---------- project and chat folders ----------

  async chatProject(chat) {
    return (await this.lifecycle.chatInfo(chat))?.project ?? null;
  }

  /** The chat's draft must exist under this project; otherwise 404 (a chat of another project is not shown). */
  async knownChat(project, chat) {
    await this.moves.settle(chat);
    const info = await this.lifecycle.chatInfo(chat);
    if (info?.project !== project) throw new WorkspaceError(404, "Черновика этого чата нет в проекте.");
    // The project the draft belonged to is in the trash (or was removed by its term): the files are gone.
    if (info.removed) throw this.lifecycle.removedError(info);
    // A draft packed into the archive (not used for a long time) comes back on its first use.
    await this.storage.restore(project, chat);
    const p = this.paths(project, chat);
    if (!existsSync(join(p.draftGit, "HEAD"))) throw new WorkspaceError(404, "Черновика этого чата нет в проекте.");
    return p;
  }

  /** Creates the project folder on first use; repairs current/ after an interrupted operation. Call under lock p. */
  async ensureProject(project) {
    const p = this.paths(project);
    if (!existsSync(join(p.repo, "HEAD")) || !(await this.rev(p.bare, "refs/heads/main"))) {
      await fs.rm(p.repo, {recursive: true, force: true});
      await fs.rm(p.current, {recursive: true, force: true});
      await fs.mkdir(p.current, {recursive: true, mode: 0o700});
      await fs.mkdir(p.tmp, {recursive: true, mode: 0o700});
      await this.git(null, ["init", "-q", "--bare", p.repo]);
      await fs.writeFile(join(p.current, ".gitignore"), this.config.gitignore.join("\n") + "\n");
      await this.git(p.main, ["add", "-A"]);
      await this.git(p.main, ["commit", "-q", "--no-verify", "-F", "-"], {input: message("Создана рабочая папка проекта")});
      this.log?.info("workspace.project.created", {project});
      return p;
    }
    await fs.mkdir(p.tmp, {recursive: true, mode: 0o700});
    await this.clearLocks(p.repo);
    await fs.mkdir(p.current, {recursive: true, mode: 0o700});
    await this.git(p.main, ["reset", "-q", "--hard", "refs/heads/main"]);
    await this.git(p.main, ["clean", "-q", "-fd"]);
    return p;
  }

  /** Creates the chat's draft (a clone of repo.git, branch chat/<chat>) on first use. Call under lock p. */
  async ensureChat(project, chat) {
    const info = await this.lifecycle.chatInfo(chat), owner = info?.project ?? null;
    if (owner && owner !== project) throw new WorkspaceError(409, "Чат относится к другому проекту.", {reason: "project"});
    if (info?.removed) throw this.lifecycle.removedError(info);
    const p = this.paths(project, chat);
    if (owner) await this.storage.restore(project, chat);
    if (!existsSync(join(p.draftGit, "HEAD")) || !(await this.rev(p.d, "HEAD"))) {
      await fs.rm(p.draft, {recursive: true, force: true});
      await fs.rm(p.draftGit, {recursive: true, force: true});
      await fs.mkdir(p.chatDir, {recursive: true, mode: 0o700});
      await this.cloneDraft(p, chat);
      this.log?.info("workspace.chat.created", {project, chat});
    }
    await fs.mkdir(p.engine, {recursive: true, mode: 0o700});
    await this.ensureExclude(p);
    if (!owner) await fs.writeFile(join(this.root, "chats", chat + ".json"), JSON.stringify({project}));
    return p;
  }

  /** A new draft of the chat from the project: the clone without hard links, its Git apart, on the branch chat/<chat>. */
  async cloneDraft(p, chat) {
    await this.git(null, ["clone", "-q", "--no-hardlinks", "--separate-git-dir=" + p.draftGit, p.repo, p.draft]);
    await fs.rm(join(p.draft, ".git"), {force: true});
    await this.git(p.d, ["switch", "-q", "-c", "chat/" + chat]);
    await this.ensureExclude(p);
  }

  /** The attachments folder and the Python environment are excluded by the draft's own git, whatever the project's .gitignore says. */
  async ensureExclude(p) {
    const exclude = join(p.draftGit, "info", "exclude");
    const rules = await fs.readFile(exclude, "utf8").catch(() => "");
    const missing = DRAFT_EXCLUDES.filter(rule => !rules.split(/\r?\n/).includes(rule));
    if (missing.length) {
      await fs.mkdir(join(p.draftGit, "info"), {recursive: true, mode: 0o700});
      await fs.writeFile(exclude, rules + (rules && !rules.endsWith("\n") ? "\n" : "") + missing.map(rule => rule + "\n").join(""));
    }
  }

  /** After a crash: stale lock files and a half-done merge of the draft. Call under lock c. */
  async recoverDraft(p) {
    await this.clearLocks(p.draftGit);
    if (existsSync(join(p.draftGit, "MERGE_HEAD"))) {
      await this.git(p.d, ["merge", "--abort"], {ok: [0, 128]});
      if (existsSync(join(p.draftGit, "MERGE_HEAD"))) await this.git(p.d, ["reset", "-q", "--merge"], {ok: [0, 128]});
    }
  }

  async fetchMain(p) {
    await this.git(p.d, ["fetch", "-q", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
    return this.rev(p.d, "refs/remotes/origin/main");
  }

  /** What the draft looks like against the project: head, base, main, files differing from main, divergence. */
  async summary(p) {
    const main = await this.fetchMain(p);
    const head = await this.rev(p.d, "HEAD");
    const base = await this.mergeBase(p.d, head, main);
    const mine = await this.names(p.d, base, head);
    const theirs = await this.names(p.d, base, main);
    const diverged = await this.overlap(p.d, base, head, main, mine);
    const differing = head === main ? 0 : (await this.names(p.d, main, head)).length;
    return {head, base, main, changed: differing, ahead: mine.length, behind: theirs.length, diverged, state: diverged.length ? "diverged" : "active"};
  }

  // ---------- runs ----------

  /**
   * Prepares the chat's draft for a run and returns {descriptor, refreshed, finish(), release()}.
   * - First run of a chat: the draft is cloned from the project.
   * - Changes an interrupted earlier run left uncommitted are committed first, marked «прервано».
   * - A draft with nothing of its own is brought up to the project (fast-forward) before the run.
   * - The same run delivered again (after a restart) continues on the draft as it is.
   * `siteOnly` — a run without the CRM (contract 3): it gets an engine folder of its own, the ordinary one is not even named.
   */
  async prepare({project, chat, run, user, stopped, siteOnly = false}) {
    project = id(project, "проекта"); chat = id(chat, "чата"); run = id(run, "запуска");
    const gate = await this.enter(chat, "run:" + run, stopped);
    try {
      await this.moves.settle(chat);
      const p = await this.lock("p" + project, async () => { await this.ensureProject(project); return this.ensureChat(project, chat); });
      // The project must have room; the draft gets its limit for this run (the launch environment watches it).
      const engineDir = siteOnly ? p.engineSite : p.engine;
      await fs.mkdir(engineDir, {recursive: true, mode: 0o700});
      const room = await this.storage.runRoom(project, chat, engineDir);
      await this.storage.stamp(p);
      let refreshed = false, interrupted = null, restored = null, images = 0;
      await this.lock("c" + chat, async () => {
        await this.recoverDraft(p);
        // Back from the archive: what Git did not keep (node_modules, dist…) is told to the run once.
        restored = await this.storage.takeRestoredNote(p);
        let marker = null;
        try { marker = JSON.parse(await fs.readFile(p.marker, "utf8")); } catch {}
        if (marker && marker.run !== run) {
          const done = await this.commitAll(p.d, {subject: "Поручение №" + marker.run + " прервано", user: marker.user, run: marker.run, chat});
          interrupted = done.commit ? {run: marker.run, commit: done.commit} : null;
        }
        if (!marker || marker.run !== run) {
          const main = await this.fetchMain(p);
          const head = await this.rev(p.d, "HEAD");
          const clean = (await this.workingTree(p.d)) === (await this.git(p.d, ["rev-parse", "HEAD^{tree}"])).text.trim();
          if (clean && head !== main && (await this.git(p.d, ["merge-base", "--is-ancestor", head, main], {ok: [0, 1]})).code === 0) {
            await this.removeLinks(p.draft);
            await this.git(p.d, ["merge", "-q", "--ff-only", "refs/remotes/origin/main"]);
            refreshed = true;
          }
        }
        // Pictures the run made before a crash or a restart (the same run delivered again) stay counted (imageMade).
        if (marker && marker.run === run) images = Math.max(0, Number(marker.images) | 0);
        await fs.writeFile(p.marker, JSON.stringify({run, user: user ?? null, at: Date.now(), ...(images ? {images} : {})}));
      });
      this.log?.info("workspace.prepared", {project, chat, run, refreshed: refreshed || undefined, interrupted: interrupted?.run});
      let closed = false;
      const close = () => { if (!closed) { closed = true; this.leave(chat, gate); } };
      return {
        descriptor: {project, chat, mode: "project", draftDir: p.draft, projectDir: p.current, engineDir, gitDir: p.draftGit, tmpDir: p.tmp,
          limits: room.limits, quota: room.quota,
          // Asked while the engine works: null, or why it must stop — the place of the company is over (Spaces.overrun).
          overrun: () => this.spaces.overrun(project, chat, room.chatBytes)},
        refreshed, interrupted, restored,
        /** Pictures of the shared generator this run already made in an earlier delivery (README, «Картинки», the count). */
        images,
        /**
         * One more picture of the run, kept in the run's marker (the draft's git folder: the executor's, read-only for the
         * engine), so a crash or a restart neither loses it nor counts it twice. Returns the run's count, null without a marker.
         */
        imageMade: async () => closed ? null : this.lock("c" + chat, async () => {
          let marker;
          try { marker = JSON.parse(await fs.readFile(p.marker, "utf8")); } catch { return null; }
          if (marker?.run !== run) return null;
          marker.images = Math.max(0, Number(marker.images) | 0) + 1;
          await fs.writeFile(p.marker, JSON.stringify(marker));
          return marker.images;
        }),
        /** Commits the run's changes («Поручение №N — …», «прервано» for a stopped run); returns the summary for the service. */
        finish: async ({message: text, stopped: halted = false} = {}) => {
          if (closed) return null;
          try {
            return await this.lock("c" + chat, async () => {
              const done = await this.commitAll(p.d, {subject: "Поручение №" + run + (halted ? " прервано" : "") + " — " + words(text), user, run, chat});
              await fs.rm(p.marker, {force: true});
              await this.storage.stamp(p);
              this.storage.cache.delete(project);
              const summary = await this.summary(p);
              const changes = done.commit ? await this.changes(p.d, done.commit + "^", done.commit) : [];
              this.log?.info("workspace.committed", {project, chat, run, commit: done.commit ?? undefined, files: changes.length, links: done.links.length || undefined});
              return {scope: "draft", project, chat, run, commit: done.commit, ...summary, changes, links: done.links.length};
            });
          } finally { close(); }
        },
        /** The run stops without finishing here (graceful restart, a newer delivery): nothing is committed. */
        release: close,
        /**
         * Puts the chat's attachments into the draft as `.attachments/<id>-<name>` (read-only files, never
         * committed): [{id, name, content: Buffer}] → their relative paths. A file already there is kept.
         */
        attach: async items => this.lock("c" + chat, async () => {
          const dir = join(p.draft, ATTACHMENTS);
          const st = await fs.lstat(dir).catch(() => null);
          // A link or a file an agent put in place of the folder is never followed.
          if (st && (st.isSymbolicLink() || !st.isDirectory())) await fs.rm(dir, {force: true}).catch(() => fs.rmdir(dir));
          await fs.mkdir(dir, {recursive: true, mode: 0o700});
          const placed = [];
          for (const item of items) {
            const name = id(item.id, "вложения") + "-" + fileName(item.name);
            const target = join(dir, name);
            const was = await fs.lstat(target).catch(() => null);
            if (!was || !was.isFile() || was.size !== item.content.length) {
              if (was) await fs.rm(target, {force: true, recursive: true});
              await fs.writeFile(target, item.content, {flag: "wx", mode: 0o444});
            }
            placed.push({id: item.id, name: item.name, path: ATTACHMENTS + "/" + name});
          }
          return placed;
        }),
      };
    } catch (error) {
      this.leave(chat, gate);
      throw error;
    }
  }

  // ---------- operations for the service (file operations API) ----------

  async ensure(project) {
    project = id(project, "проекта");
    return this.lock("p" + project, async () => {
      const p = await this.ensureProject(project);
      return {project, main: await this.rev(p.bare, "refs/heads/main")};
    });
  }

  /** A resolution for every file and per file: {resolution?, resolutions?: {path: …}} → path => choice|undefined. */
  choices(kind, resolution, resolutions) {
    const allowed = RESOLUTIONS[kind];
    if (resolution !== undefined && resolution !== null && !allowed.includes(resolution)) throw new WorkspaceError(400, "Неизвестный способ разрешения расхождения.");
    const map = new Map();
    if (resolutions !== undefined && resolutions !== null) {
      if (typeof resolutions !== "object" || Array.isArray(resolutions) || Object.keys(resolutions).length > 500) throw new WorkspaceError(400, "Решения по файлам — объект «путь: способ».");
      for (const [path, value] of Object.entries(resolutions)) {
        if (!allowed.includes(value)) throw new WorkspaceError(400, "Неизвестный способ разрешения расхождения для «" + path.slice(0, 80) + "».");
        map.set(cleanPath(path), value);
      }
    }
    return path => map.get(path) ?? resolution ?? undefined;
  }

  /**
   * Draft → project. Fast-forward when the project did not move; a merge when other files changed;
   * «diverged» with the list of files when the same file changed on both sides with different contents —
   * unless a resolution says what to keep for each of them: "mine" (the draft's version) or "project"
   * (the project's version), for all (`resolution`) or per file (`resolutions`).
   * `files` — only these changed files of the draft go to the project (a commit on top of main); the
   * rest stay in the draft. The answer carries the draft's state after the transfer (`draft`).
   */
  async transfer(project, chat, {user, resolution, resolutions, files} = {}) {
    project = id(project, "проекта"); chat = id(chat, "чата");
    const choice = this.choices("transfer", resolution, resolutions);
    if (files !== undefined && files !== null) {
      if (!Array.isArray(files) || !files.length || files.length > 500) throw new WorkspaceError(400, "Список файлов для переноса — от 1 до 500 путей.");
      files = [...new Set(files.map(f => cleanPath(f)))];
    } else files = null;
    await this.knownChat(project, chat);
    const gate = await this.enterNow(chat, "transfer");
    try {
      return await this.lock("p" + project, async () => {
        const p = await this.ensureProject(project);
        Object.assign(p, this.paths(project, chat));
        await this.lock("c" + chat, async () => {
          await this.recoverDraft(p);
          await this.commitAll(p.d, {subject: "Изменения вне поручения", user, chat});
          await this.git(p.d, ["push", "-q", "-f", "origin", "HEAD:refs/heads/chat/" + chat]);
        });
        const main = await this.rev(p.bare, "refs/heads/main");
        const head = await this.rev(p.bare, "refs/heads/chat/" + chat);
        const base = await this.mergeBase(p.bare, main, head);
        const draftState = () => this.lock("c" + chat, () => this.summary(p));
        if (head === base) return {state: "nothing", main, draft: await draftState()};
        const all = await this.changes(p.bare, base, head);
        // What the draft changed but the project already has the same way is not transferred again.
        const differ = new Set(await this.names(p.bare, main, head));
        const mine = all.filter(c => differ.has(c.path));
        if (files) {
          const known = new Set(all.map(c => c.path));
          const unknown = files.filter(f => !known.has(f));
          if (unknown.length) throw new WorkspaceError(400, "Эти файлы не менялись в черновике: " + unknown.slice(0, 5).join(", "), {files: unknown});
        }
        const selected = files ? mine.filter(c => files.includes(c.path)) : mine;
        if (!selected.length) return {state: "nothing", main, draft: await draftState()};
        const tooBig = selected.filter(c => c.size > this.config.maxFileBytes).map(c => c.path);
        if (tooBig.length) throw new WorkspaceError(413, "Файл слишком большой для проекта, скачайте его или уменьшите: " + tooBig.slice(0, 5).join(", "), {files: tooBig});
        const overlap = await this.overlap(p.bare, base, head, main, selected.map(c => c.path));
        const unresolved = overlap.filter(path => !choice(path));
        if (unresolved.length) {
          return {state: "diverged", main, head, base, files: await this.describe(p.bare, base, main, overlap), unresolved};
        }
        // The files stand twice from here on, in the project and in the draft: that is the company's place too.
        const space = this.spaces.of(project);
        if (space) await this.lock("space" + space.id, async () => this.spaces.room(space, selected.reduce((sum, c) => sum + (c.op === "delete" ? 0 : c.size), 0)));
        // A part of the draft: those files only, on top of the project; the draft keeps the rest (and its base).
        const partial = selected.length < mine.length;
        let fastForward = false;
        if (partial) {
          for (const c of selected) {
            if (overlap.includes(c.path) && choice(c.path) === "project") continue;
            await this.take(p.main, head, c.path);
          }
          const staged = await this.git(p.main, ["diff", "--cached", "--quiet"], {ok: [0, 1]});
          if (staged.code === 0) return {state: "nothing", main, draft: await draftState()};
          await this.git(p.main, ["commit", "-q", "--no-verify", "-F", "-"], {input: message("Перенос из чата №" + chat + " (выбранные файлы)", {chat}), author: author(user) ?? undefined});
        } else if (main === base) {
          await this.git(p.bare, ["update-ref", "refs/heads/main", head, main]);
          fastForward = true;
        } else {
          await this.git(p.main, ["merge", "-q", "--no-ff", "--no-commit", "-s", "ort", "-X", "no-renames", "refs/heads/chat/" + chat], {ok: [0, 1]});
          for (const path of overlap) await this.take(p.main, choice(path) === "mine" ? head : main, path);
          await this.git(p.main, ["add", "-A"]);
          const unmerged = zsplit((await this.git(p.main, ["diff", "--name-only", "-z", "--diff-filter=U"])).stdout);
          if (unmerged.length) {
            await this.git(p.main, ["merge", "--abort"], {ok: [0, 128]});
            throw new WorkspaceError(409, "Не удалось совместить файлы: " + unmerged.slice(0, 5).join(", "));
          }
          await this.git(p.main, ["commit", "-q", "--no-verify", "-F", "-"], {input: message("Перенос из чата №" + chat, {chat}), author: author(user) ?? undefined});
        }
        await this.git(p.main, ["reset", "-q", "--hard", "refs/heads/main"]);
        const after = await this.rev(p.bare, "refs/heads/main");
        // The whole draft is in main now: the draft continues from the project.
        if (!partial) {
          await this.lock("c" + chat, async () => {
            await this.fetchMain(p);
            await this.removeLinks(p.draft);
            await this.git(p.d, ["merge", "-q", "--ff-only", "refs/remotes/origin/main"]);
          });
        }
        const changes = await this.changes(p.bare, main, after);
        this.storage.cache.delete(project);
        await this.storage.stamp(p);
        this.log?.info("workspace.transferred", {project, chat, files: changes.length, fastForward, partial: partial || undefined, resolved: overlap.length || undefined});
        return {state: "transferred", fastForward, partial, previous: main, main: after, changes, draft: await draftState(),
          ...(overlap.length ? {resolved: Object.fromEntries(overlap.map(path => [path, choice(path)]))} : {})};
      });
    } finally {
      this.leave(chat, gate);
    }
  }

  /**
   * Project → draft. Fast-forward when the draft has nothing of its own; a merge otherwise; «diverged»
   * when the same file changed on both sides, unless `resolution`: "mine" (keep the draft's version),
   * "project" (take the project's version) or "agent" (keep both with conflict marks for the agent to settle).
   */
  async refresh(project, chat, {user, resolution, resolutions} = {}) {
    project = id(project, "проекта"); chat = id(chat, "чата");
    const choice = this.choices("refresh", resolution, resolutions);
    const p = await this.knownChat(project, chat);
    const gate = await this.enterNow(chat, "refresh");
    try {
      return await this.lock("c" + chat, async () => {
        await this.recoverDraft(p);
        await this.commitAll(p.d, {subject: "Изменения вне поручения", user, chat});
        const main = await this.fetchMain(p);
        const head = await this.rev(p.d, "HEAD");
        const base = await this.mergeBase(p.d, head, main);
        if (main === base) return {state: "current", head, main, draft: await this.summary(p)};
        if (head === base) {
          await this.removeLinks(p.draft);
          await this.git(p.d, ["merge", "-q", "--ff-only", "refs/remotes/origin/main"]);
          return {state: "updated", fastForward: true, head: main, main, changes: await this.changes(p.d, head, main), draft: await this.summary(p)};
        }
        const overlap = await this.overlap(p.d, base, head, main);
        const unresolved = overlap.filter(path => !choice(path));
        if (unresolved.length) return {state: "diverged", head, main, base, files: await this.describe(p.d, base, main, overlap), unresolved};
        await this.removeLinks(p.draft);
        await this.git(p.d, ["merge", "-q", "--no-ff", "--no-commit", "-s", "ort", "-X", "no-renames", "refs/remotes/origin/main"], {ok: [0, 1]});
        for (const path of overlap) if (choice(path) !== "agent") await this.take(p.d, choice(path) === "mine" ? head : main, path);
        await this.git(p.d, ["add", "-A"]);
        const agent = overlap.some(path => choice(path) === "agent");
        const subject = "Обновление из проекта" + (agent ? " — совместить поручено агенту" : "");
        await this.git(p.d, ["commit", "-q", "--no-verify", "-F", "-"], {input: message(subject, {chat}), author: author(user) ?? undefined});
        const after = await this.rev(p.d, "HEAD");
        this.storage.cache.delete(project);
        await this.storage.stamp(p);
        this.log?.info("workspace.refreshed", {project, chat, conflicts: overlap.length || undefined, agent: agent || undefined});
        return {state: "merged", head: after, main, changes: await this.changes(p.d, head, after), draft: await this.summary(p),
          ...(overlap.length ? {resolved: Object.fromEntries(overlap.map(path => [path, choice(path)]))} : {})};
      });
    } finally {
      this.leave(chat, gate);
    }
  }

  /** What the draft changed against its base (uncommitted included), what changed in the project meanwhile, overlaps. */
  async diff(project, chat, {path} = {}) {
    project = id(project, "проекта"); chat = id(chat, "чата");
    const p = await this.knownChat(project, chat);
    if (path !== undefined) path = cleanPath(path);
    return this.lock("c" + chat, async () => {
      await this.recoverDraft(p);
      const main = await this.fetchMain(p);
      const head = await this.rev(p.d, "HEAD");
      const tree = await this.workingTree(p.d);
      const base = await this.mergeBase(p.d, head, main);
      const files = await this.changes(p.d, base, tree);
      const projectChanged = await this.names(p.d, base, main);
      // Files whose draft version equals the project's (already transferred) are not changes to offer.
      const differ = new Set(await this.names(p.d, main, tree));
      for (const f of files) f.same = !differ.has(f.path) || undefined;
      const result = {head, base, main, uncommitted: tree !== (await this.git(p.d, ["rev-parse", "HEAD^{tree}"])).text.trim(),
        files, projectChanged, diverged: await this.overlap(p.d, base, tree, main, files.map(f => f.path))};
      if (path) {
        const item = files.find(f => f.path === path);
        if (!item) throw new WorkspaceError(404, "Файл не менялся в черновике.");
        if (item.kind !== "text" || item.size > MB) return {...result, patch: null};
        // What the transfer would change in the project: the project's version against the draft's.
        result.patch = (await this.git(p.d, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", main, tree, "--", literal(path)])).text;
      }
      return result;
    });
  }

  /** Full list of files: the project (main) or the chat's draft as it is now. */
  async index(project, chat) {
    project = id(project, "проекта");
    if (chat) {
      chat = id(chat, "чата");
      const p = await this.knownChat(project, chat);
      return this.lock("c" + chat, async () => {
        const tree = await this.workingTree(p.d);
        return {scope: "draft", project, chat, head: await this.rev(p.d, "HEAD"), files: (await this.tree(p.d, tree, {recursive: true})).filter(e => e.type === "file")};
      });
    }
    return this.lock("p" + project, async () => {
      const p = await this.ensureProject(project);
      const main = await this.rev(p.bare, "refs/heads/main");
      return {scope: "project", project, main, files: (await this.tree(p.bare, main, {recursive: true})).filter(e => e.type === "file")};
    });
  }

  /**
   * Reads a file or lists a folder: from the project (main, by git objects — no link on disk is ever
   * followed) or from the chat's draft (the disk as it is now, links refused).
   * Returns {type: "dir", entries} or {type: "file", path, size, sha, kind, content: Buffer}.
   */
  async read(project, chat, rawPath) {
    project = id(project, "проекта");
    const path = cleanPath(rawPath ?? "", {allowRoot: true});
    if (chat) {
      chat = id(chat, "чата");
      const p = await this.knownChat(project, chat);
      const {abs, stat} = await resolveInside(p.draft, path, {mustExist: true});
      if (stat.isDirectory()) {
        const entries = [];
        for (const e of await fs.readdir(abs, {withFileTypes: true})) {
          if (e.name === ".git" || (!path && (e.name === ATTACHMENTS || e.name === PYTHON_ENV))) continue;
          const s = await fs.lstat(join(abs, e.name));
          const child = path ? path + "/" + e.name : e.name;
          entries.push({path: child, name: e.name, type: s.isSymbolicLink() ? "link" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other",
            size: s.isFile() ? s.size : 0, ...(s.isFile() ? {kind: kindOf(child)} : {})});
        }
        return {type: "dir", scope: "draft", path, entries};
      }
      if (!stat.isFile()) throw new WorkspaceError(400, "Это не файл.");
      if (stat.size > this.config.maxFileBytes) throw new WorkspaceError(413, "Файл больше предела для чтения.");
      const {handle} = await openFile(abs);
      try {
        const content = await handle.readFile();
        return {type: "file", scope: "draft", path, size: content.length, sha: blobSha(content), kind: kindOf(path, content.subarray(0, 512)), content};
      } finally { await handle.close(); }
    }
    return this.lock("p" + project, async () => {
      const p = await this.ensureProject(project);
      if (path === "") return {type: "dir", scope: "project", path, entries: await this.tree(p.bare, "refs/heads/main")};
      const item = await this.entry(p.bare, "refs/heads/main", path);
      if (!item) throw new WorkspaceError(404, "Файл не найден.");
      if (item.type === "link") throw new WorkspaceError(403, "Это ссылка — такие пути не открываются.");
      if (item.type === "dir") return {type: "dir", scope: "project", path, entries: await this.tree(p.bare, "refs/heads/main", {dir: path})};
      if (item.type !== "file") throw new WorkspaceError(400, "Это не файл.");
      if (item.size > this.config.maxFileBytes) throw new WorkspaceError(413, "Файл больше предела для чтения.");
      const content = (await this.git(p.bare, ["cat-file", "blob", item.sha])).stdout;
      return {type: "file", scope: "project", path, size: content.length, sha: item.sha, kind: kindOf(path, content.subarray(0, 512)), content};
    });
  }

  /**
   * Writes a file (an upload by an employee) into the project — committed to main as «Загружено: …» —
   * or into the chat's draft (not while the chat runs). `expect`: the sha the caller saw (replace only
   * that version), "" (the file must not exist yet) or undefined (no check).
   */
  async write(project, chat, rawPath, content, {user, expect} = {}) {
    project = id(project, "проекта");
    const path = cleanPath(rawPath);
    if (!Buffer.isBuffer(content)) throw new WorkspaceError(400, "Нет содержимого файла.");
    if (content.length > this.config.maxFileBytes) throw new WorkspaceError(413, "Файл слишком большой для проекта.");
    // A file of the project or of a draft takes room in the project's quota (twice in the project: history and current/).
    await this.storage.room(project, content.length * (chat ? 1 : 2), "места для файла " + Math.max(1, Math.round(content.length / 1024)) + " КБ нет", {history: chat ? 0 : content.length});
    return this.taken(project, () => this.change(project, chat, user, async (repo, workTree, tmp, treeish) => {
      const current = await this.entry(repo, treeish, path);
      if (expect !== undefined && (expect === "" ? current !== null : current?.sha !== expect)) {
        throw new WorkspaceError(409, "Файл изменился с тех пор, как его открыли.", {sha: current?.sha ?? null});
      }
      const {abs, stat} = await resolveInside(workTree, path);
      if (stat?.isDirectory()) throw new WorkspaceError(409, "По этому пути находится папка.");
      const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      if (parent) {
        await fs.mkdir(join(workTree, ...parent.split("/")), {recursive: true});
        await resolveInside(workTree, parent, {mustExist: true});
      }
      const temp = join(tmp, "upload-" + randomBytes(8).toString("hex"));
      await fs.writeFile(temp, content, {flag: "wx", mode: 0o600});
      await fs.rename(temp, abs);
      await this.git(repo, ["add", "--", literal(path)]);
      return "Загружено: " + path;
    }));
  }

  /** A write its room has been taken for (Storage.room): one that fails gives it back. */
  async taken(project, write) {
    try { return await write(); } catch (error) { this.storage.cache.delete(project); throw error; }
  }

  /** Deletes a file or a folder in the project or in the chat's draft. */
  async remove(project, chat, rawPath, {user} = {}) {
    project = id(project, "проекта");
    const path = cleanPath(rawPath);
    return this.change(project, chat, user, async (repo, workTree, tmp, treeish) => {
      const item = await this.entry(repo, treeish, path);
      if (!item) throw new WorkspaceError(404, "Файл не найден.");
      await this.git(repo, ["rm", "-q", "-r", "-f", "--", literal(path)]);
      return "Удалено: " + path;
    });
  }

  /** One employee change of the project or a draft, committed under the right locks. */
  async change(project, chat, user, apply) {
    if (chat) {
      chat = id(chat, "чата");
      const p = await this.knownChat(project, chat);
      const gate = await this.enterNow(chat, "change");
      try {
        return await this.lock("c" + chat, async () => {
          await this.recoverDraft(p);
          await this.commitAll(p.d, {subject: "Изменения вне поручения", user, chat});
          const before = await this.rev(p.d, "HEAD");
          const tmp = join(p.chatDir, "tmp");
          await fs.mkdir(tmp, {recursive: true, mode: 0o700});
          const subject = await apply(p.d, p.draft, tmp, "HEAD");
          await this.git(p.d, ["commit", "-q", "--no-verify", "-F", "-"], {input: message(subject, {chat}), author: author(user) ?? undefined});
          const after = await this.rev(p.d, "HEAD");
          await this.storage.stamp(p);
          this.storage.cache.delete(project);
          return {scope: "draft", project, chat, head: after, changes: await this.changes(p.d, before, after)};
        });
      } finally { this.leave(chat, gate); }
    }
    return this.lock("p" + project, async () => {
      const p = await this.ensureProject(project);
      const before = await this.rev(p.bare, "refs/heads/main");
      const subject = await apply(p.main, p.current, p.tmp, "refs/heads/main");
      await this.git(p.main, ["commit", "-q", "--no-verify", "-F", "-"], {input: message(subject), author: author(user) ?? undefined});
      const after = await this.rev(p.bare, "refs/heads/main");
      this.storage.cache.delete(project);
      this.log?.info("workspace.changed", {project, user: user ?? undefined});
      return {scope: "project", project, main: after, previous: before, changes: await this.changes(p.bare, before, after)};
    });
  }

  /** A ZIP of the project (or a folder of it) or of the draft as it is now; refused above maxArchiveBytes. */
  async archive(project, chat, rawPath) {
    project = id(project, "проекта");
    const path = cleanPath(rawPath ?? "", {allowRoot: true});
    let repo, treeish;
    if (chat) {
      chat = id(chat, "чата");
      const p = await this.knownChat(project, chat);
      repo = p.d;
      treeish = await this.lock("c" + chat, () => this.workingTree(p.d));
    } else {
      const p = await this.lock("p" + project, () => this.ensureProject(project));
      repo = p.bare;
      treeish = await this.rev(p.bare, "refs/heads/main");
    }
    const files = await this.tree(repo, treeish, {dir: path, recursive: true});
    if (!files) throw new WorkspaceError(404, "Папка не найдена.");
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (total > this.config.maxArchiveBytes) throw new WorkspaceError(413, "Папка больше предела архива (" + Math.round(this.config.maxArchiveBytes / MB) + " МБ).");
    return this.g.stream({gitDir: repo.gitDir}, ["archive", "--format=zip", path ? treeish + ":" + path : treeish]);
  }
}

export async function createWorkspaces(config, log) {
  if (!config) return null;
  return new Workspaces(config, log).init();
}
