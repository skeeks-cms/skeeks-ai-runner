import {Stop} from "./run.mjs";
import {siteFetch} from "./targets.mjs";
import {fieldOf, pathOf, print, read} from "./acts.mjs";

/**
 * The former state of one record of the site (README, «Возврат прежнего»): the way back of its changes, from the last to the first,
 * as one write. It is worked out field by field from what is on the site now: a field goes back only while it is as the assistant
 * left it (the fingerprints of the journal); one changed by somebody else since stays, and is named. The write puts former
 * values, so doing it twice does no harm: a lost answer or a restart ends in reading the record and going on.
 *
 * A new page is taken off and closed to search engines, its content stays. A setting of the theme that was not saved before is
 * taken out, not written with a default. A former picture the site has deleted when it was replaced is sent again: the same
 * picture under another number.
 */
/** Fields that hold numbers of files; the site deletes a file as soon as its record lets it go. */
export const FILES = ["image_id", "image_full_id", "image_ids", "file_ids", "cms_image_id"];
export const LISTS = ["image_ids", "file_ids"];
/** Numbers of files, however the site writes them: 5, [5, 6], {"5": 5, "6": 6}. */
export const numbersOf = value => (value && typeof value === "object" ? Object.values(value) : [value]).map(Number).filter(Boolean);
/** Kept with the former state: more would not fit the store's largest object. */
const KEPT_FILE = 12 * 1048576;
const REFUSED = [400, 401, 403, 404, 409, 413, 422];
const NAMES = {name: "название", description_full: "текст", description_short: "краткий текст", description_full_type: "вид текста", description_short_type: "вид краткого текста", published: "публикация", is_index: "показ поисковикам", code: "адрес страницы",
  view_file: "шаблон страницы", tree_type_id: "вид раздела", redirect_tree_id: "переход", redirect_code: "вид перехода", priority: "порядок", seo_h1: "заголовок страницы", meta_title: "данные для поиска", meta_description: "данные для поиска",
  meta_keywords: "данные для поиска", image_id: "картинка", image_full_id: "большая картинка", image_ids: "картинки", file_ids: "файлы", cms_image_id: "картинка", tree_id: "раздел публикации", published_at: "дата публикации",
  value: "значение", latitude: "широта", longitude: "долгота", work_time: "время работы", url: "ссылка", social_type: "вид соцсети",
  "config.css_code": "стили", "config.header_custom_html": "шапка", "config.header": "вид шапки", "config.footer_custom_html": "подвал", "config.footer": "вид подвала", "config.logo": "логотип"};
const named = fields => [...new Set(fields.map(field => NAMES[field] ?? (field.startsWith("properties.") ? "дополнительное поле «" + field.slice(11) + "»" : field.startsWith("config.") ? "настройка «" + field.slice(7) + "»" : field)))].join(", ");
/** The record shows this field; a setting of the theme without a value of its own is simply not saved. */
export const shows = (record, field) => field.startsWith("config.") || fieldOf(record, field) !== undefined;
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const about = async (s, target, id) => {
  try { return await read(s, target, "cms_storage_file_get", {id}); }
  catch (error) { if (error instanceof Stop) throw error; if ([404, 422].includes(error.status)) return null; throw error; }
};

/** Files of a list in the order the site shows them: it keeps the order with the files. */
export async function inOrder(s, target, ids) {
  const files = await Promise.all(ids.map(async id => ({id, place: Number((await about(s, target, id))?.priority) || 0})));
  return files.sort((a, b) => a.place - b.place).map(file => file.id);
}

/** A file of a record about to be replaced: {name, size, base64}, or {name, lost: why it could not be kept}. */
export async function fileKept(s, target, id, used = 0) {
  let name = "";
  try {
    const file = await about(s, target, id);
    if (!file) return {name, lost: "его уже нет на сайте"};
    name = String(file.original_name ?? "");
    if (Number(file.size) + used > KEPT_FILE) return {name, lost: "он слишком большой"};
    const url = new URL(String(file.src ?? file.url), target.origin);
    if (url.origin !== target.origin) return {name, lost: "он хранится вне сайта"};
    const response = await siteFetch(url, {timeoutMs: 30000, maxBytes: KEPT_FILE + 1, stand: s.run.service.sites?.stand === true, headers: {"x-skeeks-site-preview": "1"}});
    const content = response.ok ? Buffer.from(await response.arrayBuffer()) : null;
    if (!content || content.length !== Number(file.size)) return {name, lost: "сайт его не отдал"};
    return {name, size: content.length, base64: content.toString("base64")};
  } catch (error) {
    if (error instanceof Stop) throw error;
    return {name, lost: "сайт его не отдал"};
  }
}

