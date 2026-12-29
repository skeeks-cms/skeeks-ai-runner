import {promises as fs, existsSync} from "node:fs";
import {join} from "node:path";
import {randomBytes} from "node:crypto";
import {folderBytes} from "../sandbox/launch.mjs";
import {WorkspaceError, cleanPath, resolveInside, blobSha} from "./paths.mjs";
import {Spaces} from "./spaces.mjs";
import {human} from "./storage.mjs";

/**
 * Life cycle of the working folders (technical project ai-workspaces.md, section 6; step З1в-7): a chat's draft
 * removed with the chat, a project moved to the trash and back, the final removal by the trash term, files moved in
 * from the old CRM database.
 *
 *   <root>/trash/projects/<project>-<ms>/state.json   written FIRST: {state: trashing|trashed|restoring, project, id,
 *                                                     trashedAt, purgeAt, reason, user, chats}
 *   <root>/trash/projects/<project>-<ms>/project/     the former projects/<project> (repo.git, current, chats …)
 *   <root>/trash/projects/<project>-<ms>/archive/     the former archive/<project> (archived drafts)
 *   <root>/trash/projects/<project>-<ms>/store/       the former store/<project> (attachments, screenshots)
 *   <root>/trash/chats/<project>-<chat>-<ms>/         a deleted chat's draft and archive, state.json first
 *   <root>/trash/.purge-…                             a removal in progress (renamed first, then removed)
 *
 * Safety rules:
 * - Nothing is removed by one request of the CRM. A deleted chat and a project in the trash stay on the disk until
 *   their term (retention.deletedChatDays, retention.trashDays); only the executor's own housekeeping removes them.
 * - Every change is a journal plus renames: state.json says what is going on, every move is idempotent («move if the
 *   source is there and the target is not»), so a crash in the middle is finished forward when the executor starts
 *   (settle) — never a half project. A trash folder without state.json holds nothing yet and is removed.
 * - A project in the trash frees its number: the next run of the site creates a new, empty project. Chats that had a
 *   draft in the trashed project are marked in chats/<chat>.json (removed: <trash id>) and get 410 «files removed»
 *   until the project comes back. A project comes back only while its place is empty (no files of the new one).
 * - Busy chats block: a project is not trashed and a chat is not deleted while a run holds its draft (409).
 */
const HOUR = 3600000, DAY = 24 * HOUR, OBJECT_MINUTES = 5;
const TRASH_ID = /^([0-9]{1,12})-([0-9]{13})$/;
const NUM = /^[0-9]{1,12}$/;

const list = async dir => { try { return await fs.readdir(dir); } catch { return []; } };
const readJson = async path => { try { return JSON.parse(await fs.readFile(path, "utf8")); } catch { return null; } };
async function writeAtomic(path, value) {
  const temp = path + ".tmp-" + randomBytes(6).toString("hex");
  await fs.writeFile(temp, JSON.stringify(value), {mode: 0o600});
  await fs.rename(temp, path);
}
/** Moves `from` to `to` when `from` exists and `to` does not (the step of a journal: safe to repeat). */
async function move(from, to) {
  if (!existsSync(from) || existsSync(to)) return false;
  await fs.rename(from, to);
  return true;
}

export class Lifecycle {
  constructor(ws) {
    this.ws = ws;
  }

  get root() { return this.ws.root; }
  get log() { return this.ws.log; }
  get cfg() { return this.ws.storage.cfg.retention; }
  trashDir(id) { return join(this.root, "trash", "projects", id); }
  chatTrash() { return join(this.root, "trash", "chats"); }
  mapping(chat) { return join(this.root, "chats", chat + ".json"); }

  async init() {
    await fs.mkdir(join(this.root, "trash", "projects"), {recursive: true, mode: 0o700});
    await fs.mkdir(this.chatTrash(), {recursive: true, mode: 0o700});
    // Before anything is served: a trash or a restore a crash interrupted is finished forward.
    for (const id of await list(join(this.root, "trash", "projects"))) {
      if (!TRASH_ID.test(id)) continue;
      const state = await readJson(join(this.trashDir(id), "state.json"));
      if (state?.state === "trashing") await this.settleTrash(id, state);
      else if (state?.state === "restoring") await this.settleRestore(id, state);
    }
  }

  /** {project, removed?} of a chat or null. */
  async chatInfo(chat) {
    const info = await readJson(this.mapping(chat));
    return info && Number.isSafeInteger(info.project) ? info : null;
  }

