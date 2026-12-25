/**
 * One value of the brief put in the place of another in the texts of the site (README, «Правка по всему сайту»): a phone, a mail, an address, hours, a messenger. By rules only,
 * no model: the same text and the same values always give the same result. Every writing of the old value is known, the new one keeps the writing of its place. What the
 * program cannot tell for sure stays as it was and is named (`doubts`).
 */
const NB = "(?:[\\s\\u00a0\\u2009\\u202f]|&nbsp;|&#160;|&thinsp;|&#8239;)", escape = text => text.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&"), digits = text => String(text ?? "").replace(/\D/g, "");
const CHATS = /wa\.me|whatsapp|viber|tg:|t\.me|telegram/i;
const flat = text => String(text).toLowerCase().replace(/ё/g, "е").replace(/&nbsp;|\s+/g, " ").trim();

// ---------- phones ----------
const own10 = text => { const d = digits(text); return d.length === 11 && /^[78]/.test(d) ? d.slice(1) : d.length === 10 ? d : null; };
const phoneOf = number => new RegExp("(?:(?<![\\d+])(?:(?:\\+|%2B)?7|8)|(?<!\\d(?:[\\s\\u00a0(-]|&nbsp;){0,2})(?<![\\d+]))" + [...number].map(d => "(?:" + NB + "|[().\\-–‑]|&#8209;)*" + d).join("") + "(?!\\d)", "gi");
/** The digits change, everything between them stays: «8 (495) 111-22-33», «tel:+74951112233». */
function masked(found, number) {
  let left = digits(found.replace(/&#\d+;|%2B/gi, "")).length - 10, at = 0;
  return found.replace(/&#\d+;|%2B|\d/gi, d => d.length > 1 || left-- > 0 ? d : number[at++]);
}
// ---------- hours ----------
const CLOCK = "(\\d{1,2})(?:([:.])(\\d{2}))?", DASH = "(?:-|–|—|&ndash;|&mdash;|&#8211;|&#8212;|до)";
const PAIR = () => new RegExp("(?<![\\d.:,])" + CLOCK + "(" + NB + "*" + DASH + NB + "*)" + CLOCK + "(?![\\d:]|\\.\\d)", "gi");
const minutes = (h, m) => Number(h) * 60 + Number(m ?? 0), sure = (m, text) => !!(m[3] || m[7]) || (/до/i.test(m[4]) && new RegExp("(^|[^а-яё])с" + NB + "*$", "i").test(text.slice(Math.max(0, m.index - 12), m.index)));
const pairs = text => [...String(text).matchAll(PAIR())].filter(m => Number(m[1]) <= 24 && Number(m[5]) <= 24).map(m => ({m, key: minutes(m[1], m[3]) + "-" + minutes(m[5], m[7]), from: minutes(m[1], m[3]), to: minutes(m[5], m[7])}));
const clock = (value, h, sep, mm) => { const hour = String(Math.floor(value / 60)), min = String(value % 60).padStart(2, "0"); return (/^0\d/.test(h) ? hour.padStart(2, "0") : hour) + (mm !== undefined ? sep + min : min === "00" ? "" : ":" + min); };
const days = text => flat(String(text).replace(PAIR(), " ")).replace(/(^|[^а-я])с(?![а-я])/g, " ").replace(/[^a-zа-я0-9]+/g, " ").trim();
// ---------- addresses ----------
const KINDS = [["улица", "ул"], ["переулок", "пер"], ["проспект", "пр-т", "просп", "пр"], ["шоссе", "ш"], ["площадь", "пл"], ["бульвар", "б-р", "бул"], ["набережная", "наб"], ["проезд", "пр-д"], ["дом", "д"]];
/** «Мельничная улица, 1» is also «улица Мельничная, 1». */
function turned(text) {
  const [street, ...rest] = text.split(/,\s*/), words = street.trim().split(/\s+/), kind = w => KINDS.some(k => k.includes(w.toLowerCase().replace(/\.$/, "")));
  if (words.length < 2) return null;
  const other = kind(words.at(-1)) ? [words.at(-1), ...words.slice(0, -1)] : kind(words[0]) ? [...words.slice(1), words[0]] : null;
  return other && [other.join(" "), ...rest].join(", ");
}
function addressOf(text) {
  const words = text.match(/[a-zа-яё0-9/]+(?:-[a-zа-яё0-9]+)*/gi) ?? [], parts = words.map(w => { const kind = KINDS.find(k => k.includes(w.toLowerCase())); return kind ? "(?:" + kind.map(escape).join("|") + ")\\.?" : escape(w).replace(/[её]/gi, "[её]"); });
  return new RegExp("(?<![a-zа-яё0-9])" + parts.map((p, i) => (i ? "(?:" + NB + "|,)*" + (/^\d/.test(words[i]) && !/^(дом|д)$/i.test(words[i - 1]) ? "(?:(?:дом|д\\.?)" + NB + "*)?" : "") : "") + p).join("") + "(?![a-zа-яё0-9/]|-\\d)", "gi");
}
/** «село Примерное, Мельничная улица, 1» and a new one in the same village: what differs, with the street before the number of the house. */
function changedPart(was, now) {
  const a = was.split(/,\s*/), b = now.split(/,\s*/);
  let i = 0;
  while (i < Math.min(a.length, b.length) - 1 && flat(a[i]) === flat(b[i])) i++;
  while (i > 0 && !(/[а-яёa-z]{4}/i.test(a.slice(i).join()) && /[а-яёa-z]{4}/i.test(b.slice(i).join()))) i--;
  return [a.slice(i).join(", "), b.slice(i).join(", ")];
}
// ---------- messengers ----------
const HOSTS = {telegram: "(?:t\\.me\\/|telegram\\.me\\/|tg:\\/\\/resolve\\?domain=|@)", vk: "(?:vk\\.(?:com|me)\\/)", max: "(?:max\\.ru\\/)"};
function handleOf(text) {
  const t = String(text).trim(), link = /(t\.me|telegram\.me|vk\.com|vk\.me|max\.ru)\/@?([\w.-]{3,})/i.exec(t);
  if (link) return {kind: /vk/i.test(link[1]) ? "vk" : /max/i.test(link[1]) ? "max" : "telegram", name: link[2]};
  const at = /^(?:(?:telegram|телеграмм?|телега|тг)\s*:?\s*)?@([\w.]{3,})$/i.exec(t);
  return at ? {kind: "telegram", name: at[1]} : null;
}

/**
 * The rule for one field: {find(text, place) → [text, count], doubt(text) → [snippets]}, or {no: why it goes the ordinary way}. `place`: text, link, mark (JSON of a search engine).
 * `phone`, `messenger` — the two values of the brief: one number may serve both, and then a phone is not taken for a chat.
 */
export function ruleFor(field, was, now, {phone = null, messenger = null} = {}) {
  was = String(was ?? "").trim(); now = String(now ?? "").trim();
  if (!was || !now || flat(was) === flat(now)) return {no: "значение не меняется"};
  const swap = (text, re, to) => { let n = 0; const out = text.replace(re, (...a) => { const next = to(...a); if (next !== a[0]) n++; return next; }); return [out, n]; };
  const near = (text, re) => [...text.matchAll(re)].map(m => text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/&nbsp;|\s+/g, " ").trim());
  const chatNumber = field === "contact.messenger" ? own10(was) : null;
  if (field === "contact.phone" || chatNumber) {
    const a = own10(was), b = own10(now);
    if (!a || !b) return {no: "номер не из одиннадцати цифр"};
    if (chatNumber && /viber|вайбер/i.test(was) !== /viber|вайбер/i.test(now)) return {no: "меняется сам мессенджер, а не номер"};
    const shared = own10(phone) !== null && own10(phone) === own10(messenger), re = phoneOf(a);
    // One number for calls and for a chat: a link of the messenger is not the phone's, a text is not the messenger's.
    const other = (text, place) => shared && (field === "contact.phone" ? CHATS.test(text) : !(place === "link" && CHATS.test(text)));
    return {find: (text, place) => other(text, place) ? [text, 0] : swap(text, re, m => masked(m, b)), doubt: (text, place) => other(text, place) && field === "contact.phone" ? near(text, re).map(t => "ссылка мессенджера с прежним номером: " + t) : other(text, place) ? [] : near(text, re)};
  }
  if (field === "contact.email") {
    if (![was, now].every(v => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v))) return {no: "это не одна почта"};
    const re = new RegExp("(?<![\\w.+-])" + escape(was).replace("@", "(@|%40|&#64;)") + "(?![\\w-]|\\.\\w)", "gi");
    return {find: text => swap(text, re, (m, at) => now.replace("@", at)), doubt: () => []};
  }
  if (field === "contact.messenger") {
    const a = handleOf(was), b = handleOf(now);
    if (!a || !b || a.kind !== b.kind) return {no: "меняется сам мессенджер, а не имя в нём"};
    const re = new RegExp("(?<![\\w.])(" + HOSTS[a.kind] + ")" + escape(a.name) + "(?![\\w-]|\\.\\w)", "gi");
    return {find: text => swap(text, re, (m, host) => host + b.name), doubt: () => []};
  }
  if (field === "contact.address") {
    const [a, b] = changedPart(was, now), whole = addressOf(was), parts = [a, turned(a)].filter(Boolean).map(addressOf), street = (a.match(/[а-яёa-z]{5,}/gi) ?? []).find(w => !KINDS.some(k => k.includes(w.toLowerCase()))), stem = street ? new RegExp("(?<![а-яёa-z])" + escape(street.slice(0, Math.max(4, street.length - 2))) + "[а-яё]*", "gi") : null;
    if (!/[а-яёa-z]{4}/i.test(a)) return {no: "в адресе нет улицы"};
    return {find: (text, place) => { let [out, n] = swap(text, whole, () => now); for (const part of parts) { const [next, k] = swap(out, part, () => b); out = next; n += k; } return [out, n]; },
      doubt: (text, place) => { let t = text; if (place === "link") try { t = decodeURIComponent(text.replace(/\+/g, " ")); } catch {} return stem ? near(t, stem).filter(x => ![b, turned(b)].some(v => v && addressOf(v).test(x))).map(x => (place === "link" ? "ссылка на карту: " : "") + x) : []; }};
  }
  if (field === "contact.hours") {
    const a = pairs(was), b = pairs(now), map = new Map();
    let one = a.length > 0 && a.length === b.length && days(was) === days(now);
    for (const [i, p] of a.entries()) { if (one && map.has(p.key) && map.get(p.key).key !== b[i].key) one = false; if (one) map.set(p.key, b[i]); }
    const phrase = new RegExp("(?<![а-яёa-z0-9])" + flat(was).split(" ").map(w => escape(w).replace(/е/g, "[её]").replace(/[–—]|\\-/g, DASH)).join(NB + "+") + "(?![а-яёa-z0-9])", "gi"), first = [...new Set(a.map(p => p.from))].filter(t => !b.some(p => p.from === t)), last = [...new Set(a.map(p => p.to))].filter(t => !b.some(p => p.to === t));
    const alone = [...first, ...last].map(t => "0?" + Math.floor(t / 60) + "[:.]" + String(t % 60).padStart(2, "0")), single = alone.length ? new RegExp("(?<![\\d:.])(?:" + alone.join("|") + ")(?![\\d:])", "g") : null;
    return {find: (text, place) => {
      if (!one) return swap(text, phrase, () => now);
      let [out, n] = swap(text, PAIR(), (m, h1, s1, m1, mid, h2, s2, m2, at) => {
        const next = map.get(minutes(h1, m1) + "-" + minutes(h2, m2));
        return next && sure(Object.assign([m, h1, s1, m1, mid, h2, s2, m2], {index: at}), text) ? clock(next.from, h1, s1, m1) + mid + clock(next.to, h2, s2, m2) : m;
      });
      if (place === "mark") { const [marked, k] = swap(out, /("opens"\s*:\s*")(\d{2}):(\d{2})([^{}]*?"closes"\s*:\s*")(\d{2}):(\d{2})/g, (m, o, h1, m1, mid, h2, m2) => { const next = map.get(minutes(h1, m1) + "-" + minutes(h2, m2)); return next ? o + clock(next.from, "00", ":", "00") + mid + clock(next.to, "00", ":", "00") : m; }); out = marked; n += k; }
      return [out, n];
    }, doubt: said => { const text = one ? said : said.split(now).join(" "), hidden = text.replace(PAIR(), x => x.replace(/&#\d+;|\d/g, d => d.length > 1 ? d : "_")); return [...pairs(text).filter(p => a.some(x => x.key === p.key) && (!one || map.get(p.key).key !== p.key)).map(p => text.slice(Math.max(0, p.m.index - 30), p.m.index + p.m[0].length + 30).replace(/&nbsp;|\s+/g, " ").trim()), ...(single ? [...hidden.matchAll(single)].map(m => text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/&nbsp;|\s+/g, " ").trim()) : [])]; }};
  }
  return {no: "такое поле программа по сайту не заменяет"};
}
export const REPLACED = {"contact.phone": "телефон", "contact.email": "почту", "contact.address": "адрес", "contact.hours": "часы работы", "contact.messenger": "мессенджер"};

const TOKENS = /<!--[\s\S]*?(?:-->|$)|<(script|style|svg|template)\b(?:"[^"]*"|'[^']*'|[^"'>]){0,4000}>[\s\S]*?<\/\1\s*>|<\/?[a-z][^\s/>]{0,60}(?:"[^"]*"|'[^']*'|[^"'>]){0,4000}>/gi;
const ATTRIBUTE = /(\s)([a-z][\w:-]*)(\s*=\s*)("[^"]*"|'[^']*')/gi, LEFT = /^(src|srcset|class|id|style|name|for|d|width|height)$/i;
const NAMES = {text: "текст", link: "ссылка", alt: "подпись картинки", hint: "подсказка", mark: "разметка для поиска"};

/** The value in a text of the site: {text, count, kinds — [words], doubts — [snippets]}. `plain` — not HTML: the name of a page for a search engine, a contact. */
export function replaceIn(source, rule, {plain = false} = {}) {
  const kinds = new Set(), doubts = new Set();
  let count = 0;
  const put = (text, place, kind = place) => { const [out, n] = rule.find(text, place); if (n) { count += n; kinds.add(NAMES[kind]); } for (const d of rule.doubt(out, place)) doubts.add(d.slice(0, 120)); return out; };
  const text = String(source ?? "");
  if (plain) return {text: put(text, /^\s*(?:https?|tel|mailto|tg|viber|whatsapp):/i.test(text) ? "link" : "text"), count, kinds: [...kinds], doubts: [...doubts]};
  let out = "", at = 0, words = "";
  for (const m of text.matchAll(TOKENS)) {
    const before = put(text.slice(at, m.index), "text");
    out += before; words += before; at = m.index + m[0].length;
    if (m[1]) out += /^script$/i.test(m[1]) && /^<script\b[^>]*ld\+json/i.test(m[0]) ? put(m[0], "mark") : m[0];
    else if (m[0].startsWith("<!--")) out += m[0];
    else { if (!/^<\/?(a|b|strong|span|em|i|small|nobr|u|time|wbr)\b/i.test(m[0])) words += "\n";
      out += m[0].replace(ATTRIBUTE, (whole, gap, name, is, value) => LEFT.test(name) ? whole : gap + name + is + value[0] + put(value.slice(1, -1), /^(href|content|data-href|action)$/i.test(name) ? "link" : "text", /^alt$/i.test(name) ? "alt" : /^(href|data-href|action)$/i.test(name) ? "link" : "hint") + value[0]); }
  }
  const rest = put(text.slice(at), "text");
  out += rest; words += rest;
  // Written over tags: «+7 495 <b>111-22-33</b>». It is seen, not touched.
  const [, over] = rule.find(words, "text");
  if (over) doubts.add("прежнее значение разбито разметкой");
  return {text: out, count, kinds: [...kinds], doubts: [...doubts]};
}
