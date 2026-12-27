import {Stop} from "./run.mjs";
import {act, fieldOf, print, read} from "./acts.mjs";
import {heardAs, personWords} from "./brief.mjs";
import {REPLACED, replaceIn, ruleFor} from "./replace.mjs";
import {cutPart, strike} from "./strike.mjs";
import {randomBytes} from "node:crypto";

/**
 * One value of the brief changed all over the site with one button (README, «Правка по всему сайту»). The engine names the field and what the person wants there; what it was is
 * known by the brief only; the places are found, shown and written by the program. Every record is an action of the journal of its own, all of them of one message: «Вернуть
 * как было» takes them back together. The confirmed part has no model.
 */
const PAGES = 100, TEXTS = ["description_full", "description_short"], SEARCH = ["meta_title", "meta_description", "meta_keywords", "seo_h1"];
const CONTACTS = {"contact.phone": ["cms_site_phone", "value"], "contact.email": ["cms_site_email", "value"], "contact.address": ["cms_site_address", "value"], "contact.messenger": ["cms_site_social", "url"]};
const HTML = {header_custom_html: "Шапка", footer_custom_html: "Подвал"}, STYLES = /css|js|script|color|font/i;
const off = item => item?.published === false || item?.active === "N", away = item => !!(item?.redirect_tree_id || item?.redirect);
const plain = value => value && typeof value === "object" && !Array.isArray(value);
const list = async (s, target, tool, limit = 1000) => { const out = []; for (let offset = 0; offset < limit; offset += 100) { const {items = []} = await read(s, target, tool, {limit: 100, offset}); out.push(...items); if (items.length < 100) break; } return out; };

/** Texts of the site a visitor or a search engine reads: [{tool, id, name, fields: {field: {value, plain, kind?}}}], the contacts first — the service always asks about them. */
async function texts(s, target, fields, doubts) {
  const records = [];
  for (const [field, [tool, key]] of Object.entries(CONTACTS)) if (fields.includes(field)) for (const item of await list(s, target, tool + "_list", 100).catch(error => { if (error instanceof Stop || ![401, 403, 404, 422].includes(error.status)) throw error; doubts.push({name: "Контакты сайта", what: "прочитать не удалось"}); return []; })) if (typeof item[key] === "string") records.push({tool: tool + "_update", id: Number(item.id), name: "Контакты сайта", only: field, fields: {[key]: {value: item[key], plain: true, kind: REPLACED[field].replace("почту", "почта")}}, item});
  const theme = await read(s, target, "cms_theme_get_active", {}), config = {};
  // Its own settings only: what the template says by itself is not the site's.
  for (const [key, value] of Object.entries(plain(theme?.config) ? theme.config : {})) if (typeof value === "string" && value && !STYLES.test(key)) config["config." + key] = {value, plain: !HTML[key] && !/<[a-z]/i.test(value), place: HTML[key] ?? "Оформление сайта"};
  if (Object.keys(config).length) records.push({tool: "cms_theme_update", id: Number(theme.id), name: "Оформление", fields: config});
  // What is taken off the site for good is no place for the person: its address leads elsewhere.
  const pages = (await list(s, target, "cms_tree_list")).filter(item => !(off(item) && away(item)));
  if (pages.length > PAGES) throw Object.assign(new Error("На сайте больше " + PAGES + " страниц: правь обычным путём."), {told: true});
  for (const item of pages) {
    const page = await read(s, target, "cms_tree_get", {id: item.id}), found = {};
    for (const key of TEXTS) if (typeof page[key] === "string" && page[key]) found[key] = {value: page[key], plain: !/<[a-z]/i.test(page[key])};
    for (const key of SEARCH) if (typeof page[key] === "string" && page[key]) found[key] = {value: page[key], plain: true, kind: key === "seo_h1" ? "заголовок" : "данные для поиска"};
    if (Object.keys(found).length) records.push({tool: "cms_tree_update", id: Number(item.id), name: String(page.name ?? "№" + item.id).slice(0, 100) + (off(page) ? " (не опубликована)" : ""), fields: found});
  }
  return records;
}