  removedError(info) {
    return new WorkspaceError(410, "Файлы этого чата удалены вместе с проектом. Переписка сохранена как история работ; чтобы работать с файлами, начните новый чат.",
      {reason: "removed", trash: info.removed});
  }

  // ---------- a chat ----------

  /**
   * The chat is deleted in the CRM: its draft, its engine folder and its archive leave the project (to the chat trash
   * for deletedChatDays), its branch leaves repo.git, its mapping is removed. Refused while the chat runs anything.
   * `objects` — attachments nothing else of the project refers to any more (the CRM says so): they go to the trash with the chat, so its place
   * is free at once. One stored within OBJECT_MINUTES stays for the store's cleanup: the same bytes may be on their way into a new message.
   */
  async deleteChat(project, chat, objects = []) {
    if (!Array.isArray(objects) || objects.length > 10000 || objects.some(s => typeof s !== "string" || !/^[0-9a-f]{64}$/.test(s))) throw new WorkspaceError(400, "Список вложений чата — sha256 объектов хранилища.");
    const ws = this.ws;
    await ws.moves.settle(chat);
    const info = await this.chatInfo(chat);
    if (info && info.project !== project) throw new WorkspaceError(409, "Чат относится к другому проекту.", {reason: "project"});
    if (ws.busy(chat)) throw new WorkspaceError(409, "В этом чате выполняется поручение — остановите его, потом удалите чат.");
    const gate = await ws.enter(chat, "delete");
    try {
      return await ws.lock("p" + project, () => ws.lock("c" + chat, async () => {
        const p = ws.paths(project, chat), archive = ws.storage.archiveDir(project, chat);
        const hasDraft = existsSync(p.chatDir), hasArchive = existsSync(archive);
        let attachments = 0;
        if (hasDraft || hasArchive || objects.length) {
          const now = Date.now(), dir = join(this.chatTrash(), project + "-" + chat + "-" + now);
          await fs.mkdir(dir, {recursive: true, mode: 0o700});
          await writeAtomic(join(dir, "state.json"), {project, chat, deletedAt: now, purgeAt: now + this.cfg.deletedChatDays * DAY});
          // Links an agent left are removed first: nothing ever walks through one.
          if (hasDraft) { await ws.removeLinks(p.draft); await move(p.chatDir, join(dir, "draft")); }
          if (hasArchive) await move(archive, join(dir, "archive"));
          await ws.lock("s" + project, async () => {
            for (const sha of new Set(objects)) {
              const path = ws.blobs.path(project, sha), st = await fs.lstat(path).catch(() => null);
              if (!st?.isFile() || st.mtimeMs > now - OBJECT_MINUTES * 60000) continue;
              await fs.mkdir(join(dir, "store"), {recursive: true, mode: 0o700});
              if (await move(path, join(dir, "store", sha))) attachments++;
            }
          });
          if (!hasDraft && !hasArchive && !attachments) await fs.rm(dir, {recursive: true, force: true});
        }
        if (existsSync(join(p.repo, "HEAD"))) await ws.git(p.bare, ["update-ref", "-d", "refs/heads/chat/" + chat], {ok: [0, 1, 128]});
        await fs.rm(this.mapping(chat), {force: true});
        ws.storage.cache.delete(project);
        this.log?.info("workspace.chat.deleted", {project, chat, draft: hasDraft || undefined, archive: hasArchive || undefined});
        return {deleted: true, project, chat, draft: hasDraft, archive: hasArchive, attachments};
      }));
    } finally {
      ws.leave(chat, gate);
    }
  }

  // ---------- a project ----------

  /** Chats of a project: its draft folders, its archived drafts and every mapping that points to it. */
  async chatsOf(project) {
    const ws = this.ws, chats = new Set();
    for (const name of await list(join(ws.paths(project).dir, "chats"))) if (NUM.test(name)) chats.add(Number(name));
    for (const name of await list(ws.storage.archiveDir(project))) if (NUM.test(name)) chats.add(Number(name));
    for (const name of await list(join(this.root, "chats"))) {
      const m = /^([0-9]{1,12})\.json$/.exec(name);
      if (m && !chats.has(Number(m[1])) && (await this.chatInfo(Number(m[1])))?.project === project) chats.add(Number(m[1]));
    }
    return [...chats].sort((a, b) => a - b);
  }

