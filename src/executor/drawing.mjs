/**
 * The drawing of a site without photos (README, «Рисунок»): SVG made by the engine in the code of the page. The way of drawing is chosen by the
 * service (SiteLook, drawing), the subject comes from the words of the person. Two things are done by the program: what may be inside the
 * drawing is decided before it is written to the site (drawingRefusal), what a visitor gets is measured after it (judgeDrawing; page-probe.mjs,
 * drawing and cells). No browser and no network here.
 *
 * Inside a drawing only what is listed is allowed, not «everything but»: a list of what is forbidden always lacks something.
 */
export const DRAWING_LIMITS = {shapes: 40, bytes: 8192, label: 12, cell: 24};
/** For the engine, and only when there is something to draw: a skill every build reads is no place for it. */
export const drawingRules = look => look?.drawing ? "Рисунок кодом: один <svg class=\"drawing\"> прямо в странице, на первом экране главной; предмет — pages.drawing, способ — " + look.drawing.say + "; не меньше " + look.drawing.floor + " % экрана 1440×900, лучше вдвое больше; простые узнаваемые части, до "
  + DRAWING_LIMITS.shapes + " фигур и " + DRAWING_LIMITS.bytes / 1024 + " КБ; цвета — из палитры через классы или currentColor. Первый экран остаётся таким, как в hero: рисунок рядом, под текстом или по нижнему краю. На телефоне заголовок и главная кнопка остаются на первом экране. Настоящее здание, место или человека не изображай похожими. Подписи — только сведения и числа из брифа, на телефоне не мельче "
  + DRAWING_LIMITS.label + " px; не помещаются — скрой их там и дай тем же текстом рядом. Без подписей — aria-hidden=\"true\", с подписями — role=\"img\" и aria-label с тем же. Внутри svg только фигуры, text, use, pattern, градиенты, clipPath, mask и style, ссылки — только на свои части. Движение — CSS." : null;