/** The change as it would be made on the site as it is now: {records — [{tool, id, name, from, to, values}], places — [{of — its record, name, what}], doubts — [{name, what}]}. */
async function planned(s, target, changes, remove = [], parts = []) {
  const rules = changes.flatMap(c => c.was.map(was => ({field: c.field, ...ruleFor(c.field, was, c.now, c.with)}))).filter(r => !r.no);
  const anchors = new Set(), left = [], places = new Map(), doubts = [], records = [], add = (of, name, what) => { const at = of + "|" + name; places.set(at, {of, name, what: [...new Set([...(places.get(at)?.what ?? []), ...what])]}); };
  for (const r of await texts(s, target, changes.map(c => c.field), doubts)) {
    const from = {}, to = {}, values = {}, olds = {};
    for (const [field, {value, plain: simple, kind, place}] of Object.entries(r.fields)) {
      let text = value; const kinds = new Set(), unsure = new Set();
      for (const sentence of remove) if (!STRUCK.test(field)) { const done = strike(text, sentence, {plain: simple}); text = done.text; if (done.count) kinds.add("фраза"); done.doubts.forEach(d => unsure.add("«" + sentence.slice(0, 80) + "»: " + d)); }
      if (field === "description_full") for (const id of parts) {
        const done = cutPart(text, id);
        // A page of nothing else would stay empty: taking it off is another decision.
        if (done.count && !done.text.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>|<[^>]*>|&nbsp;|\s/gi, "")) { unsure.add("на странице больше ничего нет, её лучше снять целиком"); continue; }
        if (done.count) { text = done.text; kinds.add("раздел"); done.anchors.forEach(a => anchors.add(a)); }
      }
      if (!simple) left.push({name: place ?? r.name, text});
      for (const rule of rules) { if (r.only && r.only !== rule.field) continue; const done = replaceIn(text, rule, {plain: simple}); text = done.text; done.kinds.forEach(k => kinds.add(k)); done.doubts.forEach(d => unsure.add(d)); }
      if (text !== value) { from[field] = print(value); to[field] = print(text); values[field] = text; olds[field] = value; add(keyOf(r), place ?? r.name, kind ? [kind] : [...kinds]); }
      for (const d of unsure) doubts.push({name: place ?? r.name, what: d});
    }
    if (Object.keys(values).length) records.push({tool: r.tool, id: r.id, name: r.name, from, to, values, olds});
    // The point on the map and the timetable are data of another kind: the program does not guess them.
    if (r.tool === "cms_site_address_update" && values.value && (r.item.latitude || r.item.longitude)) doubts.push({name: r.name, what: "точка на карте осталась прежней"});
  }
  // A menu that leads to a section that is gone.
  if (anchors.size) for (const {name, text} of left) if ([...text.matchAll(/href\s*=\s*["']?[^"'\s>]*#([^"'\s>]+)/gi)].some(m => anchors.has(m[1]))) doubts.push({name, what: "ссылка ведёт на убранный раздел"});
  return {records, places: [...places.values()], doubts: doubts.slice(0, 20)};
}
const keyOf = r => r.tool + ":" + r.id;
const argsOf = ({tool, id, values}) => tool === "cms_tree_update" ? {id, attributes: values} : tool === "cms_theme_update" ? {id, config: Object.fromEntries(Object.entries(values).map(([k, v]) => [k.slice(7), v]))} : {id, ...values};
const said = places => places.map(p => "«" + p.name + "»" + (p.what.length ? " (" + p.what.join(", ") + ")" : "")).join(", ");
const unsureLine = doubts => doubts.length ? " Осталось, проверьте сами: " + doubts.slice(0, 6).map(d => "«" + d.name + "» — " + d.what).join("; ") + "." : "";
const titles = changes => changes.map(c => REPLACED[c.field]).join(", ");

