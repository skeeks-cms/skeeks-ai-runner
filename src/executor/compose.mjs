/**
 * A page made by the program: the model gives data, the markup and the styles of a sample stay as they are (README, «Сборка страниц»).
 * Pure functions: no network, no files, no site. Whatever comes from data is text; there is no way for it to become markup.
 *
 * A sample tells of its fields by itself:
 *   {{title!60: hint}}        a field: `!` — required (a space — not), a number — the longest length, `hint` — what it is; next time just {{title}}
 *   {{photo.src!@photo: …}}   a kind: @photo — a picture of the site, @link — an address, @tel — a phone, @email
 *   {{#}} {{#1}} {{#2}}       the number of the row from 0, 1, 2; {{#open}} {{#checked}} — the word for the first row only
 *   {{name#length}}           how many letters the value has
 *   <!--* rows 3-6 -->…<!--/ rows -->   a repeat of 3 to 6; names inside belong to the row
 *   <!--? note -->…<!--/ note -->       a part that goes away together with its empty field
 * An attribute with an empty field in it goes away whole.
 */
const NAME = "[a-z][a-z0-9]*(?:\\.[a-z][a-z0-9]*)*";
const TOKEN = new RegExp("<!--\\* (" + NAME + ") (\\d+)-(\\d+) -->|<!--\\? (" + NAME + ") -->|<!--/ (" + NAME + ") -->|\\{\\{#(\\d*|open|checked)\\}\\}|\\{\\{(" + NAME + ")#length\\}\\}|\\{\\{(" + NAME + ")(!?) ?(\\d*)(?:@(photo|link|tel|email))?(?::([^{}]*))?\\}\\}", "g");
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => plain(o) && Object.hasOwn(o, k) ? o[k] : undefined;
const at = (data, path) => path.split(".").reduce(own, data);
const empty = v => v === undefined || v === null || v === "" || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length) || (plain(v) && Object.values(v).every(empty));

