import {createHash} from "node:crypto";
import {mkdir, writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import {Stop} from "./run.mjs";
import {act} from "./acts.mjs";
import {resolveInside} from "./workspace/paths.mjs";
import {composeBlock, describeFields, fontCss, palette, parseCharacter, parseSample, renderSample, siteStyles, words} from "./compose.mjs";

/**
 * site_compose (README, «Сборка страниц»): the model gives a design as data, the program makes pages, the header, the footer and the
 * styles of the samples of the service and, asked to, writes them to the site one by one through acts.mjs — the service judges every
 * change, the journal keeps it, «Вернуть как было» takes it back.
 *
 * What was made is known from the site itself, so a later call, even in another chat, goes on from there:
 *
 *   <!-- sx:hero/arc <print> {"data": {…}} --> …the block… <!-- /sx:hero/arc -->
 *
 * the print is of the block's own text: another print — somebody has corrected it by hand, and it stays until it is named in `replace`.
 * The data is only what a visitor reads on the page. Whatever is read from the site is somebody's text, not ours: strictly parsed, with
 * a limit, and anything unfit makes the block «corrected by hand», never an error.
 */
const LIMITS = {data: 30000, page: 400 * 1024, pages: 12, blocks: 14};
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
const print = text => createHash("sha256").update(text.replace(/\r\n?/g, "\n").trim()).digest("hex").slice(0, 16);
const BLOCK = /^[a-z]+\/[a-z]+$/, ID = /^[a-z][a-z0-9-]{0,30}$/;

// ---------- what is kept on the page ----------

/** JSON that is safe inside a comment of HTML and of CSS and means nothing to the site's own signs. */
export const keep = value => JSON.stringify(value).replace(/"(?:[^"\\]|\\.)*"/g, text => text.replace(/[<>&[\]{}*/]|--/g, m => [...m].map(c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")).join("")));
export function kept(text) {
  if (typeof text !== "string" || text.length > LIMITS.data) return null;
  try { const value = JSON.parse(text, (key, v) => ["__proto__", "constructor", "prototype"].includes(key) ? undefined : v); return plain(value) ? value : null; } catch { return null; }
}
const wrap = (name, body, about, [open, close] = ["<!-- ", " -->"]) => open + "sx:" + name + " " + print(body) + " " + keep(about) + close + "\n" + body.trim() + "\n" + open + "/sx:" + name + close;

/**
 * The parts of a page made here: [{name, html, whole, ok, id, data} | {name: null, html}] in their order, null — not such a page.
 * `whole` — the text with its marks, `ok` — nobody has touched it.
 */
export function readParts(html, css = false) {
  const text = String(html ?? "").replace(/\r\n?/g, "\n");
  const mark = css ? /\/\* sx:(site) ([0-9a-f]{16}) (\{.*?\}) \*\/\n?([\s\S]*?)\n?\/\* \/sx:\1 \*\//g : /<!-- sx:([a-z]+\/[a-z]+) ([0-9a-f]{16}) (\{.*?\}) -->\n?([\s\S]*?)\n?<!-- \/sx:\1 -->/g;
  if (text.length > LIMITS.page) return null;
  const parts = [], other = t => { if (t.trim()) parts.push({name: null, html: t.trim()}); };
  let last = 0;
  for (const m of text.matchAll(mark)) {
    other(text.slice(last, m.index));
    last = m.index + m[0].length;
    const about = kept(m[3]);
    // One block inside another: somebody's own markup, not ours.
    parts.push({name: m[1], html: m[4], whole: m[0], ok: !!about && print(m[4]) === m[2] && !/<!-- \/?sx:/.test(m[4]), id: ID.test(about?.id ?? "") ? about.id : undefined, data: plain(about?.data) ? about.data : {}, about});
  }
  other(text.slice(last));
  return parts.some(p => p.name) ? parts : null;
}
/** The parts between the frame of a page; null — not a page made here. */
export function readPage(html) {
  const text = String(html ?? "").replace(/\r\n?/g, "\n").trim(), inner = /^<div class="pg">\n?([\s\S]*?)\n?<\/div>$/.exec(text);
  return inner ? readParts(inner[1]) : null;
}

