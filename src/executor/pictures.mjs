import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {EXTENSIONS, imageInfo} from "../images/index.mjs";

/**
 * Pictures on their way to the site (README, «Картинки для сайта»): the longest side at most SIDE, PNG and JPEG as WebP when that
 * is smaller; transparency and the turn of a photo stay, animation, SVG and icons of the site are not touched. It is done before
 * the sending is proposed or made, so the employee confirms the very file that goes. Whatever fails, the original goes.
 */
export const SIDE = 1920;
/** A larger file is not worth the memory of the machine. */
export const MAX_SOURCE = 60 * 1048576;
/** Below this there is nothing to win, and a site refuses pictures of sections under a kilobyte. */
const SMALL = 10240;
const ICON = /(^|[-_. ])(favicon|apple-touch-icon|android-chrome|mstile|maskable|icon-?\d+(x\d+)?)([-_. ]|$)/i;
/** Files other services read as well — a logo in letters, a card of a link: their format stays, only the size changes. */
const FORMAT_KEPT = /(^|[-_. ])(logo|logotype|логотип|og-?image|share|social)([-_. ]|\d|$)/i;

let line = Promise.resolve();
/** One at a time for the machine: a large photo takes a few hundred megabytes. */
const oneByOne = call => { const next = line.then(call); line = next.catch(() => {}); return next; };

function convert(python, content, side, mode, bytes = 0) {
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ["-P", fileURLToPath(new URL("./pictures.py", import.meta.url)), String(side), mode, String(bytes)], {windowsHide: true, stdio: ["pipe", "pipe", "ignore"]});
    const chunks = [];
    const timer = setTimeout(() => proc.kill(), 45000);
    proc.stdout.on("data", chunk => chunks.push(chunk));
    proc.on("error", error => { clearTimeout(timer); reject(error); });
    proc.on("close", () => {
      clearTimeout(timer);
      const all = Buffer.concat(chunks), end = all.indexOf(10);
      try { resolve({head: JSON.parse(all.subarray(0, end).toString("utf8")), body: all.subarray(end + 1)}); } catch { reject(new Error("no picture came back")); }
    });
    proc.stdin.on("error", () => {});
    proc.stdin.end(content);
  });
}

/** {name, content, changed: null | {from, to}}: `changed` — what the engine is told of. `original` — send as it is. */
export async function webPicture(s, name, content, {original = false} = {}) {
  const same = {name, content, changed: null}, info = imageInfo(content);
  if (original || !info || ICON.test(name)) return same;
  const large = Math.max(info.width, info.height) > SIDE;
  if (!large && (content.length < SMALL || info.format === "webp")) return same;
  try {
    const {head, body} = await oneByOne(() => convert(s.options.python, content, SIDE, FORMAT_KEPT.test(name) ? "keep" : "webp"));
    if (head.same) {
      if (["pillow", "error", "pixels"].includes(head.same)) s.run.log.warn("picture.same", {run: s.run.id, reason: head.error ?? head.same, bytes: content.length});
      return same;
    }
    const made = imageInfo(body);
    if (body.length !== head.size || !made || made.width !== head.width || made.height !== head.height || Math.max(made.width, made.height) > SIDE) throw new Error("another picture came back");
    const renamed = made.format === info.format ? name : name.replace(/\.[A-Za-z0-9]{1,5}$/, "") + "." + EXTENSIONS[made.format];
    return {name: renamed, content: body, changed: {from: {name, width: info.width, height: info.height, bytes: content.length}, to: {name: renamed, width: made.width, height: made.height, bytes: body.length}}};
  } catch (error) {
    s.run.log.warn("picture.failed", {run: s.run.id, error});
    return same;
  }
}
/**
 * A made picture for a place on the page: WebP not heavier than `bytes` — quality goes down first, then the size. `focus` — [left, right, top, bottom] of the part
 * that holds most of the detail, in shares of the picture: what must not be cut off on a phone. Without Pillow the picture goes as it is, without a focus.
 */
export async function forSite(s, content, {side, bytes}) {
  const info = imageInfo(content);
  try {
    const {head, body} = await oneByOne(() => convert(s.options.python, content, side, "site", bytes)), made = imageInfo(body);
    if (head.same || made?.format !== "webp" || body.length !== head.size) throw new Error("no picture for the site: " + (head.error ?? head.same ?? "another one came back"));
    return {content: body, format: "webp", width: made.width, height: made.height, focus: Array.isArray(head.focus) ? head.focus : null};
  } catch (error) {
    s.run.log.warn("picture.failed", {run: s.run.id, error});
    return {content, format: EXTENSIONS[info.format], width: info.width, height: info.height, focus: null};
  }
}
/** The change in a sentence for the engine. */
export const pictureNote = changed => changed ? "Картинка подготовлена для сайта: " + changed.from.name + " " + changed.from.width + "×" + changed.from.height + " → " + changed.to.name + " " + changed.to.width + "×" + changed.to.height + ", "
  + Math.max(1, Math.round(changed.to.bytes / 1024)) + " КБ вместо " + Math.max(1, Math.round(changed.from.bytes / 1024)) + "." : "";
