import {promises as fs, existsSync} from "node:fs";
import {dirname, join} from "node:path";
import {randomBytes} from "node:crypto";
import {folderBytes} from "../sandbox/launch.mjs";
import {WorkspaceError, resolveInside} from "./paths.mjs";
import {ENGINE_FOLDERS} from "../../folder/index.mjs";

/**
 * A chat goes to another project (platform-plan crm/ai-projects.md, section 7; README, «Перенос чата в другой проект»):
 * its draft is made anew from the receiving project, the files the chat changed are laid over it, the engines' sessions
 * go with the chat, its attachments are copied into the receiving project's store.
 *
 *   <root>/moves/<chat>/new/         the new draft while it is being made (work, git, engine)
 *   <root>/moves/<chat>/state.json   written when `new` is ready: {state: "moving", chat, from, to, at, user}
 *   <root>/moves/<chat>/old/         the former draft on its way to the chat trash (retention.deletedChatDays)
 *
 * Rules:
 * - Until state.json exists nothing of the chat has changed: a crash or a refusal before it leaves the chat where it was
 *   and the unfinished folder is removed. After it the move is finished forward, every step safe to repeat — when the
 *   executor starts and before the next use of the chat (settle). A chat is never without its files.
 * - The history of the former project never gets into the new draft: files are copied, not Git objects.
 * - Nothing of the receiving project changes, only the draft: a file of the same name with other content is replaced in the
 *   draft (`replaced` — the employee sees it as a change and decides at the transfer); where the name is a folder there
 *   the chat's file goes to `from-chat/<path>` (`aside`). A deletion made in the chat is not repeated (`notDeleted`): the
 *   file of the same name here is another project's.
 * - Repeating a finished move answers the same «moved»: the service may have lost the answer.
 * - Locks: the chat's gate, «m<chat>», both projects in the order of their numbers, the chat.
 */
const NUM = /^[0-9]{1,12}$/;
const SHA = /^[0-9a-f]{64}$/;
const HOUR = 3600000, DAY = 24 * HOUR;
export const ASIDE = "from-chat";

const list = async dir => { try { return await fs.readdir(dir); } catch { return []; } };
const readJson = async path => { try { return JSON.parse(await fs.readFile(path, "utf8")); } catch { return null; } };
async function writeAtomic(path, value) {
  const temp = path + ".tmp-" + randomBytes(6).toString("hex");
  await fs.writeFile(temp, JSON.stringify(value), {mode: 0o600});
  await fs.rename(temp, path);
}
async function rename(from, to) {
  if (!existsSync(from) || existsSync(to)) return false;
  await fs.rename(from, to);
  return true;
}

export class Moves {
  constructor(ws) { this.ws = ws; }

  get root() { return join(this.ws.root, "moves"); }
  dir(chat) { return join(this.root, String(chat)); }
  journal(chat) { return join(this.dir(chat), "state.json"); }

  /** At start, before anything is served: begun moves are finished, unfinished preparations removed. */
  async init() {
    await fs.mkdir(this.root, {recursive: true, mode: 0o700});
    for (const name of await list(this.root)) if (NUM.test(name)) await this.settle(Number(name), {clean: true});
  }

  /** Finishes a move of the chat a crash or an error interrupted; false when there is none. */
  async settle(chat, {clean = false} = {}) {
    if (!existsSync(this.dir(chat)) || (!clean && !existsSync(this.journal(chat)))) return false;
    return this.ws.lock("m" + chat, async () => {
      const state = await readJson(this.journal(chat));
      if (state?.state !== "moving") {
        if (clean) await fs.rm(this.dir(chat), {recursive: true, force: true});
        return false;
      }
      await this.both(state.from, state.to, () => this.finish(state));
      return true;
    });
  }

  /** Moves that concern the project are finished before it goes to the trash. */
  async settleProject(project) {
    for (const name of await list(this.root)) {
      const state = NUM.test(name) ? await readJson(this.journal(Number(name))) : null;
      if (state && (state.from === project || state.to === project)) await this.settle(Number(name));
    }
  }

  async housekeeping() {
    for (const name of await list(this.root)) {
      if (!NUM.test(name) || this.ws.busy(Number(name))) continue;
      const at = (await fs.lstat(this.dir(Number(name))).catch(() => null))?.mtimeMs ?? Date.now();
      await this.settle(Number(name), {clean: Date.now() - at > HOUR});
    }
  }

  both(a, b, fn) {
    const [first, second] = a < b ? [a, b] : [b, a];
    return this.ws.lock("p" + first, () => this.ws.lock("p" + second, fn));
  }

