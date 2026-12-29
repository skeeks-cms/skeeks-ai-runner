import {promises as fs, existsSync} from "node:fs";
import {join} from "node:path";
import {randomBytes} from "node:crypto";
import {folderBytes} from "../sandbox/launch.mjs";
import {WorkspaceError} from "./paths.mjs";
import {Spaces} from "./spaces.mjs";
import {ENGINE_CACHES, ENGINE_FOLDERS} from "../../folder/index.mjs";

/**
 * Storage of the working folders (technical project ai-workspaces.md, sections 2.7, 3.4 and 6; step З1в-6):
 * how much a project takes, its quota, the store's cleanup by the CRM's list of live keys, the archive of drafts
 * not used for a long time, git maintenance, temporary files and the machine's disk.
 *
 *   <root>/archive/<project>/<chat>/draft.bundle   the draft's git (all its refs), `git bundle`
 *   <root>/archive/<project>/<chat>/engine/        the chat's engine folders (sessions; ENGINE_FOLDERS), moved as they are
 *   <root>/archive/<project>/<chat>/state.json     written last: only with it the archive is the chat's draft
 *                                                 (`dropped` — files Git does not keep, not packed: node_modules, dist…)
 *   <root>/store/<project>/.sweep.json             objects the CRM did not list, since when (two-pass cleanup)
 *
 * Every step here is safe to interrupt: an archive becomes the draft only when its state.json exists (and stays
 * until the draft is fully restored), a store object is removed by one unlink, git maintains its own repositories
 * atomically. Nothing here waits for a run: a busy chat is skipped, project operations take the project's lock.
 */
const KB = 1024, MB = 1024 * KB, GB = 1024 * MB, HOUR = 3600000, DAY = 24 * HOUR;
const SHA = /^[0-9a-f]{64}$/;
/** The folder of the chat's attachments inside a draft (store.mjs ATTACHMENTS): put back before every run. */
const ATTACHMENTS_DIR = ".attachments";

/** Removes ENGINE_CACHES (src/folder/index.mjs) from a chat's engine folder; a «*» is one folder level. */
export async function removeEngineCaches(engineDir) {
  for (const pattern of ENGINE_CACHES) {
    let dirs = [engineDir];
    for (const part of pattern.split("/")) {
      const next = [];
      for (const dir of dirs) {
        if (part !== "*") { next.push(join(dir, part)); continue; }
        try { for (const entry of await fs.readdir(dir, {withFileTypes: true})) if (entry.isDirectory()) next.push(join(dir, entry.name)); } catch {}
      }
      dirs = next;
    }
    // A link is removed as a link: rm does not follow it.
    for (const dir of dirs) await fs.rm(dir, {recursive: true, force: true});
  }
}

/** «2 ГБ», «512 МБ», «3,1 МБ», «120 КБ». */
export function human(bytes) {
  const [unit, size] = bytes >= GB ? [" ГБ", GB] : bytes >= MB ? [" МБ", MB] : bytes >= KB ? [" КБ", KB] : [" Б", 1];
  const value = bytes / size;
  return String(value >= 10 || size === 1 ? Math.round(value) : Math.round(value * 10) / 10).replace(".", ",") + unit;
}

