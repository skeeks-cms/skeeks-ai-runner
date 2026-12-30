import {randomBytes} from "node:crypto";
import {mkdir, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";
import {Stop} from "./run.mjs";
import {ImageFailure} from "./images.mjs";
import {withPermit} from "./picture-permit.mjs";
import {act} from "./acts.mjs";
import {uploading} from "./site.mjs";
import {forSite} from "./pictures.mjs";
import {drawingRules} from "./drawing.mjs";
import {commonIdea, personWords, saidText} from "./brief.mjs";
import {pictureLimit} from "./passes.mjs";
import {brief as short} from "../folder/index.mjs";
import {human} from "./workspace/storage.mjs";
import {withArt} from "./art.mjs";
import {ASPECTS} from "../images/index.mjs";

/**
 * The pictures of a site made by its brief (README, «Картинки сайта»; the owner, 25.12.2026). The engine orders all of them at once — the place, the
 * subject, the proportions, where the text will stand — and goes on laying out. The rest is the program's: the manner and the palette of the look in
 * every request, what must never be in a picture, a few generations at a time, the size for the web, the address. In a page the engine writes `picture:hero`; the write waits
 * for that picture and puts the address, the size and the loading in its place.
 *
 * A generator that cannot work never stops a site: the service gives the look for a drawing by code instead (fallback).
 */
export const PICTURE_BYTES = {first: 240 * 1024, other: 180 * 1024};
const SIDES = {first: 1760, other: 1200};
const PLACE = /^[a-z][a-z0-9-]{1,29}$/, NAME = /picture:([a-z][a-z0-9-]{1,29})/g;
const EMPTY = {left: "the left half", right: "the right half", top: "the upper half", bottom: "the lower half"};
const SCALE = {detail: "Extreme close view: one telling detail fills the frame.", object: "Medium view: one whole object with air around it.", scene: "Wide view: the thing in its surroundings, depth and light."};
const plain = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();

/** Anybody at all, by whatever word: a photo with somebody in it passes for a photo of the person's own. */
const SOMEBODY = /(^| )(кто то|кто нибудь|кого то|двое|двоих|вдвоем|трое|троих|втроем|четверо|четверых|толп|компани(я|ю|ей) (друзей|людей)|друзья|друзей|пассажир|турист|путешественник|прохож|рыбак|рыбач|велосипедист|байдарочник|греб(ец|ц)|гребут|гребет|спортсмен|водител|инструктор|учител|учени(к|ц)|продав(ец|ц)|покупател|влюбленн|показыва(ет|ют) как|уч(ит|ат)(ся)?( |$)|улыба|обнима|силуэт\S* (людей|человек)|фигур(а|ы|ки) (людей|человек))/;
const HANDS = /(^| )(рук(а|и|у|ой|ах|ами)|ладон\S*|пальц\S*)( |$)/;
/** Who may not be drawn either: the person, his people, somebody with a face or a trade the visitor will look for here. */
const HOSTS = /(^| )(портрет|лиц(о|а|ом)( |$)|команд|сотрудник|персонал|хозя(ин|ев|йк)|владел|основател|брат(а|ья|ьев|ьями|ом)?( |$)|сестр(а|ы|ой)( |$)|семь(я|и|ей|ю)( |$)|мы( |$)|невест|жених|молодожен|бариста|повар|пекар(ь|я|и|ей)( |$)|мастер(а|ом|у)?( |$)|врач|тренер|инструктор|учител|продав(ец|ц))/;
const PEOPLE = /(^| )(человек|люд(и|ей|ям|ьми)|мужчин|женщин|девушк|девочк|мальчик|парень|парн|ребен|дет(и|ей|ьми)( |$)|портрет|лиц(о|а|ом)( |$)|команд|сотрудник|персонал|невест|жених|молодожен|гост(и|ей|ями|ям)( |$)|клиент|посетител|бариста|повар|пекар(ь|я|и|ей)( |$)|мастер(а|ом|у)?( |$)|врач|тренер)/;
const PAPERS = /(^| )(диплом|сертификат|грамот|лиценз|отзыв|наград|медал|рейтинг)/;
const ROOMS = /(^| )(фасад|интерьер|здани|помещени|зал(а|е|ы|ом)?( |$)|витрин|вывеск|офис|цех( |$|а|е)|кабинет|салон|(наш|ваш)\S* (кафе|кофейн|пекарн|магазин|мастерск|студи|дом|двор))/;
const stems = text => plain(text).split(" ").filter(w => w.length >= 4).map(w => w.slice(0, 5));

/**
 * Why such a picture would pass for the real thing, null — it would not. `b` — the brief, `scale` — of the picture. In a drawn manner (figures, by the service) small
 * people without faces are a part of the view; on the site of one person any of them would be taken for him.
 */
export function forbidden(subject, b, scale) {
  const text = plain(subject).replace(/(^| )без (единого |единой |всяких )?\S+/g, " ").trim(), words = text.split(" ");
  if (HANDS.test(text)) return "рук не создаём: покажи сам предмет";
  if (PEOPLE.test(text) || SOMEBODY.test(text) || HOSTS.test(text)) {
    if (b.look?.manner?.figures !== true || ["resume", "portfolio"].includes(b.kind)) return "людей не создаём: посетитель решит, что это настоящие люди";
    if (HOSTS.test(text) || /(^| )наш\S*( |$)/.test(text)) return "хозяев, команду и лица не создаём и рисунком: посетитель решит, что это они. Можно мелкие фигуры вдали, без лиц";
    if (scale !== "scene") return "люди — только мелкие фигуры вдали, без лиц: scale scene";
  }
  if (PAPERS.test(text)) return "дипломы, награды и отзывы не создаём: это было бы подделкой";
  if (["venue", "company", "shop", "event"].includes(b.kind) && ROOMS.test(text)) return "здание, зал и вывеску не создаём: их примут за настоящие";
  for (const [field, what] of [["content.works", "работа"], ["content.goods", "товар"]]) for (const item of b.fields?.[field]?.value ?? []) {
    const title = [...new Set(stems(typeof item === "string" ? item : item.title))];
    if (title.length && title.filter(t => words.some(w => w.startsWith(t))).length >= Math.min(2, title.length)) return "это " + what + " человека — «" + String(typeof item === "string" ? item : item.title).slice(0, 60) + "». Нет её фото — оставь типографику";
  }
  return null;
}

/** How the whole series is coloured, one of two: said first and in the same words to every picture. */
const COLOUR = {
  full: "Colour mode of the whole series, the same in every picture: FULL COLOUR. The subject, everything around it and the background are all in colour, of one saturation. Never a grey or monochrome picture, never a single coloured object on a grey one.",
  accent: "Colour mode of the whole series, the same in every picture: ONE ACCENT. Everything is in calm neutral greys, only the main subject has one saturated colour, the same accent colour in every picture. Never full colour.",
};
const ACCENT = /черно ?бел|монохром|(^| )ч б( |$)|оттенк\S* серого|градаци\S* серого|(один|одним|одно|одного|единственн\S+) (\S+ )?(акцент|пятн)/;
/** The person's own word on his colours decides, otherwise it is full colour. The words of the program's palette do not count. */
export const seriesColour = b => ACCENT.test(plain([b.fields?.["look.colors"]?.value].flat().filter(v => typeof v === "string").join(" "))) ? "accent" : "full";

/** An empty kayak left a wake behind it on the first screen of a site (26.12.2026). */
const REST = "Nothing moves by itself: a boat, a vehicle or a tool without anybody at it is at rest — moored, parked, lying — with no wake, splash or trail.", ROWED = " If it moves, small distant figures without faces are seen at work with it.";
const NO_TEXT = "No text, letters, numbers, logos or watermarks.";
/**
 * A short name on the very thing, as the person has given it («Щука» on the side of a boat): only in a build in passes, where other eyes read the letters afterwards. Why not, null — it may be.
 * The name is in the brief from his words, letter for letter and as a whole word.
 */
export function badNames(names, words) {
  if (!Array.isArray(names) || names.length > 3) return "lettering — до трёх имён";
  const all = words.join("\n");
  for (const name of names) {
    if (typeof name !== "string" || !/^[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 -]{0,15}$/.test(name)) return "lettering — короткое имя, до 16 знаков";
    if (!new RegExp("(?<![A-Za-zА-Яа-яЁё0-9])" + name + "(?![A-Za-zА-Яа-яЁё0-9])").test(all)) return "«" + name + "»: в брифе со слов человека такого имени нет, на предмете его не пишем";
  }
  return null;
}
/** The request to the generator: the subject is the engine's, all the rest — of the look, one for the whole site. */
export function requestFor(item, b) {
  const colours = b.fields?.["look.colors"]?.value ?? b.look.palette?.say;
  // The colours are those of the site: «белая бумага, один насыщенный цвет» read as an order for the picture gave grey ones with a red spot beside full ones.
  return [COLOUR[b.colour] ?? COLOUR[seriesColour(b)], item.subject.trim(), REST + (b.look.manner.figures === true && !["resume", "portfolio"].includes(b.kind) ? ROWED : ""), SCALE[item.scale] ?? null, "Manner: " + (item.lettering?.length ? b.look.manner.prompt.replace(NO_TEXT, "").trim() : b.look.manner.prompt),
    item.lettering?.length ? "The only lettering in the picture, painted on the subject itself, each once, letter for letter, in the same alphabet: " + item.lettering.map(n => "«" + n + "»").join(", ") + ". No other text, numbers, logos or watermarks." : null, colours ? "Colours of the site around the picture, to be in harmony with, they do not change the colour mode: " + colours + "." : null,
    EMPTY[item.empty] ? "Composition: keep " + EMPTY[item.empty] + " calm and almost empty, one even tone — text will stand there; the subject is whole on the other side, away from the edges." : "Composition: the subject is whole and away from the edges."].filter(Boolean).join("\n");
}

export const picturesSchema = {type: "object", additionalProperties: false, required: ["items"], properties: {colour: {enum: ["full", "accent"], description: "Только когда вид выбираешь ты: вся серия полноцветная (full) или серая с одним цветом (accent)"}, items: {type: "array", minItems: 1, maxItems: 30, items: {type: "object", additionalProperties: false, required: ["place", "subject", "aspect", "alt"],
  properties: {place: {type: "string", maxLength: 30}, scene: {type: "string", maxLength: 20}, scale: {enum: Object.keys(SCALE)}, subject: {type: "string", maxLength: 600}, aspect: {enum: Object.keys(ASPECTS)}, empty: {enum: ["left", "right", "top", "bottom", "none"]}, alt: {type: "string", maxLength: 200}, lettering: {type: "array", maxItems: 3, items: {type: "string", maxLength: 16}, description: "Только при сборке в заходах: короткое имя из слов человека на самом предмете («Щука» на борту), буква в букву"}}}}}};

/** The generator cannot work for this site: the look for a drawing by code, in words for the engine. */
async function fallback(s, why) {
  s.picturesOff = why;
  const answer = await s.run.bridge("agentBrief", {pictures: 1, plain: true}).catch(error => { if (error instanceof Stop) throw error; return null; });
  if (answer?.brief) s.brief = {...s.brief, ...answer.brief};
  const b = s.brief;
  s.run.event("Картинки сейчас создать нельзя, делаю сайт без них", "thinking");
  return "Созданных картинок не будет: " + why.replace(/\.$/, "") + ". Сборка продолжается без них. " + (b.pictures === "drawn" && b.look?.drawing
    ? (b.look.hero ? "Вид изменён: первый экран — " + b.look.hero.say + "; движение — " + b.look.motion + ". " : "") + "Запиши pages.drawing (один предмет из слов человека). " + drawingRules(b.look)
    : "Первый экран — " + (b.look?.hero?.say ?? "на буквах и цвете") + ". Обойдись фото человека, буквами и цветом.");
}
/**
 * How many pictures the service lets this run make (agentStart.pictures: {left, why}, cms-ai-service «Картинки клиентов»): clients draw with the studio's connection. What
 * bounds it — the day, the person, his units — the service knows and says in `why`. Without the field there is no number. An order of several pictures begun before the end is finished.
 */
export const picturesSpent = s => Number.isInteger(s.picturesLeft) && (Number(s.usage?.images) | 0) >= s.picturesLeft;
export const noPicturesWhy = s => s.picturesWhy || "Больше картинок в этом поручении создать нельзя.";
export const picturesUnavailable = s => picturesSpent(s) ? noPicturesWhy(s).replace(/\.$/, "") : !s.options.images ? "создание картинок не настроено" : s.options.images.unavailable() ? "создание картинок временно недоступно" : null;

/** The tool. Returns {text} or {refused}. */
export async function sitePictures(s, items, {note, colour}) {
  const b = withArt(s.brief, s.passes?.plan), kept = s.pictures ??= new Map(), images = s.options.images;
  if (!b?.look?.manner || (!s.building && b.state === "talk")) return {refused: b?.pictures === "drawn" ? "Для этого сайта картинки не создаются: нарисуй предмет кодом, <svg class=\"drawing\">." : b?.look ? "Для этого сайта картинки не создаются." : "Сначала site_brief с build: true: манеру картинок выбирает программа."};
  if (!Array.isArray(items) || !items.length) return {refused: "items — список картинок: place, subject, aspect, empty, alt."};
  const off = picturesUnavailable(s);
  if (off) return {refused: await fallback(s, off)};
  const limit = pictureLimit(s), wrong = [], fresh = [], words = await personWords(s);
  for (const item of items) {
    const at = item?.place;
    if (typeof at !== "string" || !PLACE.test(at)) { wrong.push("place — латинские буквы, цифры и дефис: hero, about, menu"); continue; }
    if (kept.has(at) && kept.get(at).state !== "failed") { wrong.push(at + ": уже заказана"); continue; }
    if (typeof item.subject !== "string" || item.subject.trim().length < 8) { wrong.push(at + ": опиши предмет одной фразой"); continue; }
    if (!ASPECTS[item.aspect]) { wrong.push(at + ": aspect — одно из " + Object.keys(ASPECTS).join(", ")); continue; }
    if (typeof item.alt !== "string" || item.alt.trim().length < 3) { wrong.push(at + ": нужен alt — что на картинке"); continue; }
    const no = forbidden(item.subject, b, item.scale) ?? (forbidden(item.alt, {...b, fields: {}, kind: b.kind === "resume" || b.kind === "portfolio" ? b.kind : "other"}, item.scale) ? "в alt названо то, чего на картинке быть не может" : null);
    if (no) { wrong.push(at + ": " + no); continue; }
    // As with an idea of its own: the engine may know better, so it is sent back twice at most.
    const alien = commonIdea(item.subject, [], words);
    if (alien && (s.picturesTold = (s.picturesTold ?? 0) + 1) <= 2) { wrong.push(at + ": " + alien + ". Возьми предмет или место, о котором он говорил"); continue; }
    if (item.lettering?.length) { const bad = s.passes ? badNames(item.lettering, [saidText(s)]) : "надписей на картинках не делаем"; if (bad) { wrong.push(at + ": " + bad); continue; } }
    if (kept.size + fresh.length >= limit) { wrong.push(at + ": больше " + limit + " картинок за сборку не создаём"); continue; }
    fresh.push({...item, place: at, first: at === "hero" || (!kept.size && !fresh.length), state: "making"});
  }
  // The plan is of the scenes. Told once, and what is ordered again is made as it is: the number is no aim of its own.
  const scenes = s.building && !b.off?.includes("scenes") ? (b.scenes ?? []).filter(f => f.scene !== null) : [], planned = [...kept.values(), ...fresh].filter(p => p.state !== "failed"), least = Math.min(4, limit), scales = new Set(planned.map(p => p.scale));
  if (!s.planTold && fresh.length && ((scenes.length >= 3 && planned.length < least) || (planned.length >= 3 && scales.size === 1))) {
    s.planTold = true;
    const bare = scenes.filter(f => !planned.some(p => p.scene === f.id));
    return {refused: (wrong.length ? "Не приняты: " + wrong.join("; ") + ". " : "") + "Ничего ещё не создано, посмотри план. " + (scenes.length >= 3 && planned.length < least ? "Сцен " + scenes.length + ", а картинок " + planned.length + ". Без картинки: " + bare.map(f => f.id + " «" + f.fact.slice(0, 70) + "»").join("; ") + ". " : "")
      + (planned.length >= 3 && scales.size === 1 ? "Все одного плана: чередуй scale — detail, object, scene. " : "") + "Добавь те, что сделают факт видимым, и закажи всё одним вызовом. Словам хватает места и без них — повтори заказ как есть."};
  }
  // One for the whole series, whatever is ordered later: of the first order when the skills choose the look, else of the program.
  s.pictureColour ??= b.lookBy === "skills" && COLOUR[colour] ? colour : seriesColour(b);
  const abort = s.picturesAbort ??= new AbortController(), signal = AbortSignal.any([abort.signal, s.run.stepAbort?.signal].filter(Boolean));
  for (const one of fresh) {
    kept.set(one.place, one);
    // Its own line inside the run: the machine's one is for all the runs and is short.
    const turn = (s.pictureTurns ??= Array.from({length: images.config.parallel ?? 1}, () => Promise.resolve())), at = [...kept.keys()].indexOf(one.place) % turn.length;
    one.done = turn[at] = turn[at].then(() => make(s, one, requestFor(one, {...b, colour: s.pictureColour}), signal));
  }
  s.drawing = Promise.all([...kept.values()].map(p => p.done).filter(Boolean)).catch(() => {});
  if (fresh.length) note("Создаю картинки для сайта: " + fresh.map(p => p.place).join(", ") + " · " + String(b.look.manner.say).split(":")[0]);
  const told = wrong.length ? "Не приняты: " + wrong.join("; ") + ". " : "";
  if (!fresh.length) return {refused: told || "Нечего создавать."};
  if (s.run.auto) return {text: told + "Создаются: " + fresh.map(p => p.place).join(", ") + ". Не жди: верстай. В разметке — src=\"picture:" + fresh[0].place + "\" или url(picture:" + fresh[0].place + "); при записи на сайт программа дождётся картинки и поставит адрес, размеры и загрузку."};
  await s.drawing;
  // «Спрашивать разрешение»: every upload is a button of its own, the engine sends the files itself.
  const files = [];
  for (const p of kept.values()) if (p.state === "ready" && !p.file) { p.file = "images/" + p.place + ".webp"; const abs = join(s.workspace.draftDir, ...p.file.split("/")); await mkdir(dirname(abs), {recursive: true}); await writeFile(abs, p.content); files.push(p.file + " " + p.width + "×" + p.height); }
  const failed = fresh.filter(p => p.state === "failed");
  if (failed.length === fresh.length && fresh.some(p => p.first)) return {refused: await fallback(s, failed[0].why)};
  return {text: told + "Готовы файлы: " + files.join("; ") + ". Отправь их site_publish и возьми адреса из ответов." + (failed.length ? " Не вышли: " + failed.map(p => p.place).join(", ") + " — обойдись без них." : "")};
}

async function make(s, one, prompt, signal) {
  const {run} = s, ready = await generated(s, {label: "Картинка «" + one.place + "»", aspect: one.aspect, first: one.first}, prompt, signal, why => { one.state = "failed"; one.why = why; });
  if (ready) Object.assign(one, {state: "ready", ...ready});
}

/** One picture of a site, ready for the web: {content, width, height, bytes, focus, format}; null — there will be none, `failed` is told why. */
export async function generated(s, one, prompt, signal, failed = () => {}) {
  const {run} = s, images = s.options.images, started = Date.now();
  try {
    let made = null;
    for (let attempt = 0; !made; attempt++) {
      if (signal.aborted) throw signal.reason;
      // A spent limit is the same for all the rest: nothing is asked again.
      if (s.picturesOver) throw new ImageFailure(s.picturesOver, "limit");
      try { made = await withPermit(s, () => images.generate({pass: run.imagePass, prompt, references: [], aspect: one.aspect, tmpRoot: s.workspace.tmpDir, projectId: run.project.id, runId: run.id, signal, onLimits: s.imageLimits})); }
      catch (error) { if (!(error instanceof ImageFailure) || attempt || !["no-file", "error"].includes(error.reason)) throw error; }
    }
    try { await s.imageMade?.(); } catch (error) { run.log.warn("image.counted", {run: run.id, error}); }
    if (s.usage) s.usage.images = (Number(s.usage.images) | 0) + 1;
    const ready = await forSite(s, made.content, {side: SIDES[one.first ? "first" : "other"], bytes: PICTURE_BYTES[one.first ? "first" : "other"]});
    run.event(one.label + (one.label.startsWith("Картинка") ? " готова за " : " нарисован за ") + Math.round((Date.now() - started) / 1000) + " с · " + ready.width + "×" + ready.height + " · " + human(ready.content.length), "tool");
    return {content: ready.content, width: ready.width, height: ready.height, bytes: ready.content.length, focus: ready.focus, format: ready.format};
  } catch (error) {
    const why = error instanceof ImageFailure ? (["login", "unavailable"].includes(error.reason) ? "создание картинок временно недоступно" : error.message) : signal.aborted ? "работа остановлена" : "картинка не обработана";
    if (error instanceof ImageFailure && ["login", "unavailable", "refused", "limit"].includes(error.reason) && /лимит|недоступно|вход/.test(error.message)) s.picturesOver = error.message;
    if (!signal.aborted) { run.event(one.label + (one.label.startsWith("Картинка") ? " не создана: " : " не нарисован: ") + short(why, 200), "tool"); run.log.warn("picture.site", {run: run.id, place: one.label, reason: error.reason, error: error instanceof ImageFailure ? undefined : error}); }
    failed(why);
    return null;
  }
}

/** Whatever is still being made and is not on the site is not waited for: the engine has finished. */
export const picturesOver = s => s.picturesAbort?.abort(new Error("the engine has finished"));

// ---------- the addresses ----------

const attribute = (tag, name) => new RegExp("\\s" + name + "(?=[\\s=>/])", "i").test(tag);
/** The tag of a picture with everything a browser needs; what the engine has written itself stays. */
function placed(tag, p, positioned) {
  let out = tag.replace("picture:" + p.place, p.url);
  const more = [];
  if (!attribute(out, "alt")) more.push('alt="' + p.alt.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;") + '"');
  if (!attribute(out, "width") && !attribute(out, "height")) more.push('width="' + p.width + '" height="' + p.height + '"');
  out = out.replace(/\s(loading|fetchpriority)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  more.push(p.first ? 'fetchpriority="high"' : 'loading="lazy"');
  // A narrow window cuts the sides: the subject stays in it, unless the engine has thought of it.
  const at = p.focus && p.focus[1] - p.focus[0] <= 0.7 ? Math.round((p.focus[0] + p.focus[1]) / 2 * 100) : null;
  if (at !== null && !positioned && !attribute(out, "style")) more.push('style="object-position:' + at + '% 50%"');
  return out.replace(/\s*\/?>$/, " " + more.join(" ") + ">");
}

const each = (value, fn) => typeof value === "string" ? fn(value) : Array.isArray(value) ? value.map(v => each(v, fn)) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, each(v, fn)])) : value;