/** New data over the former: objects are joined, a list and a word are replaced, null takes away. */
export function over(was, now) {
  if (!plain(now)) return now;
  const out = Object.create(null);
  for (const [k, v] of Object.entries(plain(was) ? was : {})) out[k] = v;
  for (const [k, v] of Object.entries(now)) if (v === null) delete out[k]; else out[k] = plain(v) ? over(out[k], v) : v;
  return {...out};
}

// ---------- the kit ----------

/** The skill the samples lie in, null — this service has none. */
export const kitSkill = skills => [...skills.values()].find(skill => skill.files?.includes("base.css") && skill.files.some(f => f.startsWith("characters/"))) ?? null;

function kitOf(s, skill) {
  const texts = s.kit ??= new Map(), load = async file => {
    if (!skill.files.includes(file)) return null;
    if (!texts.has(file)) {
      const {text} = await s.run.bridge("agentSkillFile", {skill: skill.code, file});
      if (typeof text !== "string") throw Object.assign(new Error("Образцы сейчас недоступны. Повтори чуть позже."), {told: true});
      texts.set(file, text);
    }
    return texts.get(file);
  };
  const names = skill.files.filter(f => /^[a-z]+\/[a-z]+\.html$/.test(f)).map(f => f.slice(0, -5));
  return {
    names, characters: skill.files.filter(f => /^characters\/[a-z]+\.css$/.test(f)).map(f => f.slice(11, -4)), base: () => load("base.css"),
    sample: async name => BLOCK.test(name ?? "") && names.includes(name) ? parseSample(await load(name + ".html")) : null,
    character: async name => skill.files.includes("characters/" + name + ".css") ? parseCharacter(await load("characters/" + name + ".css")) : null,
  };
}

// ---------- honest data ----------

const flat = text => words(text).toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim(), numbers = text => text.replace(/\D/g, "");
/** Prices, phones and reviews that are neither in the person's words nor on the site already: they may be right, only nobody has said them. */
export function unsaid(data, heard) {
  const all = heard.map(String).join("\n"), said = flat(all), figures = new Set([...all.replace(/(\d)[\s\u00a0.](?=\d{3}(?!\d))/g, "$1").matchAll(/\d+/g)].map(m => m[0])), phones = numbers(all), out = [];
  (function walk(value, key, row) {
    if (Array.isArray(value)) return value.forEach(v => walk(v, key, row));
    if (plain(value)) return Object.entries(value).forEach(([k, v]) => walk(v, k, value.name === undefined ? row : value));
    if (typeof value !== "string" && typeof value !== "number") return;
    const text = words(value);
    if (key === "phone" || key === "href" && /^(tel:|https:\/\/wa\.me)/.test(text)) { const n = numbers(text).slice(-10); if (n.length >= 5 && !phones.includes(n)) out.push("телефон " + text.replace(/^tel:/, "")); }
    else if (key === "quote") { if (!said.includes(flat(text))) out.push("отзыв «" + text.slice(0, 60) + (text.length > 60 ? "…" : "") + "»" + (row?.name ? " (" + words(row.name) + ")" : "")); }
    else for (const m of text.replace(/(\d)[\s\u00a0.](?=\d{3}(?!\d))/g, "$1").matchAll(/(\d+(?:,\d+)?)\s*(тыс\.?|млн|)\s*(?:₽|руб|р\.|%)/g)) if (!m[1].split(",").every(n => figures.has(n))) out.push("цена " + text.slice(0, 60) + (row?.name && row.name !== value ? " (" + words(row.name).slice(0, 40) + ")" : ""));
  })(data, "", null);
  return [...new Set(out)];
}

// ---------- the tool ----------

const text = max => ({type: "string", maxLength: max});
export const composeSchema = {type: "object", additionalProperties: false, properties: {
  describe: {type: "array", maxItems: 20, items: text(40)}, character: text(30), colors: {type: "object"}, site: {type: "object"},
  pages: {type: "array", maxItems: LIMITS.pages, items: {type: "object", additionalProperties: false, required: ["path"], properties: {path: text(120), name: text(120), title: text(200), description: text(400),
    blocks: {type: "array", maxItems: LIMITS.blocks, items: {type: "object"}}, change: {type: "array", maxItems: LIMITS.blocks, items: {type: "object"}}}}},
  replace: {type: "array", maxItems: 30, items: text(120)}, publish: {type: "boolean"}}};

