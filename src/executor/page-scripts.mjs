import {createHash} from "node:crypto";
import {act} from "./acts.mjs";
import {uploading} from "./site.mjs";
import {siteFetch} from "./targets.mjs";
import {cleanPath, openFile, resolveInside} from "./workspace/paths.mjs";

/**
 * Scripts of the pages of a quick site (README, «Скрипты страниц»; owner's decision 26.12.2026). The engine writes a file in its folder and names it in the page:
 * <script src="script:calc.js"></script>. All the rest is the program's:
 *
 *   the file → the site's storage, judged by the service on the way (cms-hosting, SiteScript); a refusal goes to the engine, not to the person
 *   the word → an inert mark with the address and the fingerprint; the platform alone makes a script of it (cms-quick-sites, PageScripts)
 *   the page → the texts of its marks go with the write, so that what was judged is what the browser runs
 *
 * The engine corrects a refused script twice; the third refusal and the page is written without it. A page is whole without its script: the
 * check looks at it both ways (judgeScripts). A service or a site that knows nothing of it — nothing of this is offered (agentStart.scripts).
 */
export const SCRIPT_LIMITS = {file: 30720, files: 3, corrections: 2};
/** Letter for letter what PageScripts and QuickSiteRules read. */
export const MARK = /<script type="text\/sx-page" src="(\/uploads\/[\w/.-]{1,200}\.js)" integrity="(sha384-[A-Za-z0-9+/]{64})"><\/script>/g;
const NAMED = /<script\b[^>]*?\ssrc\s*=\s*(["']?)script:([^"'<>\s]{1,200})\1[^>]*>\s*<\/script\s*>/gi, WORD = /\bscript:[\w./-]+\.m?js\b/i;
/** What the platform makes of a mark, and what the draft is shown with. */
const LIVE = /<script src="([^"<>\s]{1,300}\.js)"(?: integrity="sha384-[A-Za-z0-9+/]{64}")? defer><\/script>/g;
const PAGES = ["cms_tree_create", "cms_tree_update"];

export const fingerprint = text => "sha384-" + createHash("sha384").update(text).digest("base64");
/** agentStart.scripts: the service, the rules of the site's kind and the executor all know of it. */
export const scriptsOffered = job => job?.scripts === true ? {fails: 0, off: false, sent: new Map()} : null;
export const scriptsState = s => s.scripts?.fails || s.scripts?.off ? {fails: s.scripts.fails, off: s.scripts.off} : undefined;
export function resumeScripts(s, state) { if (s.scripts && state && typeof state === "object") Object.assign(s.scripts, {fails: Math.min(9, Number(state.fails) | 0), off: state.off === true}); }

const content = args => typeof args?.attributes?.description_full === "string" ? args.attributes.description_full : typeof args?.description_full === "string" ? args.description_full : null;
const put = (args, html) => typeof args.attributes?.description_full === "string" ? {...args, attributes: {...args.attributes, description_full: html}} : {...args, description_full: html};

/** Where nothing is written at once the word cannot become an address: said before anything is proposed. */
export const scriptsWait = value => WORD.test(typeof value === "string" ? value : JSON.stringify(value ?? "")) ? "Скрипт страницы работает только в режиме «Подтверждать за меня». Сделай то же на HTML и CSS." : null;
/** A script is never sent as a file by the engine itself. */
export const scriptAlone = (s, name) => s.scripts && /\.m?js$/i.test(String(name ?? "")) ? 'Файл скрипта отдельно не отправляй. Назови его в странице: <script src="script:' + String(name).slice(0, 100) + '"></script> — программа проверит его и поставит сама.' : null;

/** Why the page may not have a script at all, or null: beside the lists of goods and news the theme's own requests would not work. */
async function closedPage(s, target, {tool, args}, html) {
  if (/\[sx\](?!\s*w=form\b)/i.test(html)) return "На странице стоит список или блок темы ([sx]…[/sx]): со скриптом он перестанет догружаться. Скрипт сюда не ставь.";
  let view = args.attributes?.view_file ?? args.view_file;
  if (view === undefined && tool === "cms_tree_update") view = (await s.run.call(target, "/tools/cms_tree_get", {id: args.id})).data?.view_file;
  return view === "html-content" ? null : 'Скрипт ставится только на свою страницу целиком: view_file = "html-content". На остальных тема сама выводит списки, и со скриптом они перестанут догружаться.';
}

async function draftFile(s, name) {
  let rel;
  try { rel = cleanPath(name); } catch { return {wrong: "«" + name + "» — не путь в рабочей папке"}; }
  if (!/\.js$/i.test(rel)) return {wrong: "«" + rel + "» — нужен файл .js"};
  const {abs, stat} = await resolveInside(s.workspace.draftDir, rel).catch(() => ({}));
  if (!stat?.isFile()) return {wrong: "файла «" + rel + "» нет в рабочей папке"};
  if (stat.size > SCRIPT_LIMITS.file) return {wrong: "«" + rel + "» больше 30 КБ"};
  const {handle} = await openFile(abs);
  try { return {rel, content: await handle.readFile()}; } finally { await handle.close(); }
}

