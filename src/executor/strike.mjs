/**
 * A sentence taken out of a text of the site (README, «Убрать с сайта»): by rules only, the same text always gives the same result. Only a sentence that stands in one piece of text is
 * taken; with it goes the paragraph or the entry of a list it was alone in. What would leave a hole — a heading, a button, the answer beside a label, a sentence cut by markup — stays and is named.
 */
const NB = "(?:[\\s\\u00a0\\u2009\\u202f]|&nbsp;|&#160;|&thinsp;|&#8239;)", SIGNS = {"—": "&mdash;|&#8212;", "–": "&ndash;|&#8211;", "«": "&laquo;|&#171;", "»": "&raquo;|&#187;", "&": "&amp;|&#38;", "\"": "&quot;|&#34;", "'": "&#39;|&apos;", "…": "&hellip;|&#8230;", "„": "&bdquo;|&#8222;", "“": "&ldquo;|&#8220;", "”": "&rdquo;|&#8221;", "‑": "&#8209;", "₽": "&#8381;"};
const escape = text => text.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
const pattern = sentence => sentence.trim().split(/[\s\u00a0\u2009\u202f]+/).map(word => [...word].map(c => SIGNS[c] ? "(?:" + escape(c) + "|" + SIGNS[c] + ")" : escape(c)).join("")).join(NB + "+");
const PIECES = /<!--[\s\S]*?(?:-->|$)|<(script|style|svg|template)\b(?:"[^"]*"|'[^']*'|[^"'>]){0,4000}>[\s\S]*?<\/\1\s*>|<\/?[a-z][^\s/>]{0,60}(?:"[^"]*"|'[^']*'|[^"'>]){0,4000}>/gi;
const HOLE = /^(h[1-6]|a|button|summary|dt|dd|td|th|label|title|option)$/i, VOID = /^(br|img|hr|input|wbr|source|meta|link)$/i;
const MARK = "\u0001", ALONE = new RegExp("<(p|li|span|small|em|strong|b|i|div|figcaption|blockquote)\\b[^<>]{0,1000}>(?:\\s|&nbsp;)*" + MARK + "(?:\\s|&nbsp;)*<\\/\\1\\s*>", "i");

/** {text, count, doubts: [words]}. `plain` — not HTML: a description for a search engine. */
export function strike(source, sentence, {plain = false} = {}) {
  const text = String(source ?? "");
  if (sentence.trim().length < 12) return {text, count: 0, doubts: []};
  const re = () => new RegExp("(?<![а-яёa-z0-9])" + pattern(sentence) + "(?![а-яёa-z0-9])", "gi"), doubts = new Set();
  if (plain) {
    const out = text.replace(re(), " ").replace(/\s{2,}/g, " ").trim(), found = re().test(text);
    return !found ? {text, count: 0, doubts: []} : out ? {text: out, count: 1, doubts: []} : {text, count: 0, doubts: ["без этой фразы поле останется пустым"]};
  }
  let out = "", at = 0, count = 0, words = "";
  const open = [], piece = part => {
    words += part;
    return part.replace(re(), found => {
      const hole = open.find(name => HOLE.test(name));
      if (hole) { doubts.add(/^h/i.test(hole) ? "это заголовок раздела" : "это кнопка, ссылка или ответ в таблице"); return found; }
      count++; return MARK;
    });
  };
  for (const m of text.matchAll(PIECES)) {
    out += piece(text.slice(at, m.index)) + m[0]; at = m.index + m[0].length;
    if (m[1] || m[0].startsWith("<!--")) continue;
    const name = /^<\/?([a-z][\w-]*)/i.exec(m[0])[1].toLowerCase();
    if (!/^(a|b|strong|span|em|i|small|nobr|u|time|wbr)$/.test(name)) words += "\n";
    if (VOID.test(name) || /\/>$/.test(m[0])) continue;
    if (m[0][1] === "/") { const i = open.lastIndexOf(name); if (i >= 0) open.length = i; } else open.push(name);
  }
  out += piece(text.slice(at));
  if (!count && !doubts.size && re().test(words)) doubts.add("фраза разбита разметкой");
  while (ALONE.test(out)) out = out.replace(ALONE, MARK);
  // At the edge of a paragraph the space beside the sentence goes with it, between two neighbours one stays.
  const [B, A] = ["(?:(?<=>)" + MARK + " ?)", " ?" + MARK + "( ?)(?=<\\/(?:p|li|div|span|figcaption|blockquote)>)"];
  return {text: count ? out.replace(new RegExp(B, "g"), "").replace(new RegExp(A, "gi"), "").replace(new RegExp(" ?" + MARK + "( ?)", "g"), "$1") : text, count, doubts: [...doubts]};
}

const VOIDS = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
/** A whole section by its mark data-part, with everything in it: {text, count, anchors — ids that went with it}. A section that is not closed as it should be stays. */
export function cutPart(source, id) {
  let text = String(source ?? ""), count = 0;
  const anchors = [], opening = new RegExp("<([a-z][\\w-]*)\\b(?=[^>]*\\sdata-part\\s*=\\s*(?:\"" + escape(id) + "\"|'" + escape(id) + "'|" + escape(id) + "(?=[\\s>])))(?:\"[^\"]*\"|'[^']*'|[^\"'>])*>", "i");
  for (let m; (m = opening.exec(text)) && count < 5;) {
    const rest = text.slice(m.index);
    let depth = 0, end = -1;
    for (const tag of rest.matchAll(PIECES)) {
      const name = /^<\/?([a-z][\w-]*)/i.exec(tag[0])?.[1]?.toLowerCase();
      if (!name || tag[1] || name !== m[1].toLowerCase() || VOIDS.test(name) || /\/>$/.test(tag[0])) continue;
      depth += tag[0][1] === "/" ? -1 : 1;
      if (depth === 0) { end = tag.index + tag[0].length; break; }
    }
    if (end < 0) break;
    anchors.push(...[...rest.slice(0, end).matchAll(/\sid\s*=\s*["']?([^"'\s>]+)/gi)].map(a => a[1]));
    text = text.slice(0, m.index) + rest.slice(end);
    count++;
  }
  return {text, count, anchors};
}