/** Settings of storage inside `workspaces`: quota, retention, housekeeping (config/executor.example.json). */
export function normalizeStorage(raw, problems) {
  const num = (obj, key, fallback, min, max, label) => {
    const value = obj?.[key];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      problems.push("workspaces." + label + " — число от " + min + " до " + max);
      return fallback;
    }
    return value;
  };
  const q = raw?.quota ?? {}, r = raw?.retention ?? {}, h = raw?.housekeeping ?? {};
  return {
    quota: {
      // The whole project: repo.git, current/, drafts of its chats, its store and archive (technical project, 3.4).
      projectBytes: Math.round(num(q, "projectMb", 2048, 1, 1048576, "quota.projectMb") * MB),
      // How much a chat's draft folder may hold above the project's files (its own new files).
      draftBytes: Math.round(num(q, "draftMb", 500, 1, 1048576, "quota.draftMb") * MB),
      // Above this share of the machine's disk new runs are not accepted (100 — never; 0 — always, for checks).
      diskFullPercent: num(q, "diskFullPercent", 85, 0, 100, "quota.diskFullPercent"),
    },
    retention: {
      // Screenshots: the CRM gets their expiry date with the answer and stops listing them after it.
      screenshotDays: num(r, "screenshotDays", 90, 1, 3650, "retention.screenshotDays"),
      // A draft not used this long is packed into the archive and taken off the disk; 0 — never.
      archiveDraftDays: num(r, "archiveDraftDays", 30, 0, 3650, "retention.archiveDraftDays"),
      // A store object the CRM stopped listing is removed after two cleanups at least this far apart.
      storeGraceHours: num(r, "storeGraceHours", 24, 1, 720, "retention.storeGraceHours"),
      // git gc of the project's repository and drafts at most this often; unreachable objects older than this go.
      gcDays: num(r, "gcDays", 7, 1, 365, "retention.gcDays"),
      // Temporary files a crash left behind (uploads, temporary indexes, unfinished store writes).
      tmpHours: num(r, "tmpHours", 6, 1, 720, "retention.tmpHours"),
      // A project deleted (or of a removed site) stays in the trash this long and can be brought back (lifecycle.mjs).
      trashDays: num(r, "trashDays", 30, 1, 3650, "retention.trashDays"),
      // A deleted chat's draft and archive are kept on the disk this long (not in the project's place), then removed.
      deletedChatDays: num(r, "deletedChatDays", 7, 1, 3650, "retention.deletedChatDays"),
    },
    housekeeping: {
      // The executor's own cleanup timer (no external cron); 0 — off (then only POST /control/housekeeping).
      intervalMinutes: num(h, "intervalMinutes", 60, 0, 1440, "housekeeping.intervalMinutes"),
      firstDelaySeconds: num(h, "firstDelaySeconds", 120, 0, 86400, "housekeeping.firstDelaySeconds"),
    },
    usageCacheSeconds: num(raw, "usageCacheSeconds", 300, 0, 86400, "usageCacheSeconds"),
  };
}

const list = async dir => { try { return await fs.readdir(dir); } catch { return []; } };
const mtime = async path => { try { return (await fs.lstat(path)).mtimeMs; } catch { return null; } };

async function writeAtomic(path, text) {
  const temp = path + ".tmp-" + randomBytes(6).toString("hex");
  await fs.writeFile(temp, text, {mode: 0o600});
  await fs.rename(temp, path);
}

export class Storage {
  constructor(ws) {
    this.ws = ws;
    this.cfg = ws.config.storage ?? normalizeStorage({}, []);
    this.cache = new Map();
    this.disk = null;
    this.running = null;
    this.timers = [];
  }

  get root() { return this.ws.root; }
  get log() { return this.ws.log; }
  storeDir(project) { return join(this.root, "store", String(project)); }
  archiveDir(project, chat) { return join(this.root, "archive", String(project), ...(chat ? [String(chat)] : [])); }

  // ---------- usage and quota ----------

  /** What the project takes on disk now: its parts and every chat (active draft or archived). */
  async measure(project) {
    const ws = this.ws, p = ws.paths(project);
    const bytes = dir => folderBytes([dir]);
    const parts = {repo: await bytes(p.repo), current: await bytes(p.current), tmp: await bytes(p.tmp), drafts: 0, store: await bytes(this.storeDir(project)), archive: 0};
    // Copies nobody sees: the history of the project and of its drafts. A deleted file stays there (Spaces: not in «taken» of a company).
    let history = parts.repo;
    const chats = new Map();
    for (const name of await list(join(p.dir, "chats"))) {
      if (!/^[0-9]{1,12}$/.test(name)) continue;
      const cp = ws.paths(project, Number(name));
      const size = await bytes(cp.chatDir);
      const git = await bytes(cp.draftGit);
      parts.drafts += size;
      history += git;
      chats.set(Number(name), {chat: Number(name), bytes: size, git, state: "active", usedAt: await this.lastUsed(cp), ...(ws.busy(Number(name)) ? {busy: true} : {})});
    }
    for (const name of await list(this.archiveDir(project))) {
      if (!/^[0-9]{1,12}$/.test(name)) continue;
      const dir = this.archiveDir(project, Number(name));
      let state = null;
      try { state = JSON.parse(await fs.readFile(join(dir, "state.json"), "utf8")); } catch {}
      const size = await bytes(dir);
      parts.archive += size;
      // Only an archive with its state.json is the chat's draft (an unfinished one is removed by the housekeeping).
      if (state) chats.set(Number(name), {chat: Number(name), bytes: size + (chats.get(Number(name))?.bytes ?? 0), state: "archived", archivedAt: state.archivedAt ?? null, usedAt: state.usedAt ?? null});
    }
    const used = Object.values(parts).reduce((sum, n) => sum + n, 0);
    return this.remember(project, {project, used, history, parts, chats: [...chats.values()].sort((a, b) => a.chat - b.chat), measuredAt: Date.now()});
  }

