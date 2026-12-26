import {createHash, randomBytes} from "node:crypto";
import {Stop} from "./run.mjs";
import {siteRecord} from "./site.mjs";
import {brokenPage, openPages} from "./pages.mjs";
import {pageChanged, rememberPages} from "./site-check.mjs";
import {intend, touch} from "./best.mjs";
import {scriptTexts} from "./page-scripts.mjs";
import {FILES, LISTS, fileKept, inOrder, numbersOf, restoreRecord, shows} from "./restore.mjs";

/**
 * Changes of the project's site with the way back (README, «Запись внутри поручения»): those of a run of the mode «Подтверждать за
 * меня» (contract 3) and, for a service that keeps the journal in both modes (agentStart.journal), an action confirmed with the
 * button.
 *
 *   the former state of the record → our store
 *   the intention → the service (agentAct): do, ask or no — it alone decides, on every change anew
 *   the change → the site
 *   the page → does it still open; broken by the change — the former state goes back at once (pages.mjs, restore.mjs)
 *   the result → the service (agentActed)
 *
 * One change at a time. A change whose result nobody knows — a crash, a lost answer — is never repeated: the site is read
 * (settle) and what was found is reported; what cannot be told stays «unknown» for the employee.
 */

/** How a record is read before and after its change, by the tool that changes it. */
const UPDATES = /^(cms_[a-z_]+)_update$/;
const CREATES = {
  cms_tree_create: {parent: args => ["cms_tree_get", {id: args.parent_id}], twins: args => ["cms_tree_list", {pid: args.parent_id}, 10], name: args => args.attributes?.name ?? args.name, of: item => item.name},
  cms_content_element_create: {parent: args => ["cms_content_get", {id: args.content_id}], twins: args => ["cms_content_element_list", {content_id: args.content_id}, 1], name: args => args.attributes?.name ?? args.name, of: item => item.name},
  // The latest files are enough: a file sent a moment ago is among them.
  cms_storage_file_upload: {twins: () => ["cms_storage_file_list", {}, 1], name: args => args.filename, of: item => item.original_name},
};
/** Answers of a site that refuse a change without doing any of it. */
const REFUSED = [400, 401, 403, 404, 409, 413, 422];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const plain = value => value && typeof value === "object" && !Array.isArray(value);

/** Arguments that say what to do and where, not what to write. */
const CONTROL = ["id", "parent_id", "attributes", "properties", "publish", "active", "config", "unset", "confirm", "cms_site_id", "filename", "base64", "source_url", "cluster_id"];
/** The value of a setting taken out of the saved ones: the theme shows its own again. */
const UNSET = "\u0000unset";
/** The fields an operation changes, with their values: {name, description_full, published, "config.css_code"…}. */
export function fieldsOf(tool, args) {
  if (tool === "cms_theme_update") return Object.fromEntries([...(Array.isArray(args.unset) ? args.unset : []).map(key => ["config." + key, UNSET]),
    ...Object.entries(plain(args.config) ? args.config : {}).map(([key, value]) => ["config." + key, value])]);
  if (tool === "cms_storage_file_upload") return {};
  // The site takes a field from `attributes` first, then from the arguments themselves.
  const fields = {...Object.fromEntries(Object.entries(args).filter(([key]) => !CONTROL.includes(key) && !(key === "content_id" && CREATES[tool]))), ...(plain(args.attributes) ? args.attributes : {})};
  // The first picture of a gallery becomes the main one, unless that is named; the main one is not in the gallery (cms-mcp, AbstractCmsService::apply).
  if (fields.image_ids !== undefined && tool.startsWith("cms_content_element_")) {
    if (fields.image_id === undefined && numbersOf(fields.image_ids).length) fields.image_id = numbersOf(fields.image_ids)[0];
    fields.image_ids = numbersOf(fields.image_ids).filter(id => id !== Number(fields.image_id));
  }
  for (const field of LISTS) if (fields[field] !== undefined) fields[field] = numbersOf(fields[field]).sort((a, b) => a - b);
  if (fields.active !== undefined || args.active !== undefined) { fields.published = (fields.active ?? args.active) === "Y"; delete fields.active; }
  if (args.publish !== undefined) fields.published = args.publish === true;
  for (const [key, value] of Object.entries(plain(args.properties) ? args.properties : {})) fields["properties." + key] = value;
  return fields;
}
/** The value of such a field in a record as the site gives it. */
export function fieldOf(record, field) {
  const [group, key] = field.includes(".") ? [field.slice(0, field.indexOf(".")), field.slice(field.indexOf(".") + 1)] : [null, field];
  if (group === "config") return (record.effective_config ?? {})[key] ?? (plain(record.config) ? record.config[key] : undefined);
  // Lists of files come as {number: number}, without their order: compared as sets, the order is looked after apart (restore.mjs).
  if (LISTS.includes(field) && record[key] !== undefined) return numbersOf(record[key]).sort((a, b) => a - b);
  return group ? (record[group] ?? {})[key] : record[key];
}
/** A fingerprint of a value: the same for what the site keeps differently (1 and "1", true and 1, line ends). */
export function print(value) {
  const text = value === null || value === undefined || value === false ? "" : value === true ? "1" : typeof value === "object" ? JSON.stringify(value) : String(value).replace(/\r\n?/g, "\n").trim();
  return createHash("sha256").update(text === "0" ? "" : text).digest("hex").slice(0, 32);
}
const prints = (fields, of) => Object.fromEntries(Object.keys(fields).map(field => [field, print(of(field))]));
/** A record without its long texts: enough to judge by. */
const brief = record => record && Object.fromEntries(Object.entries(record).filter(([, value]) => value === null || typeof value === "number" || typeof value === "boolean" || (typeof value === "string" && value.length <= 500)));

