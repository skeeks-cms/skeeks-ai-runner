/**
 * Spaces that must not break a line, put by the program into what goes to the site (README, «Неразрывные пробелы»): between a number and its unit, inside a span
 * of hours. Only the text a visitor reads: never a tag, an attribute, a style, a script, a comment or preformatted text. What stands there already is left alone.
 */
const UNITS = "(?:т(?:ыс|онн[аы]?)?|млн|млрд|г(?:р|рамм(?:а|ов)?|а|од(?:а|у|ом)?)?|кг|мг|л(?:итр(?:а|ов)?|ет)?|мл|м(?:²|2|³|3|м|ин(?:ут(?:а|ы|у)?)?|етр(?:а|ов)?|есяц(?:а|ев)?)?|см|к(?:м|в|Вт|Вт·ч|кал)|ч(?:ас(?:а|ов)?|ел(?:овек(?:а)?)?)?|сек(?:унд(?:а|ы)?)?|дн(?:я|ей)|день|недел(?:я|и|ю|ь)|шт(?:ук(?:а|и)?)?|порци(?:я|и|й)|руб(?:л(?:ь|я|ей))?|коп|Вт|°|°?C|₽|%|€|\\$)(?![A-Za-zА-Яа-яЁё0-9])";
const GAP = "([ \\t\\r\\n]+)", TIME = "\\d{1,2}[:.]\\d{2}(?!\\d)";
const RULES = [
  // 1 900 ₽: the groups of thousands of a sum, not of a phone.
  new RegExp("(?<=(?<![\\d+()-])\\d{1,3})" + GAP + "(?=\\d{3}(?:[ \\t\\r\\n\\u00a0]+\\d{3})*[ \\t\\r\\n\\u00a0]*(?:₽|руб|€|\\$|" + UNITS + "))", "g"),
  new RegExp("(?<=\\d)" + GAP + "(?=" + UNITS + ")", "g"),
  new RegExp("(?<=(?<!\\d)" + TIME + ")" + GAP + "(?=(?:до|по|—|–|-)[ \\t\\r\\n\\u00a0]+" + TIME + ")", "g"),
  new RegExp("(?<=(?<![А-Яа-яЁёA-Za-z])(?:[сСдДвВкК]|до|До|по|По|—|–|-))" + GAP + "(?=" + TIME + ")", "g"),
];
const SKIP = /^(style|script|pre|code|textarea|template|noscript|svg)$/i, INLINE = /^(a|abbr|b|bdi|em|i|mark|q|s|small|span|strong|sub|sup|time|u)$/i;
const TOKENS = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^\s/>]{0,60}(?:"[^"]*"|'[^']*'|[^"'>]){0,4000}>/gi;

export function typeset(html) {
  const text = String(html);
  if (!/\d/.test(text)) return text;
  const pieces = [];
  let run = [], skip = null, at = 0;
  const flush = () => {
    if (!run.length) return;
    // One line of text, whatever inline tags stand inside it: <b>250</b> г.
    const line = run.map(p => p.text).join(""), cuts = new Map();
    for (const rule of RULES) for (const m of line.matchAll(rule)) cuts.set(m.index, m[1].length);
    if (cuts.size) {
      let from = 0;
      for (const p of run) {
        let out = "";
        for (let i = 0; i < p.text.length;) {
          const n = cuts.get(from + i);
          // A gap that goes over a tag is left: which of its halves is seen is the browser's business.
          if (n && i + n <= p.text.length) { out += "&nbsp;"; i += n; } else out += p.text[i++];
        }
        from += p.text.length;
        p.text = out;
      }
    }
    run = [];
  };
  const word = value => { if (!value) return; const p = {text: value}; pieces.push(p); if (!skip) run.push(p); };
  for (const m of text.matchAll(TOKENS)) {
    word(text.slice(at, m.index));
    at = m.index + m[0].length;
    pieces.push({text: m[0]});
    if (m[0].startsWith("<!--")) continue;
    const name = /^<\/?([a-z][^\s/>]*)/i.exec(m[0])[1], close = m[0][1] === "/";
    if (skip) { if (close && name.toLowerCase() === skip) skip = null; continue; }
    if (!INLINE.test(name)) flush();
    if (!close && SKIP.test(name) && !/\/>$/.test(m[0])) skip = name.toLowerCase();
  }
  word(text.slice(at));
  flush();
  return pieces.map(p => p.text).join("");
}

/** The fields of a write on the site whose value is a page or a part of it; the rest is not touched. */
const PAGES = /^(description_full|description_short|header_custom_html|footer_custom_html)$/;
export function typesetArgs(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === "string" ? (PAGES.test(key) && /<[a-z]/i.test(value) ? typeset(value) : value) : key === "attributes" || key === "config" ? typesetArgs(value) : value]));
}