/** A sample as a tree with its fields. Throws on a sample that is not written right: that is the package's mistake, not the model's. */
export function parseSample(source) {
  const text = source.replace(/\r\n/g, "\n"), head = /^(?:<!--|\/\*)\s*([\s\S]*?)\s*(?:-->|\*\/)\s*/.exec(text);
  const style = /<style>\n?([\s\S]*?)<\/style>\n?/.exec(text), body = style ? text.slice(style.index + style[0].length) : text.slice(head?.[0].length ?? 0);
  const root = {parts: [], fields: new Map()}, stack = [{node: root, name: null}];
  let last = 0;
  const top = () => stack[stack.length - 1];
  const owner = () => stack.findLast(s => s.node.fields).node;
  const known = (name, field) => { const fields = owner().fields, was = fields.get(name); if (!was) fields.set(name, field); else if (field.hint) Object.assign(was, {hint: was.hint || field.hint, required: was.required || field.required, max: was.max ?? field.max, kind: was.kind ?? field.kind}); };
  for (const m of body.matchAll(TOKEN)) {
    if (m.index > last) top().node.parts.push(body.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      const fields = owner().fields, was = fields.get(m[1]), node = {repeat: m[1], parts: [], fields: was?.fields ?? new Map()};
      if (!was) fields.set(m[1], {min: Number(m[2]), limit: Number(m[3]), fields: node.fields});
      top().node.parts.push(node); stack.push({node, name: m[1]});
    } else if (m[4]) { const node = {optional: m[4], parts: []}; top().node.parts.push(node); stack.push({node, name: m[4]}); }
    else if (m[5]) { if (stack.length < 2 || stack.pop().name !== m[5]) throw new Error("образец: лишний конец «" + m[5] + "»"); }
    else if (m[6] !== undefined) top().node.parts.push({index: m[6]});
    else if (m[7]) top().node.parts.push({length: m[7]});
    else { known(m[8], {required: m[9] === "!", max: m[10] ? Number(m[10]) : null, kind: m[11] ?? null, hint: m[12]?.trim() ?? ""}); top().node.parts.push({field: m[8]}); }
  }
  if (stack.length > 1) throw new Error("образец: не закрыто «" + top().name + "»");
  root.parts.push(body.slice(last));
  if (/\{\{|<!--[*?/]/.test(JSON.stringify(root.parts))) throw new Error("образец: непонятная метка");
  // A field that lives inside an optional part is wanted only together with it.
  const inside = (parts, under) => { for (const p of parts) { if (typeof p === "string") continue; if (p.optional) inside(p.parts, [...under, p.optional]); else if (p.field) { const f = fieldOf(root, p.field); if (f) (f.under ??= []).push(under); } else if (p.repeat) insideRows(p); } };
  const insideRows = node => { const walk = (parts, under) => { for (const p of parts) { if (typeof p === "string") continue; if (p.optional) walk(p.parts, [...under, p.optional]); else if (p.field) (node.fields.get(p.field).under ??= []).push(under); else if (p.repeat) insideRows(p); } }; walk(node.parts, []); };
  const fieldOf = (r, name) => r.fields.get(name);
  inside(root.parts, []);
  return {about: head?.[1].replace(/\s+/g, " ") ?? "", css: style?.[1].trim() ?? "", parts: root.parts, fields: root.fields};
}

/** The fields in short: {title: "!≤48: …", rows: ["3–6", {…}]}; `!` — always wanted, a part without it is given whole or not at all. */
export function describeFields(fields) {
  const out = {};
  const put = (name, value) => { const path = name.split("."), key = path.pop(); let o = out; for (const p of path) o = o[p] ??= {}; o[key] = value; };
  for (const [name, f] of fields) {
    if (f.fields) { put(name, [f.min + "–" + f.limit, describeFields(f.fields)]); continue; }
    const need = f.required ? (f.under ?? []).some(u => !u.length) ? "!" : "" : "";
const kind = {photo: "фото /uploads/…", link: "адрес", tel: "номер", email: "почта"}[f.kind] ?? "≤" + f.max;
    put(name, need + kind + (f.hint && f.hint !== kind ? ": " + f.hint : ""));
  }
  return out;
}

// ---------- values ----------

const NBSP = "\u00a0";
/** Only what the eye sees: no control or direction signs, one space between words. */
export const words = value => String(value).normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]+/g, " ").replace(/[ \t\u00a0]+/g, " ").trim();
/** Text for a page. Square and curly brackets too: the site reads its own signs in a text — [sx]…[/sx]. */
export const escape = text => text.replace(/[&<>"'`[\]{}]/g, c => "&#" + c.charCodeAt(0) + ";");
/** Short words do not hang at the end of a line, a dash does not begin one, a number keeps its unit. */
export const typeset = text => text.replace(/(^|[ («„])([а-яёa-z]{1,2}) (?=[^\s]{1,12}(\s|$))/giu, "$1$2" + NBSP).replace(/ ([—–])/g, NBSP + "$1").replace(/(\d) (?=(?:₽|%|м²|кг|г|л|см|мм|км|руб|тыс|млн|минут|дн|лет|года?|\d{3}(?!\d)))/gu, "$1" + NBSP);

const digits = v => { const d = v.replace(/\D/g, ""); return v.trim().startsWith("+") ? "+" + d : d.length === 11 && d[0] === "8" ? "+7" + d.slice(1) : d.length === 10 ? "+7" + d : d; };
/** Messengers and social networks of a client: a name in the network, nothing else — no parameters, no port, no other host. */
const CHATS = /^https:\/\/(?:wa\.me\/\d{10,15}|t\.me\/(?:\+[\w-]{8,40}|[a-z]\w{3,31})|max\.ru\/[\w-]+(?:\/[\w-]+){0,2}|(?:vk\.com|vk\.me)\/[\w.]{2,40})\/?$/i;
/** Addresses a page may have: of the site itself, a phone, a letter, a messenger. Anything else is told, not dropped. */
export function address(value) {
  const v = String(value).trim();
  if (v.length > 300 || /[\s\u0000-\u001f"'<>\\`{}[\]]/.test(v)) return null;
  if (/^tel:\+?[\d-]{5,20}$/.test(v) || /^mailto:[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(v) || /^#[\wа-яё-]{1,60}$/iu.test(v)) return v;
  if (/^https:/i.test(v)) return CHATS.test(v) && !v.includes("..") ? v : null;
  return /^\/(?![/~])[^?]*$/.test(v) && !/(^|\/)\.\.?(\/|$)/.test(v) && !/%(2f|5c|0)/i.test(v) && !/^\/cms\//.test(v) ? v : null;
}
export const picture = value => { const v = String(value).trim(); return /^\/uploads\/[\w./-]{1,200}\.(webp|jpe?g|png|gif|avif)$/i.test(v) && !v.includes("..") && !v.includes("//") ? v : null; };

/** The value of a field as markup, or what is wrong with it. */
function valueOf(field, raw, attribute) {
  if (typeof raw !== "string" && typeof raw !== "number") return {wrong: "нужен текст"};
  if (field.kind === "photo") { const v = picture(raw); return v ? {html: v} : {wrong: "нужна картинка сайта: сначала site_publish, затем адрес /uploads/… из ответа"}; }
  if (field.kind === "link") { const v = address(raw); return v ? {html: escape(v)} : {wrong: "годится страница сайта (/kontakty, /#ceny), tel:, mailto: или мессенджер: https://wa.me/…, t.me, max.ru, vk.com, vk.me"}; }
  const text = words(raw);
  if (field.kind === "email") return /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(text) ? {html: escape(text)} : {wrong: "это не адрес почты"};
  if (field.kind === "tel") { const d = digits(text); if (!/^\+?\d{5,15}$/.test(d) || !/^[+\d\s()-]+$/.test(text)) return {wrong: "нужен номер цифрами"}; return {html: attribute ? d : escape(text.replace(/ /g, NBSP))}; }
  if (/\{\{|\}\}/.test(text)) return {wrong: "осталась метка образца"};
  const size = [...text].length;
  if (field.max && size > field.max) return {wrong: size + " знаков при пределе " + field.max + ": сократи"};
  // The signs some heading fonts do not have: the character gives them another (.rub).
  return {html: attribute ? escape(text) : escape(typeset(text)).replace(/[₽№]/g, "<span class=\"rub\">$&</span>")};
}

/**
 * A sample with data. {html, css, problems: [{field, what}]}; html is empty when there are problems: half a block is never made.
 * What is given and has no place in the sample is a problem too: it does not get lost in silence.
 */
export function renderSample(sample, data, {ignore = []} = {}) {
  const problems = [], bad = (field, what) => { if (!problems.some(p => p.field === field && p.what === what)) problems.push({field, what}); };
  const shape = plain(data) ? data : {};
  if (!plain(data)) bad("data", "нужен объект с полями блока");
  const rowsOf = (spec, value) => (Array.isArray(value) ? value : []).map(row => plain(row) ? row : spec.fields.size === 1 && spec.fields.has("text") ? {text: row} : row);
  (function check(fields, value, where) {
    const seen = new Set();
    for (const [name, field] of fields) {
      const path = where + name, v = at(value, name);
      seen.add(name);
      if (field.fields) {
        if (!Array.isArray(v)) { if (field.min > 0 || !empty(v)) bad(path, "нужен список, строк " + field.min + "–" + field.limit); continue; }
        if (v.length < field.min || v.length > field.limit) bad(path, "строк " + v.length + ", а помещается от " + field.min + " до " + field.limit);
        rowsOf(field, v).slice(0, 40).forEach((row, i) => plain(row) ? check(field.fields, row, path + "[" + (i + 1) + "].") : bad(path + "[" + (i + 1) + "]", "нужен объект с полями строки"));
        continue;
      }
      if (empty(v)) { if (field.required && (field.under ?? [[]]).some(under => under.every(u => !empty(at(value, u))))) bad(path, "не заполнено: " + (field.hint || "обязательное поле")); continue; }
      const got = valueOf(field, v, false);
      if (got.wrong) bad(path, got.wrong);
    }
    (function rest(o, prefix) {
      for (const [k, v] of Object.entries(o)) {
        const name = prefix + k;
        if (seen.has(name) || (!where && ignore.includes(name))) continue;
        if (plain(v) && [...seen].some(s => s.startsWith(name + "."))) rest(v, name + "."); else bad(where + name, "такого поля у блока нет");
      }
    })(value, "");
  })(sample.fields, shape, "");
  if (problems.length) return {html: "", css: sample.css, problems};
  const make = (parts, fields, value, index) => {
    let out = "";
    for (const p of parts) {
      if (typeof p === "string") out += p;
      else if (p.repeat) { const spec = fields.get(p.repeat); out += rowsOf(spec, at(value, p.repeat)).map((row, i) => make(p.parts, p.fields, row, i)).join(""); }
      else if (p.optional) out += empty(at(value, p.optional)) ? "" : make(p.parts, fields, value, index);
      else if (p.index !== undefined) out += /^\d*$/.test(p.index) ? String(index + Number(p.index || 0)) : index === 0 ? " " + p.index : "";
      else if (p.length) out += String([...words(at(value, p.length))].length);
      else {
        const v = at(value, p.field), attribute = /=\"[^\"<>]*$/.test(out);
        if (empty(v)) out += attribute ? "\u0000" : ""; else out += valueOf(fields.get(p.field), v, attribute).html;
      }
    }
    return out;
  };
  return {html: make(sample.parts, sample.fields, shape, 0).replace(/ [\w-]+="[^"]*\u0000[^"]*"/g, "").trim(), css: sample.css, problems};
}

// ---------- characters ----------

const HEX = /^#[0-9a-f]{6}$/i;
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const light = hex => { const [r, g, b] = channels(hex).map(c => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The nearest colour of the same hue that can be read on `ground`. */
export function readable(color, ground, need = 4.5) {
  for (let step = 0; step <= 100; step++) for (const to of light(ground) > 0.18 ? [0, 255] : [255, 0]) {
    const mixed = "#" + channels(color).map(c => Math.round(c + (to - c) * step / 100).toString(16).padStart(2, "0")).join("");
    if (contrast(mixed, ground) >= need) return mixed;
  }
  return null;
}
/** Which letters stand on which ground in the samples. */
const PAIRS = [["ink", "bg"], ["muted", "bg"], ["ink", "soft"], ["muted", "soft"], ["on-accent", "accent"], ["mark", "bg"]];

/** A character: a style file whose first comment names it and what suits it. */
export function parseCharacter(source) {
  const text = source.replace(/\r\n/g, "\n"), head = /^\/\*\s*([\s\S]*?)\s*\*\/\s*/.exec(text);
  if (!head) throw new Error("характер: нет описания");
  const lines = head[1].split("\n").map(l => l.trim()), meta = {};
  for (const line of lines.slice(1)) { const m = /^([a-z]+): (.+)$/.exec(line); if (m) meta[m[1]] = m[2].trim(); }
  const css = text.slice(head[0].length).trim(), vars = Object.fromEntries([...css.slice(0, css.indexOf("}")).matchAll(/--([\w-]+):([^;}]+)/g)].map(m => [m[1], m[2].trim()]));
  const list = v => (v ?? "").split(",").map(x => x.trim()).filter(Boolean);
  return {about: lines[0], css, vars, fonts: meta.fonts, families: list(meta.families), hero: list(meta.hero), header: meta.header, footer: meta.footer, blocks: list(meta.blocks)};
}

/** The colours of the character with the person's own over them: {colors, problems}. */
export function palette(character, colors = {}) {
  const base = Object.fromEntries(["bg", "ink", "muted", "soft", "accent", "on-accent", "mark"].map(k => [k, character.vars[k]])), problems = [], given = plain(colors) ? colors : {};
  if (!base.mark || !HEX.test(base.mark)) base.mark = base.accent;
  for (const [k, v] of Object.entries(given)) {
    if (!(k in base)) problems.push({field: "colors." + k, what: "такого цвета нет, есть: " + Object.keys(base).join(", ")});
    else if (typeof v !== "string" || !HEX.test(v)) problems.push({field: "colors." + k, what: "нужен цвет вида #1d4a3c"});
    else base[k] = v.toLowerCase();
  }
  if (problems.length) return {colors: base, problems};
  // What was not named follows what was, so that one colour of the person's is enough.
  if (given.accent && !given["on-accent"] && contrast(base["on-accent"], base.accent) < 4.5) base["on-accent"] = [base.bg, base.ink, "#ffffff", "#111111"].find(c => contrast(c, base.accent) >= 4.5) ?? base["on-accent"];
  if ((given.accent || given.bg) && !given.mark) base.mark = readable(given.accent ? base.accent : base.mark, base.bg) ?? base.ink;
  for (const [front, back] of PAIRS) {
    const got = contrast(base[front], base[back]);
    if (got < 4.5) problems.push({field: "colors." + (front in given || !(back in given) ? front : back), what: "буквы " + front + " на " + back + " — контраст " + got.toFixed(1) + " при норме 4,5; подойдёт " + front + " " + readable(base[front], base[back])});
  }
  return {colors: base, problems};
}

/** The styles of the whole site: the ground of all samples, the character, the person's colours. */
export function siteStyles(baseCss, character, colors) {
  const strip = css => css.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim(), changed = Object.entries(colors).filter(([k, v]) => v !== character.vars[k]);
  return strip(baseCss) + "\n" + character.css + (changed.length ? "\n.pg{" + changed.map(([k, v]) => "--" + k + ":" + v).join(";") + "}" : "") + "\n";
}

/** Long Russian words: a heading tells how many letters its longest word has, base.css makes that word fit its column. */
export function fitHeadings(html) {
  return html.replace(/<(h1|h2|h3|legend|p class="name"|a class="name" href="\/")>([\s\S]*?)<\/(?:h1|h2|h3|legend|p|a)>/g, (all, open, inner) => {
    const longest = Math.max(0, ...inner.replace(/<[^>]+>/g, " ").replace(/&#\d+;/g, "x").split(/[ \n-]+/).map(w => [...w].length));
    return longest < 8 ? all : all.replace("<" + open + ">", "<" + open + " style=\"--long:" + longest + "\">");
  });
}

/** The address of the character's fonts for the theme (font_css). */
export const fontCss = character => "//fonts.googleapis.com/css2?" + character.fonts.split("|").map(f => "family=" + f).join("&") + "&display=swap";

/** One block ready for a page: {html, problems}; its styles come with it, `id` — the anchor of the block. */
export function composeBlock(sample, data, id) {
  const made = renderSample(sample, data);
  if (made.problems.length) return {html: "", problems: made.problems};
  let html = fitHeadings(made.html);
  if (id) html = html.replace(/^<([a-z]+)( [^>]*)?>/, (all, tag, rest = "") => "<" + tag + " id=\"" + id + "\"" + rest.replace(/ id="[^"]*"/, "") + ">");
  return {html: "<style>\n" + made.css + "\n</style>\n" + html, problems: []};
}

/** Blocks of one page in their order → {html, problems}. `samples`: name → parseSample; `character` — for the width of its letters. */
export function composePage(blocks, samples) {
  const problems = [], seen = new Set(), out = [];
  if (!Array.isArray(blocks) || !blocks.length) return {html: "", problems: [{block: null, field: "blocks", what: "нужен список блоков"}]};
  for (const [i, block] of blocks.entries()) {
    const name = own(block, "use"), sample = samples.get(name), say = (field, what) => problems.push({block: typeof name === "string" ? name : "№ " + (i + 1), field, what});
    if (!sample || /^(header|footer|motion|characters)\//.test(name)) { say("use", "такого блока нет"); continue; }
    if (seen.has(name)) { say("use", "этот блок уже есть на странице: возьми другой"); continue; }
    seen.add(name);
    if (name.startsWith("hero/") && i) say("use", "первый экран ставится первым и один");
    const made = composeBlock(sample, own(block, "data"), own(block, "id"));
    for (const p of made.problems) say(p.field, p.what);
    if (made.html) out.push(made.html);
  }
  return {html: problems.length ? "" : "<div class=\"pg\">\n" + out.join("\n") + "\n</div>\n", problems};
}