export const read = async (s, target, tool, args) => (await s.run.call(target, "/tools/" + tool, args)).data;
const getter = tool => UPDATES.exec(tool)?.[1] ? UPDATES.exec(tool)[1] + "_get" : null;

/** Records of the same name as the one being made: whatever appears besides them after a crash is ours. */
async function twins(s, target, create, args, name) {
  const [tool, filter, pages] = create.twins(args), found = [];
  for (let page = 0; page < pages; page++) {
    const data = await read(s, target, tool, {...filter, limit: 100, offset: page * 100});
    for (const item of data?.items ?? []) if (String(create.of(item) ?? "").trim() === name) found.push(Number(item.id));
    if (!(data?.items?.length === 100)) break;
  }
  return found;
}

/** Pictures and files of the record the change takes away: the site deletes them at once, so their bytes are kept with the former state. */
function filesLost(record, values) {
  const stays = new Set(FILES.flatMap(field => numbersOf(values[field] === undefined ? record?.[field] : values[field])));
  return [...new Set(FILES.filter(field => values[field] !== undefined).flatMap(field => numbersOf(record?.[field])).filter(id => !stays.has(id)))];
}

/** What there was before the change: `record` of an update, `parent` and the ids of `twins` of a creation; `pages` that open; `files`. */
async function before(s, target, tool, args, values) {
  const state = {version: 1, tool, at: Date.now(), site: target.origin, record: null, pages: [], files: {}};
  const create = CREATES[tool], get = getter(tool);
  if (create) {
    const name = String(create.name(args) ?? "").trim();
    if (create.parent) state.parent = await read(s, target, ...create.parent(args));
    Object.assign(state, {name, create: Object.fromEntries(["parent_id", "content_id", "filename"].filter(key => args[key] !== undefined).map(key => [key, args[key]])), twins: await twins(s, target, create, args, name)});
  } else if (get) {
    state.record = await read(s, target, get, {id: args.id});
    // What kind of publications it is: news and goods lie in one place.
    if (tool === "cms_content_element_update" && state.record?.content_id) state.parent = await read(s, target, "cms_content_get", {id: state.record.content_id});
    for (const field of LISTS) if (values[field] !== undefined && state.record?.[field] !== undefined) state.record[field] = await inOrder(s, target, numbersOf(state.record[field]));
    let kept = 0;
    for (const id of filesLost(state.record, values)) kept += (state.files[id] = await fileKept(s, target, id, kept)).size ?? 0;
  }
  // Which pages open for a visitor now: only these can be broken by the change.
  state.pages = await openPages(s, target, tool, state.record ? pathOf(tool, state.record) : null);
  // How they looked: the check at the end tells the errors of this run from the former ones.
  if (/^cms_(tree|content_element|theme|site_\w+)_/.test(tool)) await rememberPages(s, state.pages);
  return state;
}

/** The service is told the result; without a link it is kept and said before the next change, or found by the next run. */
export async function report(s, result, op = "agentActed") {
  (s.unsaid ??= []).push(result);
  for (let attempt = 0; s.unsaid.length; attempt++) {
    try {
      await s.run.bridge(op, s.unsaid[0]);
      s.unsaid.shift();
    } catch (error) {
      if (error instanceof Stop) throw error;
      if (attempt >= 3) { s.run.log.warn("act.unsaid", {run: s.run.id, count: s.unsaid.length}); return false; }
      await sleep(500 * 2 ** attempt);
    }
  }
  return true;
}