/** The tool. Returns {text}, {refused}; `ask(action)` proposes the button and gives the words for the engine. */
export async function replaceEverywhere(s, target, args, {note, ask}) {
  const given = Array.isArray(args.changes) ? args.changes : [], b = s.brief, v = field => b?.fields?.[field]?.value ?? null, changes = [], usual = why => ({refused: why + " Правь обычным путём, по страницам."});
  if (!given.length || given.length > 5 || new Set(given.map(c => c?.field)).size !== given.length) return {refused: "changes — от одного до пяти разных полей: [{field, value}]."};
  const words = await personWords(s);
  for (const {field, value} of given) {
    if (!REPLACED[field]) return {refused: "field — одно из: " + Object.keys(REPLACED).join(", ") + "."};
    const now = typeof value === "string" ? value.trim() : "";
    if (!now) return usual("Убрать значение совсем программа не может: место без него нужно переделать.");
    if (now !== v(field) && !heardAs(field, now, words)) return {refused: field + ": «" + now.slice(0, 80) + "» человек не говорил. Спроси точное значение."};
    // What it was is taken from the brief, never from the engine: `was` — what the site was made with, when the brief has moved on.
    const was = [...new Set([b?.fields?.[field]?.was, v(field)].filter(x => typeof x === "string" && x.trim() && x.trim() !== now))];
    if (!was.length) return usual(field + ": прежнего значения в брифе нет.");
    const rules = was.map(x => ruleFor(field, x, now, {phone: v("contact.phone"), messenger: v("contact.messenger")}));
    if (rules.every(r => r.no)) return usual(field + ": " + rules[0].no + ".");
    changes.push({field, was, now, with: {phone: b.fields?.["contact.phone"]?.was ?? v("contact.phone"), messenger: b.fields?.["contact.messenger"]?.was ?? v("contact.messenger")}});
  }
  const proposed = answer => typeof answer === "string" ? {text: "Готово к замене, на сайте пока ничего не изменено. Человек увидит карточку со всеми местами и одну кнопку, после неё всё заменит программа. Заверши ответ одной фразой: что поменяется." + unsureLine(action.doubts)} : {refused: answer.text};
  note("Ищу на сайте все места: " + titles(changes));
  let plan;
  try { plan = await planned(s, target, changes); } catch (error) { if (error?.told) return {refused: error.message}; throw error; }
  if (!plan.records.length) return usual("Прежнего значения на сайте программа не нашла." + unsureLine(plan.doubts));
  const action = {changes, places: plan.places, doubts: plan.doubts, records: plan.records.map(({values, olds, ...r}) => r)};
  if (s.run.auto) {
    const made = await written(s, target, plan.records, {});
    if (!made.ask) { await remembered(s, changes, made); return {text: told(changes, plan, made)}; }
    // About the contacts the service always asks: one button for the whole of it, not for a half.
    return proposed(ask({tool: "site_replace", args: action, reason: made.ask}));
  }
  return proposed(ask({tool: "site_replace", args: action}));
}

/** Fields a sentence is never taken from: a name for a search engine and a heading are not sentences of a story. */
const STRUCK = /^(meta_title|meta_keywords|seo_h1|value|url)$/;
const REMOVED = " Чего не было в ваших сообщениях, можно убрать кнопкой ниже: она уберёт фразы со всего сайта.";
/** «Убрать это с сайта»: the action for the button, null — nothing of it can be taken out by the program. `remove` — sentences as they stand on the pages. */
async function removal(s, target, {remove = [], parts = []}) {
  const plan = await planned(s, target, [], remove, parts.map(p => p.id));
  return plan.records.length ? {...(remove.length ? {remove} : {}), ...(parts.length ? {parts} : {}), places: plan.places, doubts: plan.doubts, records: plan.records.map(({values, olds, ...r}) => r)} : null;
}
const waiting = (s, target, args, messageId) => ({id: randomBytes(32).toString("base64url"), tool: "site_replace", args, messageId, target: "site", site: target.origin});
/** The buttons of the end of a build, one after another: [{remove}, {parts}] — what is left of `then` of an action. */
const stepsOf = then => { const remove = (Array.isArray(then?.remove) ? then.remove : []).filter(t => typeof t === "string" && t.trim()).slice(0, 5), parts = partsOf(then?.parts); return [...(remove.length ? [{remove}] : []), ...(parts.length ? [{parts}] : [])]; };
const partsOf = parts => (Array.isArray(parts) ? parts : []).filter(p => /^[a-z][a-z0-9-]{1,29}$/.test(p?.id ?? "") && typeof p.question === "string").slice(0, 20).map(p => ({id: p.id, question: p.question.slice(0, 200)}));
/** The first step that has something to take out: {args — with the rest behind it, step}, null — none. */
async function nextStep(s, target, steps) {
  for (const [i, step] of steps.entries()) {
    const args = await removal(s, target, step);
    if (args) return {args: {...args, ...(steps.length > i + 1 ? {then: Object.assign({}, ...steps.slice(i + 1))} : {})}, step};
  }
  return null;
}
/**
 * The end of a build: sentences the person has not said, then sections of common knowledge (common.mjs), get a button of their own. One button at a time: when the old sections wait for theirs, these
 * come right after it (afterSections). A site that does not answer costs the button, never the answer.
 */