  remember(project, usage) {
    const quota = this.cfg.quota.projectBytes;
    Object.assign(usage, {quota, free: Math.max(0, quota - usage.used), percent: Math.round(usage.used / quota * 1000) / 10, draftBytes: this.cfg.quota.draftBytes});
    this.cache.set(project, usage);
    return usage;
  }

  /** The project's usage: measured again when older than usageCacheSeconds (or `fresh`). */
  async usage(project, {fresh = false} = {}) {
    const cached = this.cache.get(project);
    if (!fresh && cached && Date.now() - cached.measuredAt < this.cfg.usageCacheSeconds * 1000) return cached;
    return this.measure(project);
  }

  /** A write of `bytes` is let in, `history` of them into the history: the cached usage follows until the next measurement. */
  added(project, bytes, history = 0) {
    const usage = this.cache.get(project);
    if (usage) { usage.used += bytes; usage.history += history; this.remember(project, usage); }
  }

  full(usage, extra = {}) {
    return new WorkspaceError(507, "В проекте занято " + human(usage.used) + " из " + human(usage.quota) + (extra.what ? " — " + extra.what : "") +
      ". Удалите ненужные файлы в «Файлах проекта», удалите чаты, черновики которых больше не нужны, или попросите администратора увеличить место.",
      {reason: "quota", scope: "project", used: usage.used, quota: usage.quota});
  }

  /** The chat's folder measured now, its project's usage brought to it; returns the bytes of the folder. */
  async refreshChat(project, chat) {
    const p = this.ws.paths(project, chat), bytes = await folderBytes([p.chatDir]), git = await folderBytes([p.draftGit]);
    const usage = this.cache.get(project);
    if (usage) {
      let item = usage.chats.find(c => c.chat === chat && c.state === "active");
      if (!item) usage.chats.push(item = {chat, bytes: 0, git: 0, state: "active", usedAt: Date.now()});
      usage.used += bytes - item.bytes;
      usage.parts.drafts += bytes - item.bytes;
      usage.history += git - item.git;
      Object.assign(item, {bytes, git});
      this.remember(project, usage);
    }
    return bytes;
  }

  /**
   * Room for `bytes` more in the project and in the place of its company (spaces.mjs), or 507 with what is full and what to do. The bytes
   * are taken at once: two writes into two projects of a company cannot both get its last place. A write that fails gives them back by
   * dropping the cached usage (`cache.delete`). `history` — how many of them only repeat the file in the history. `space: false` — the bytes only change the project inside the company.
   */
  async room(project, bytes, what, {space: whole = true, history = 0} = {}) {
    const space = whole ? this.ws.spaces.of(project) : null;
    return this.ws.lock(space ? "space" + space.id : "room" + project, async () => {
      const usage = await this.usage(project);
      if (usage.used + bytes > usage.quota) throw this.full(usage, {what: what ?? "места для файла " + human(bytes) + " нет"});
      if (space) await this.ws.spaces.room(space, bytes - history, bytes);
      this.added(project, bytes, history);
      return usage;
    });
  }