/** A value of the record with what matters for the way back: a setting of the theme is saved or is the theme's own. */
export const valueOf = (record, field) => ({value: fieldOf(record, field), saved: !field.startsWith("config.") || Object.hasOwn(plain(record?.config) ? record.config : {}, field.slice(7))});
const same = (a, b) => a.saved === b.saved && print(a.value) === print(b.value);

/** What the field must become: {to} | {is: true} — it is that already | {to, stopped: true} — only a part of the way | {foreign: true}. */
function wayBack(now, field, items) {
  const chain = items.filter(item => (item.result?.[field] ?? item.wanted?.[field]) !== undefined && shows(item.former.record, field));
  if (!chain.length) return null;
  const current = valueOf(now, field), first = valueOf(chain.at(-1).former.record, field);
  let value = current, steps = 0;
  for (const item of chain) {
    if (print(value.value) !== (item.result?.[field] ?? item.wanted?.[field])) break;
    value = valueOf(item.former.record, field);
    steps++;
  }
  if (same(current, first) && (!steps || steps === chain.length)) return {is: true};
  if (!steps) return {foreign: true};
  return {to: value, ...(steps < chain.length ? {stopped: true} : {})};
}

/**
 * Numbers of files to be put back: those the site still has as they are, the deleted ones sent again; null — one cannot be. A file
 * sent before a restart is known by its name and size among the record's present ones.
 */
async function filesBack(s, target, field, now, items) {
  const former = items.at(-1).former.record[field], present = [];
  for (const id of numbersOf(now[field])) present.push({id, file: await about(s, target, id)});
  const ids = [];
  for (const id of numbersOf(former)) {
    if (present.some(item => item.id === id) || await about(s, target, id)) { ids.push(id); continue; }
    const kept = items.map(item => item.former.files?.[id]).find(Boolean);
    const again = kept && present.find(({file}) => file && file.original_name === kept.name && Number(file.size) === kept.size);
    if (again) { ids.push(again.id); continue; }
    if (!kept?.base64) return null;
    const sent = (await s.run.call(target, "/tools/cms_storage_file_upload", {filename: kept.name, base64: kept.base64}, {}, 20000 + Math.ceil(kept.size / 200))).data;
    ids.push(Number(sent.id));
  }
  return {value: LISTS.includes(field) ? ids : ids[0] ?? null, saved: true};
}

/** The write that puts these values: {field: {value, saved}} → arguments of <family>_update. */
export function argumentsOf(family, id, back) {
  const args = {id}, put = (group, key, value) => { (args[group] ??= {})[key] = value; };
  for (const [field, {value, saved}] of Object.entries(back)) {
    if (field.startsWith("config.")) { if (saved) put("config", field.slice(7), value); else (args.unset ??= []).push(field.slice(7)); }
    else if (field === "published") args.publish = value === true;
    else if (field.startsWith("properties.")) put("properties", field.slice(11), value ?? null);
    else if (family.startsWith("cms_site_")) args[field] = value;
    else put("attributes", field, value);
  }
  return args;
}

/** What setting a redirect to a section takes away beside it, and the access cannot write. */
const REDIRECTS = ["redirect", "redirect_content_element_id", "redirect_saved_filter_id"];

/**
 * `items` — changes of one record, the latest first: {id, tool, object, former, result, wanted}. Returns {items: [{id, state, reason}],
 * record — as it is now, path}. State: done — everything is as before; partial — a part, `reason` names the rest; changed — somebody
 * has changed it since, nothing is touched; failed — nothing came back and may be tried again.
 */
