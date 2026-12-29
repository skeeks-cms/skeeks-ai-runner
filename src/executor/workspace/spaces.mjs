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
 * «Taken» is what a person sees and can clean: files of the projects, drafts of the chats, attachments, archived drafts. What he deletes is
 * free at once. The history of changes and the trash he can neither see nor take away, so they are not in it, but the disk holds them:
 * everything together is no more than CEILING limits (a file lies there twice, with its copy in the history; handed over to the project — three and four times; cleaned out and filled again — more). Nothing is ever removed for the bound: reading, downloading and deleting go on, only adding stops.
 */
const CEILING = 5, MB = 1048576;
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

  /** {used, hidden, limit, trash, trashUntil}: now, with the drafts of the runs that are going measured anew; hidden — the history. */
  async state(space) {
    let used = 0, hidden = 0;
    for (const project of space.projects) {
      const usage = await this.ws.storage.usage(project);
      for (const {chat} of [...usage.chats]) if (this.ws.busy(chat)) await this.ws.storage.refreshChat(project, chat);
      const now = this.ws.storage.cache.get(project) ?? usage;
      used += now.used - now.history;
      hidden += now.history;
    }
    const {bytes, until} = await this.trash(space);
    return {used, hidden, limit: space.limit, trash: bytes, trashUntil: until};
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

  /** What is left on the disk with the history and the trash. */
  static disk(state) { return CEILING * state.limit - state.used - state.hidden - state.trash; }

  /** How much more may be added. */
  static free(state) { return Math.max(0, Math.min(state.limit - state.used, Spaces.disk(state))); }

  static full(state, what = null, byDisk = Spaces.disk(state) < state.limit - state.used) {
    const text = byDisk
      ? "Добавить файлы пока нельзя: корзина и история изменений занимают " + human(state.trash + state.hidden) + "." + (state.trashUntil ? " Корзина начнёт освобождаться " + date(state.trashUntil) + "." : "")
      : (what ? what + ": занято " : "Место закончилось: занято ") + human(state.used) + " из " + human(state.limit) + " на все проекты." +
        " Удалите ненужные чаты, файлы или проекты либо перейдите на тариф, где места больше.";
    return new WorkspaceError(507, text + " Открывать и скачивать файлы можно.", {reason: "quota", scope: "space", used: state.used, quota: state.limit});
  }

  /** Room for `bytes` more of a project in the place of its company (`all` — on the disk, with the history), or 507. Called by Storage.room under the lock of the space. */
  async room(space, bytes, all = bytes) {
    const state = await this.state(space);
    const left = state.limit - state.used;
    if (left < bytes || left <= 0) throw Spaces.full(state, left > 0 ? "Не хватает места, нужно ещё " + human(bytes) : null, false);
    if (Spaces.disk(state) < all) throw Spaces.full(state, null, true);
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
