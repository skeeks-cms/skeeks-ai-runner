import {Stop} from "./run.mjs";
import {extractFile} from "./attachment.mjs";
import {attachmentFile} from "./agent.mjs";
import {picturesUnavailable} from "./site-pictures.mjs";
import {drawingRules} from "./drawing.mjs";
import {untold} from "./scene-rules.mjs";
import {beginPasses, mustWait} from "./passes.mjs";

/**
 * The brief of the project's site (README, «Бриф сайта»; cms-ai-service, SiteBrief). The service keeps it, knows the rules of every kind of
 * site and chooses the look; here is the tool of the engine and what only the executor can do: tell whether the person has really said it —
 * by the words of the chat, his files and the contacts of his site.
 *
 * By sense, not by letters: «с 7 до 21» and «7:00–21:00», a phone with 8 and with +7, figures in words after a voice. A refusal in vain is worse
 * than one more question, so the engine may give `quote`, the very words of the person, and a fact read from a picture is taken when that
 * very picture is named (`file`): photos of bread in the chat are no reason to believe everything. Both leave a note on the card.
 */
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
export const flat = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9@]+/g, " ").trim();

const WORDS = [
  [/^(ноль|нуля|нуль|нулей)$/, 0], [/^(один|одна|одного|одной|час|перв\S+)$/, 1], [/^(два|две|двух|двум|втор(ой|ого|ое|ая))$/, 2], [/^(три|трех|трем|трет\S+)$/, 3], [/^(четыре|четырех|четырем|четверт(ый|ого|ое))$/, 4],
  [/^(пять|пяти|пят(ый|ого|ое))$/, 5], [/^(шесть|шести|шест(ой|ого|ое))$/, 6], [/^(семь|семи|седьм\S+)$/, 7], [/^(восемь|восьми|восьм\S+)$/, 8], [/^(девять|девяти|девят(ый|ого|ое))$/, 9],
  [/^десят(ь|и|ый|ого|ое)$/, 10], [/^одиннадцат/, 11], [/^двенадцат/, 12], [/^тринадцат/, 13], [/^четырнадцат/, 14], [/^пятнадцат/, 15], [/^шестнадцат/, 16], [/^семнадцат/, 17], [/^восемнадцат/, 18], [/^девятнадцат/, 19],
  [/^двадцат/, 20], [/^тридцат/, 30], [/^сорок(а|ов\S+)?$/, 40], [/^пят(ь|и)десят/, 50], [/^шест(ь|и)десят/, 60], [/^сем(ь|и)десят/, 70], [/^вос(е|ь)м(ь|и)десят/, 80], [/^девяност/, 90],
  [/^(сто|ста)$/, 100], [/^двести|^двухсот/, 200], [/^триста|^трехсот/, 300], [/^четыреста|^четырехсот/, 400], [/^пят(ь|и)сот/, 500], [/^шест(ь|и)сот/, 600], [/^сем(ь|и)сот/, 700], [/^вос(е|ь)м(ь|и)сот/, 800], [/^девят(ь|и)сот/, 900],
];

/** Everything that is a number in the words: {all — Set of them, digits — one after another, as a phone is read}. */
export function numbersIn(text) {
  const tokens = String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+(?:[.,]\d+)?|[а-я]+/g) ?? [];
  const all = new Set(), raw = [];
  let sum = null, size = 0;
  const close = () => { if (sum !== null) { all.add(String(sum)); raw.push(String(sum)); } sum = null; size = 0; };
  for (const token of tokens) {
    if (/^\d/.test(token)) {
      close();
      raw.push(token.replace(/\D/g, ""));
      for (const part of [token.replace(",", "."), ...token.split(/[.,]/)]) all.add(String(Number(part)));
      sum = null; size = 0;
      all.last = Number(token.replace(",", "."));
      continue;
    }
    if (/^тыс/.test(token)) {
      const n = sum ?? all.last ?? 1;
      if (sum === null && all.last !== undefined) raw.pop();
      all.add(String(Math.round(n * 1000)));
      sum = Math.round(n * 1000); size = 1000; all.last = undefined;
      continue;
    }
    all.last = undefined;
    if (/^полтор/.test(token)) { close(); sum = 1.5; size = 1; continue; }
    const n = WORDS.find(([pattern]) => pattern.test(token))?.[1];
    if (n === undefined) { close(); continue; }
    const rank = n >= 100 ? 100 : n >= 20 ? 10 : 1;
    if (sum !== null && n > 0 && rank < size) { sum += n; size = n >= 10 && n < 20 ? 1 : rank; }
    else { close(); sum = n; size = n >= 10 && n < 20 ? 1 : rank; }
  }
  close();
  delete all.last;
  return {all, digits: raw.join("")};
}