export async function restoreRecord(s, target, items) {
  const family = items[0].tool.replace(/_(create|update)$/, ""), id = Number(items[0].object);
  const all = (state, reason, record = null) => ({items: items.map(item => ({id: item.id, state, ...(reason ? {reason} : {})})), record, ...(record ? {path: pathOf(items[0].tool, record)} : {})});
  let now;
  try { now = await read(s, target, family + "_get", {id}); }
  catch (error) {
    if (error instanceof Stop) throw error;
    return [404, 422].includes(error.status) ? all("changed", "Этой записи на сайте уже нет.") : all("failed", "Сайт не ответил: " + error.message);
  }
  if (items.some(item => item.former.record && Number(item.former.record.id) !== id)) return all("failed", "Прежнее состояние относится к другой записи.");

  const fields = [...new Set(items.flatMap(item => Object.keys(item.result ?? item.wanted ?? {})))];
  const created = items.some(item => /_create$/.test(item.tool));
  const back = {}, foreign = [], stopped = [], lost = [], done = [];
  if (created) {
    // Taken off only while it is the assistant's own work: whoever has changed the page since needs it.
    const hidden = field => (field === "published" && !fieldOf(now, field)) || (field === "is_index" && !Number(fieldOf(now, field)));
    for (const field of fields) {
      const item = items.find(one => (one.result ?? one.wanted ?? {})[field] !== undefined);
      if (fieldOf(now, field) !== undefined && !hidden(field) && print(fieldOf(now, field)) !== (item.result ?? item.wanted)[field]) foreign.push(field);
    }
    if (foreign.length) return all("changed", "Страницу после этого меняли (" + named(foreign) + "), она оставлена как есть.", now);
    if (now.published) back.published = {value: false, saved: true};
    if (family === "cms_tree" && Number(now.is_index)) back.is_index = {value: 0, saved: true};
  } else {
    for (const field of fields) {
      const way = wayBack(now, field, items);
      if (!way) continue;
      // Of a list only the order may be another.
      if (way.is && LISTS.includes(field) && items.at(-1).former.record[field]?.join?.() !== (await inOrder(s, target, numbersOf(now[field]))).join()) {
        back[field] = {value: numbersOf(items.at(-1).former.record[field]), saved: true};
        continue;
      }
      if (way.is) { done.push(field); continue; }
      if (way.foreign) { foreign.push(field); continue; }
      if (way.stopped) stopped.push(field);
      let {to} = way;
      if (FILES.includes(field) && !way.stopped) {
        try { to = await filesBack(s, target, field, now, items.filter(item => (item.result ?? item.wanted)?.[field] !== undefined)); }
        catch (error) { if (error instanceof Stop) throw error; to = null; }
        if (!to) { lost.push(field); continue; }
      }
      if (same(valueOf(now, field), to) && !LISTS.includes(field)) done.push(field); else back[field] = to;
    }
  }

  // A gallery written alone would give its first picture the place of the main one.
  if (back.image_ids && !back.image_id && family === "cms_content_element") back.image_id = valueOf(now, "image_id");
  let failure = null;
  const waiting = Object.keys(back);
  if (waiting.length) {
    try { await s.run.call(target, "/tools/" + family + "_update", argumentsOf(family, id, back), {}, 60000); }
    catch (error) { if (error instanceof Stop) throw error; failure = error; }
    // Whatever was answered, the record itself says what is there: a refusal of an additional field comes after the rest is saved.
    const until = Date.now() + (failure && !REFUSED.includes(failure.status) ? s.run.config.runs.settleSeconds * 1000 : 0);
    let left = waiting;
    for (;;) {
      const after = await read(s, target, family + "_get", {id}).catch(error => { if (error instanceof Stop) throw error; return null; });
      if (after) { now = after; left = waiting.filter(field => !same(valueOf(after, field), LISTS.includes(field) ? {value: [...back[field].value].sort((a, b) => a - b), saved: true} : back[field])); }
      if (!left.length || Date.now() >= until) break;
      await sleep(Math.min(3000, Math.max(100, until - Date.now())));
    }
    done.push(...waiting.filter(field => !left.includes(field)));
    if (left.length) failure = {fields: left, text: failure ? (REFUSED.includes(failure.status) ? "сайт отказал: " + (failure.reason || failure.message) : "сайт не ответил") : "сайт не принял прежнее значение"}; else failure = null;
  }

  const redirect = !created && fields.includes("redirect_tree_id") ? items.at(-1).former.record : null;
  const gone = redirect ? REDIRECTS.filter(field => redirect[field] && print(redirect[field]) !== print(now[field])) : [];
  const rest = [foreign.length && named(foreign) + " — это уже меняли после помощника", stopped.length && named(stopped) + " — между правками помощника это менял кто-то ещё, его вариант и возвращён",
    lost.length && named(lost) + " — прежний файл не сохранился", gone.length && "прежний переход " + (redirect.redirect ? "«" + String(redirect.redirect).slice(0, 200) + "» " : "") + "— записать его доступ помощника не позволяет",
    failure && named(failure.fields) + " — " + failure.text].filter(Boolean).join("; ");
  const returned = items.map(item => {
    const own = Object.keys(item.result ?? item.wanted ?? {}).filter(field => [done, foreign, stopped, lost, failure?.fields ?? []].some(group => group.includes(field)));
    const good = own.filter(field => done.includes(field) && !stopped.includes(field));
    if (created || (good.length === own.length && !(gone.length && own.includes("redirect_tree_id")))) return failure ? {id: item.id, state: "failed", reason: "Не вернулось: " + rest + "."} : {id: item.id, state: "done"};
    if (good.length || own.some(field => stopped.includes(field) && done.includes(field))) return {id: item.id, state: "partial", reason: "Не вернулось: " + rest + "."};
    if (own.every(field => foreign.includes(field))) return {id: item.id, state: "changed", reason: "Это уже меняли после помощника, оставлено как есть: " + named(own) + "."};
    return {id: item.id, state: "failed", reason: "Не вернулось: " + rest + "."};
  });
  return {items: returned, record: now, path: pathOf(items[0].tool, now)};
}