export async function claimsAsked(s, {cut = true} = {}) {
  if (!s.building || !s.run.targets.site) return;
  // «Подтверждать за меня» on a site being made (s.confirmAll): what stands here is done at once. Phrases nobody has said go; sections of common knowledge are allowed by the owner, so they are only named (commonLine).
  // A guess about the place stands beside his own words («3 часа по течению, 1 900 ₽»): it is told, never cut out with them.
  let remove = (s.claims ?? []).filter(c => !c.place).slice(0, 5).map(c => c.text);
  // Where nobody is asked, a sentence is taken out only when the site can be looked at afterwards (confirm-all.mjs, looked) and only where nothing hangs on it: all the others are named.
  if (s.confirmAll && remove.length) {
    if (!cut) remove = [];
    else try { const {doubts} = await planned(s, s.run.targets.site, [], remove); remove = remove.filter(t => !doubts.some(d => d.what.startsWith("«" + t.slice(0, 80) + "»"))); }
    catch (error) { if (error instanceof Stop) throw error; s.run.log.warn("claims.plan", {run: s.run.id, error}); return; }
  }
  const steps = stepsOf({remove, parts: s.confirmAll ? [] : s.common});
  if (!steps.length || (s.pending && s.pending.tool !== "site_sections_off")) return;
  try {
    const first = await nextStep(s, s.run.targets.site, steps);
    if (!first) return;
    const waits = !!s.pending, at = steps.indexOf(first.step), going = steps.slice(at);
    if (waits) s.pending.args.then = Object.assign({}, ...going); else s.pending = waiting(s, s.run.targets.site, first.args, s.messageId);
    if (going.some(x => x.remove)) s.claimsButton = waits ? "after" : "now";
    if (going.some(x => x.parts)) s.commonButton = waits || first.step.remove ? "after" : "now";
  } catch (error) { if (error instanceof Stop) throw error; s.run.log.warn("claims.button", {run: s.run.id, error}); }
}
const PARTED = " Разделы из общих сведений можно убрать кнопкой ниже.";
/** An action of these is over: the button that waited behind it. Fields to add to agentFinish. */
export async function afterSections(s, target, p, finish) {
  const steps = stepsOf(p.args?.then);
  if (!steps.length || finish.canceled) return finish;
  try { const next = await nextStep(s, target, steps); return next ? {...finish, text: finish.text + (next.step.remove ? REMOVED : PARTED), pending: waiting(s, target, next.args, p.messageId ?? s.messageId)} : finish; }
  catch (error) { if (error instanceof Stop) throw error; return finish; }
}

const CHANGED = "запись изменили после того, как вы увидели список";
/** The records one by one. Stops at the first question of the service, when nothing is written yet. */
async function written(s, target, records, {confirm}) {
  const done = [], left = [];
  for (const [i, r] of records.entries()) {
    // Stopped by the person: what is done is told, the rest may be asked for again.
    if (s.run.stopReason === "cancel") return {done, left: [...left, ...records.slice(i).map(x => ({of: keyOf(x), text: "«" + x.name + "» — работу остановили"}))], stopped: true};
    s.run.checkStop();
    if (r.missing) { left.push({of: r.of, text: r.missing}); continue; }
    const made = await act(s, target, {tool: r.tool, args: argsOf(r), expect: r.from, ...(confirm ? {confirm, part: r.part ?? i} : {})});
    if (made.state === "done") done.push(keyOf(r));
    else if (made.state === "ask" && !done.length && !left.length && !confirm) return {ask: made.reason || "Это видно на всех страницах сайта.", done, left};
    else left.push({of: keyOf(r), text: "«" + r.name + "» — " + (made.changed ? CHANGED : String(made.reason ?? "сайт не ответил").replace(/\.$/, "").slice(0, 200))});
  }
  return {done, left};
}

/** The brief takes the new value; what it was is forgotten only when nothing is left with it. */
async function remembered(s, changes, {done, left}) {
  if (!done.length) return;
  try { const {brief} = await s.run.bridge("agentBrief", {set: changes.map(c => ({field: c.field, value: c.now, from: "said"})), placed: left.length ? [] : changes.map(c => c.field), replaced: changes.map(c => ({field: c.field, was: c.was[0], now: c.now}))}); if (plain(brief)) s.brief = {...s.brief, ...brief}; }
  catch (error) { if (error instanceof Stop) throw error; s.run.log.warn("brief.replaced", {run: s.run.id, error}); }
}
const told = (changes, {places: all, doubts, what = "Убрано с сайта то, чего вы не говорили"}, {done, left}, places = all.filter(p => done.includes(p.of))) => (done.length ? (changes.length ? "Заменено на сайте: " + changes.map(c => REPLACED[c.field] + " — " + c.now).join("; ") : what) + "." + (places.length ? " Где: " + said(places) + "." : "") : "На сайте ничего не изменено.")
  + (left.length ? (changes.length ? " Не заменено: " : " Не убрано: ") + left.map(l => l.text).join("; ") + "." : "") + unsureLine(doubts) + (done.length && changes.length ? " Всё вместе можно вернуть одной кнопкой." : "");

