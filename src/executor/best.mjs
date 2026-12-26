import {act, fieldOf, print, read} from "./acts.mjs";
import {FILES, argumentsOf} from "./restore.mjs";
import {Stop} from "./run.mjs";

/**
 * The best state of a site made in passes (passes.mjs): the values of everything this run has written, kept after a pass that was good, and put back when the
 * next one has made it worse or was cut off. Put back by ordinary changes with the journal (acts.mjs), so «Вернуть как было» still leads to the site before the
 * build. A field somebody else has changed meanwhile is left alone.
 *
 * s.touched — "cms_tree:12" → {tool, id, wrote: {field: fingerprint of what we wrote last}, made: created by this run}.
 */
const FAMILIES = /^(cms_(?:tree|content_element|theme))_(create|update)$/;

/** After a change that was made (acts.mjs, finished). */
export function touch(s, {tool, wanted}, {object, result}) {
  const [, family, way] = FAMILIES.exec(tool) ?? [];
  if (!family || !object) return;
  const key = family + ":" + object, kept = (s.touched ??= new Map()).get(key) ?? {family, id: Number(object), wrote: {}, made: way === "create"};
  Object.assign(kept.wrote, result ?? wanted);
  s.touched.set(key, kept);
}

const saved = (record, field) => !field.startsWith("config.") || Object.hasOwn(record?.config && typeof record.config === "object" ? record.config : {}, field.slice(7));

/** What the site is now, by the fields this run has written: {records: {key: {field: {value, saved}}}}. */
export async function bestOf(s, target) {
  const records = {};
  for (const [key, {family, id, wrote}] of s.touched ?? []) {
    const record = await read(s, target, family + "_get", {id});
    // Files of a record are the site's own: it deletes them with the change, so they are not a part of the state.
    records[key] = Object.fromEntries(Object.keys(wrote).filter(field => !FILES.includes(field)).map(field => [field, {value: fieldOf(record, field) ?? null, saved: saved(record, field)}]));
  }
  return {records};
}

/** Kept in the store: a restart needs it. Returns the key. */
export const keepBest = async (s, target) => (await s.blobs.put(s.run.project.id, Buffer.from(s.run.hide(JSON.stringify(await bestOf(s, target)))))).key;

/**
 * Puts it back. `closing` — the run is being stopped: the service lets only this through. Returns {done: records put back, left: [what could not be]}.
 */
export async function backToBest(s, target, key, {closing = false} = {}) {
  const {records} = JSON.parse((await s.blobs.get(s.run.project.id, key)).toString("utf8")), left = [];
  let done = 0;
  for (const [name, {family, id, wrote, made}] of [...s.touched ?? []].reverse()) {
    let now;
    try { now = await read(s, target, family + "_get", {id}); }
    catch (error) { if (error instanceof Stop) throw error; left.push(name + ": " + error.message); continue; }
    const best = records[name], back = {};
    // A page that was not there: it is only taken off, a visitor does not see it.
    if (!best) { if (made && now.published) back.published = {value: false, saved: true}; }
    else for (const [field, was] of Object.entries(best)) {
      const current = fieldOf(now, field) ?? null;
      if (print(current) === print(was.value) && saved(now, field) === was.saved) continue;
      if (wrote[field] !== undefined && print(current) !== wrote[field]) { left.push(name + ": " + field + " меняли без нас"); continue; }
      back[field] = was;
    }
    // A setting written for the first time after the best state: the theme shows its own again.
    if (best && family === "cms_theme") for (const field of Object.keys(wrote)) if (!Object.hasOwn(best, field) && saved(now, field) && print(fieldOf(now, field)) === wrote[field]) back[field] = {value: null, saved: false};
    if (!Object.keys(back).length) continue;
    const {id: number, ...args} = argumentsOf(family, id, back);
    const made2 = await act(s, target, {tool: family + "_update", args: {id: number, ...args}, closing});
    if (made2.state === "done") done++; else left.push(name + ": " + (made2.reason ?? made2.state));
  }
  if (left.length) s.run.log.warn("passes.back.partial", {run: s.run.id, left: left.slice(0, 10).map(t => String(t).slice(0, 200))});
  return {done, left};
}

/** For the file of the build and the checkpoint. */
export const touchedState = s => s.touched?.size ? [...s.touched].slice(0, 80) : undefined;
export function resumeTouched(s, list) {
  // What a change cut off by the crash has written is known already, from the site itself (acts.mjs, settleOpen): it is the later one.
  const late = [...s.touched ?? []];
  s.touched = new Map((Array.isArray(list) ? list : []).filter(item => Array.isArray(item) && FAMILIES.test(String(item[1]?.family) + "_update") && Number.isSafeInteger(item[1].id) && item[1].wrote));
  for (const [key, one] of late) { const was = s.touched.get(key); s.touched.set(key, was ? {...was, wrote: {...was.wrote, ...one.wrote}} : one); }
}