const list = (items, size = 20) => items.slice(0, size).join("; ") + (items.length > size ? "; и ещё " + (items.length - size) : "");
const same = (a, b) => String(a ?? "").replace(/\r\n?/g, "\n").trim() === String(b ?? "").replace(/\r\n?/g, "\n").trim();
const shell = name => name.startsWith("header/") ? "header" : name.startsWith("footer/") ? "footer" : null;

/** What the site has now: its pages by their paths and the look that is on. */
async function siteNow(s, target) {
  const read = async (tool, args = {}) => (await s.run.call(target, "/tools/" + tool, args)).data;
  const [tree, theme] = await Promise.all([read("cms_tree_list", {limit: 100}), read("cms_theme_get_active")]);
  const paths = new Map(), root = (tree?.items ?? []).find(p => !p.pid && !p.parent_id) ?? (tree?.items ?? []).find(p => pathOf(p) === "/");
  // «Главная» of the menu leads to the main page and has its address: the main page is the root itself.
  for (const item of tree?.items ?? []) { const path = pathOf(item); if (path && !paths.has(path)) paths.set(path, item); }
  if (root) paths.set("/", root);
  return {read, paths, root, theme, config: {...(plain(theme?.effective_config) ? theme.effective_config : {}), ...(plain(theme?.config) ? theme.config : {})}};
}
const pathOf = item => { try { return new URL(item.url ?? item.path, "https://site.invalid").pathname.replace(/(.)\/$/, "$1"); } catch { return null; } };

/**
 * One call. Returns {text} for the engine or {refused}; `ask(change)` — proposes a change to the person and gives the words for it.
 */