  /**
   * `attachments` — sha256 of every object the chat has in the former project's store (the service knows them). Returns
   * {state: "moved", project, chat, draft: summary|null, replaced, aside, notDeleted, attachments, missing, already?}.
   */
  async move(from, chat, {to, user, attachments = []} = {}) {
    const ws = this.ws;
    if (!Number.isSafeInteger(to) || to < 1 || to === from) throw new WorkspaceError(400, "Некорректный проект-получатель.");
    if (!Array.isArray(attachments) || attachments.length > 10000 || attachments.some(s => typeof s !== "string" || !SHA.test(s))) {
      throw new WorkspaceError(400, "Список вложений чата — sha256 объектов хранилища.");
    }
    if (ws.busy(chat)) throw new WorkspaceError(409, "В этом чате сейчас выполняется поручение — дождитесь его окончания.", {reason: "busy"});
    const gate = await ws.enter(chat, "move");
    try {
      await this.settle(chat);
      return await ws.lock("m" + chat, async () => {
        const info = await ws.lifecycle.chatInfo(chat);
        if (info?.removed) throw ws.lifecycle.removedError(info);
        if (info && info.project !== from && info.project !== to) throw new WorkspaceError(409, "Чат относится к другому проекту.", {reason: "project"});
        // Copied first: an object nobody lists yet is only a candidate of the two-pass cleanup.
        const stored = await this.copyAttachments(from, to, attachments);
        const answer = {state: "moved", project: to, chat, replaced: [], aside: {}, notDeleted: [], ...stored};
        if (!info || info.project === to) return {...answer, draft: info ? await this.summary(to, chat) : null, already: info ? true : undefined};
        await ws.storage.restore(from, chat);
        return this.both(from, to, () => ws.lock("c" + chat, async () => {
          const p = ws.paths(from, chat);
          if (!existsSync(join(p.draftGit, "HEAD")) || !(await ws.rev(p.d, "HEAD"))) {
            // The chat never got a whole draft: there is nothing to carry.
            await fs.rm(p.chatDir, {recursive: true, force: true});
            await fs.rm(ws.lifecycle.mapping(chat), {force: true});
            return {...answer, draft: null};
          }
          try { Object.assign(answer, await this.prepare(p, to, user)); }
          catch (error) { await fs.rm(this.dir(chat), {recursive: true, force: true}); throw error; }
          const state = {state: "moving", chat, from, to, at: Date.now(), user: user ?? null};
          await writeAtomic(this.journal(chat), state);
          await this.finish(state);
          this.ws.log?.info("workspace.chat.moved", {project: to, from, chat, files: answer.files, replaced: answer.replaced.length || undefined,
            aside: Object.keys(answer.aside).length || undefined, attachments: stored.attachments || undefined});
          return {...answer, draft: await ws.summary(ws.paths(to, chat))};
        }));
      });
    } finally {
      ws.leave(chat, gate);
    }
  }

  async summary(project, chat) {
    const ws = this.ws, p = ws.paths(project, chat);
    await ws.storage.restore(project, chat);
    return existsSync(join(p.draftGit, "HEAD")) ? ws.lock("c" + chat, () => ws.summary(p)) : null;
  }

  other(from, to) { const spaces = this.ws.spaces; return spaces.of(from) !== spaces.of(to); }

  async copyAttachments(from, to, shas) {
    let attachments = 0, missing = 0;
    for (const sha of new Set(shas)) {
      let content;
      try { content = await this.ws.blobs.get(from, from + "/" + sha); }
      catch (error) { if (error?.status !== 404) throw error; content = null; }
      if (content === null) {
        // A repeated move: the object is in the receiving project already.
        if (!existsSync(this.ws.blobs.path(to, sha))) missing++;
        continue;
      }
      // From one project of a company to another: its place stays the same once the source is cleaned.
      await this.ws.blobs.put(to, content, {space: this.other(from, to)});
      attachments++;
    }
    return {attachments, missing};
  }