  /**
   * Before a run: the project must have room, and the chat's draft gets its limit for the run — the launch
   * environment watches the draft folder (and the engine folder) against it: the project's files plus draftMb,
   * never above what is left of the project's quota.
   */
  async runRoom(project, chat, engine = this.ws.paths(project, chat).engine) {
    const usage = await this.measure(project);
    if (usage.used >= usage.quota) throw this.full(usage);
    const space = this.ws.spaces.of(project), whole = space ? await this.ws.spaces.state(space) : null;
    if (whole && Spaces.free(whole) < MB) throw Spaces.full(whole);
    const p = this.ws.paths(project, chat);
    const chatBytes = usage.chats.find(c => c.chat === chat && c.state === "active")?.bytes ?? 0;
    const watched = await folderBytes([p.draft, engine]);
    // What is left to the company bounds the start; how several runs share it is watched while they work (Spaces.overrun).
    const limit = Math.min(usage.parts.current + this.cfg.quota.draftBytes, usage.quota - (usage.used - chatBytes) - (chatBytes - watched), whole ? watched + Spaces.free(whole) : Infinity);
    if (limit - watched < MB) {
      throw new WorkspaceError(507, "Черновик чата занимает " + human(watched) + " — это предел для черновика (" + human(Math.max(limit, 0)) + ": файлы проекта и ещё " +
        human(this.cfg.quota.draftBytes) + ", в проекте занято " + human(usage.used) + " из " + human(usage.quota) + "). Перенесите готовое в проект и удалите лишнее из черновика в «Файлах проекта» или попросите администратора увеличить место.",
        {reason: "quota", scope: "draft", used: usage.used, quota: usage.quota});
    }
    return {limits: {diskMb: Math.max(1, Math.floor(limit / MB))}, quota: {used: usage.used, quota: usage.quota, draftLimit: limit}, chatBytes};
  }

  /** The disk of the root: used share, and whether new runs are refused (quota.diskFullPercent). */
  async checkDisk() {
    try {
      const s = await fs.statfs(this.root);
      const percent = s.blocks ? Math.round((1 - s.bavail / s.blocks) * 1000) / 10 : 0;
      const full = percent >= this.cfg.quota.diskFullPercent;
      if (full && !this.disk?.full) this.log?.error("disk.full", {percent, limit: this.cfg.quota.diskFullPercent});
      if (!full && this.disk?.full) this.log?.info("disk.ok", {percent});
      this.disk = {percent, full, limit: this.cfg.quota.diskFullPercent, at: Date.now()};
    } catch (error) {
      this.log?.warn("disk.check.failed", {error});
    }
    return this.disk;
  }

  diskFull() { return !!this.disk?.full; }

  /** The last backup the command `backup` made (backup.mjs): {at, snapshot, ok} or null. */
  async backupState() {
    // One backup covers the whole root, the folders of every service with it (backupRoot — README «Несколько сервисов»).
    try { return JSON.parse(await fs.readFile(join(this.ws.config.backupRoot ?? this.root, ".executor", "backup.json"), "utf8")); } catch { return null; }
  }

  // ---------- when a draft was used ----------

  async stamp(p) {
    try { await fs.writeFile(join(p.chatDir, "used"), String(Date.now())); } catch {}
  }

  /** The draft's last use: the stamp of runs and file operations, for older drafts its git index. */
  async lastUsed(p) {
    return (await mtime(join(p.chatDir, "used"))) ?? (await mtime(join(p.draftGit, "index"))) ?? (await mtime(join(p.draftGit, "HEAD")));
  }

  // ---------- the store: cleanup by the CRM's list ----------