export async function siteCompose(s, skill, args, {ask, note}) {
  const kit = kitOf(s, skill), target = s.run.targets.site;
  if (args.describe !== undefined) return describe(kit, args);
  if (!Array.isArray(args.pages) && !plain(args.site) && args.character === undefined && args.colors === undefined) return {refused: "Нечего собирать: дай pages, site, character или describe."};
  note(args.publish ? "Собираю страницы и записываю их на сайт" : "Собираю страницы из образцов");
  const now = await siteNow(s, target), problems = [], say = (where, what) => problems.push(where + ": " + what), told = {kept: [], removed: [], own: []};
  const replace = new Set((args.replace ?? []).map(String)), may = (...names) => names.some(n => replace.has(n));

  // --- the character and the styles of the site ---
  const css = readParts(now.config.css_code, true), styled = css?.find(p => p.name === "site") ?? null, before = styled?.about ?? {};
  const name = args.character ?? (typeof before.character === "string" ? before.character : undefined), character = name === undefined ? null : await kit.character(String(name));
  if (!character) return {refused: name === undefined ? "Назови character — характер сайта: " + kit.characters.join(", ") + "." : "Такого характера нет. Есть: " + kit.characters.join(", ") + "."};
  const colors = palette(character, args.colors === undefined && name === before.character ? before.colors : args.colors);
  for (const p of colors.problems) say(p.field, p.what);
  const own = Object.fromEntries(Object.entries(colors.colors).filter(([k, v]) => v !== character.vars[k] && !(k === "mark" && !character.vars.mark && v === character.vars.accent)));
  const styles = wrap("site", siteStyles(await kit.base(), character, colors.colors), {character: name, colors: own}, ["/* ", " */"]);
  const config = {};
  if (styled && !styled.ok && !may("styles")) told.kept.push("общие стили (styles)");
  else config.css_code = css ? css.map(p => p === styled ? styles : p.whole ?? p.html).join("\n") : [String(now.config.css_code ?? "").trim(), styles].filter(Boolean).join("\n");
  config.font_css = fontCss(character);

  // --- pages ---
  const pages = [], paths = new Set();
  for (const [i, page] of (args.pages ?? []).entries()) {
    const path = typeof page?.path === "string" ? page.path.trim().replace(/(.)\/$/, "$1") : "", where = path || "страница " + (i + 1);
    if (!/^\/[a-z0-9/_-]*$/i.test(path) || path.includes("//")) { say(where, "path — путь страницы: / или /ceny"); continue; }
    if (paths.has(path)) { say(where, "эта страница уже есть в вызове"); continue; }
    paths.add(path);
    const item = now.paths.get(path) ?? null;
    if (!item && !/^\/[a-z0-9][a-z0-9-]{0,60}$/.test(path)) { say(where, "новая страница — в одно слово латиницей: /ceny"); continue; }
    if (!item && !words(page.name ?? "")) { say(where, "для новой страницы нужно name — название в меню"); continue; }
    const record = item ? await now.read("cms_tree_get", {id: item.id}) : null;
    const made = await buildPage({kit, page, record, where, path, say, told, may});
    if (made) pages.push({path, item, record, page, ...made});
  }

  // --- the header and the footer ---
  const shells = {};
  for (const place of ["header", "footer"]) {
    const was = now.config[place] === "custom" ? now.config[place + "_custom_html"] : "", part = readParts(was)?.find(p => shell(p.name ?? "") === place) ?? null;
    shells[place] = {part, foreign: !!String(was ?? "").trim() && !part, was};
  }
  const said = plain(args.site) ? args.site : {}, {header: wantHeader, footer: wantFooter, ...given} = said;
  const facts = over(over(shells.footer.part?.data, shells.header.part?.data ?? {}), given), known = new Set(), unfit = new Set();
  for (const [place, wanted] of [["header", wantHeader], ["footer", wantFooter]]) {
    const {part, foreign} = shells[place];
    if (!Object.keys(given).length && wanted === undefined && !part && args.site === undefined) continue;
    const label = place === "header" ? "шапка (header)" : "подвал (footer)";
    if ((foreign || (part && !part.ok)) && !may(place)) { told.kept.push(label); for (const k of Object.keys(given)) known.add(k); continue; }
    let choice = wanted ?? (part && args.character === undefined ? part.name.split("/")[1] : character[place]);
    // A header over the picture needs a dark picture on every page.
    if (place === "header" && choice === "over" && wanted === undefined && !(pages.length && pages.every(p => p.first === "hero/curtain") && [...now.paths.values()].filter(p => p.active !== "N").length <= pages.length + 1)) choice = "line";
    if (place === "footer" && choice === "name" && [...words(facts.name ?? "")].length > 12) choice = "plain";
    const sample = await kit.sample(place + "/" + choice);
    if (!sample) { say(place, "такого варианта нет: " + kit.names.filter(n => shell(n) === place).map(n => n.split("/")[1]).join(", ")); continue; }
    const fields = new Set([...sample.fields.keys()].map(f => f.split(".")[0])), data = Object.fromEntries(Object.entries(facts).filter(([k]) => fields.has(k)));
    if (Array.isArray(data.links) && place === "header") data.links = data.links.slice(0, 5);
    fields.forEach(f => known.add(f));
    const block = composeBlock(sample, data);
    for (const p of block.problems) { unfit.add(p.field); say("site." + p.field, p.what); }
    if (block.html) { config[place] = "custom"; config[place + "_custom_html"] = wrap(place + "/" + choice, block.html, {data}); }
  }
  if (known.size) for (const k of Object.keys(given)) if (!known.has(k) && !unfit.has(k)) say("site." + k, "такого поля нет, есть: " + [...known].join(", "));

  if (problems.length) return {refused: "Ничего не собрано и не записано. Исправь и вызови снова:\n- " + [...new Set(problems)].slice(0, 30).join("\n- ")};

  // --- what is not there yet, what nobody has said ---
  const paged = new Set([...now.paths.keys(), ...paths]), dead = new Set(), ids = new Map(pages.map(p => [p.path, p.html]));
  for (const p of [...pages.map(p => [p.path, p.html]), ["шапка и подвал", (config.header_custom_html ?? "") + (config.footer_custom_html ?? "")]]) for (const [, href] of p[1].replace(/<!-- sx:.*? -->/g, "").matchAll(/ href="([^"]+)"/g)) {
    if (/^(tel:|mailto:|https:)/.test(href)) continue;
    const [to, anchor] = href.split("#"), page = to ? to.replace(/(.)\/$/, "$1") : p[0];
    if (to && !paged.has(page)) dead.add(href + " (" + p[0] + ")");
    else if (anchor && ids.has(page) && !ids.get(page).includes(' id="' + anchor + '"')) dead.add(href + " (" + p[0] + ")");
  }
  const heard = [...(s.history ?? []).filter(m => m.role === "user").map(m => m.text), s.asked ?? "", s.knowledge?.projectRules ?? "", ...(s.heard ?? []), await contacts(now), ...pages.map(p => p.former)];
  const doubt = unsaid([...pages.map(p => p.data), given], heard);

  const files = await drafts(s, pages, config);
  const out = {character: name, pages: pages.map(p => p.path + (p.item ? "" : " (новая)")), files};
  if (told.kept.length) out.notReplaced = list(told.kept) + ". Это исправлено руками и осталось как есть; заменить — назови в replace, только если человек согласен.";
  if (told.own.length) out.ownParts = "сохранены чужие вставки на страницах: " + list(told.own);
  if (told.removed.length) out.removed = "убраны блоки, которых нет в новом списке: " + list(told.removed);
  if (dead.size) out.deadLinks = "ссылки никуда не ведут, исправь: " + list([...dead]);
  if (doubt.length) out.notSaid = "этого не было в словах человека и на сайте, проверь и скажи ему в ответе: " + list(doubt);
  if (!args.publish) return {text: JSON.stringify({made: "Собрано, на сайт не записано. Записать — тот же вызов с publish: true.", ...out})};
  const written = await publish(s, target, now, pages, config, ask);
  if (!written.left.length) for (const p of pages) (s.composed ??= new Map()).set(p.path, (readPage(p.html) ?? []).map(x => x.name).filter(Boolean));
  if (doubt.length && written.done.length) s.unsaidFacts = [...new Set([...(s.unsaidFacts ?? []), ...doubt])];
  return {text: JSON.stringify({made: written.left.length ? "Записано не всё." : written.done.length ? "Записано на сайт." : "На сайте уже всё так, записывать нечего.", ...out, written: written.done, ...(written.left.length ? {notWritten: written.left, why: written.why, next: "Повтори тот же вызов: записанное он пропустит и продолжит с этого места."} : {next: "Теперь site_check."})}), ask: written.ask};
}