export const pathOf = (tool, data) => siteRecord(tool, data)?.path ?? undefined;

/** Reads the site once: was the change made? {state: done|missed|unknown, object?, path?, result?}; null — the site does not answer. */
export async function look(s, target, {tool, id, former, wanted}) {
  try {
    const create = CREATES[tool], get = getter(tool);
    if (create && former?.name) {
      const found = (await twins(s, target, create, former.create ?? {}, former.name)).filter(item => !(former.twins ?? []).includes(item));
      if (!found.length) return {state: "missed"};
      if (found.length > 1) return {state: "unknown"};
      const data = await read(s, target, tool.replace(/_(create|upload)$/, "_get"), {id: found[0]});
      return {state: "done", object: found[0], path: pathOf(tool, data), result: prints(wanted, field => fieldOf(data, field))};
    }
    if (get && former?.record && Object.keys(wanted).length) {
      const now = await read(s, target, get, {id}), fields = Object.keys(wanted), result = prints(wanted, field => fieldOf(now, field));
      const gone = print(UNSET), unset = field => wanted[field] === gone && field.startsWith("config.") && !Object.hasOwn(plain(now.config) ? now.config : {}, field.slice(7));
      if (fields.every(field => result[field] === wanted[field] || unset(field))) return {state: "done", object: id, path: pathOf(tool, now), result};
      return {state: fields.every(field => result[field] === print(fieldOf(former.record, field))) ? "missed" : "unknown"};
    }
    return {state: "unknown"};
  } catch (error) {
    if (error instanceof Stop) throw error;
    // A record that is gone is not a former state; a site that is silent says nothing.
    return [404, 422].includes(error.status) ? {state: "unknown"} : null;
  }
}

/**
 * The same with patience: a request the site had taken may still be on its way, so «not made» is believed only when the change
 * is older than runs.settleSeconds. `age` — seconds since the intention.
 */
async function settle(s, target, change, age = 0) {
  const until = Date.now() + Math.max(0, s.run.config.runs.settleSeconds - age) * 1000;
  for (;;) {
    const found = await look(s, target, change);
    if (found?.state === "done" || Date.now() >= until) return found;
    if (["lost", "fenced"].includes(s.run.stopReason)) throw new Stop(s.run.stopReason);
    await sleep(Math.min(3000, Math.max(100, until - Date.now())));
  }
}

/** Changes begun by an earlier hand-over and never reported (agentStart.openActions): looked up on the site before any work. */
export async function settleOpen(s, target, open) {
  const settled = [];
  for (const item of Array.isArray(open) ? open : []) {
    s.run.checkStop();
    if (!settled.length) s.run.event("Проверяю на сайте изменения, которые прервались", "step");
    let former = null;
    try { former = JSON.parse((await s.blobs.get(s.run.project.id, item.beforeKey)).toString("utf8")); } catch {}
    const change = {tool: item.tool, id: item.id, former, wanted: item.wanted ?? {}};
    let found = await settle(s, target, change, Number(item.age) || 0);
    if (!found) continue;
    if (found.state === "done") { found = await concluded(s, target, change, found); if (found.state === "done") touch(s, change, found); }
    await report(s, {ref: item.ref, ...found});
    settled.push({ref: item.ref, tool: item.tool, title: String(item.title ?? ""), ...found});
  }
  return settled;
}

/** How a change can be taken back later: `back` — the former values, `hide` — a new page is taken off, `stay` — it remains on the site. */
export const wayOf = tool => /^cms_(tree|content_element)_create$/.test(tool) ? "hide" : /^cms_(tree|content_element|theme|site_(phone|email|address|social))_update$/.test(tool) ? "back" : "stay";

/**
 * A change that was made: does its page still open? Broken — the former state goes back at once: {state: "undone", reason}. A new
 * page that does not open is taken off, and stays: {state: "done", broken}. Not taken back — {state: "done", broken} as well.
 */
