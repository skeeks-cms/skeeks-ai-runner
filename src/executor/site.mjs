import {createHash} from "node:crypto";
import {extname} from "node:path";
import {capturePreview} from "./browser-worker.mjs";
import {siteFetch} from "./targets.mjs";
import {phoneAgent} from "./browser-guard.mjs";
import {MAX_SOURCE, pictureNote, webPicture} from "./pictures.mjs";
import {imageInfo} from "../images/index.mjs";
import {typeset} from "./typeset.mjs";
import {cleanPath, openFile, resolveInside} from "./workspace/paths.mjs";
import {scriptAlone, scriptsWait} from "./page-scripts.mjs";

/**
 * The project's site as a target of a run (README, «Цели поручения»): looking at its pages and sending files of the draft to
 * it. A sending is a write: the tool only keeps the bytes and proposes, the run made by the employee's button does it.
 */
/** The largest file cms_storage_file_upload takes (skeeks/cms-mcp CmsStorageFileService::MAX_SIZE). */
const MAX_FILE = 20 * 1048576;
const MAX_PAGE = 500 * 1024;
/** Scripts the storage of a site refuses anyway. */
const SCRIPT = /\.(php\d?|phtml|pht|phar|phps|cgi|pl|py|sh|asp|aspx|jsp|shtml|htaccess|htpasswd)$/i;