/** Values of a write with the addresses of the pictures: {values} or {refused}. Waits for those it names and sends them to the site. */
export async function withPictures(s, target, values) {
  const names = new Set();
  each(values, text => { for (const [, name] of text.matchAll(NAME)) names.add(name); return text; });
  if (!names.size) return {values};
  const kept = s.pictures ?? new Map(), unknown = [...names].filter(n => !kept.has(n));
  if (unknown.length) return {refused: "Таких картинок не заказано: " + unknown.join(", ") + (kept.size ? ". Есть: " + [...kept.keys()].join(", ") : ". Сначала site_pictures") + "."};
  if (!s.run.auto) return {refused: "Адрес picture:… работает только в режиме «Подтверждать за меня». Отправь файлы site_publish и поставь адреса из ответов."};
  const list = [...names].map(n => kept.get(n));
  if (list.some(p => p.state === "making")) s.run.event("Дожидаюсь картинок: " + list.filter(p => p.state === "making").map(p => p.place).join(", "), "thinking");
  await Promise.all(list.map(p => p.done));
  s.run.checkStop();
  const failed = list.filter(p => p.state === "failed");
  if (failed.length) {
    if (failed.some(p => p.first) || [...kept.values()].every(p => p.state === "failed")) return {refused: await fallback(s, failed[0].why)};
    return {refused: "Не вышли картинки: " + failed.map(p => p.place).join(", ") + ". Убери их места из вёрстки (без пустых рамок) и запиши страницу снова. Остальные на месте."};
  }
  for (const p of list) {
    if (p.url) continue;
    const sent = await act(s, target, uploading("site-" + p.place + "-" + randomBytes(3).toString("hex") + "." + (p.format ?? "webp"), p.content)), url = sent.data?.src ?? sent.data?.url;
    if (sent.state !== "done" || typeof url !== "string") return {refused: "Картинку " + p.place + " не удалось отправить на сайт: " + (sent.reason ?? "сайт не вернул адрес") + ". Повтори запись страницы или убери её место."};
    p.url = url;
    p.content = null;
  }
  return {values: each(values, text => {
    if (!text.includes("picture:")) return text;
    const positioned = /object-position/i.test(text);
    let out = text.replace(/<img\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi, tag => { const name = /\ssrc\s*=\s*["']?picture:([a-z][a-z0-9-]{1,29})/i.exec(tag)?.[1]; return name ? placed(tag, kept.get(name), positioned) : tag; });
    return out.replace(NAME, (m, name) => kept.get(name).url);
  })};
}

/** What is on the site already, for a run that goes on after a restart. */
export const picturesState = s => { const list = [...(s.pictures?.values() ?? [])].filter(p => p.url).map(({place, url, width, height, focus, alt, first, bytes, format, lettering}) => ({place, url, width, height, focus, alt, first, bytes, format, lettering})); return list.length ? list : undefined; };
export function resumePictures(s, list) {
  if (!Array.isArray(list)) return;
  s.pictures = new Map(list.filter(p => p && PLACE.test(p.place) && typeof p.url === "string" && typeof p.alt === "string").slice(0, 30).map(p => [p.place, {...p, state: "ready"}]));
}

/** Told by the program, whatever the engine has forgotten: these are not the real things, and any may be replaced. */
export function picturesLine(s, answer) {
  const used = [...(s.pictures?.values() ?? [])].filter(p => p.url);
  if (!used.length || !s.building) return null;
  const alone = used.length === 1;
  return (alone ? "Картинка на сайте создана: " : "Картинки на сайте созданы: ") + used.slice(0, 8).map(p => "«" + p.alt.replace(/\s+/g, " ").trim().slice(0, 60) + "»").join(", ") + (alone ? ". Это не фото вашего дела, её" : ". Это не фото вашего дела, любую") + " можно заменить своей.";
}
