import {promises as fs} from "node:fs";
import {join} from "node:path";
import {folderBytes} from "../sandbox/launch.mjs";
import {WorkspaceError} from "./paths.mjs";
import {human} from "./storage.mjs";

/**
 * The place of a company: one bound for all projects of a client's service together, above the bound of one project (storage.mjs).
 *
 * Who the projects belong to and how much their tariff gives only the service knows; how much they take only this side does. So the
 * service names the space — {id, limit, projects} — before every write it asks for (PUT /spaces/<id>) and at the start of a run
 * (agentStart.space), and nothing of it is kept here past a restart: the next write or the run delivered again names it anew. A project
 * nobody has named (the studio's own, an older service) has the bound of a project only.
 *
 * Counted: everything a project takes (Storage.measure) in all its projects — history, files, drafts, attachments, archive. Apart from it
 * — what lies in the trash: it cannot be taken away by hand, so counting it as used would leave a full company without a way to make
 * room. But then a company could fill its place, throw it away and fill it again: what is used and what is in the trash hold together no
 * more than TWICE the limit. Nothing is ever removed for the bound: reading, downloading and deleting go on, only adding stops.
 */
const TWICE = 2, MB = 1048576;
const list = async dir => { try { return await fs.readdir(dir); } catch { return []; } };
const date = at => new Date(at).toLocaleDateString("ru-RU", {day: "numeric", month: "long", timeZone: "Europe/Moscow"});

export class Spaces {
  constructor(ws) {
    this.ws = ws;
    this.items = new Map();
    this.owner = new Map();
    this.trashed = new Map();
  }

  /** What the service says of a space; limit null — no bound any more. Returns its state or null. */
  name(space) {
    const id = Number(space?.id), limit = space?.limit ?? null, projects = space?.projects;
    if (!Number.isSafeInteger(id) || id < 1 || (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) || !Array.isArray(projects) || projects.length > 100000
      || projects.some(p => !Number.isSafeInteger(p) || p < 1)) throw new WorkspaceError(400, "Некорректное описание места компании.");
    for (const project of this.items.get(id)?.projects ?? []) if (this.owner.get(project) === id) this.owner.delete(project);
    if (limit === null) { this.items.delete(id); return null; }
    const item = {id, limit, projects: new Set(projects)};
    this.items.set(id, item);
    for (const project of item.projects) this.owner.set(project, id);
    return item;
  }

  of(project) { return this.items.get(this.owner.get(project)) ?? null; }

  /** {used, limit, trash, trashUntil}: now, with the drafts of the runs that are going measured anew. */
  async state(space) {
    let used = 0;
    for (const project of space.projects) {
      const usage = await this.ws.storage.usage(project);
      for (const {chat} of [...usage.chats]) if (this.ws.busy(chat)) await this.ws.storage.refreshChat(project, chat);
      used += (this.ws.storage.cache.get(project) ?? usage).used;
    }
    const {bytes, until} = await this.trash(space);
    return {used, limit: space.limit, trash: bytes, trashUntil: until};
  }

  /** The trash of the space: an entry never changes, so it is measured once. */
  async trash(space) {
    let bytes = 0, until = null;
    const seen = new Set();
    for (const kind of ["projects", "chats"]) {
      for (const name of await list(join(this.ws.root, "trash", kind))) {
        const project = Number(/^([0-9]{1,12})-/.exec(name)?.[1]);
        if (!space.projects.has(project)) continue;
        const dir = join(this.ws.root, "trash", kind, name);
        let entry = this.trashed.get(dir);
        if (!entry) {
          let state = null;
          try { state = JSON.parse(await fs.readFile(join(dir, "state.json"), "utf8")); } catch {}
          entry = {project, bytes: await folderBytes([dir]), until: Number(state?.purgeAt) || null};
          // Still being filled — not remembered.
          if (kind === "chats" ? state && Date.now() - Number(state.deletedAt) > 60000 : state?.state === "trashed") this.trashed.set(dir, entry);
        }
        seen.add(dir);
        bytes += entry.bytes;
        if (entry.until && (until === null || entry.until < until)) until = entry.until;
      }
    }
    for (const [dir, entry] of this.trashed) if (space.projects.has(entry.project) && !seen.has(dir)) this.trashed.delete(dir);
    return {bytes, until};
  }

  /** How much more may be added. */
  static free(state) { return Math.max(0, Math.min(state.limit - state.used, TWICE * state.limit - state.used - state.trash)); }

  static full(state, what = null) {
    const byTrash = state.used < state.limit && TWICE * state.limit - state.used - state.trash <= state.limit - state.used;
    const text = byTrash
      ? "Добавить файлы пока нельзя: в корзине " + human(state.trash) + ", вместе с занятым местом это предел." + (state.trashUntil ? " Корзина начнёт освобождаться " + date(state.trashUntil) + "." : "")
      : (what ? what + ": занято " : "Место закончилось: занято ") + human(state.used) + " из " + human(state.limit) + " на все проекты." +
        " Удалите ненужные чаты, файлы или проекты либо перейдите на тариф, где места больше.";
    return new WorkspaceError(507, text + " Открывать и скачивать файлы можно.", {reason: "quota", scope: "space", used: state.used, quota: state.limit});
  }

  /** Room for `bytes` more of a project in the place of its company, or 507. Called by Storage.room under the lock of the space. */
  async room(space, bytes) {
    const state = await this.state(space);
    const free = Spaces.free(state);
    if (free < bytes || free === 0) throw Spaces.full(state, free > 0 ? "Не хватает места, нужно ещё " + human(bytes) : null);
    return state;
  }

  /**
   * The draft of a run grows past every check made before it, and runs of the company in other projects grow with it. Asked while the
   * engine works: the refusal, when the company is over its limit and this run is one of those that have added (a megabyte or more), else
   * null. A run that only talks is left alone.
   */
  async overrun(project, chat, startedWith) {
    const space = this.of(project);
    if (!space) return null;
    const own = await this.ws.storage.refreshChat(project, chat);
    if (own - startedWith < MB) return null;
    const state = await this.state(space);
    return Spaces.free(state) > 0 ? null : Spaces.full(state);
  }
}