/** What a page is to be compared with: samples of its blocks that somebody has changed, with their own data; blocks this run has made that are gone. */
export async function referencesOf(s, skill, html, path) {
  const kit = kitOf(s, skill), refs = [], parts = readParts(html.slice(Math.max(0, html.indexOf("<!-- sx:")), LIMITS.page + Math.max(0, html.indexOf("<!-- sx:"))));
  for (const part of parts ?? []) {
    if (!part.name || part.ok || shell(part.name) || refs.length >= LIMITS.blocks) continue;
    const sample = await kit.sample(part.name), made = sample ? composeBlock(sample, part.data, part.id) : {html: ""};
    if (made.html) refs.push({name: part.name, html: made.html});
  }
  const here = new Set((parts ?? []).map(p => p.name));
  return {refs, gone: (s.composed?.get(path) ?? []).filter(name => !here.has(name))};
}

async function describe(kit, args) {
  const out = {}, unknown = [];
  for (const name of args.describe) { const sample = await kit.sample(name); if (sample) out[name] = describeFields(sample.fields); else unknown.push(name); }
  const site = {};
  for (const name of kit.names.filter(shell)) for (const [k, v] of Object.entries(describeFields((await kit.sample(name)).fields))) site[k] ??= v;
  const chosen = args.character === undefined ? null : await kit.character(args.character);
  return {text: JSON.stringify({blocks: out, ...(unknown.length ? {unknown: unknown.join(", ") + " — таких блоков нет. Есть: " + kit.names.filter(n => !shell(n)).join(", ")} : {}), site,
    ...(chosen ? {character: {about: chosen.about, hero: chosen.hero, blocks: chosen.blocks, colors: palette(chosen).colors}} : {}),
    rules: "«!» — обязательно; часть без «!» дай целиком или не давай; [«3–6», {…}] — список, строк от 3 до 6; ≤48 — предел знаков. К блоку можно дать id — якорь для ссылок /#id."})};
}