/**
 * The scripts named in a page about to be written: {operation} with marks in their places, {operation, note} — written without them, or {refused}.
 * `operation` — {tool, args} of acts.mjs. Pages without a named script pass untouched.
 */
export async function withScripts(s, target, operation) {
  const html = PAGES.includes(operation.tool) ? content(operation.args) : null;
  if (!s.scripts) return html !== null && WORD.test(html) ? {refused: "Скриптов у этого сайта нет: сделай то же на HTML и CSS."} : {operation};
  if (html === null) return WORD.test(JSON.stringify(operation.args ?? "")) ? {refused: "Скрипт ставится только в текст раздела (description_full), не в шапку, подвал или новость."} : {operation};
  // Its own code in the markup would stop the work with a question to the person; a counter he has given has a foreign address and goes the former way.
  for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) if (!/\bsrc\s*=|\btype\s*=\s*["']?(application\/ld\+json|text\/sx-page)/i.test(attributes) && code.trim() && !/(https?:)?\/\/[\w-]+\.[a-z]/i.test(code))
    return {refused: 'Код в разметке не ставь: вынеси его в файл рабочей папки и напиши <script src="script:имя.js"></script>.'};
  const names = [...new Set([...html.matchAll(NAMED)].map(m => m[2]))];
  if (!names.length) return WORD.test(html) ? {refused: 'Скрипт называй ровно так: <script src="script:имя.js"></script>.'} : {operation};
  const bare = () => put(operation.args, html.replace(NAMED, "").replace(MARK, ""));
  if (s.scripts.off) return {operation: {...operation, args: bare()}, note: "Страница записана без скрипта: он не прошёл проверку, больше его не ставь. Всё нужное должно быть на HTML и CSS."};
  if (!s.workspace) return {refused: "У поручения нет рабочей папки: скрипт взять неоткуда."};
  const kept = [...html.matchAll(MARK)].length;
  if (names.length + kept > SCRIPT_LIMITS.files) return {refused: "На странице не больше " + SCRIPT_LIMITS.files + " скриптов: сложи их в один файл."};
  const why = await closedPage(s, target, operation, html);
  if (why) return {refused: why};
  const marks = new Map();
  for (const name of names) {
    const file = await draftFile(s, name);
    if (file.wrong) return {refused: "Скрипт страницы: " + file.wrong + "."};
    const text = file.content.toString("utf8"), print = fingerprint(file.content);
    let src = s.scripts.sent.get(print)?.src;
    if (!src) {
      const sent = await act(s, target, {...uploading("page-" + file.rel.split("/").pop().replace(/\.js$/i, "").replace(/[^\w-]+/g, "-").slice(0, 40) + "-" + createHash("sha256").update(file.content).digest("hex").slice(0, 6) + ".js", file.content), check: true});
      src = sent.data?.src;
      if (sent.state !== "done" || !/^\/uploads\/[\w/.-]{1,200}\.js$/.test(src ?? "")) {
        const reason = String(sent.reason ?? "сайт не вернул адрес файла");
        // Only the judgement of its text is the engine's matter; a site that does not answer says nothing of the script.
        if (!/^Скрипт/.test(reason)) return {refused: "Скрипт на сайт не отправлен, страница не записана. " + reason};
        s.scripts.fails++;
        s.run.log.info("script.refused", {run: s.run.id, times: s.scripts.fails, reason: reason.slice(0, 200)});
        if (s.scripts.fails <= SCRIPT_LIMITS.corrections) return {refused: "Страница не записана: скрипт «" + file.rel + "» не прошёл проверку. " + reason + " Исправь файл и запиши страницу снова (" + (s.scripts.fails < SCRIPT_LIMITS.corrections ? "две попытки" : "последняя попытка") + ") или обойдись без скрипта."};
        s.scripts.off = true;
        s.run.event("Скрипт не прошёл проверку, страница останется без него", "step");
        return {operation: {...operation, args: bare()}, note: "Скрипт не прошёл проверку в третий раз (" + reason + "), страница записана без него. Больше скриптов не ставь; убедись, что всё нужное есть на HTML и CSS: кнопки без действия убери."};
      }
      s.scripts.sent.set(print, {src, text});
    }
    marks.set(name, '<script type="text/sx-page" src="' + src + '" integrity="' + print + '"></script>');
  }
  s.scripts.fails = 0;
  const placed = new Set();
  // One file is one mark: the platform gives no script at all to a page that names one twice.
  return {operation: {...operation, args: put(operation.args, html.replace(NAMED, (m, q, name) => placed.has(marks.get(name)) ? "" : (placed.add(marks.get(name)), marks.get(name))))}, marked: true};
}

/** The texts of the scripts of a page about to be written, for the rules of the site (acts.mjs): from this run, or from the site itself. */
export async function scriptTexts(s, target, {tool, args}) {
  const html = PAGES.includes(tool) ? content(args) : null, marks = html === null ? [] : [...html.matchAll(MARK)].slice(0, SCRIPT_LIMITS.files + 1);
  const list = await Promise.all(marks.map(async ([, src, print]) => {
    const ours = s.scripts?.sent.get(print);
    if (ours?.src === src) return {src, text: ours.text};
    try {
      const response = await siteFetch(new URL(src, target.origin), {timeoutMs: 15000, maxBytes: SCRIPT_LIMITS.file + 1024, stand: s.run.service.sites?.stand === true, headers: {"x-skeeks-site-preview": "1"}});
      return response.ok ? {src, text: Buffer.from(await response.arrayBuffer()).toString("utf8")} : null;
    } catch { return null; }
  }));
  return list.some(Boolean) ? list.filter(Boolean) : undefined;
}

// ---------- looking ----------

/** Addresses of the page's own scripts as a guest gets them: the browser of the executor may load these beside /assets/. */
export const liveScripts = html => new Set([...String(html ?? "").matchAll(LIVE)].map(m => m[1]));
/** The same page for one whose script has not come. */
export const withoutScripts = html => String(html ?? "").replace(LIVE, "");
/** A page of the draft: the word is the file beside it. */
export const draftScripts = (html, prefix) => html.replace(NAMED, (m, q, name) => /^[\w/.-]+$/.test(name) ? '<script src="' + prefix + name.replace(/^(\.?\/)+/, "") + '" defer></script>' : "");

const CONTACT = /^(tel:|mailto:|sms:|tg:|viber:|whatsapp:|https?:\/\/(www\.)?(t\.me|telegram\.me|wa\.me|api\.whatsapp\.com|max\.ru|vk\.me|viber\.click)\/)|#sx-callback\b/i;
/** Ways to get in touch a visitor sees: links, the site's own form, the page of contacts. */
const contacts = facts => new Set([...facts.links.filter(l => l.shown && CONTACT.test(l.raw)).map(l => l.raw.replace(/\s+/g, "")), ...facts.forms.filter(f => f.shown && f.code).map(f => "форма " + f.code)]);
const letters = text => String(text ?? "").replace(/[^\p{L}\p{N}]+/gu, "").length;

/** A page with its script and without it, measured the same way (page-probe.mjs, facts): findings of site-rules.mjs. */
export function judgeScripts(facts, plain, {page, view}) {
  const found = [], add = (what, fix) => found.push({id: createHash("sha256").update("script|" + what.replace(/«.*»|\d+/g, "")).digest("hex").slice(0, 16), level: "error", rule: "без скрипта", page, view, common: false, what, fix});
  const [mine, bare] = [contacts(facts), contacts(plain)], lost = [...mine].filter(c => !bare.has(c)), hidden = [...bare].filter(c => !mine.has(c));
  if (lost.length) add("без скрипта не видно связи: «" + lost.slice(0, 3).join(", ") + "»", "поставь телефон, почту или кнопку в разметку сразу видимыми: скрипт может не загрузиться");
  else if (!bare.size && !plain.links.some(l => l.shown && /\/contacts\/?($|[?#])/.test(l.raw))) add("на странице со скриптом нет связи, которая работает без него", "поставь видимую ссылку на телефон, почту, мессенджер или страницу контактов");
  if (hidden.length) add("скрипт прячет связь: «" + hidden.slice(0, 3).join(", ") + "»", "не скрывай скриптом телефон, почту и кнопку связи");
  if (facts.h1.length && !plain.h1.length) add("без скрипта нет заголовка страницы", "поставь h1 в разметку");
  if (letters(plain.text) < letters(facts.text) * 0.7) add("без скрипта видно только " + Math.round(letters(plain.text) / letters(facts.text) * 100) + " % текста", "весь текст поставь в разметку видимым, скрипт пусть его отбирает, считает или листает");
  return found;
}

/** A mark the site has left asleep for a guest: the visitor has the page without the script. */
export const asleep = (html, {page, view}) => String(html ?? "").match(MARK) ? [{id: createHash("sha256").update("script asleep").digest("hex").slice(0, 16), level: "note", rule: "скрипт", page, view, common: false, what: "сайт не включил скрипт страницы: посетитель видит её без него",
  fix: "запиши страницу заново; если замечание осталось, скрипт здесь не нужен — убери его"}] : [];