let shots = 0;
/** Opens a published page of the site in the executor's browser. The key of the site is not needed and not sent. */
export async function previewSite(s, {site_path: path, ...args}) {
  const target = s.run.targets.site, stand = s.run.service.sites?.stand === true;
  if (typeof path !== "string" || !/^\/(?!\/)[^\s\\#]{0,500}$/.test(path)) throw new Error("site_path — путь страницы на сайте проекта, например / или /about.");
  const url = new URL(path, target.origin);
  if (url.origin !== target.origin) throw new Error("Открыть можно только страницу сайта проекта.");
  s.run.ensureContact();
  // A site with a domain of its own sends visitors of the technical address there; the header asks for the page here. A site gives a
  // phone its own header by the name of the browser.
  const response = await siteFetch(url, {timeoutMs: 30000, maxBytes: 5 * 1048576, stand,
    headers: {"x-skeeks-site-preview": "1", ...(args.viewport === "phone" ? {"user-agent": phoneAgent("")} : {})}});
  if (!response.ok) throw new Error("Страница «" + path + "» не открылась (HTTP " + response.status + ").");
  if (!/^text\/html\b/i.test(response.headers.get("content-type"))) throw new Error("По адресу «" + path + "» не страница, а файл.");
  s.run.event("Открываю страницу сайта «" + path + "» в браузере · " + (args.viewport === "phone" ? "телефон" : "компьютер"), "tool");
  // Numbers far from the sections': the service accepts only names of this form.
  return capturePreview({...args, tree_id: 800000000 + (++shots)}, await response.text(), target.origin, url.href,
    {...s.options.browser, fetch: (address, options) => siteFetch(address, {...options, stand})});
}

/** What of an HTML file goes into a section: the body with the styles of the head, or the whole file when it is a fragment. */
export function pageContent(html) {
  const text = html.replace(/^\uFEFF/, "");
  const body = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(text);
  if (!body) return text.replace(/<!doctype[^>]*>/i, "").replace(/<\/?html\b[^>]*>/gi, "").trim();
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(text)?.[1] ?? "";
  return [...(head.match(/<style\b[\s\S]*?<\/style\s*>/gi) ?? []), body[1].trim()].join("\n");
}

/** Files of the draft the page refers to: on the site these addresses lead nowhere. */
export function localReferences(html) {
  const found = [...html.matchAll(/\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi), ...html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map(m => m[1].trim());
  return [...new Set(found.filter(ref => ref && !/^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(ref) && /\.[a-z0-9]{2,5}(?:[?#].*)?$/i.test(ref)))];
}

/**
 * Prepares a sending; returns {args — what the employee reads, blob — where the bytes are kept, content, attachment, note} or a text
 * of refusal. A picture is made ready for a web page here (pictures.mjs), unless `original`.
 */
export async function preparePublish(s, {path, tree_id, parent_id, name, publish, original}) {
  const rel = cleanPath(path);
  if (!s.blobs || !s.workspace) return "Хранилище файлов на исполнителе не настроено: отправить файл на сайт нельзя.";
  const {abs, stat} = await resolveInside(s.workspace.draftDir, rel, {mustExist: true});
  if (!stat?.isFile()) return "Это не файл рабочей папки.";
  const page = tree_id !== undefined || parent_id !== undefined;
  if (tree_id !== undefined && parent_id !== undefined) return "Укажи одно: tree_id — заменить содержимое раздела, parent_id — создать новый раздел внутри него.";
  if (parent_id !== undefined && !String(name ?? "").trim()) return "Для нового раздела укажи name — его название.";
  if (page && !/\.html?$/i.test(rel)) return "В раздел отправляется HTML-страница. Файл другого вида отправь без tree_id и parent_id — он ляжет в хранилище сайта.";
  if (!page && SCRIPT.test(rel)) return "Файлы такого вида сайт не принимает.";
  const alone = page ? null : scriptAlone(s, rel);
  if (alone) return alone;
  const limit = Math.min(s.blobs.maxBytes, page ? MAX_PAGE : MAX_FILE);
  const tooLarge = (page ? "Страница" : "Файл") + " больше " + (page ? "500 КБ" : Math.floor(limit / 1048576) + " МБ") + " — на сайт так не отправить. " + (page ? "Картинки не вставляй в HTML, отправь их файлами." : "Уменьши файл.");
  if (stat.size > (page || original === true || !/\.(png|jpe?g|webp)$/i.test(rel) ? limit : MAX_SOURCE)) return tooLarge;
  if (!stat.size) return "Файл пустой.";
  const {handle} = await openFile(abs);
  let content;
  try { content = await handle.readFile(); } finally { await handle.close(); }
  let fileName = rel.split("/").pop(), note = "";
  if (!page) {
    const ready = await webPicture(s, fileName, content, {original: original === true});
    ({name: fileName, content} = ready);
    note = pictureNote(ready.changed);
    if (content.length > limit) return tooLarge;
  } else {
    const html = content.toString("utf8"), local = localReferences(pageContent(html)), waits = s.run.auto ? null : scriptsWait(html);
    if (waits) return waits;
    if (!pageContent(html)) return "В HTML-файле нет содержимого страницы.";
    if (local.length) return "Страница ссылается на файлы рабочей папки, на сайте их не будет: " + local.slice(0, 10).join(", ") + ". Сначала отправь их через site_publish, затем поставь в HTML адреса, которые вернул сайт.";
  }
  // The proposed bytes are kept by their content and shown with the answer: a later change of the file changes nothing here.
  let stored;
  try { stored = await s.blobs.put(s.run.project.id, content); }
  catch (error) { if (error?.status === 507 || error?.status === 413) return error.message; throw error; }
  const shown = page ? null : imageInfo(content);
  return {note, args: {path: rel, size: content.length, ...(shown ? {width: shown.width, height: shown.height} : {}), ...(fileName !== rel.split("/").pop() ? {file: fileName} : {}), ...(tree_id !== undefined ? {tree_id} : {}), ...(parent_id !== undefined ? {parent_id, name: String(name).trim().slice(0, 200), publish: publish === true} : {})},
    blob: stored, content, attachment: {name: fileName, kind: "file", path: rel, ...stored}};
}

/** The kept bytes of a confirmed sending, whatever became of the file since. */
export async function storedFile(s, blob) {
  const refuse = message => Object.assign(new Error(message), {status: 409, reason: message});
  let content;
  try { content = await s.blobs.get(s.run.project.id, blob?.key); }
  catch (error) { if ([400, 404].includes(error?.status)) throw refuse("Подготовленного файла больше нет в хранилище. Подготовьте отправку заново."); throw error; }
  if (content.length !== blob.size || createHash("sha256").update(content).digest("hex") !== blob.sha256) throw refuse("Подготовленный файл повреждён. Подготовьте отправку заново.");
  return content;
}

/** The confirmed sending: exactly the bytes shown with the proposal. */
export async function publish(s, target, p) {
  const content = await storedFile(s, p.blob);
  const {tool, args, send, timeoutMs} = sending(p.args, content);
  return (await s.run.call(target, "/tools/" + tool, {...args, ...send}, {}, timeoutMs)).data;
}

/** The operation of the site a sending comes to: {tool, args, file?, send?, timeoutMs} (acts.mjs, act). */
export function sending({path, file, tree_id, parent_id, name, publish: published}, content) {
  if (tree_id === undefined && parent_id === undefined) return uploading(file ?? path.split("/").pop(), content);
  const attributes = {description_full: typeset(pageContent(content.toString("utf8"))), description_full_type: "html"};
  return {tool: tree_id !== undefined ? "cms_tree_update" : "cms_tree_create", timeoutMs: 60000,
    args: tree_id !== undefined ? {id: tree_id, attributes} : {parent_id, name, publish: published === true, attributes}};
}

/** An upload: the service learns the name, the size and, of a picture made of text and of a script, the text; the bytes go to the site only. */
export function uploading(filename, content, rest = {}) {
  // 200 KB a second is enough for the slowest link we saw; the run's heartbeat goes on meanwhile.
  return {tool: "cms_storage_file_upload", args: {...rest, filename}, send: {base64: content.toString("base64")}, timeoutMs: 20000 + Math.ceil(content.length / 200),
    file: {name: filename, size: content.length, ...([".svg", ".js"].includes(extname(String(filename)).toLowerCase()) && content.length <= MAX_PAGE ? {text: content.toString("utf8")} : {})}};
}

/** What the site says of the made record, for the link under the answer: its own path only, the service adds the address. */
export function siteRecord(tool, done) {
  const id = Number(done?.id);
  if (typeof done?.url !== "string" || !done.url) return null;
  let path;
  try { path = new URL(done.url, "https://site.invalid").pathname; } catch { return null; }
  const file = tool === "cms_storage_file_upload" || typeof done.mime_type === "string";
  return {tool, target: "site", path, ...(Number.isSafeInteger(id) && id > 0 ? {id} : {}), ...(file ? {file: true} : {})};
}