/**
 * The button was pressed. The site is read anew and the same rules give the same texts; a record that is not as it was shown is passed over. What is written already, by a
 * hand-over that broke, is known by its fingerprint: the action may be repeated. Returns the fields of agentFinish.
 */
export async function replaceConfirmed(s, target, p) {
  const changes = (Array.isArray(p.args?.changes) ? p.args.changes : []).filter(c => REPLACED[c?.field] && Array.isArray(c.was) && typeof c.now === "string"), shown = Array.isArray(p.args?.records) ? p.args.records.slice(0, PAGES + 50) : [];
  const remove = changes.length ? [] : (Array.isArray(p.args?.remove) ? p.args.remove : []).filter(t => typeof t === "string" && t.trim()).slice(0, 5), parts = changes.length ? [] : partsOf(p.args?.parts), ids = parts.map(x => x.id);
  if (!(changes.length || remove.length || parts.length) || !shown.length) return {finish: {text: "Действие не выполнено: список мест не сохранился. Попросите ещё раз.", failed: true}};
  s.run.event(parts.length ? "Убираю разделы с сайта" : remove.length ? "Убираю фразы с сайта" : "Меняю на сайте: " + titles(changes), "tool");
  let now;
  try { now = await planned(s, target, changes, remove, ids); }
  catch (error) { if (error instanceof Stop) throw error; return {finish: {text: "Ничего не изменено: сайт сейчас не отвечает. Повторите чуть позже.", failed: true}}; }
  const found = new Map(now.records.map(r => [keyOf(r), r])), before = [], records = [];
  for (const [part, r] of shown.entries()) {
    const same = found.get(keyOf(r)), fields = Object.keys(r.from ?? {});
    if (same && Object.keys(same.from).length === fields.length && fields.every(f => same.from[f] === r.from[f])) { records.push({...same, name: r.name, part}); continue; }
    const written = await already(s, target, r);
    if (written) before.push(keyOf(r)); else records.push({of: keyOf(r), missing: "«" + r.name + "» — " + CHANGED});
  }
  const made = await written(s, target, records, {confirm: p.id});
  made.done.push(...before);
  // The site itself is asked what is left there, not the list.
  const after = made.done.length && !made.stopped ? await planned(s, target, changes, remove, ids).catch(error => { if (error instanceof Stop) throw error; return null; }) : null;
  const extra = (after?.records ?? []).filter(r => !shown.some(x => keyOf(x) === keyOf(r))).map(r => "«" + r.name + "»");
  if (extra.length) made.left.push({of: null, text: extra.join(", ") + " — место появилось после того, как вы увидели список"});
  if (changes.length) await remembered(s, changes, made);
  const places = Array.isArray(p.args.places) ? p.args.places : [];
  // The way back of this very change, while the run is alive: true — the site is as it was before it.
  const undo = async () => { const mine = records.filter(r => !r.missing && made.done.includes(keyOf(r))), back = await written(s, target, mine.map(({tool, id, name, from, to, olds}) => ({tool, id, name, from: to, to: from, values: olds})), {}); return !before.length && back.done.length === mine.length; };
  return {...(remove.length && made.done.length ? {undo} : {}), finish: {text: told(changes, {places, doubts: after?.doubts ?? now.doubts, ...(parts.length ? {what: "Убраны разделы из общих сведений: " + parts.map(x => "«" + x.question + "»").join(", ")} : {})}, made), ...(made.stopped ? {canceled: true} : made.done.length ? {} : {failed: true})}};
}
async function already(s, target, r) {
  try { const now = await read(s, target, r.tool.replace(/_update$/, "_get"), {id: r.id}); return Object.entries(r.to ?? {}).length > 0 && Object.entries(r.to).every(([field, to]) => print(fieldOf(now, field)) === to); }
  catch (error) { if (error instanceof Stop) throw error; return false; }
}
export const replaceSchema = {type: "object", additionalProperties: false, required: ["changes"], properties: {changes: {type: "array", minItems: 1, maxItems: 5, items: {type: "object", additionalProperties: false, required: ["field", "value"], properties: {field: {enum: Object.keys(REPLACED)}, value: {type: "string", maxLength: 300}}}}}};
