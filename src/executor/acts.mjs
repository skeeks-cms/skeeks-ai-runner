import {createHash, randomBytes} from "node:crypto";
import {Stop} from "./run.mjs";
import {siteRecord} from "./site.mjs";

/**
 * Changes of the project's site inside a run of the mode «Подтверждать за меня» (contract 3; README, «Запись внутри поручения»).
 *
 *   the former state of the record → our store
 *   the intention → the service (agentAct): do, ask or no — it alone decides, on every change anew
 *   the change → the site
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

/** The fields an operation changes, with their values: {name, description_full, published, "config.css_code"…}. */
export function fieldsOf(tool, args) {
  if (tool === "cms_theme_update") return Object.fromEntries(Object.entries(plain(args.config) ? args.config : {}).map(([key, value]) => ["config." + key, value]));
  const fields = {...(args.name === undefined ? {} : {name: args.name}), ...(plain(args.attributes) ? args.attributes : {})};
  if (fields.active !== undefined) { fields.published = fields.active === "Y"; delete fields.active; }
  if (args.publish !== undefined) fields.published = args.publish === true;
  for (const key of ["image_ids", "file_ids", "value", "redirect_tree_id", "redirect_code"]) if (args[key] !== undefined) fields[key] = args[key];
  for (const [key, value] of Object.entries(plain(args.properties) ? args.properties : {})) fields["properties." + key] = value;
  return fields;
}
/** The value of such a field in a record as the site gives it. */
export function fieldOf(record, field) {
  const [group, key] = field.includes(".") ? [field.slice(0, field.indexOf(".")), field.slice(field.indexOf(".") + 1)] : [null, field];
  if (group === "config") return (record.effective_config ?? {})[key] ?? (plain(record.config) ? record.config[key] : undefined);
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

const read = async (s, target, tool, args) => (await s.run.call(target, "/tools/" + tool, args)).data;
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

/** What there was before the change: `record` of an update, `parent` and the ids of `twins` of a creation. */
async function before(s, target, tool, args) {
  const state = {version: 1, tool, at: Date.now(), site: target.origin, record: null};
  const create = CREATES[tool], get = getter(tool);
  if (create) {
    const name = String(create.name(args) ?? "").trim();
    if (create.parent) state.parent = await read(s, target, ...create.parent(args));
    Object.assign(state, {name, create: Object.fromEntries(["parent_id", "content_id", "filename"].filter(key => args[key] !== undefined).map(key => [key, args[key]])), twins: await twins(s, target, create, args, name)});
  } else if (get) {
    state.record = await read(s, target, get, {id: args.id});
    // What kind of publications it is: news and goods lie in one place.
    if (tool === "cms_content_element_update" && state.record?.content_id) state.parent = await read(s, target, "cms_content_get", {id: state.record.content_id});
  }
  return state;
}

/** The service is told the result; without a link it is kept and said before the next change, or found by the next run. */
async function report(s, result) {
  (s.unsaid ??= []).push(result);
  for (let attempt = 0; s.unsaid.length; attempt++) {
    try {
      await s.run.bridge("agentActed", s.unsaid[0]);
      s.unsaid.shift();
    } catch (error) {
      if (error instanceof Stop) throw error;
      if (attempt >= 3) { s.run.log.warn("act.unsaid", {run: s.run.id, count: s.unsaid.length}); return false; }
      await sleep(500 * 2 ** attempt);
    }
  }
  return true;
}

const pathOf = (tool, data) => siteRecord(tool, data)?.path ?? undefined;

/** Reads the site once: was the change made? {state: done|missed|unknown, object?, path?, result?}; null — the site does not answer. */
async function look(s, target, {tool, id, former, wanted}) {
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
      if (fields.every(field => result[field] === wanted[field])) return {state: "done", object: id, path: pathOf(tool, now), result};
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
    const found = await settle(s, target, {tool: item.tool, id: item.id, former, wanted: item.wanted ?? {}}, Number(item.age) || 0);
    if (!found) continue;
    await report(s, {ref: item.ref, ...found});
    settled.push({ref: item.ref, tool: item.tool, title: String(item.title ?? ""), ...found});
  }
  return settled;
}

const merge = (args, patch = {}) => ({...args, ...patch, ...(plain(patch.attributes) ? {attributes: {...(plain(args.attributes) ? args.attributes : {}), ...patch.attributes}} : {}),
  ...(plain(patch.config) ? {config: {...(plain(args.config) ? args.config : {}), ...patch.config}} : {})});