  /**
   * The project goes to the trash for trashDays: its folder, archive and store are moved aside in one journal. Its
   * chats get 410 until it comes back. Refused while a run of the project holds a draft.
   */
  async trashProject(project, {reason = "deleted", user = null} = {}) {
    const ws = this.ws;
    await ws.moves.settleProject(project);
    return ws.lock("p" + project, async () => {
      const p = ws.paths(project), archive = ws.storage.archiveDir(project), store = ws.storage.storeDir(project);
      if (!existsSync(p.dir) && !existsSync(archive) && !existsSync(store)) return {state: "nothing", project};
      const chats = await this.chatsOf(project);
      const busy = chats.filter(chat => ws.busy(chat));
      if (busy.length) {
        throw new WorkspaceError(409, "В проекте выполняются поручения (чат" + (busy.length > 1 ? "ы" : "") + " № " + busy.slice(0, 5).join(", ") +
          "). Дождитесь их окончания или остановите их, потом удалите проект.", {chats: busy});
      }
      const now = Date.now(), id = project + "-" + now, dir = this.trashDir(id);
      await fs.mkdir(dir, {recursive: true, mode: 0o700});
      const state = {state: "trashing", project, id, trashedAt: now, purgeAt: now + this.cfg.trashDays * DAY,
        reason: ["deleted", "site_deleted", "site_disabled", "service_ended"].includes(reason) ? reason : "deleted", user: Number.isSafeInteger(user) && user > 0 ? user : null, chats};
      await writeAtomic(join(dir, "state.json"), state);
      await this.settleTrash(id, state);
      this.log?.info("workspace.project.trashed", {project, trash: id, reason: state.reason, chats: chats.length});
      return {state: "trashed", project, trash: await this.describe(id, state)};
    });
  }

  /** The moves of a trash (each safe to repeat), the chats' marks, then state «trashed». Under lock p. */
  async settleTrash(id, state) {
    const ws = this.ws, project = state.project, dir = this.trashDir(id);
    await ws.lock("s" + project, async () => {
      await move(ws.paths(project).dir, join(dir, "project"));
      await move(ws.storage.archiveDir(project), join(dir, "archive"));
      await move(ws.storage.storeDir(project), join(dir, "store"));
    });
    for (const chat of state.chats ?? []) {
      const info = await this.chatInfo(chat);
      if (!info || info.project === project) await writeAtomic(this.mapping(chat), {project, removed: id});
    }
    await writeAtomic(join(dir, "state.json"), {...state, state: "trashed"});
    ws.storage.cache.delete(project);
  }

  /** A project's place is empty: no draft, no archived draft, nothing in main but the first commit. */
  async pristine(project) {
    const ws = this.ws, p = ws.paths(project);
    if (!existsSync(p.dir)) return true;
    if ((await list(join(p.dir, "chats"))).some(n => NUM.test(n))) return false;
    if ((await list(ws.storage.archiveDir(project))).some(n => NUM.test(n))) return false;
    if (!existsSync(join(p.repo, "HEAD"))) return true;
    const count = await ws.git(p.bare, ["rev-list", "--count", "refs/heads/main"], {ok: [0, 128]});
    return count.code !== 0 || Number(count.text.trim()) <= 1;
  }

  /**
   * Back from the trash: only while the project's place is empty (an empty project opened meanwhile is replaced; files
   * or drafts of a new one refuse with what to do). Attachments stored meanwhile are kept (the stores are merged).
   */
  async restoreProject(id) {
    const ws = this.ws, m = TRASH_ID.exec(String(id ?? ""));
    if (!m) throw new WorkspaceError(400, "Некорректный номер записи корзины.");
    const project = Number(m[1]), dir = this.trashDir(id);
    return ws.lock("p" + project, async () => {
      const state = await readJson(join(dir, "state.json"));
      if (!state || state.project !== project) throw new WorkspaceError(404, "В корзине нет такого проекта — возможно, срок хранения истёк и он удалён окончательно.");
      if (state.state === "trashing") await this.settleTrash(id, state);
      if (state.state !== "restoring") {
        if (!(await this.pristine(project))) {
          throw new WorkspaceError(409, "После удаления в проекте появились новые файлы или черновики чатов. Чтобы вернуть прежние файлы, сначала удалите текущие файлы проекта в корзину, затем верните нужные.");
        }
        const space = ws.spaces.of(project);
        if (space) {
          // Back it counts as used again, so there must be room for it; the trash gets that much lighter.
          const whole = await ws.spaces.state(space), size = await folderBytes([dir]) - await folderBytes([join(dir, "project", "repo.git")]);
          if (whole.used + size > whole.limit) throw Spaces.full(whole, "Вернуть проект (" + human(size) + ") некуда");
        }
        // The empty project opened meanwhile (by a listing or a first run) gives its place back.
        const p = ws.paths(project);
        if (existsSync(p.dir)) {
          const gone = join(this.root, "trash", ".purge-" + project + "-" + randomBytes(6).toString("hex"));
          await fs.rename(p.dir, gone);
          await fs.rm(gone, {recursive: true, force: true});
        }
        state.state = "restoring";
        await writeAtomic(join(dir, "state.json"), state);
      }
      await this.settleRestore(id, state);
      this.log?.info("workspace.project.restored", {project, trash: id});
      return {state: "restored", project, trash: id, chats: state.chats ?? []};
    });
  }