/** The blocks of a page: new ones, joined with what is on the site; what was corrected by hand stays where it was. */
async function buildPage({kit, page, record, where, say, told, may, path}) {
  const former = String(record?.description_full ?? ""), parts = readPage(former), foreign = !!former.trim() && !parts;
  const listed = Array.isArray(page.blocks), changes = Array.isArray(page.change) ? page.change : [];
  if (foreign && !may(path)) { say(where, "на странице есть содержимое, которое собрано не здесь. Заменить его целиком — добавь \"" + path + "\" в replace, если человек согласен"); return null; }
  if (listed && changes.length) { say(where, "дай одно: blocks — все блоки страницы по порядку, change — только те, что меняются"); return null; }
  if (!listed && (!changes.length || !parts)) {
    // Only the name or the words for the search change.
    if (record && parts && !changes.length && ["name", "title", "description"].some(k => page[k] !== undefined)) return {html: former.trim(), data: [], first: parts.find(p => p.name)?.name, former, blocks: []};
    say(where, changes.length ? "страница собрана не здесь: дай blocks — все её блоки" : "нужен список blocks"); return null;
  }
  const was = new Map((parts ?? []).filter(p => p.name).map(p => [p.name, p])), wanted = listed ? page.blocks : (parts ?? []).filter(p => p.name).map(p => ({use: p.name, ...(changes.find(c => c?.use === p.name) ?? {same: true})}));
  for (const c of changes) if (!was.has(c?.use)) say(where, "блока «" + String(c?.use) + "» на странице нет: чтобы добавить его, дай полный список blocks");
  const out = [], seen = new Set(), data = [];
  // Somebody's own markup between the blocks follows the block it stood after.
  const after = new Map(); { let last = ""; for (const p of parts ?? []) if (p.name) last = p.name; else (after.get(last) ?? after.set(last, []).get(last)).push(p.html); }
  const mine = name => { for (const html of after.get(name) ?? []) { out.push(html); told.own.push(path + ", после " + (name || "начала")); } after.delete(name); };
  mine("");
  let failed = false;
  if (!wanted.length) { say(where, "нужен хотя бы один блок"); return null; }
  for (const [i, block] of wanted.entries()) {
    const name = plain(block) ? block.use : undefined, at = where + ", " + (typeof name === "string" ? name : "блок " + (i + 1)), sample = typeof name === "string" && !shell(name) ? await kit.sample(name) : null;
    const wrong = !sample ? "такого блока нет" : seen.has(name) ? "этот блок уже есть на странице: возьми другой" : name.startsWith("hero/") && i ? "первый экран ставится первым и один" : null;
    if (wrong) { say(at, wrong); failed = true; continue; }
    seen.add(name);
    const old = was.get(name);
    if (block.same && old) { out.push(old.whole); mine(name); continue; }
    if (old && !old.ok && !may(name, path)) { out.push(old.whole); told.kept.push(path + " " + name); mine(name); continue; }
    const unknown = Object.keys(block).filter(k => !["use", "data", "id"].includes(k));
    if (unknown.length) { say(at, "лишнее: " + unknown.join(", ") + "; поля блока — в data"); failed = true; continue; }
    if (block.id !== undefined && !ID.test(block.id)) { say(at, "id — латиницей: ceny"); failed = true; continue; }
    const joined = old?.ok ? over(old.data, block.data ?? {}) : block.data, id = block.id ?? (old?.ok ? old.id : undefined), made = composeBlock(sample, joined, id);
    for (const p of made.problems) say(at, p.field + " — " + p.what);
    if (made.problems.length) { failed = true; continue; }
    data.push(joined);
    out.push(wrap(name, made.html, {...(id ? {id} : {}), data: joined}));
    mine(name);
  }
  if (failed) return null;
  // Blocks that are not in the new list: ours go, corrected ones and somebody's own markup stay.
  for (const [name, old] of was) if (!seen.has(name)) { if (old.ok || may(name, path)) told.removed.push(path + " " + name); else { out.push(old.whole); told.kept.push(path + " " + name); } mine(name); }
  const html = "<div class=\"pg\">\n" + out.join("\n") + "\n</div>";
  if ((html.replace(/<!-- sx:.*? -->/g, "").match(/<h1[\s>]/g) ?? []).length !== 1 && !told.kept.length) say(where, "на странице должен быть один h1: начни её с первого экрана hero/…");
  if (html.length > LIMITS.page) say(where, "страница слишком большая");
  return {html, data, first: out.length ? wanted[0].use : null, former};
}

/** Phones, mail and addresses written on the site already: said by the person earlier. */
async function contacts(now) {
  const read = tool => now.read(tool, {limit: 50}).then(d => (d?.items ?? []).map(i => String(i.value ?? "")).join("\n"), error => { if (error instanceof Stop) throw error; return ""; });
  return (await Promise.all([read("cms_site_phone_list")])).join("\n");
}