/**
 * One change: {tool, args, file?, send?} — `file` describes an upload to the service, `send` is what goes to the site only (its
 * bytes); `confirm` — the number of the action the employee has confirmed. Returns
 * {state: "done", title, data, record, notice} | {state: "ask", title, reason, args} | {state: "no"|"refused"|"unknown", reason, repeat?}.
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

async function perform(s, target, {tool, args, file, send = {}, confirm, timeoutMs = 60000}) {
  const run = s.run;
  if (s.actsClosed) return {state: "no", reason: "Поручение заканчивается, изменений больше не будет."};
  if (s.pending && !confirm) return {state: "no", reason: "Подтверждения сотрудника уже ждёт действие «" + s.pending.tool + "». Закончи работу."};
  run.checkStop();
  run.ensureContact();
  if (!s.blobs) return {state: "no", reason: "Хранилище файлов на исполнителе не настроено: прежнее состояние сохранить негде, сайт не изменён."};
  if (s.unsaid?.length && !await report(s, s.unsaid.pop())) return {state: "no", reason: "Связь с сервисом SkeekS AI прервалась, ничего не изменено. Повтори чуть позже."};

  let former;
  try { former = await before(s, target, tool, args); }
  catch (error) {
    if (error instanceof Stop) throw error;
    return {state: "no", reason: "Прежнее состояние прочитать не удалось, ничего не изменено. " + error.message};
  }
  const values = fieldsOf(tool, args), wanted = prints(values, field => values[field]), ref = confirm ? "confirm-" + confirm : randomBytes(24).toString("base64url");
  let key;
  try { ({key} = await s.blobs.put(run.project.id, Buffer.from(run.hide(JSON.stringify(former))))); }
  catch (error) { if (error?.status === 507) return {state: "no", reason: error.message + " Прежнее состояние сохранить негде, сайт не изменён."}; throw error; }

  let answer;
  try {
    answer = await run.bridge("agentAct", {ref, tool, args, ...(file ? {file} : {}), now: brief(former.record), parent: brief(former.parent) ?? null, beforeKey: key,
      wanted, ...(confirm ? {confirm} : {})});
  } catch (error) {
    if (error instanceof Stop) throw error;
    // Whether the service wrote it down is not known, that nothing was done is.
    (s.unsaid ??= []).push({ref, state: "missed"});
    return {state: "no", reason: "Сервис SkeekS AI не ответил, ничего не изменено. Повтори чуть позже."};
  }
  if (answer.cancel) run.stop("cancel");
  const final = merge(args, answer.patch);
  if (answer.decision === "ask") return {state: "ask", title: answer.title, reason: answer.reason ?? "", args: final};
  if (answer.decision !== "do") return {state: "no", reason: String(answer.reason ?? "Сервис не разрешил это изменение."), ...(answer.repeat ? {repeat: answer.repeat} : {})};
  // A stop that came with the answer or a moment before: the change is not made.
  if (run.stopReason) { await report(s, {ref, state: "missed"}); run.checkStop(); }

  const change = {tool, id: Number(args.id) || undefined, former, wanted};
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
    await report(s, {ref, ...found});
    if (found.state === "done") return {state: "done", title: answer.title, data: {id: found.object, path: found.path}, record: recordOf(tool, found.object, found.path), notice: answer.notice};
    return found.state === "missed" ? {state: "refused", reason: "Сайт не ответил, и изменения на нём нет: " + error.message} : {state: "unknown", reason: error.message};
  }
  // Settings of the theme come back only when read: the page itself is looked at by the engine.
  let after = data;
  if (tool === "cms_theme_update") after = await read(s, target, "cms_theme_get", {id: args.id}).catch(error => { if (error instanceof Stop) throw error; return null; });
  const id = Number(data?.id ?? args.id) || undefined, path = pathOf(tool, data), fields = fieldsOf(tool, final);
  await report(s, {ref, state: "done", object: id, path, ...(after && !file ? {result: prints(fields, field => fieldOf(after, field))} : {})});
  return {state: "done", title: answer.title, data, record: siteRecord(tool, data), notice: answer.notice};
}

const recordOf = (tool, id, path) => path ? {tool, target: "site", path, ...(id ? {id} : {}), ...(tool === "cms_storage_file_upload" ? {file: true} : {})} : null;