  /**
   * The CRM lists every live key of the project (attachments of messages, files and screenshots of answers that
   * did not expire). An object it did not list is marked; it is removed only when a later cleanup, at least
   * storeGraceHours after the mark, still does not list it, and it was not stored again since the mark (a put of
   * the same bytes refreshes the object's time under the same lock). One wrong list therefore removes nothing.
   */
  async sweep(project, keepList) {
    if (!Array.isArray(keepList) || keepList.length > 500000 || keepList.some(k => typeof k !== "string" || !SHA.test(k))) {
      throw new WorkspaceError(400, "Список живых файлов — sha256 объектов хранилища этого проекта.");
    }
    const keep = new Set(keepList), dir = this.storeDir(project), file = join(dir, ".sweep.json");
    let marks = {};
    try { marks = JSON.parse(await fs.readFile(file, "utf8")) ?? {}; } catch {}
    const now = Date.now(), grace = this.cfg.retention.storeGraceHours * HOUR, tmpAge = this.cfg.retention.tmpHours * HOUR;
    const next = {}, result = {kept: 0, marked: 0, removed: 0, young: 0, freedBytes: 0, temporary: 0};
    for (const sub of await list(dir)) {
      if (!/^[0-9a-f]{2}$/.test(sub)) continue;
      for (const name of await list(join(dir, sub))) {
        const path = join(dir, sub, name);
        if (name.includes(".tmp-")) {
          const at = await mtime(path);
          if (at !== null && at < now - tmpAge) { await fs.rm(path, {force: true}); result.temporary++; }
          continue;
        }
        if (!SHA.test(name)) continue;
        if (keep.has(name)) { result.kept++; continue; }
        await this.ws.lock("s" + project, async () => {
          const st = await fs.lstat(path).catch(() => null);
          if (!st || !st.isFile()) return;
          const since = Number(marks[name]) || null;
          if (since && since <= now - grace && st.mtimeMs < since) {
            await fs.rm(path, {force: true});
            result.removed++; result.freedBytes += st.size;
            return;
          }
          if (st.mtimeMs > now - grace) result.young++; else result.marked++;
          // Stored again after the mark: the mark starts over.
          next[name] = since && st.mtimeMs < since ? since : now;
        });
      }
      if (!(await list(join(dir, sub))).length) await fs.rmdir(join(dir, sub)).catch(() => {});
    }
    if (existsSync(dir)) await writeAtomic(file, JSON.stringify(next));
    this.cache.delete(project);
    this.log?.info("store.swept", {project, ...result});
    return {project, ...result};
  }

  // ---------- the archive of drafts ----------

  isArchived(project, chat) { return existsSync(join(this.archiveDir(project, chat), "state.json")); }

  /**
   * Packs a draft not used for archiveDraftDays: its git into a bundle, its engine folder moved aside, the draft
   * removed from the disk. Skipped while the chat runs anything or after an interrupted run (the next run settles it).
   */
  async archive(project, chat) {
    const ws = this.ws, p = ws.paths(project, chat);
    if (ws.busy(chat)) return false;
    const gate = await ws.enter(chat, "archive");
    try {
      return await ws.lock("c" + chat, async () => {
        if (!existsSync(join(p.draftGit, "HEAD")) || existsSync(p.marker) || this.isArchived(project, chat)) return false;
        const usedAt = await this.lastUsed(p);
        await ws.recoverDraft(p);
        await ws.commitAll(p.d, {subject: "Изменения вне поручения", chat});
        // Files Git does not keep (the project's .gitignore: node_modules, dist, .cache, logs) are not packed: they are
        // rebuilt after the return. What is dropped is written down and told to the next run of the chat.
        const dropped = await this.ignored(p);
        const dir = this.archiveDir(project, chat);
        await fs.rm(dir, {recursive: true, force: true});
        await fs.mkdir(dir, {recursive: true, mode: 0o700});
        const temp = join(dir, "draft.bundle.tmp");
        await ws.git(p.d, ["bundle", "create", temp, "--all"]);
        await ws.git(p.d, ["bundle", "verify", temp]);
        await fs.rename(temp, join(dir, "draft.bundle"));
        await writeAtomic(join(dir, "state.json"), JSON.stringify({project, chat, head: await ws.rev(p.d, "HEAD"), archivedAt: Date.now(), usedAt,
          ...(dropped.entries.length ? {dropped} : {})}));
        for (const name of ENGINE_FOLDERS) {
          const engine = join(p.chatDir, name);
          if (!existsSync(engine)) continue;
          // Caches the engine program rebuilds by itself are not kept in the archive; its sessions are.
          await removeEngineCaches(engine);
          await fs.rename(engine, join(dir, name));
        }
        // Links an agent left are removed first: the removal of the draft never walks through one.
        await ws.removeLinks(p.draft);
        await fs.rm(p.chatDir, {recursive: true, force: true});
        this.cache.delete(project);
        this.log?.info("workspace.chat.archived", {project, chat});
        return true;
      });
    } finally {
      ws.leave(chat, gate);
    }
  }

