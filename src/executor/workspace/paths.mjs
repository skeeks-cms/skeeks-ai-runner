import {createHash} from "node:crypto";
import {constants, promises as fs} from "node:fs";
import {join, sep} from "node:path";

/**
 * Paths inside a workspace. A path from outside (the service, a file operation) is always relative,
 * POSIX-style ("site/index.html") and checked before it touches the disk:
 *
 * - no absolute paths, drive letters, backslashes, NUL or control characters;
 * - no "", ".", ".." segments and no segment named .git (any case);
 * - no characters Windows cannot store (<>:"|?*) and no segment ending with a dot or a space, so a
 *   project moves between Linux and Windows machines unchanged;
 * - on disk, no component of the path may be a link (symlink, Windows junction): the executor never
 *   follows a link an agent created, and the final open uses O_NOFOLLOW where the system has it.
 */
export class WorkspaceError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

const BAD_SEGMENT = /[<>:"|?*\\\u0000-\u001f\u007f]/;

/** Normalizes a relative path or throws 400; "" (the root) only with allowRoot. */
export function cleanPath(value, {allowRoot = false} = {}) {
  if (typeof value !== "string") throw new WorkspaceError(400, "Не указан путь.");
  let path = value.trim();
  if (path.endsWith("/")) path = path.slice(0, -1);
  if (path === "" || path === ".") {
    if (allowRoot) return "";
    throw new WorkspaceError(400, "Не указан путь.");
  }
  if (path.length > 1024) throw new WorkspaceError(400, "Слишком длинный путь.");
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.includes("\\")) throw new WorkspaceError(400, "Путь должен быть относительным, внутри папки.");
  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") throw new WorkspaceError(400, "Путь не может выходить за пределы папки.");
    if (segment.toLowerCase() === ".git") throw new WorkspaceError(400, "Служебная папка .git недоступна.");
    if (BAD_SEGMENT.test(segment) || /[. ]$/.test(segment) || segment.length > 255) throw new WorkspaceError(400, "Недопустимое имя «" + segment.slice(0, 80) + "».");
  }
  return segments.join("/");
}

/**
 * The absolute path of `rel` under `root` with every existing component checked by lstat: a link
 * anywhere on the way is refused. Missing components are allowed (for writes) unless mustExist.
 * Returns {abs, stat} — stat of the final component or null.
 */
export async function resolveInside(root, rel, {mustExist = false} = {}) {
  let current = root, stat = null;
  const segments = rel === "" ? [] : rel.split("/");
  for (let i = 0; i < segments.length; i++) {
    current = join(current, segments[i]);
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (mustExist) throw new WorkspaceError(404, "Файл не найден.");
      return {abs: join(root, ...segments), stat: null};
    }
    if (stat.isSymbolicLink()) throw new WorkspaceError(403, "Путь ведёт через ссылку — такие пути не открываются.");
    if (i < segments.length - 1 && !stat.isDirectory()) throw new WorkspaceError(400, "Часть пути не является папкой.");
  }
  if (!segments.length) stat = await fs.lstat(root);
  // The resolved form must stay under the root (a guard against anything lstat could not see).
  const realRoot = await fs.realpath(root), real = await fs.realpath(current);
  if (real !== realRoot && !real.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) throw new WorkspaceError(403, "Путь выходит за пределы папки.");
  return {abs: current, stat};
}

/** Opens a regular file for reading without following a final link. */
export async function openFile(abs) {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  const handle = await fs.open(abs, flags);
  const stat = await handle.stat();
  if (!stat.isFile()) { await handle.close(); throw new WorkspaceError(400, "Это не файл."); }
  return {handle, stat};
}

/** Git blob id of the content (the fingerprint the service keeps for a file). */
export const blobSha = buffer => createHash("sha1").update("blob " + buffer.length + "\0").update(buffer).digest("hex");

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;
const TEXT = /\.(html?|css|js|mjs|cjs|ts|tsx|jsx|json|md|txt|xml|csv|tsv|yml|yaml|php|py|sh|svg|ini|conf|env|log|sql|vue|scss|less)$/i;

/** text / image / other — by name, then by the first bytes when they are known. */
export function kindOf(path, head) {
  if (IMAGE.test(path)) return "image";
  if (TEXT.test(path)) return "text";
  if (head && head.length && !head.includes(0)) return "text";
  return "other";
}

/**
 * Links (symlinks, junctions) under `root`, not descending into them nor into `.git`.
 * Git on Windows walks into a junction as into a folder, so links are found by the executor itself.
 */
export async function findLinks(root, rel = "", found = []) {
  let entries;
  try { entries = await fs.readdir(rel ? join(root, rel) : root, {withFileTypes: true}); } catch { return found; }
  for (const entry of entries) {
    const path = rel ? rel + "/" + entry.name : entry.name;
    if (entry.name === ".git") continue;
    if (entry.isSymbolicLink()) { found.push(path); continue; }
    if (entry.isDirectory()) {
      const stat = await fs.lstat(join(root, path)).catch(() => null);
      if (stat?.isSymbolicLink()) found.push(path);
      else if (stat?.isDirectory()) await findLinks(root, path, found);
    }
  }
  return found;
}