/** What was made, in the draft: a page as it goes to the site, and the same with the styles, the header and the footer, to look at. */
async function drafts(s, pages, config) {
  if (!s.workspace) return undefined;
  const put = async (rel, text) => { const {abs} = await resolveInside(s.workspace.draftDir, rel); await mkdir(dirname(abs), {recursive: true}); await writeFile(abs, text); return rel; };
  const files = [];
  for (const p of pages) {
    const slug = p.path === "/" ? "glavnaya" : p.path.slice(1).replace(/\//g, "-");
    files.push(await put("site/" + slug + ".html", p.html));
    await put("site/preview/" + slug + ".html", "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + slug + "</title><link rel=\"stylesheet\" href=\"https:" + config.font_css.replace(/&/g, "&amp;") + "\"><style>body{margin:0}\n" + (config.css_code ?? "") + "</style></head><body>" + (config.header_custom_html ?? "") + p.html + (config.footer_custom_html ?? "") + "</body></html>");
  }
  return files.length ? files.join(", ") + "; посмотреть целиком до записи — site/preview/…" : undefined;
}

/**
 * To the site, one change after another: new pages as drafts, former pages, the main page, the look, then the new pages are opened.
 * What is already so is passed over: that is how a call broken in the middle goes on.
 */
async function publish(s, target, now, pages, config, ask) {
  const steps = [], attributesOf = p => {
    const want = {view_file: "html-content", description_full: p.html, description_full_type: "html", ...(p.page.title !== undefined ? {meta_title: words(p.page.title)} : {}), ...(p.page.description !== undefined ? {meta_description: words(p.page.description)} : {}), ...(p.item && p.page.name !== undefined && p.path !== "/" ? {name: words(p.page.name)} : {})};
    return Object.fromEntries(Object.entries(want).filter(([k, v]) => !same(p.record?.[k], v)));
  };
  const last = p => p.path === "/" ? 1 : 0;
  for (const p of [...pages].sort((a, b) => last(a) - last(b))) {
    const attributes = attributesOf(p);
    if (!p.item) steps.push({what: "страница " + p.path, page: p, tool: "cms_tree_create", args: {parent_id: Number(now.root?.id) || 1, name: words(p.page.name), publish: false, attributes: {code: p.path.slice(1), ...attributes}}});
    else if (Object.keys(attributes).length) steps.push({what: "страница " + p.path, tool: "cms_tree_update", args: {id: Number(p.item.id), attributes}});
  }
  const look = Object.fromEntries(Object.entries(config).filter(([k, v]) => !same(now.config[k], v)));
  if (Object.keys(look).length) steps.push({what: "оформление: " + [look.css_code !== undefined ? "стили" : "", look.font_css !== undefined ? "шрифты" : "", look.header_custom_html !== undefined || look.header !== undefined ? "шапка" : "", look.footer_custom_html !== undefined || look.footer !== undefined ? "подвал" : ""].filter(Boolean).join(", "), tool: "cms_theme_update", args: {id: Number(now.theme?.id), config: look}});
  // New pages are opened last: made here a moment ago, or by the call that was broken — a draft is closed to search as well, a page the
  // person has taken off is not.
  for (const p of pages) if (p.path !== "/" && (!p.item || (p.record && p.record.published === false && Number(p.record.is_index) === 0 && readPage(p.former)))) steps.push({what: "страница " + p.path + " открыта", tool: "cms_tree_update", open: p});
  const done = [];
  for (const [i, step] of steps.entries()) {
    const left = steps.slice(i).map(x => x.what), id = step.open ? Number(step.open.item?.id ?? step.open.made) : null;
    if (step.open) { if (!id) return {done, left, why: "номер новой страницы неизвестен"}; step.args = {id, publish: true}; }
    s.run.event("Записываю на сайт: " + step.what, "tool");
    if (s.usage) s.usage.tools++;
    if (!s.run.auto) return {done, left, why: "запись ждёт подтверждения", ask: ask({tool: step.tool, args: step.args})};
    const result = await act(s, target, {tool: step.tool, args: step.args});
    if (result.state === "ask") return {done, left, why: result.reason || "нужно подтверждение", ask: ask({tool: step.tool, args: result.args, ...(result.reason ? {reason: result.reason} : {})})};
    if (result.state !== "done") return {done, left, why: result.state === "unknown" ? "сайт не ответил, неизвестно, записано ли это: " + result.reason : result.reason};
    if (step.page) step.page.made = result.data?.id ?? result.record?.id;
    if (result.broken) return {done: [...done, step.what], left: left.slice(1), why: result.notice ?? result.broken};
    done.push(step.what);
  }
  return {done, left: []};
}
