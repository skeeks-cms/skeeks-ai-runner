import {Stop} from "./run.mjs";
import {siteFetch} from "./targets.mjs";

/**
 * Does a page of the project's site still open for a visitor after a change (README, «Проверка страницы после записи»)?
 *
 * Remembered before the change (openPages, kept with the former state), looked at after it (brokenPage). A page that opened and
 * now fails is failed twice, a pause apart, before anything is concluded. An overloaded site is not a broken page: 502, 503, 504,
 * 429, silence and an error of the whole site are told apart by another page. A redirect, 404 and a page broken before us say
 * nothing against the change.
 */
const PAUSE = 1500;
/** What PHP prints into a page when it dies there (display_errors): the page is cut short, its status may still be 200. */
const FATAL = /(?:<b>|PHP )(?:Fatal error|Parse error|Recoverable fatal error)(?:<\/b>)?:\s[\s\S]{1,4000}? in (?:<b>)?[^<>\n]{1,400}(?:<\/b>)? on line (?:<b>)?\d+/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** {kind: opens|error|overload|other, why}. `quoted` — the texts written now speak of PHP errors themselves. */
async function look(s, target, path, quoted = false) {
  // A stop does not cut this short: a change that was made is looked at and told.
  s.run.ensureContact();
  let response;
  try {
    // A site with a domain of its own sends visitors of the technical address there; the header asks for the page here.
    response = await siteFetch(new URL(path, target.origin), {timeoutMs: 20000, maxBytes: 20 * 1048576, stand: s.run.service.sites?.stand === true, headers: {"x-skeeks-site-preview": "1"}});
  } catch (error) {
    return error.redirect ? {kind: "other"} : {kind: "overload", why: error.message.replace(/\.$/, "")};
  }
  const {status} = response;
  if (status >= 200 && status < 300) {
    return !quoted && /^text\/html\b/i.test(response.headers.get("content-type")) && FATAL.test(await response.text()) ? {kind: "error", why: "на странице ошибка PHP"} : {kind: "opens"};
  }
  if (status === 429 || [502, 503, 504].includes(status) || status > 505) return {kind: "overload", why: "HTTP " + status};
  return status >= 500 ? {kind: "error", why: "ошибка сервера HTTP " + status} : {kind: "other"};
}

/** An ordinary published section of the site beside its main page; null — there is none. */
async function ordinary(s, target) {
  if (s.ordinaryPage !== undefined) return s.ordinaryPage;
  let path = null;
  try {
    const {items} = (await s.run.call(target, "/tools/cms_tree_list", {active: "Y", limit: 50})).data;
    for (const item of items ?? []) {
      if (item.redirect_tree_id || item.redirect || typeof item.url !== "string") continue;
      const own = new URL(item.url, target.origin).pathname;
      if (own !== "/") { path = own; break; }
    }
  } catch (error) { if (error instanceof Stop) throw error; return null; }
  return s.ordinaryPage = path;
}

/** Changes seen on every page: settings of the theme and contacts. */
const everywhere = tool => /^cms_(theme|site_(phone|email|address|social))_/.test(tool);
const paged = tool => /^cms_(tree|content_element)_(create|update)$/.test(tool);

/** Pages that open now and must open after the change; `path` — the page of the changed record. */
export async function openPages(s, target, tool, path) {
  const pages = everywhere(tool) ? ["/", await ordinary(s, target)] : paged(tool) ? [path] : [];
  const found = await Promise.all([...new Set(pages.filter(Boolean))].map(async page => {
    let seen = await look(s, target, page);
    if (seen.kind === "overload") { await sleep(PAUSE); seen = await look(s, target, page); }
    return seen.kind === "opens" ? page : null;
  }));
  return found.filter(Boolean);
}

/**
 * The page the change has broken: {path, why}, {unsure: why} when the site does not answer at all, or null. `pages` — what opened
 * before; `path` — where the record is now (its address may have changed; a new record has only this).
 */
export async function brokenPage(s, target, {tool, pages = [], path, values = {}}) {
  const common = everywhere(tool), created = /_create$/.test(tool);
  const now = common ? pages : paged(tool) && path && (created || pages.length) ? [path] : [];
  const quoted = / on line /.test(JSON.stringify(values));
  let unsure = null;
  for (const page of now) {
    const first = await look(s, target, page, quoted);
    if (["opens", "other"].includes(first.kind)) continue;
    await sleep(PAUSE);
    const second = await look(s, target, page, quoted);
    if (["opens", "other"].includes(second.kind)) continue;
    // One page fails and the rest of the site works — the change; everything fails — the site itself, unless the change is
    // everywhere: then only an error of the code counts, never silence.
    const another = common ? second.kind === "error" : (await Promise.all(["/", await ordinary(s, target)].filter(other => other && other !== page).map(other => look(s, target, other)))).some(seen => seen.kind === "opens");
    if (another) return {path: page, why: second.why};
    unsure = second.why;
  }
  return unsure ? {unsure} : null;
}
