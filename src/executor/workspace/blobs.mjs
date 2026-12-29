import {promises as fs} from "node:fs";
import {join} from "node:path";
import {createHash, randomBytes} from "node:crypto";
import {WorkspaceError, openFile} from "./paths.mjs";

/**
 * Attachments and screenshots outside the service database (technical project, sections 2.1 and 4.4):
 * the store of the executor, by project and content.
 *
 *   <root>/store/<project>/<sha256[0:2]>/<sha256>
 *
 * A stored file is addressed by its key «<project>/<sha256>»; the service keeps the key with the name,
 * size and sha256 of an attachment and never learns where the file lies. Content is immutable: the same
 * bytes of a project are kept once. The service checks who may read an attachment before it asks; the
 * executor checks the key and that it belongs to the project of the request.
 *
 * Objects are removed only by the store's cleanup with the CRM's list of live keys (storage.mjs, sweep): the
 * executor never decides by itself that an attachment is dead.
 */
const KEY = /^([0-9]{1,12})\/([0-9a-f]{64})$/;

export class Blobs {
  /**
   * `hooks` (from the workspaces): lock(key, fn) — the lock a put shares with the store's cleanup (storage.mjs,
   * sweep); room(project, bytes, options) — takes the bytes or throws 507
   * when the project or its company has no room; failed(project) — the write they were taken for has not come out.
   */
  constructor(root, maxBytes, hooks = {}) {
    this.root = join(root, "store");
    this.maxBytes = maxBytes;
    this.hooks = hooks;
  }

  static key(project, sha) { return project + "/" + sha; }

  /** {project, sha} of a key of this project; 400 for a malformed key, 404 for another project's key. */
  parse(project, key) {
    const match = KEY.exec(String(key ?? ""));
    if (!match) throw new WorkspaceError(400, "Некорректный ключ файла.");
    if (Number(match[1]) !== Number(project)) throw new WorkspaceError(404, "Файл не найден.");
    return {project: Number(match[1]), sha: match[2]};
  }

  path(project, sha) { return join(this.root, String(project), sha.slice(0, 2), sha); }

  /** Stores bytes for a project; returns {key, sha256, size}. */
  async put(project, content, options) {
    if (!Buffer.isBuffer(content)) throw new WorkspaceError(400, "Нет содержимого файла.");
    if (content.length > this.maxBytes) throw new WorkspaceError(413, "Файл больше " + Math.round(this.maxBytes / 1048576) + " МБ.");
    const sha = createHash("sha256").update(content).digest("hex");
    const path = this.path(project, sha);
    const answer = {key: Blobs.key(project, sha), sha256: sha, size: content.length};
    const lock = this.hooks.lock ?? ((key, fn) => fn());
    return lock("s" + project, async () => {
      try {
        if ((await fs.stat(path)).size === content.length) {
          // The same bytes stored again: the object is live again for the store's cleanup (its time is the mark).
          const now = new Date();
          await fs.utimes(path, now, now);
          return answer;
        }
      } catch {}
      await this.hooks.room?.(project, content.length, options);
      try {
        await fs.mkdir(join(this.root, String(project), sha.slice(0, 2)), {recursive: true, mode: 0o700});
        const temp = path + ".tmp-" + randomBytes(6).toString("hex");
        await fs.writeFile(temp, content, {flag: "wx", mode: 0o600});
        await fs.rename(temp, path);
      } catch (error) { this.hooks.failed?.(project); throw error; }
      return answer;
    });
  }

  /** The bytes of a key of this project. */
  async get(project, key) {
    const {sha} = this.parse(project, key);
    let handle;
    try { ({handle} = await openFile(this.path(project, sha))); }
    catch (error) { if (error instanceof WorkspaceError && error.status !== 404) throw error; throw new WorkspaceError(404, "Файл не найден в хранилище исполнителя."); }
    try { return await handle.readFile(); } finally { await handle.close(); }
  }
}