  /** The moves back (each safe to repeat), the chats' marks cleared, then the trash entry removed. Under lock p. */
  async settleRestore(id, state) {
    const ws = this.ws, project = state.project, dir = this.trashDir(id);
    const merge = async (from, to, depth) => {
      if (!existsSync(from)) return;
      if (await move(from, to)) return;
      for (const name of await list(from)) {
        if (depth > 1 && (await fs.lstat(join(from, name))).isDirectory()) {
          await fs.mkdir(join(to, name), {recursive: true, mode: 0o700});
          await merge(join(from, name), join(to, name), depth - 1);
        } else await move(join(from, name), join(to, name));
      }
    };
    await ws.lock("s" + project, async () => {
      await move(join(dir, "project"), ws.paths(project).dir);
      await merge(join(dir, "archive"), ws.storage.archiveDir(project), 1);
      // Content-addressed: an object stored again meanwhile is the same bytes. The marks of the cleanup start over.
      await fs.rm(join(dir, "store", ".sweep.json"), {force: true});
      await merge(join(dir, "store"), ws.storage.storeDir(project), 2);
    });
    for (const chat of state.chats ?? []) {
      const info = await this.chatInfo(chat);
      if (info?.removed === id) await writeAtomic(this.mapping(chat), {project});
    }
    // state.json goes first: from here on the entry is no longer in the trash; what is left is removed.
    await fs.rm(join(dir, "state.json"), {force: true});
    await fs.rm(dir, {recursive: true, force: true});
    ws.storage.cache.delete(project);
  }

  async describe(id, state) {
    const dir = this.trashDir(id);
    return {id, project: state.project, state: state.state, reason: state.reason ?? "deleted", user: state.user ?? null,
      trashedAt: state.trashedAt, purgeAt: state.purgeAt, chats: state.chats ?? [], bytes: await folderBytes([dir])};
  }

  /** Entries of the project trash (of one project, or all). */
  async trash(project = null) {
    const items = [];
    for (const id of await list(join(this.root, "trash", "projects"))) {
      const m = TRASH_ID.exec(id);
      if (!m || (project && Number(m[1]) !== project)) continue;
      const state = await readJson(join(this.trashDir(id), "state.json"));
      if (state?.state === "trashed") items.push(await this.describe(id, state));
    }
    return items.sort((a, b) => b.trashedAt - a.trashedAt);
  }

  // ---------- the final removal: only by the term, only from the executor's own housekeeping ----------

  async housekeeping(now = Date.now()) {
    const ws = this.ws, done = {purgedProjects: 0, purgedChats: 0, unfinished: 0};
    const purge = async (path, label) => {
      const gone = join(this.root, "trash", ".purge-" + label + "-" + randomBytes(6).toString("hex"));
      await fs.rename(path, gone);
      await fs.rm(gone, {recursive: true, force: true});
    };
    for (const id of await list(join(this.root, "trash", "projects"))) {
      const m = TRASH_ID.exec(id);
      if (!m) continue;
      const project = Number(m[1]), dir = this.trashDir(id);
      await ws.lock("p" + project, async () => {
        const state = await readJson(join(dir, "state.json"));
        if (!state) {
          // Written before anything is moved: a folder without it holds nothing yet.
          if (Date.now() - ((await fs.lstat(dir).catch(() => null))?.mtimeMs ?? 0) > HOUR) { await fs.rm(dir, {recursive: true, force: true}); done.unfinished++; }
          return;
        }
        if (state.state === "trashing") return this.settleTrash(id, state);
        if (state.state === "restoring") return this.settleRestore(id, state);
        if (state.state === "trashed" && Number(state.purgeAt) <= now) {
          await purge(dir, id);
          done.purgedProjects++;
          this.log?.info("workspace.project.purged", {project, trash: id, reason: state.reason});
        }
      });
    }
    for (const name of await list(this.chatTrash())) {
      const dir = join(this.chatTrash(), name), state = await readJson(join(dir, "state.json"));
      if (!state && Date.now() - ((await fs.lstat(dir).catch(() => null))?.mtimeMs ?? 0) > HOUR) { await fs.rm(dir, {recursive: true, force: true}); done.unfinished++; continue; }
      if (state && Number(state.purgeAt) <= now) { await purge(dir, "chat-" + name); done.purgedChats++; this.log?.info("workspace.chat.purged", {project: state.project, chat: state.chat}); }
    }
    // A removal a crash interrupted.
    for (const name of await list(join(this.root, "trash"))) {
      if (name.startsWith(".purge-")) await fs.rm(join(this.root, "trash", name), {recursive: true, force: true});
    }
    return done;
  }