const TAGS = new Set("svg g defs symbol use title desc style path rect circle ellipse line polyline polygon text tspan textpath pattern clippath mask marker lineargradient radialgradient stop".split(" "));
const NAMED = {colon: ":", tab: "\t", newline: "\n", lpar: "(", rpar: ")", bsol: "\\", sol: "/", quot: "\"", apos: "'", amp: "&", lt: "<", gt: ">", num: "#", commat: "@", period: ".", semi: ";", nbsp: " "};
const point = n => { try { return String.fromCodePoint(n); } catch { return ""; } };
/** As the browser reads an attribute or a text: «java&#115;cript» is javascript. */
const decoded = text => String(text).replace(/&#x([0-9a-f]+);?/gi, (m, n) => point(parseInt(n, 16))).replace(/&#(\d+);?/g, (m, n) => point(Number(n))).replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);
/** As the browser reads a style: «u\72l(» is url(. */
const styled = css => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "").replace(/\\([0-9a-f]{1,6})\s?/gi, (m, n) => point(parseInt(n, 16))).replace(/\\(.)/g, "$1");
const urls = css => [...css.matchAll(/(?:url|image-set|(?<![\w-])image|cross-fade|(?<![\w-])src)\(\s*(["']?)\s*([^"')]*)/gi)].map(m => m[2].trim());

/** Every <svg> of the text from its tag to its end: [{html, tags: [{name, attributes: [[name, value]]}], css, broken}]. */
export function svgsOf(html) {
  const text = String(html ?? ""), found = [], start = /<svg(?=[\s>/])/gi;
  for (let m; (m = start.exec(text));) {
    // A quote opens a value only after «=»: the text between is taken as the browser takes it.
    const tag = /<(\/?)([a-z][^\s/>]*)((?:[^\s"'<>/=]+(?![^\s"'<>/=])(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=]+(?![^\s"'<>=])))?|[\s/]+)*)>|<!--[^<>]*-->|</gi, one = {html: "", tags: [], css: "", broken: null};
    tag.lastIndex = m.index;
    let depth = 0, end = -1, last = m.index, inStyle = 0;
    for (let t; end < 0 && !one.broken && (t = tag.exec(text));) {
      if (inStyle) one.css += text.slice(last, t.index);
      last = tag.lastIndex;
      if (t[0].startsWith("<!--")) continue;
      if (!t[2]) { one.broken = text.slice(t.index, t.index + 30); break; }
      const name = t[2].toLowerCase(), closing = !!t[1], alone = /(^|[\s\"'])\/\s*$/.test(t[3]);
      if (!closing) one.tags.push({name, attributes: [...t[3].matchAll(/([^\s=/"'<>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?/g)].map(a => [a[1].toLowerCase(), decoded((a[2] ?? "").replace(/^(["'])([\s\S]*)\1$/, "$2"))])});
      if (name === "style" && !alone) inStyle += closing ? -1 : 1;
      if (name === "svg" && !alone) { depth += closing ? -1 : 1; if (!depth) end = tag.lastIndex; }
      if (name === "svg" && alone && !depth) end = tag.lastIndex;
    }
    if (end < 0 && !one.broken) one.broken = "нет </svg>";
    one.html = text.slice(m.index, end < 0 ? m.index + 200 : end);
    one.css = decoded(one.css);
    found.push(one);
    if (end < 0) break;
    start.lastIndex = end;
  }
  return found;
}

/** What of one svg may not be on a site, in words; an empty list — nothing. */
export function svgTroubles({tags, css, broken}) {
  const out = new Set();
  if (broken) out.add("разметка не разбирается: «" + broken.replace(/\s+/g, " ").trim().slice(0, 30) + "»");
  const style = text => {
    const plain = styled(text);
    if (/@import/i.test(plain)) out.add("@import в стиле");
    if (/javascript:|expression\s*\(/i.test(plain)) out.add("код в стиле");
    for (const url of urls(plain)) if (!/^#[\w-]+$/.test(url)) out.add("url(" + url.slice(0, 40) + ")");
  };
  for (const {name, attributes} of tags) {
    if (!TAGS.has(name)) out.add("<" + name.slice(0, 30) + ">");
    for (const [key, value] of attributes) {
      if (/^on/.test(key)) out.add(key.slice(0, 30));
      else if (/(^|:)href$/.test(key)) { if (!/^#[\w-]+$/.test(value.trim())) out.add(key + "=\"" + value.trim().slice(0, 40) + "\""); }
      else if (/^(src|srcset|data|action|formaction|from|to|values|attributename)$/.test(key)) out.add(key);
      else if (!/^xmlns(:|$)/.test(key)) style(value);
    }
  }
  if (css) style(css);
  return [...out];
}

const isDrawing = html => /\bclass\s*=\s*(?:"[^"]*\bdrawing\b|'[^']*\bdrawing\b|drawing\b)/i.test(html);
const strings = value => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
const FONTS = /^(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com\//i;

/**
 * Before a write to the site: why it is not made, null — nothing is wrong. Every svg of a site being made by the brief, and at any other time a page
 * with a drawing; pages made before there were drawings are not touched by it. `own(url)` — the path of the site's own address or null.
 */
export function drawingRefusal(values, {building = false, own = () => null} = {}) {
  const bad = new Set();
  for (const text of strings(values)) {
    const drawing = isDrawing(text) || /\.drawing(?![\w-])/.test(text);
    if (!building && !drawing) continue;
    for (const svg of svgsOf(text)) for (const what of svgTroubles(svg)) bad.add(what);
    // Styles beside the drawing: a page or the css of the theme. A picture of the site itself and the fonts are its own business.
    const css = /<[a-z!/]/i.test(text) ? [...text.matchAll(/<style[^>]*>([\s\S]*?)(?:<\/style|$)/gi)].map(m => m[1]).concat([...text.matchAll(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi)].map(m => decoded(m[1].slice(1, -1)))) : /[{};]/.test(text) ? [text] : [];
    for (const url of css.flatMap(c => urls(styled(c)))) if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) && !FONTS.test(url) && own(url.startsWith("//") ? "https:" + url : url) === null) bad.add("url(" + url.slice(0, 60) + ")");
  }
  if (!bad.size) return null;
  return "На сайт не записано: в рисунке или его стилях есть то, чего там быть не может — " + [...bad].slice(0, 5).join(", ") + (bad.size > 5 ? " и ещё " + (bad.size - 5) : "") + ". Внутри svg — только фигуры, text, use, pattern, градиенты, clipPath, mask и style; ссылки только на свои части: url(#имя), href=\"#имя\". Движение — CSS. Исправь и запиши снова.";
}

const WAY = {line: "одна линия", scheme: "схема", pattern: "узор", cutout: "вырезки из бумаги", horizon: "горизонт"};
const simple = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
const figuresOf = text => (String(text).replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? []).map(n => String(Number(n)));

/**
 * The main page beside the look: `want` — brief.mjs, expected: drawing {code, floor, say}, bare — «без рисунка» said by the person, figures — all numbers
 * he has said; `seen` — page-probe.mjs, drawing, with `cells` — the percent of the first screen. `add(level, key, what, fix)`.
 */
export function judgeDrawing(want, seen, view, add) {
  if (!seen) return;
  if (want.bare) { if (seen.count && view === "desktop") add("error", "bare", "на главной рисунок, а человек сказал «без рисунка»", "убери svg.drawing со страницы"); return; }
  if (!want.drawing) return;
  const {code, floor, say} = want.drawing, desktop = view === "desktop";
  if (!seen.count || !seen.first && desktop) return desktop ? add("error", "none", seen.count ? "рисунок не на первом экране" : "на первом экране нет рисунка", "нарисуй кодом, <svg class=\"drawing\"> прямо в странице: " + (want.subject ? String(want.subject).slice(0, 100) + "; " : "") + say) : undefined;
  if (seen.covers.length) add("error", "covers", "рисунок закрывает " + seen.covers.join(" и "), "сдвинь рисунок или положи его под текст");
  if (!desktop) {
    if (seen.pushed.length) add("error", "pushed", "на телефоне рисунок вытеснил с первого экрана " + seen.pushed.join(" и "), "поставь рисунок ниже заголовка и кнопки или уменьши его высоту на телефоне");
    if (seen.lost.length) add("error", "lost", "на телефоне подписи рисунка скрыты, и рядом их нет: " + seen.lost.slice(0, 4).map(t => "«" + t.slice(0, 40) + "»").join(", "), "дай то же самое текстом рядом с рисунком");
  }
  const small = seen.texts.filter(t => t.px < DRAWING_LIMITS.label);
  if (small.length) add("error", "small", "подписи внутри рисунка мельче " + DRAWING_LIMITS.label + " px (" + (desktop ? "компьютер" : "телефон") + "): " + small.slice(0, 4).map(t => "«" + t.text.slice(0, 40) + "» — " + t.px + " px").join(", "), "увеличь их, а на телефоне скрой и дай тем же текстом рядом");
  if (!desktop) return;
  if (seen.cells !== null && seen.cells < floor) add("error", "cells", "рисунок мелкий: занимает " + seen.cells + " % первого экрана, а нужно не меньше " + floor + " %", "сделай его крупнее, лучше вдвое от нужного");
  if (seen.shapes > DRAWING_LIMITS.shapes) add("error", "shapes", "в рисунке " + seen.shapes + " фигур, а можно до " + DRAWING_LIMITS.shapes, "оставь крупные узнаваемые части");
  if (seen.bytes > DRAWING_LIMITS.bytes) add("error", "bytes", "рисунок весит " + Math.ceil(seen.bytes / 1024) + " КБ, а можно до " + DRAWING_LIMITS.bytes / 1024, "упрости контуры, повторы сделай через use или pattern");
  const inside = seen.html.flatMap(html => svgsOf(html).flatMap(svgTroubles));
  if (inside.length) add("error", "inside", "внутри рисунка есть недопустимое: " + [...new Set(inside)].slice(0, 4).join(", "), "оставь только фигуры, текст и ссылки на свои части");
  // Every number of the drawing is a word of the person; a label of one figure is the number of a step, in the words for the screen reader too.
  const known = new Set([...want.figures, ...seen.words.map(t => t.trim()).filter(t => /^\d$/.test(t))]), said = n => known.has(n) || Number(n) > 12 && Number(n) <= 24 && known.has(String(n - 12)) || n === "0";
  const odd = [...seen.words, ...(seen.label ? [seen.label] : [])].filter(t => !/^\d$/.test(t.trim()) && figuresOf(t).some(n => !said(n)));
  if (odd.length) add("error", "facts", "на рисунке числа не из брифа: " + odd.slice(0, 4).map(t => "«" + t.slice(0, 40) + "»").join(", "), "оставь только то, что сказал человек");
  const facts = simple(want.facts), strange = seen.words.filter(t => { const list = simple(t).split(" ").filter(w => w.length >= 4 && !/^\d/.test(w)); return list.length && !list.some(w => facts.includes(w.slice(0, 5))); });
  if (strange.length) add("note", "words", "подписей рисунка нет в брифе: " + strange.slice(0, 4).map(t => "«" + t.slice(0, 40) + "»").join(", "), "проверь, что это сказал человек");
  if (seen.words.length && (seen.hidden || !seen.label)) add("error", "voice", "рисунок с подписями не прочитает экранный диктор", "role=\"img\" и aria-label с тем же, что на рисунке; aria-hidden убери");
  if (!seen.words.length && !seen.hidden && !seen.label) add("error", "voice", "рисунок-украшение не скрыт от экранного диктора", "aria-hidden=\"true\" на svg");
  const other = {line: seen.filled > seen.stroked, pattern: !seen.pattern && seen.uses < 6, cutout: seen.filled < 4, horizon: seen.wide < 90}[code];
  if (other) add("note", "way", "рисунок не похож на выбранный способ — " + WAY[code], say);
}

/** That it is a drawing and may be replaced is told to the person whatever the engine has forgotten. */
export const drawnLine = (s, answer) => s.building && s.siteLast?.site?.drawn && !/рисун|нарисова/i.test(answer) ? "На главной — рисунок, а не фотография. Его можно заменить своим фото." : null;