async function concluded(s, target, {tool, former, wanted, values}, found) {
  const way = wayOf(tool), blind = way === "back" && former?.record ? Object.keys(wanted).filter(field => !shows(former.record, field)) : [];
  const note = [...Object.values(former?.files ?? {}).filter(file => file.lost).map(file => "прежний файл" + (file.name ? " «" + file.name + "»" : "") + " вернуть не получится: " + file.lost),
    ...(blind.length ? ["сайт не показывает, что было в полях " + blind.join(", ") + ": они не вернутся"] : [])].join("; ").slice(0, 500);
  const made = {...found, way, ...(note ? {note} : {})};
  const bad = await brokenPage(s, target, {tool, pages: former?.pages ?? [], path: found.path, values: values ?? {}});
  if (!bad) return made;
  if (bad.unsure) return {...made, unsure: "Сайт сейчас отвечает с ошибкой (" + bad.unsure + "), страница не проверена."};
  s.run.log.warn("act.broken", {run: s.run.id, tool, why: bad.why});
  const why = "Страница " + bad.path + " после изменения не открывается: " + bad.why + ".";
  if (way === "stay") return {...made, broken: why, reason: why + " Убрать такую запись доступ не позволяет."};
  const item = {id: 0, tool, object: found.object, former, result: found.result ?? wanted};
  const {items: [back], record} = await restoreRecord(s, target, [item]);
  if (way === "hide") {
    const result = record && found.result ? prints(found.result, field => fieldOf(record, field)) : found.result;
    return {...made, result, broken: why, reason: why + (back.state === "done" ? " Она снята с публикации." : " Снять её с публикации не удалось: " + back.reason)};
  }
  if (back.state === "done") return {state: "undone", object: found.object, path: found.path, reason: why + " Прежнее возвращено."};
  return {...made, broken: why, reason: why + " Вернуть прежнее не удалось: " + back.reason};
}

const merge = (args, patch = {}) => ({...args, ...patch, ...(plain(patch.attributes) ? {attributes: {...(plain(args.attributes) ? args.attributes : {}), ...patch.attributes}} : {}),
  ...(plain(patch.config) ? {config: {...(plain(args.config) ? args.config : {}), ...patch.config}} : {})});

/**
 * One change: {tool, args, file?, send?} — `file` describes an upload to the service, `send` is what goes to the site only (its
 * bytes); `check` — a question to the person becomes a refusal for the engine; `closing` — the former values of a pass cut off by a stop, the only change let through after it (best.mjs); `expect` — {field: fingerprint} of the record it was worked out from; `confirm` — the number of the action the employee has confirmed. Returns
 * {state: "done", title, data, record, notice, broken?} | {state: "undone", reason} | {state: "ask", title, reason, args} | {state: "no"|"refused"|"unknown", reason, repeat?}.
 */
export function act(s, target, change) {
  const next = (s.acting ?? Promise.resolve()).then(() => perform(s, target, change));
  s.acting = next.catch(() => {});
  return next;
}

/** After the engine: what is going to the site now is finished and reported, nothing new begins. */
export async function actsOver(s) {
  s.actsClosed = true;
  await s.acting;
}