  // ---------- files from the old CRM database (step З1в-7) ----------

  /**
   * Files of the project kept in the CRM database before working folders: one commit «Перенос из базы CRM» on main.
   * A file already in the project with the same content is skipped; with another content the project's file is kept
   * and the database's version goes to `from-database/<path>`. Repeating the same import changes nothing.
   * `files`: [{path, content: Buffer}].
   */
  async importFiles(project, {files, user, subject}) {
    const ws = this.ws, cfg = ws.config;
    if (!Array.isArray(files) || !files.length || files.length > 1000) throw new WorkspaceError(400, "Список файлов для переноса — от 1 до 1000 файлов.");
    const items = files.map(f => {
      if (!Buffer.isBuffer(f?.content)) throw new WorkspaceError(400, "Нет содержимого файла.");
      if (f.content.length > cfg.maxFileBytes) throw new WorkspaceError(413, "Файл слишком большой для проекта: " + String(f.path).slice(0, 80));
      return {path: cleanPath(f.path), content: f.content, sha: blobSha(f.content)};
    });
    const total = items.reduce((sum, f) => sum + f.content.length, 0);
    await ws.storage.room(project, total * 2, "места для переносимых файлов нет", {history: total});
    return ws.taken(project, () => ws.lock("p" + project, async () => {
      const p = await ws.ensureProject(project);
      const before = await ws.rev(p.bare, "refs/heads/main");
      const result = {added: [], same: [], conflicts: []};
      const put = async (path, content) => {
        const {abs, stat} = await resolveInside(p.current, path);
        if (stat?.isDirectory()) throw new WorkspaceError(409, "По этому пути находится папка: " + path);
        const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
        if (parent) { await fs.mkdir(join(p.current, ...parent.split("/")), {recursive: true}); await resolveInside(p.current, parent, {mustExist: true}); }
        const temp = join(p.tmp, "import-" + randomBytes(8).toString("hex"));
        await fs.writeFile(temp, content, {flag: "wx", mode: 0o600});
        await fs.rename(temp, abs);
        await ws.git(p.main, ["add", "--", ":(literal)" + path]);
      };
      for (const item of items) {
        const entry = await ws.entry(p.bare, "refs/heads/main", item.path);
        if (entry?.type === "file" && entry.sha === item.sha) { result.same.push(item.path); continue; }
        if (!entry) { await put(item.path, item.content); result.added.push(item.path); continue; }
        const aside = "from-database/" + item.path;
        const there = await ws.entry(p.bare, "refs/heads/main", aside);
        if (there?.type === "file" && there.sha === item.sha) { result.same.push(item.path); continue; }
        if (there) throw new WorkspaceError(409, "Файл «" + item.path + "» есть в проекте и в from-database/ с другим содержимым — перенос остановлен.");
        await put(aside, item.content);
        result.conflicts.push({path: item.path, savedAs: aside});
      }
      const staged = await ws.git(p.main, ["diff", "--cached", "--quiet"], {ok: [0, 1]});
      if (staged.code === 0) return {state: "nothing", project, main: before, ...result};
      const who = Number.isSafeInteger(user) && user > 0 ? {name: "user " + user, email: "user-" + user + "@skeeks-ai.invalid"} : undefined;
      await ws.git(p.main, ["commit", "-q", "--no-verify", "-F", "-"], {input: (subject || "Перенос из базы CRM") + "\n", author: who});
      const after = await ws.rev(p.bare, "refs/heads/main");
      ws.storage.cache.delete(project);
      this.log?.info("workspace.imported", {project, added: result.added.length, conflicts: result.conflicts.length, same: result.same.length});
      return {state: "imported", project, previous: before, main: after, changes: await ws.changes(p.bare, before, after), ...result};
    }));
  }
}
