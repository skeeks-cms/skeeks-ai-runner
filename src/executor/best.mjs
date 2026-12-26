import {act, fieldOf, look, pathOf, print, read} from "./acts.mjs";
import {FILES, argumentsOf, valueOf} from "./restore.mjs";
import {Stop} from "./run.mjs";

/**
 * The best state of a site made in passes (passes.mjs): the values of everything this run has written, kept after a pass that was good, and put back when the
 * next one has made it worse or was cut off. Put back by ordinary changes with the journal (acts.mjs), so «Вернуть как было» still leads to the site before the
 * build. A field somebody else has changed meanwhile is left alone.
 *
 * s.touched — "cms_tree:12" → {family, id, made: created by this run,
 *   wrote: {field: fingerprint of what we wrote last},
 *   meant: {field: fingerprint of what we were about to write} — kept before the write and dropped after it,
 *   first: {field: {value, saved}} — what was there before our first write since the best state}.
 *
 * The site, the journal of the service and our own file are three places, and a crash may fall between any two of them. Whatever the moment, a value on the site is ours when it is
 * either what we wrote or what we meant to write; what we meant is on the disk before the write goes out.
 */
const FAMILIES = /^(cms_(?:tree|content_element|theme))_(create|update)$/;
const entry = (s, family, id) => { const key = family + ":" + id, map = s.touched ??= new Map(); return map.get(key) ?? map.set(key, {family, id: Number(id), wrote: {}, made: false, meant: {}, first: {}}).get(key); };

/** Before the write (acts.mjs, perform). Only in a build in passes: nobody else puts anything back by it. */
export async function intend(s, {tool, id, former, wanted, values}) {
  const [, family, way] = FAMILIES.exec(tool) ?? [];
  if (!s.touchedSaved || !family) return;
  if (way === "create") (s.creating ??= []).push({tool, former: {name: former.name, create: former.create, twins: former.twins}, wanted});
  else {
    const kept = entry(s, family, id);
    for (const field of Object.keys(values)) {
      kept.meant[field] = print(values[field]);
      if (former.record && !FILES.includes(field)) kept.first[field] ??= valueOf(former.record, field);
    }
  }
  await s.touchedSaved();
}

/** After a change that was made (acts.mjs, finished). */
export function touch(s, {tool, wanted, former}, {object, result}) {
  const [, family, way] = FAMILIES.exec(tool) ?? [];
  if (!family || !object) return;
  const kept = entry(s, family, object);
  Object.assign(kept.wrote, result ?? wanted);
  for (const field of Object.keys(result ?? wanted)) delete kept.meant[field];
  if (way === "create") { kept.made = true; s.creating = (s.creating ?? []).filter(c => c.former.name !== former?.name || c.tool !== tool); }
}

/**
 * After a restart: what was going to the site when it all broke off. Found there — it is ours, whether the journal has it or not, and the pages it concerns count as changed.
 * `changed` — site-check.mjs, pageChanged.
 */
export async function reconcile(s, target, changed) {
  let found = 0;
  for (const one of (s.creating ?? []).splice(0)) {
    const seen = await look(s, target, one);
    if (seen?.state !== "done") continue;
    touch(s, one, seen);
    changed(s, {tool: one.tool, path: seen.path});
    found++;
  }
  for (const kept of [...s.touched?.values() ?? []]) {
    if (!Object.keys(kept.meant ?? {}).length) continue;
    let record;
    try { record = await read(s, target, kept.family + "_get", {id: kept.id}); } catch (error) { if (error instanceof Stop) throw error; continue; }
    const made = Object.fromEntries(Object.entries(kept.meant).filter(([field, mark]) => print(fieldOf(record, field)) === mark && kept.wrote[field] !== mark)), tool = kept.family + "_update";
    kept.meant = {};
    if (!Object.keys(made).length) continue;
    touch(s, {tool, wanted: made}, {object: kept.id});
    const path = pathOf(tool, record);
    changed(s, {tool, path, former: kept.family === "cms_theme" ? ["/"] : [path]});
    found++;
  }
  if (found) s.run.log.info("passes.reconciled", {run: s.run.id, found});
}

/** What the site is now, by the fields this run has written: {records: {key: {field: {value, saved}}}}. */
export async function bestOf(s, target) {
  const records = {};
  for (const [key, {family, id, wrote}] of s.touched ?? []) {
    const record = await read(s, target, family + "_get", {id});
    // Files of a record are the site's own: it deletes them with the change, so they are not a part of the state.
    records[key] = Object.fromEntries(Object.keys(wrote).filter(field => !FILES.includes(field)).map(field => { const {value, saved} = valueOf(record, field); return [field, {value: value ?? null, saved}]; }));
  }
  return {records};
}

/** Kept in the store: a restart needs it. Returns the key. */
export async function keepBest(s, target) {
  const {key} = await s.blobs.put(s.run.project.id, Buffer.from(s.run.hide(JSON.stringify(await bestOf(s, target)))));
  for (const kept of s.touched?.values() ?? []) kept.first = {};
  return key;
}

/** The person has seen the site and may have had it changed meanwhile: as it is now, it is the state to go from. */
export async function rebase(s, target) {
  for (const kept of s.touched?.values() ?? []) {
    const record = await read(s, target, kept.family + "_get", {id: kept.id});
    for (const field of Object.keys(kept.wrote)) kept.wrote[field] = print(fieldOf(record, field));
    kept.meant = {};
  }
  return keepBest(s, target);
}

/**
 * Puts it back. `closing` — the run is being stopped: the service lets only this through. Returns {done: records put back, left: [what could not be]}.
 */
export async function backToBest(s, target, key, {closing = false} = {}) {
  const {records} = JSON.parse((await s.blobs.get(s.run.project.id, key)).toString("utf8")), left = [];
  let done = 0;
  for (const [name, {family, id, wrote, made, meant = {}, first = {}}] of [...s.touched ?? []].reverse()) {
    let now;
    try { now = await read(s, target, family + "_get", {id}); }
    catch (error) { if (error instanceof Stop) throw error; left.push(name + ": " + error.message); continue; }
    const back = {};
    // A page that was not there at the best state: it is only taken off, a visitor does not see it.
    if (made && !records[name]) { if (now.published) back.published = {value: false, saved: true}; }
    // What the best state does not know was written since for the first time: it goes back to what was there before that.
    else for (const [field, was] of Object.entries({...first, ...records[name]})) {
      const current = valueOf(now, field), mark = print(current.value);
      if (mark === print(was.value) && current.saved === was.saved) continue;
      if (mark !== wrote[field] && mark !== meant[field]) { left.push(name + ": " + field + " меняли без нас"); continue; }
      back[field] = was;
    }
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