async function perform(s, target, {tool, args, file, send = {}, check = false, confirm, part, expect, closing = false, timeoutMs = 60000}) {
  const run = s.run;
  if (s.actsClosed) return {state: "no", reason: "Поручение заканчивается, изменений больше не будет."};
  if (s.pending && !confirm) return {state: "no", reason: "Подтверждения сотрудника уже ждёт действие «" + s.pending.tool + "». Закончи работу."};
  if (!closing) run.checkStop();
  run.ensureContact();
  if (!s.blobs) return {state: "no", reason: "Хранилище файлов на исполнителе не настроено: прежнее состояние сохранить негде, сайт не изменён."};
  if (s.unsaid?.length && !await report(s, s.unsaid.pop())) return {state: "no", reason: "Связь с сервисом SkeekS AI прервалась, ничего не изменено. Повтори чуть позже."};

  let former;
  const values = fieldsOf(tool, args);
  try { former = await before(s, target, tool, args, values); }
  catch (error) {
    if (error instanceof Stop) throw error;
    return {state: "no", reason: "Прежнее состояние прочитать не удалось, ничего не изменено. " + error.message};
  }
  // Worked out from a text the person has seen: another one now, somebody has changed it since, and it is not written over.
  if (expect && Object.entries(expect).some(([field, was]) => print(fieldOf(former.record, field)) !== was)) return {state: "no", changed: true, reason: "запись с тех пор изменили"};
  const wanted = prints(values, field => values[field]), ref = confirm ? "confirm-" + confirm + (part === undefined ? "" : "-" + part) : randomBytes(24).toString("base64url");
  let key;
  try { ({key} = await s.blobs.put(run.project.id, Buffer.from(run.hide(JSON.stringify(former))))); }
  catch (error) { if (error?.status === 507) return {state: "no", reason: error.message + " Прежнее состояние сохранить негде, сайт не изменён."}; throw error; }

  let answer;
  const scripts = await scriptTexts(s, target, {tool, args});
  try {
    answer = await run.bridge("agentAct", {ref, tool, args, ...(file ? {file} : {}), ...(scripts ? {scripts} : {}), ...(check ? {check: true} : {}), now: brief(former.record), parent: brief(former.parent) ?? null, beforeKey: key,
      // In a site being made the program does its own action: nobody has pressed a button, and the service is not told of one.
      wanted, ...(confirm && (!s.confirmAll || confirm === s.confirmedId) ? {confirm} : {}), ...(closing ? {closing: true} : {})});
  } catch (error) {
    if (error instanceof Stop) throw error;
    // Whether the service wrote it down is not known, that nothing was done is.
    (s.unsaid ??= []).push({ref, state: "missed"});
    return {state: "no", reason: "Сервис SkeekS AI не ответил, ничего не изменено. Повтори чуть позже."};
  }
  if (answer.cancel) run.stop("cancel");
  const final = merge(args, answer.patch);
  // It asks after all: the site is not being made any more, the ordinary rules are back (confirm-all.mjs).
  if (answer.decision === "ask") s.confirmAll = false;
  if (answer.decision === "ask") return {state: "ask", title: answer.title, reason: answer.reason ?? "", args: final};
  if (answer.decision !== "do") return {state: "no", reason: String(answer.reason ?? "Сервис не разрешил это изменение."), ...(answer.repeat ? {repeat: answer.repeat} : {})};
  // A stop that came with the answer or a moment before: the change is not made.
  if (run.stopReason && !closing) { await report(s, {ref, state: "missed"}); run.checkStop(); }

  const change = {tool, id: Number(args.id) || undefined, former, wanted, values: fieldsOf(tool, final)};
  // Known before it is on the site: a crash at any moment after this leaves our own work recognisable (best.mjs).
  await intend(s, change);
  let data;
  try {
    data = (await run.call(target, "/tools/" + tool, {...final, ...send}, {}, timeoutMs)).data;
  } catch (error) {
    if (error instanceof Stop) throw error;
    // A refusal changes nothing, except additional fields: they are written after the record itself.
    if (REFUSED.includes(error.status) && !args.properties) {
      await report(s, {ref, state: "failed", reason: error.reason || error.message});
      return {state: "refused", reason: error.reason || error.message};
    }
    run.log.warn("act.lost", {run: run.id, tool, error});
    const found = await settle(s, target, change) ?? {state: "unknown"};
    if (found.state === "done") return finished(s, target, change, found, {title: answer.title, data: {id: found.object, path: found.path}, record: recordOf(tool, found.object, found.path), notice: answer.notice, ref});
    await report(s, {ref, ...found, way: wayOf(tool)});
    return found.state === "missed" ? {state: "refused", reason: "Сайт не ответил, и изменения на нём нет: " + error.message} : {state: "unknown", reason: error.message};
  }
  // Settings of the theme come back only when read.
  let after = data;
  if (tool === "cms_theme_update") after = await read(s, target, "cms_theme_get", {id: args.id}).catch(error => { if (error instanceof Stop) throw error; return null; });
  const id = Number(data?.id ?? args.id) || undefined, path = pathOf(tool, data);
  return finished(s, target, change, {state: "done", object: id, path, ...(after && !file ? {result: prints(change.values, field => fieldOf(after, field))} : {})},
    {title: answer.title, data, record: siteRecord(tool, data), notice: answer.notice, ref});
}

/** The page is looked at, the result is reported, the engine is told. */
async function finished(s, target, change, found, {title, data, record, notice, ref}) {
  const {broken, unsure, ...end} = await concluded(s, target, change, found);
  await report(s, {ref, ...end});
  if (end.state === "undone") return {state: "undone", reason: end.reason};
  touch(s, change, found);
  pageChanged(s, {tool: change.tool, path: found.path, former: change.former?.pages ?? []});
  await s.touchedSaved?.();
  return {state: "done", title, data, record, notice: [notice, broken ? end.reason + " Исправь это изменение." : unsure].filter(Boolean).join(" ") || undefined, ...(broken ? {broken} : {})};
}

const recordOf = (tool, id, path) => path ? {tool, target: "site", path, ...(id ? {id} : {}), ...(tool === "cms_storage_file_upload" ? {file: true} : {})} : null;