  /** The new draft in moves/<chat>/new: a clone of the receiving project with the chat's own changes over it. */
  async prepare(p, to, user) {
    const ws = this.ws, chat = p.chat, dir = this.dir(chat);
    await ws.removeLinks(p.draft);
    await ws.recoverDraft(p);
    await ws.commitAll(p.d, {subject: "Изменения вне поручения", user, chat});
    const main = await ws.fetchMain(p), head = await ws.rev(p.d, "HEAD");
    // The same files a transfer would take: changed in the chat and different from its project now.
    const differ = new Set(await ws.names(p.d, main, head));
    const changed = (await ws.changes(p.d, await ws.mergeBase(p.d, head, main), head)).filter(c => differ.has(c.path) && c.kind !== "link");
    const dropped = await ws.storage.ignored(p);

    const target = await ws.ensureProject(to), usage = await ws.storage.usage(to);
    const bytes = changed.reduce((sum, c) => sum + c.size * 2, 0) + usage.parts.repo + usage.parts.current + await folderBytes(ENGINE_FOLDERS.map(name => join(p.chatDir, name)));
    await ws.storage.room(to, bytes, "места для файлов переносимого чата нет", {space: this.other(p.project, to)});
    await fs.rm(dir, {recursive: true, force: true});
    const fresh = join(dir, "new"), work = join(fresh, "work"), git = join(fresh, "git"), d = {gitDir: git, workTree: work};
    await fs.mkdir(join(fresh, "engine"), {recursive: true, mode: 0o700});
    await ws.cloneDraft({repo: target.repo, draft: work, draftGit: git, d}, chat);

    const replaced = [], aside = {}, put = [];
    for (const c of changed.filter(c => c.op !== "delete")) {
      const {abs: source, stat} = await resolveInside(p.draft, c.path, {mustExist: true});
      if (!stat.isFile()) continue;
      const was = await ws.entry(target.bare, "refs/heads/main", c.path);
      if (was?.sha === c.sha) continue;
      let path = c.path, place = await this.place(work, path);
      if (!place) {
        path = ASIDE + "/" + c.path;
        place = await this.place(work, path);
        if (!place) throw new WorkspaceError(409, "Файл «" + c.path + "» некуда положить в проекте-получателе: такое имя занято папкой.", {reason: "files"});
        aside[c.path] = path;
      } else if (was) replaced.push(c.path);
      await fs.copyFile(source, place);
      put.push(path);
    }
    if (put.length) {
      await ws.git(d, ["add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], {input: put.map(path => ":(literal)" + path).join("\0")});
      const staged = await ws.git(d, ["diff", "--cached", "--quiet"], {ok: [0, 1]});
      if (staged.code === 1) {
        await ws.git(d, ["commit", "-q", "--no-verify", "-F", "-"], {input: "Файлы чата №" + chat + " из прежнего проекта\n\nSkeeks-AI-Chat: " + chat + "\n",
          author: Number.isSafeInteger(user) && user > 0 ? {name: "user " + user, email: "user-" + user + "@skeeks-ai.invalid"} : undefined});
      }
    }
    // What Git does not keep (node_modules, dist, .venv) stays behind; the next run of the chat is told.
    if (dropped.entries.length) await writeAtomic(join(git, "skeeks-ai-restored.json"), {movedAt: Date.now(), dropped});
    await fs.writeFile(join(fresh, "used"), String(Date.now()));
    return {files: put.length, replaced, aside, notDeleted: changed.filter(c => c.op === "delete").map(c => c.path)};
  }

  /** The place of a file in the new draft with its folders made, or null when a part of the path is taken by something else. */
  async place(work, path) {
    try {
      const {abs, stat} = await resolveInside(work, path);
      if (stat?.isDirectory()) return null;
      await fs.mkdir(dirname(abs), {recursive: true});
      return abs;
    } catch (error) {
      if (error instanceof WorkspaceError || ["EEXIST", "ENOTDIR"].includes(error.code)) return null;
      throw error;
    }
  }

  /** From state.json on: every step is done once, whoever repeats it. Under both project locks. */
  async finish(state) {
    const ws = this.ws, {chat, from, to} = state, dir = this.dir(chat), old = join(dir, "old"), fresh = join(dir, "new");
    const p = ws.paths(from, chat), t = ws.paths(to, chat);
    if (existsSync(fresh)) {
      await rename(p.chatDir, old);
      // The sessions of the engines are the chat's: they go on in the new draft.
      for (const name of ENGINE_FOLDERS) {
        if (!existsSync(join(old, name))) continue;
        await fs.rm(join(fresh, name), {recursive: true, force: true});
        await fs.rename(join(old, name), join(fresh, name));
      }
      // Nothing of this chat can live there; a leftover would keep the new draft out.
      await fs.rm(t.chatDir, {recursive: true, force: true});
      await fs.mkdir(dirname(t.chatDir), {recursive: true, mode: 0o700});
      await fs.rename(fresh, t.chatDir);
    }
    await writeAtomic(ws.lifecycle.mapping(chat), {project: to});
    if (existsSync(join(p.repo, "HEAD"))) await ws.git(p.bare, ["update-ref", "-d", "refs/heads/chat/" + chat], {ok: [0, 1, 128]});
    if (existsSync(old)) {
      // The former draft waits in the chat trash like a deleted chat's: a mistake costs nothing for a few days.
      const trash = join(ws.lifecycle.chatTrash(), from + "-" + chat + "-" + state.at);
      await fs.mkdir(trash, {recursive: true, mode: 0o700});
      await writeAtomic(join(trash, "state.json"), {project: from, chat, deletedAt: state.at, purgeAt: state.at + ws.storage.cfg.retention.deletedChatDays * DAY, movedTo: to});
      await rename(old, join(trash, "draft"));
    }
    await fs.rm(this.journal(chat), {force: true});
    await fs.rm(dir, {recursive: true, force: true});
    ws.storage.cache.delete(from);
    ws.storage.cache.delete(to);
  }
}