  /** Top-level entries of the draft that Git ignores (the attachments folder aside), with their size. */
  async ignored(p) {
    const r = await this.ws.git(p.d, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"], {ok: [0, 128]});
    if (r.code !== 0) return {entries: [], bytes: 0};
    const entries = r.text.split("\0").filter(Boolean).map(e => e.replace(/\/$/, "")).filter(e => e !== ATTACHMENTS_DIR && !e.startsWith(ATTACHMENTS_DIR + "/"));
    return {entries: entries.slice(0, 20), count: entries.length, bytes: await folderBytes(entries.map(e => join(p.draft, ...e.split("/"))))};
  }

  /** The note a return from the archive left for the next run: {archivedAt, dropped} once, or null. */
  async takeRestoredNote(p) {
    const file = join(p.draftGit, "skeeks-ai-restored.json");
    let note = null;
    try { note = JSON.parse(await fs.readFile(file, "utf8")); } catch { return null; }
    await fs.rm(file, {force: true});
    return note;
  }

  /** Puts an archived draft back (any use of the chat's draft does this first); false when it is not archived. */
  async restore(project, chat) {
    if (!this.isArchived(project, chat)) return false;
    const ws = this.ws, p = ws.paths(project, chat), dir = this.archiveDir(project, chat);
    return ws.lock("c" + chat, async () => {
      if (!this.isArchived(project, chat)) return false;
      let packed = null;
      try { packed = JSON.parse(await fs.readFile(join(dir, "state.json"), "utf8")); } catch {}
      await fs.rm(p.draft, {recursive: true, force: true});
      await fs.rm(p.draftGit, {recursive: true, force: true});
      await fs.mkdir(p.chatDir, {recursive: true, mode: 0o700});
      await ws.git(null, ["init", "-q", "--separate-git-dir=" + p.draftGit, p.draft]);
      await fs.rm(join(p.draft, ".git"), {force: true});
      await ws.git({gitDir: p.draftGit}, ["fetch", "-q", "--update-head-ok", join(dir, "draft.bundle"), "+refs/*:refs/*"]);
      await ws.git({gitDir: p.draftGit}, ["remote", "add", "origin", p.repo]);
      await ws.git({gitDir: p.draftGit}, ["symbolic-ref", "HEAD", "refs/heads/chat/" + chat]);
      await ws.git(p.d, ["reset", "-q", "--hard", "HEAD"]);
      for (const name of ENGINE_FOLDERS) {
        if (!existsSync(join(dir, name))) continue;
        await fs.rm(join(p.chatDir, name), {recursive: true, force: true});
        await fs.rename(join(dir, name), join(p.chatDir, name));
      }
      await fs.mkdir(p.engine, {recursive: true, mode: 0o700});
      await ws.ensureExclude(p);
      if (packed?.dropped?.entries?.length) await writeAtomic(join(p.draftGit, "skeeks-ai-restored.json"), JSON.stringify({archivedAt: packed.archivedAt ?? null, dropped: packed.dropped}));
      await this.stamp(p);
      // state.json goes first: from here on the restored draft is the chat's draft.
      await fs.rm(join(dir, "state.json"), {force: true});
      await fs.rm(dir, {recursive: true, force: true});
      this.cache.delete(project);
      this.log?.info("workspace.chat.restored", {project, chat});
      return true;
    });
  }

  // ---------- housekeeping ----------

  /** One pass over every project: temporary files, drafts to archive, unfinished archives, git gc, usage, disk. */
  housekeeping() {
    if (this.running) return this.running;
    this.running = this.pass().finally(() => { this.running = null; });
    return this.running;
  }

  async pass() {
    const started = Date.now(), r = this.cfg.retention, ws = this.ws;
    const summary = {projects: 0, temporary: 0, archived: 0, unfinishedArchives: 0, gc: 0, errors: 0, overQuota: []};
    const old = async (path, age) => { const at = await mtime(path); return at !== null && at < started - age; };
    const clean = async (dir, test) => {
      for (const name of await list(dir)) {
        if (test(name) && await old(join(dir, name), r.tmpHours * HOUR)) { await fs.rm(join(dir, name), {recursive: true, force: true}); summary.temporary++; }
      }
    };
    for (const name of await list(join(this.root, "projects"))) {
      if (!/^[0-9]{1,12}$/.test(name)) continue;
      const project = Number(name), p = ws.paths(project);
      summary.projects++;
      try {
        await ws.lock("p" + project, () => clean(p.tmp, () => true));
        for (const chatName of await list(join(p.dir, "chats"))) {
          if (!/^[0-9]{1,12}$/.test(chatName)) continue;
          const chat = Number(chatName), cp = ws.paths(project, chat);
          if (ws.busy(chat)) continue;
          await ws.lock("c" + chat, async () => {
            await clean(join(cp.chatDir, "tmp"), () => true);
            await clean(cp.draftGit, n => n.startsWith("skeeks-ai-index-"));
          });
          if (r.archiveDraftDays > 0) {
            const usedAt = await this.lastUsed(cp);
            if (usedAt !== null && usedAt < started - r.archiveDraftDays * DAY && await this.archive(project, chat)) summary.archived++;
          }
        }
        // An archive without state.json is a crash while packing: the draft it came from is still in place.
        for (const chatName of await list(this.archiveDir(project))) {
          const chat = Number(chatName);
          if (!/^[0-9]{1,12}$/.test(chatName) || this.isArchived(project, chat) || ws.busy(chat)) continue;
          await ws.lock("c" + chat, () => fs.rm(this.archiveDir(project, chat), {recursive: true, force: true}));
          summary.unfinishedArchives++;
        }
        summary.gc += await this.gc(project, started);
        const usage = await this.measure(project);
        if (usage.used > usage.quota * 0.9) summary.overQuota.push(project);
        this.log?.[usage.used > usage.quota * 0.9 ? "warn" : "info"]("storage.usage", {project, used: usage.used, quota: usage.quota, percent: usage.percent});
      } catch (error) {
        summary.errors++;
        this.log?.warn("housekeeping.failed", {project, error});
      }
    }
    // Deleted chats and trashed projects past their term, unfinished trash folders (lifecycle.mjs).
    try { await ws.moves.housekeeping(); Object.assign(summary, await ws.lifecycle.housekeeping(started)); }
    catch (error) { summary.errors++; this.log?.warn("housekeeping.trash.failed", {error}); }
    await this.checkDisk();
    summary.disk = this.disk;
    summary.seconds = Math.round((Date.now() - started) / 100) / 10;
    this.log?.info("housekeeping.done", {...summary, disk: this.disk?.percent, overQuota: summary.overQuota.length ? summary.overQuota : undefined});
    return summary;
  }

  /** git gc of the project's repository and of its idle drafts, at most once in gcDays. */
  async gc(project, now) {
    const ws = this.ws, p = ws.paths(project), days = this.cfg.retention.gcDays, stamp = join(p.dir, ".gc");
    const at = await mtime(stamp);
    if (at !== null && at > now - days * DAY) return 0;
    const prune = "--prune=" + days + ".days.ago";
    let done = 0;
    await ws.lock("p" + project, async () => {
      if (existsSync(join(p.repo, "HEAD"))) { await ws.git(p.bare, ["gc", "--quiet", prune]); done++; }
    });
    for (const chatName of await list(join(p.dir, "chats"))) {
      const chat = Number(chatName), cp = ws.paths(project, chat);
      if (!/^[0-9]{1,12}$/.test(chatName) || ws.busy(chat) || !existsSync(join(cp.draftGit, "HEAD"))) continue;
      await ws.lock("c" + chat, async () => { await ws.git({gitDir: cp.draftGit}, ["gc", "--quiet", prune]); done++; });
    }
    await fs.writeFile(stamp, String(now));
    this.log?.info("workspace.gc", {project, repositories: done});
    return done;
  }

  /** The executor's own timer: the disk every minute, the housekeeping every intervalMinutes. */
  async start() {
    const h = this.cfg.housekeeping;
    const keep = timer => { timer.unref?.(); this.timers.push(timer); };
    // The disk is known before the first run is accepted.
    await this.checkDisk();
    keep(setInterval(() => this.checkDisk(), 60000));
    if (h.intervalMinutes > 0) {
      const tick = () => this.housekeeping().catch(error => this.log?.warn("housekeeping.failed", {error}));
      keep(setTimeout(() => { tick(); keep(setInterval(tick, h.intervalMinutes * 60000)); }, h.firstDelaySeconds * 1000));
    }
  }

  stop() {
    for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer); }
    this.timers = [];
  }
}