/** Latin letters of a name said aloud and written down in Russian: «марина» — marina. */
const LATIN = {а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"};
const latin = text => text.toLowerCase().replace(/ё/g, "е").replace(/[а-я]/g, c => LATIN[c] ?? c);
const stems = text => flat(text).split(" ").filter(w => w.length >= 4 && !/^\d/.test(w)).map(w => w.slice(0, 5));
const hours = text => [...String(text).matchAll(/(\d{1,2})(?:[:.](\d{2}))?/g)].map(m => [Number(m[1]), m[2] ?? "00"]).filter(([h]) => h <= 24);
const MONTHS = ["янв", "февр", "март", "апрел", "ма[йя]", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];

/** Has the person said it? true, false, or null — a field nobody can check, words of the engine about his words. */
export function heardAs(field, value, heard) {
  const text = Array.isArray(heard) ? heard.join("\n") : heard, said = flat(text), {all, digits} = numbersIn(text);
  const figures = v => [...String(v).replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").matchAll(/\d+/g)].map(m => String(Number(m[0])));
  // Five letters are the whole of a short word with its ending: «ваза» is «вазы» too, «шапка» — «шапки».
  const short = v => flat(v).split(" ").filter(w => /^[а-я]{3,4}[аеиоуыэюяьй]$/.test(w)).some(w => new RegExp("(^| )" + w.slice(0, -1) + "[а-я]{0,2}( |$)").test(said));
  const some = v => { const list = stems(v); return !list.length || list.some(w => said.includes(w)) || short(v); };
  const phone = v => { const n = v.replace(/\D/g, "").slice(-10); return n.length >= 5 && digits.includes(n); };
  const time = v => hours(v).every(([h, m]) => (all.has(String(h)) || h > 12 && all.has(String(h - 12)) || h % 24 === 0 && /полноч|полуноч/.test(said) || h === 12 && /полд/.test(said)) && (m === "00" || all.has(String(Number(m))) || m === "30" && /полов|пол /.test(said)));
  switch (field) {
    case "contact.phone": return phone(value);
    case "contact.email": {
      const voiced = text.toLowerCase().replace(/\s*собака\s*/g, "@").replace(/\s*точка\s*/g, ".").replace(/\s*(дефис|тире)\s*/g, "-");
      return text.toLowerCase().includes(value.toLowerCase()) || latin(voiced).replace(/\s+/g, "").includes(value.toLowerCase());
    }
    case "contact.messenger": {
      const name = value.trim().replace(/^.*[/@\s]/, "").toLowerCase();
      return /^\+?[\d()\s-]{7,}$/.test(value) || /\d{7}/.test(name) ? phone(value) : name.length >= 3 && (text.toLowerCase().replace(/\s+/g, "").includes(name) || latin(text).replace(/[^a-z0-9]+/g, "").includes(name.replace(/[^a-z0-9]+/g, "")));
    }
    case "contact.address": return figures(value).every(n => all.has(n)) && some(value);
    case "contact.hours": return hours(value).length ? time(value) : /круглосут|сутки/.test(flat(value)) ? /круглосут|сутки|24/.test(said) : some(value);
    case "content.date": {
      const month = MONTHS.findIndex(m => new RegExp("(^| )" + m).test(flat(value))), days = figures(value).filter(n => Number(n) <= 31);
      return days.every(n => all.has(n)) && (month < 0 || new RegExp("(^| )" + MONTHS[month]).test(said) || all.has(String(month + 1)));
    }
    case "content.reviews": return (Array.isArray(value) ? value : []).every(r => { const list = stems(typeof r === "string" ? r : r.text ?? r.title); return !list.length || list.filter(w => said.includes(w)).length >= list.length * 0.7; });
    case "content.facts": return (Array.isArray(value) ? value : []).every(r => { const list = stems(typeof r === "string" ? r : r.title); return !list.length || list.filter(w => said.includes(w)).length >= list.length * 0.5; });
    case "content.goods": case "content.services": case "content.experience": case "content.education": case "content.works": case "content.program":
      return (Array.isArray(value) ? value : []).every(r => typeof r === "string" ? some(r) : figures([r.price, r.year].filter(Boolean).join(" ")).every(n => all.has(n)) && (!r.time || time(r.time)) && ((r.title ? some(r.title) : false) || (r.place ? some(r.place) : false)));
  }
  return null;
}

const PERSONAL = ["contact.phone", "contact.email", "contact.messenger", "contact.address"];
/**
 * What a file tells of the person and he has not: the date of birth and numbers of documents. [{what, find: RegExp}] — looked for in the
 * brief and on the pages. His own words in the chat let it out.
 */
export function privateOf(files, words) {
  const out = [], said = numbersIn(words.join("\n"));
  for (const text of files) {
    for (const m of text.matchAll(/рожд[а-яё]*[^\d\n]{0,25}(\d{1,2})[.\s/-]+(\d{1,2}|[а-яё]{3,})[.\s/-]+(\d{4})/gi)) {
      const month = /^\d/.test(m[2]) ? Number(m[2]) : MONTHS.findIndex(x => new RegExp("^" + x, "i").test(m[2])) + 1, day = Number(m[1]);
      if (!month || month > 12 || (said.all.has(m[3]) && said.all.has(String(day)))) continue;
      out.push({what: "дата рождения", find: new RegExp("(?<!\\d)0?" + day + "[.\\s/-]+(?:0?" + month + "(?!\\d)|" + MONTHS[month - 1] + "[а-яё]*)[.\\s/-]+" + m[3], "i")});
    }
    for (const m of text.matchAll(/(паспорт|снилс|инн|полис|водительск)[^\d\n]{0,40}(\d[\d\s№-]{7,22}\d)/gi)) {
      const digits = m[2].replace(/\D/g, "");
      if (digits.length >= 9 && !said.digits.includes(digits)) out.push({what: "номер документа", find: new RegExp("(?<!\\d)" + [...digits].join("[\\s№-]*") + "(?!\\d)")});
    }
  }
  return out;
}

const ABOUT = {"contact.phone": "такого телефона", "contact.email": "такой почты", "contact.messenger": "такого имени в мессенджере", "contact.address": "такого адреса", "contact.hours": "таких часов", "content.date": "такой даты", "content.reviews": "такого отзыва",
  "content.goods": "таких товаров или цен", "content.services": "таких услуг или цен", "content.experience": "таких мест или лет работы", "content.education": "такого образования", "content.works": "таких работ или лет", "content.program": "такой программы", "content.facts": "такого факта"};

/** Everything the person has said here and what is written in his files; `pictures` — names and numbers of the files only the engine can read. */
async function sources(s) {
  const words = [...(s.history ?? []).filter(m => m.role === "user").map(m => m.text), s.asked ?? "", s.knowledge?.projectRules ?? "", ...(s.heard ?? [])];
  if (!s.fileWords) {
    const texts = [], site = [];
    const pictures = new Map();
    for (const file of (s.files ?? []).slice(0, 12)) {
      try {
        const parsed = await extractFile(await attachmentFile(s, file.id), s.options.python);
        if (parsed.image) for (const key of [file.id, file.name, file.path]) key && pictures.set(String(key), String(file.name)); else texts.push(JSON.stringify(parsed));
      } catch (error) { if (error instanceof Stop) throw error; for (const key of [file.id, file.name, file.path]) key && pictures.set(String(key), String(file.name)); }
    }
    for (const tool of ["cms_site_phone_list", "cms_site_email_list", "cms_site_address_list"]) {
      if (!s.run.targets.site) break;
      try { for (const item of (await s.run.call(s.run.targets.site, "/tools/" + tool, {limit: 50})).data?.items ?? []) site.push([item.value, item.name, item.work_time].filter(v => typeof v === "string").join(" ")); }
      catch (error) { if (error instanceof Stop) throw error; }
    }
    s.fileWords = {texts, site, pictures};
  }
  return {words: words.map(String), heard: [...words, ...s.fileWords.texts, ...s.fileWords.site].map(String), files: s.fileWords.texts, pictures: s.fileWords.pictures};
}

/**
 * What a claim of the site may rest on (claims.mjs): his words, his files, the contacts of his site and of the brief, what was read from his picture. Not the lists of the brief:
 * half of an entry may be the engine's own words, and an invention would prove itself.
 */
export async function groundTexts(s) {
  const {heard} = await sources(s);
  return [...heard, ...Object.entries(s.brief?.fields ?? {}).filter(([field, f]) => f.from === "said" && (/^(contact\.|content\.date|about\.name)/.test(field) || /^прочитано с картинки/.test(f.check ?? ""))).map(([, f]) => typeof f.value === "string" ? f.value : JSON.stringify(f.value))];
}

/** Everything he has said, in the chat and into the brief: what a subject must come from. */
export async function personWords(s) {
  const {words} = await sources(s);
  return [...words, ...Object.values(s.brief?.fields ?? {}).filter(f => f.from === "said").map(f => JSON.stringify(f.value))];
}

const text = max => ({type: "string", maxLength: max});
const RULES = ["fonts", "motion", "hero", "heading", "own", "scenes"];
export const briefSchema = (kinds, fields) => ({type: "object", additionalProperties: false, properties: {
  kind: {enum: kinds}, words: text(100), needs: {type: "array", maxItems: 3, items: {enum: fields}}, skips: {type: "array", maxItems: 20, items: {enum: fields}},
  set: {type: "array", maxItems: 40, items: {type: "object", additionalProperties: false, required: ["field", "value", "from"], properties: {field: {enum: fields}, value: {}, from: {enum: ["said", "seen", "chosen"]}, quote: text(600), file: text(300)}}},
  clear: {type: "array", maxItems: 40, items: {enum: fields}}, ask: {type: "array", maxItems: 2, items: {enum: fields}}, decide: {type: "boolean"}, off: {type: "array", items: {enum: RULES}}, on: {type: "array", items: {enum: RULES}},
  again: {type: "boolean"}, build: {type: "boolean"}, here: {type: "boolean", description: "Только если человек сам ответил, что собирать на модели этого чата"}}});

/** May this run build the site by itself: the mode «Подтверждать за меня», or the person has pressed the button of the card. `button` — by the button only: the card tells what it takes. */
const allowed = s => !!s.brief.build || (s.run.auto && !s.brief.button);

// ---------- what the engine tends to miss ----------

/** «Без картинок» is a refusal; «фото нет» is not: then they are made. */
const NO_PICTURES = /без (всяких |лишних |ваших |никаких )?(рисунк|картин|иллюстрац|фото|изображ)|(рисунк|картин|иллюстрац|изображени|фотограф)\S* не (надо|нужн|хо)|не (надо|нужн\S*|хочу) (рисунк|картин|иллюстрац|фото|изображ)|(только|одним|просто) текст/i;
const LOOKS = [
  {fields: ["look.mood", "look.avoid"], find: /тепл|уют|душев|пафос|спокой|свеж|прохлад|бодр|тих[оаи]|ярк|смел|дерзк|громк|строг|сдержан|делов|солидн|лаконич|минимал|прост[оы]|воздуш|нежн|весел|игрив|легк|классич|старин|винтаж|современ|технич|модн|стильн|премиал|дорого(?![а-я])|роскош|скучн|шаблон/i},
  {fields: ["look.tone", "look.colors", "look.hue"], find: /светл|темн|цвет[аео]|бел(ый|ое|ая)|черн(ый|ое|ая)|зелен|син(ий|ее|яя)|голуб|красн|желт|оранж|фиолет|розов|бежев|серы?й|пастел/i},
  {fields: ["look.font"], find: /шрифт|букв|с засечк/i},
  {fields: ["photos", "look.drawing"], find: NO_PICTURES},
  {fields: ["look.drawing", "photos"], find: /прост\S* (график|рисун|картин)|схематичн/i},
];
/** What makes a wish of a sentence that has such a word: «хочется тепло» is about the site, «тёплый пол» is about the trade. */
const WISH = /хоч|хотел|пусть|чтобы|давай|нравит|люблю|желат|лучше|без |не надо|не нужн|в стиле|в духе|как у|дизайн|вид|сайт|страни|оформ|цвет|шрифт/i;

/** Sentences of the person about the look that the brief says nothing of. */
export function wishes(words, has, known = null) {
  const open = LOOKS.filter(l => !l.fields.some(has) && (!known || l.fields.some(f => known.includes(f)))), out = [];
  for (const sentence of words.join("\n").split(/[.!?;\n]+/)) {
    const text = sentence.replace(/ё/g, "е").trim();
    if (text.length > 3 && WISH.test(text) && open.some(l => l.find.test(text))) out.push(sentence.trim().slice(0, 200));
  }
  return [...new Set(out)].slice(0, 5);
}

/** «Свежо» about the site, not fresh bread: sentences of the person. */
export const freshWords = words => words.join("\n").split(/[.!?;\n]+/).map(s => s.trim()).filter(s => { const t = s.toLowerCase().replace(/ё/g, "е"); return /(^|[^а-я])свежо(?![а-я])/.test(t) || (WISH.test(t) && /свеж(?!\S*\s+(хлеб|выпеч|зерн|бул|ягод|рыб|овощ|фрукт|обжар|помол|цвет[ыо]))|прохлад|бодр/.test(t)); }).map(s => s.slice(0, 200)).slice(0, 3);

const PLAIN = /^(один|одна|свой|своя|первый|первая|главн|крупн|больш|маленьк|интерактив|блок|сайт|страниц|посетител|гост|клиент|работ|проект|услуг|событ|врем|годам?|года|день|дням?|часам?|этапам?|истори|который|которая|чтобы|можно|через|между|вместо|когда|самого|одной|одним|после|нужн|видно|сразу)/;
/** Why the idea is not one of its own, null — it is: it begins as every site of the kind has it, or nothing in it is from the words of the person. */
export function commonIdea(value, common, words) {
  const all = flat(value).split(" ").filter(w => w.length >= 4), head = " " + flat(value).split(" ").slice(0, 4).join(" ");
  const usual = common.find(c => head.includes(" " + c));
  if (usual) return "«" + String(value).slice(0, 80) + "» есть у каждого сайта такого вида";
  const said = flat(words.join("\n")).split(" ").filter(w => w.length >= 4 || (w.length === 3 && !/^(для|под|над|при|как|что|это|все|или|его|она|они|мне|мой|моя|наш|вас|вам|нас|там|тут|уже|еще|без|про|так|нет|тел|руб|где|кто|час|год|был|раз|два|три)$/.test(w))), own = all.filter(w => !PLAIN.test(w));
  return own.some(w => said.some(x => { const n = Math.min(x.length, w.length) <= 4 ? 3 : 4; return x.slice(0, n) === w.slice(0, n); })) ? null : "в «" + String(value).slice(0, 80) + "» нет ничего из слов человека";
}

/** The answer is for a person: names of the engine's own page files say nothing to him. */
export function withoutFiles(text) {
  const name = "`?(?:[\\w.-]+\\/)*[\\w-]+\\.(html?|css|js|mjs|json)`?";
  return text.replace(new RegExp("[ \\t]*\\((?:" + name + "(?:, | и )?)+\\)", "gi"), "")
    .replace(new RegExp("^[ \\t]*[-*•][ \\t]*" + name + "[.;,]?[ \\t]*\\n?", "gim"), "")
    .replace(new RegExp("(?<![\\w/:.@])" + name + "(?![\\w/])", "gi"), (m, kind) => /^html?$/i.test(kind) ? "страница" : /^css$/i.test(kind) ? "оформление" : "служебный файл");
}

/** The request for a picture is put together by the program (site-pictures.mjs): its English line would only be repeated by the engine. */
export const lookFor = look => look?.manner ? {...look, manner: look.manner.say} : look;

/** The tool. Returns {text} or {refused}. */
export async function siteBrief(s, args, {note}) {
  const given = args.set ?? [], set = [], refused = [];
  if (!Array.isArray(given)) return {refused: "set — список {field, value, from}."};
  if (given.some(one => plain(one) && one.from === "said" && one.value !== null)) {
    const {words, heard, files, pictures} = await sources(s), all = flat(heard.join("\n")), spoken = flat(words.join("\n")), hidden = [];
    // A site that tells of a person: what only his file says of him is not his word that everybody may read it.
    const personal = (s.brief.personalKinds ?? []).includes(args.kind ?? s.brief.kind);
    if (personal) hidden.push(...privateOf(files, words));
    for (const {quote, file, ...one} of given.filter(plain)) {
      const secret = hidden.find(h => h.find.test(JSON.stringify(one.value ?? "")));
      if (secret) { refused.push(one.field + ": " + secret.what + " есть только в файле. На открытый сайт это не идёт: убери."); continue; }
      if (one.from === "said" && one.value !== null && personal && PERSONAL.includes(one.field) && heardAs(one.field, one.value, words) === false && (heardAs(one.field, one.value, heard) !== false || file)) {
        const leave = flat(quote);
        if (leave.length >= 3 && spoken.includes(leave)) set.push({...one, note: "из файла, разрешено словами «" + String(quote).trim().slice(0, 120) + "»"});
        else refused.push(one.field + ": это есть только в файле, а сайт открыт всем. Спроси, можно ли это показать; разрешил — дай quote, его слова в чате. Не спрашивай, если для связи хватает другого.");
        continue;
      }
      if (one.from !== "said" || one.value === null || heardAs(one.field, one.value, heard) !== false) { set.push(one); continue; }
      const own = flat(quote);
      if (own.length >= 3 && all.includes(own)) set.push({...one, note: "понято со слов «" + String(quote).trim().slice(0, 120) + "»"});
      else if (file && pictures.has(String(file).trim())) set.push({...one, note: "прочитано с картинки «" + pictures.get(String(file).trim()).slice(0, 100) + "»"});
      else refused.push(one.field + ": " + (ABOUT[one.field] ?? "такого") + " в словах человека и его файлах нет. Он сказал это иначе — дай quote, его дословный отрывок; написано на картинке из вложения — file, её имя; не говорил — спроси.");
    }
  } else set.push(...given.filter(plain).map(({quote, file, ...one}) => one));
  // Where the pictures come from: the service says so, but what this very call says of them is not known to it before the look is chosen.
  const latest = field => { const one = set.findLast(x => x.field === field); return one ? one.value : args.clear?.includes(field) ? null : s.brief.fields?.[field]?.value ?? null; };
  const off = s.brief.pictures === undefined ? null : picturesUnavailable(s), graphics = latest("look.drawing");
  const drawn = s.brief.pictures === undefined ? false : graphics === "yes" ? true : off ? !["none", "own"].includes(latest("photos")) && graphics !== "none" : false;
  if (args.build) {
    const has = field => set.some(one => one.field === field && one.value) || s.brief.fields?.[field]?.value;
    const need = ["pages.heading", "pages.own", ...(drawn ? ["pages.drawing"] : [])].filter(field => !has(field));
    if (need.length) return {refused: "До сборки запиши (from: \"chosen\"): " + need.map(f => f === "pages.drawing" ? "pages.drawing — один предмет из слов человека, который нарисуешь кодом на первом экране" : f === "pages.own" ? "pages.own — один свой приём из самого предмета сайта" : "pages.heading — мысль заголовка, а не название").join("; ") + "."};
  }
  if (args.build) {
    const value = field => set.findLast(one => one.field === field)?.value ?? s.brief.fields?.[field]?.value, {words} = await sources(s);
    // Said once a run: the engine may know better, and a second word of the program would only cost a turn.
    // «Свежо» has its colours, «спокойно» alone has others: both words go into the mood (cms-ai-service, SiteLook).
    const fresh = !s.wishesTold && s.brief.moodsAll?.includes("fresh") && value("look.mood")?.length && !value("look.mood").includes("fresh") ? freshWords(words) : [];
    if (fresh.length) { s.wishesTold = true; return {refused: "Человек сказал: " + fresh.map(t => "«" + t + "»").join("; ") + ". Добавь в look.mood настроение fresh (from: \"said\") и вызови build снова. Это не о сайте — просто вызови build ещё раз."}; }
    const missed = s.wishesTold ? [] : wishes(words, field => value(field) !== undefined && value(field) !== null, s.brief.fieldsAll);
    if (missed.length) { s.wishesTold = true; return {refused: "Вид ещё не выбран, а человек говорил о нём: " + missed.map(t => "«" + t + "»").join("; ") + ". Запиши это (look.mood, look.avoid, look.tone, look.colors, look.font" + (s.brief.pictures === undefined ? "" : ", photos, look.drawing") + "; from: \"said\") и вызови build снова. Это не о сайте — просто вызови build ещё раз."}; }
    // What is only his — the reason to make this very site — is not lost between the chat and the brief. Once a run, as the wishes.
    const lost = s.brief.scenes === undefined || s.factsTold || s.brief.off?.includes("scenes") ? [] : untold(words, JSON.stringify([...Object.values(s.brief.fields ?? {}).map(f => f.value), ...set.map(one => one.value)]));
    if (lost.length) { s.factsTold = true; return {refused: "Человек это рассказал, а в брифе этого нет: " + lost.map(t => "«" + t + "»").join("; ") + ". Реши сам, что из этого факт о его деле: их запиши в content.facts (from: \"said\") его словами, сильные первыми. Приветствие, просьба, пожелание о виде — не факт, их не записывай. Потом вызови build снова: второй раз я это не верну."}; }
    const facts = Object.values(s.brief.fields ?? {}).filter(f => f.from === "said").map(f => JSON.stringify(f.value));
    const usual = set.findLast(one => one.field === "pages.own")?.from === "said" || s.brief.fields?.["pages.own"]?.from === "said" ? null : commonIdea(value("pages.own"), s.brief.common ?? [], [...words, ...facts]);
    if (usual && (s.ideaTold = (s.ideaTold ?? 0) + 1) <= 2) return {refused: "pages.own: " + usual + ". Придумай приём, который не подошёл бы соседу: возьми то, что сказал только этот человек."};
    const alien = drawn && set.findLast(one => one.field === "pages.drawing")?.from !== "said" && s.brief.fields?.["pages.drawing"]?.from !== "said" ? commonIdea(value("pages.drawing"), [], [...words, ...facts]) : null;
    if (alien && (s.subjectTold = (s.subjectTold ?? 0) + 1) <= 2) return {refused: "pages.drawing: " + alien + ". Нарисуй вещь, дело или место, которое он назвал сам."};
  }
  const {build, here, ...rest} = args, wait = build === true && allowed(s) && mustWait(s), weaker = build === true && allowed(s) && !s.brief.build && !here && !!s.brief.level?.offer, go = build === true && allowed(s) && !wait && !weaker;
  const answer = await s.run.bridge("agentBrief", {...rest, set, pictures: 1, ...(go ? {build: true, ...(s.brief.pictures === undefined ? {} : {plain: !!off})} : {})});
  if (!plain(answer.brief)) return {refused: "Бриф сейчас недоступен. Продолжай без него и скажи об этом."};
  s.brief = {...s.brief, ...answer.brief};
  const b = s.brief, told = [...refused, ...(answer.told ?? [])], more = told.length ? {notTaken: told} : {};
  note(go && b.ready ? "Бриф готов, начинаю сборку" : "Записываю в бриф сайта");
  if (go && b.ready) {
    s.building = true;
    if (s.brief.level && !s.brief.build) s.run.event("Сборка: " + s.brief.level.title, "step");
    const pass = beginPasses(s);
    return {text: JSON.stringify({...(pass ? {pass} : {}), next: b.lookBy === "skills" ? "Собирай сайт по этому брифу. Вид выбираешь ты по своим навыкам." : "Собирай сайт по этому брифу. look выбран программой и обязателен.", kind: b.kind, ...(b.words ? {words: b.words} : {}), ...(b.pictures ? {pictures: b.pictures} : {}), look: lookFor(b.look), ...(b.pictures === "drawn" ? {drawing: drawingRules(b.look)} : {}), fields: b.fields, ...(b.scenes?.length && !b.off?.includes("scenes") ? {scenes: b.scenes, scenesNote: "scene: main — главная сцена, самая крупная; side — сцены меньше; у соседних разное строение. Раздел сцены помечай data-scene=id; два факта из одной фразы можно вместе. scene: null — без своего раздела: скажи рядом с делом (дата обжарки — у зерна в меню). На сайте должны быть все."} : {}), blocks: b.blocks, tone: b.tone, action: b.action, ...(b.absent.length ? {absent: b.absent} : {}),
      ...(b.personal ? {personal: "Сайт открыт всем: телефон, почту, адрес и фото публикуй, только если человек дал их для сайта, и предупреди его."} : {}), ...more})};
  }
  // An employee sees before the work what it is made on: the card has a stronger model than this chat — his button, unless he insists.
  if (weaker && b.ready) return {text: JSON.stringify({ready: true, ...more, next: "Сборку не начинай. Скажи одной строкой: на карточке брифа для сборки выбрано «" + s.brief.level.offer + "», а этот чат работает на модели слабее («" + s.brief.level.title + "»), поэтому лучше нажать «Собрать сайт» под ответом. Человек ответит, что собирать здесь, — вызови build с here: true."})};
  if (wait && b.ready) return {text: JSON.stringify({ready: true, ...more, next: "Сейчас собирается другой сайт, второй начать нельзя. Бриф сохранён. Скажи человеку написать «собери сайт» примерно через полчаса и закончи ответ."})};
  const next = !b.ready ? "Спроси недостающее из missing, не больше двух вопросов." : build ? "Жди кнопку: заверши ответ, коротко скажи, что собрал бриф и что решил за человека. Карточка с кнопкой «Собрать сайт» появится под ответом." : b.state === "talk" ? "Бриф готов: запиши pages.heading, pages.own" + (drawn ? ", pages.drawing" : "") + " и вызови build: true." : "Бриф записан.";
  return {text: JSON.stringify({ready: b.ready, missing: b.missing, ...(b.absent.length ? {absent: b.absent} : {}), mayAsk: b.mayAsk, doNotAsk: b.doNotAsk, ...(b.pictures ? {pictures: b.pictures} : {}), ...(b.state !== "talk" && b.look ? {look: lookFor(b.look)} : {}), ...more, next})};
}

/** A site is not made past a brief that has been begun: whole pages and the look of the site wait for build. Small edits do not. */
export function tooEarly(s, tool, args) {
  if (!s.brief?.kind || s.brief.state !== "talk" || s.building) return null;
  const config = args?.config ?? {}, whole = args?.attributes?.view_file === "html-content" || (tool === "cms_theme_update" && ["header_custom_html", "footer_custom_html", "css_code", "font_css"].some(k => config[k]));
  return whole ? "Бриф сайта ещё не готов к сборке. Сначала site_brief: дополни его и вызови build: true." : null;
}

/** The brief as it is now: the person may have corrected a line of the card during the work. Never in the way of the check. */
export async function refreshBrief(s) {
  if (!s.brief?.look) return;
  if (s.brief.personal) { const {words, files} = await sources(s); s.privateFacts = privateOf(files, words); }
  try { const {brief} = await s.run.bridge("agentBrief", {}); if (plain(brief)) s.brief = {...s.brief, ...brief}; }
  catch (error) { if (error instanceof Stop) throw error; s.run.log.warn("brief.refresh", {run: s.run.id, error}); }
}

/** What the person has said himself, as one text: never taken for a factory value or an example (site-rules.mjs), whatever it looks like. */
export const saidText = s => Object.values(s.brief?.fields ?? {}).filter(f => f.from === "said").map(f => typeof f.value === "string" ? f.value : JSON.stringify(f.value)).join("\n");

const titled = (b, lists) => lists.flatMap(name => b.fields?.["content." + name]?.value ?? []).flatMap(i => plain(i) ? [i.title, i.place] : [i]).filter(t => typeof t === "string" && t);

/** What of the brief the check compares the site with (site-rules.mjs, judgeBrief); null — there is no site made by it yet. */
export function expected(s) {
  const b = s.brief;
  if (!b?.look || (b.state === "talk" && !s.building)) return null;
  const v = field => b.fields?.[field]?.value ?? null, on = rule => !b.off?.includes(rule);
  return {kind: b.kind, scenes: s.building && on("scenes") ? b.scenes ?? [] : [], thought: on("heading") ? v("pages.heading") : null, fonts: on("fonts") && !v("look.font") ? b.look.fonts : null, motion: on("motion") ? b.look.motion : null, hero: on("hero") ? b.look.hero : null, own: on("own") ? v("pages.own") : null,
    drawing: b.look.drawing ?? null, made: b.look.manner ? [...(s.pictures?.values() ?? [])].filter(p => p.url).map(p => ({url: p.url, width: p.width, height: p.height, focus: p.focus})) : null, bare: v("look.drawing") === "none", subject: v("pages.drawing"), figures: [...numbersIn(saidText(s)).all],
    name: on("heading") && !["resume", "portfolio", "event"].includes(b.kind) ? v("about.name") : null, phone: v("contact.phone"), email: v("contact.email"), messenger: v("contact.messenger"), act: b.act ?? null, action: b.action ?? null, address: v("contact.address"), hours: v("contact.hours"), date: v("content.date"), facts: JSON.stringify(Object.values(b.fields ?? {}).map(f => f.value)), names: [v("about.name"), v("contact.address"), v("contact.hours"), v("content.date"), ...titled(b, ["goods", "services", "works", "program", "experience", "education", "skills"])].filter(Boolean), goods: [...titled(b, ["goods"]), ...titled(b, ["services"])], secrets: s.privateFacts ?? [], building: !!s.building};
}
