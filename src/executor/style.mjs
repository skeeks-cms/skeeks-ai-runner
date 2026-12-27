import {mkdir, readFile, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {ASPECTS} from "../images/index.mjs";
import {VIEWS, launchGuarded} from "./browser-guard.mjs";
import {keepLimits} from "../folder/limits.mjs";
import {artSchema, artTroubles, cleanArt, wantsArt, withArt} from "./art.mjs";
import {pickStyle} from "./review.mjs";
import {inLine} from "./site-check.mjs";
import {forbidden, generated, picturesUnavailable, requestFor} from "./site-pictures.mjs";
import {shareOf} from "./scene-rules.mjs";
import {Stop} from "./run.mjs";

/**
 * «Показать варианты и спросить меня» (README, «Стиль картинок»; the owner, 26.12.2026): the plan has three hands for the pictures instead of one, the program makes the first picture of the site in
 * each, sets it with the heading, the font and the colours of the site and stops the build until the employee has chosen. The only question of a build, and only when he has asked for it on the card.
 *
 * Everything is on the disk at once, picture by picture: a restart, a stop, the button of another window go on from what is drawn. What is not chosen never gets to the site.
 */
export const COUNT = 3;
const DIR = "skeeks-style", HEX = /^#[0-9a-f]{6}$/i;
const text = (maxLength, description) => ({type: "string", maxLength, description});
const object = (properties, required) => ({type: "object", additionalProperties: false, properties, required});

export const styleAsked = s => s.brief?.passes?.style === "ask" && wantsArt(s.brief) && s.brief.fields?.["look.manner"]?.from !== "said";

const oneStyle = object({name: text(40, "короткое имя для человека, без терминов («Старая афиша»)"), feel: text(140, "одной строкой: какое впечатление останется у посетителя"), art: artSchema,
  colors: object({background: text(7, "#rrggbb"), text: text(7, "#rrggbb"), accent: text(7, "#rrggbb, кнопка")}, ["background", "text", "accent"])}, ["name", "feel", "art", "colors"]);
export const stylesSchema = count => ({type: "array", minItems: count, maxItems: count, items: oneStyle, description: "Действительно разные руки, а не три оттенка одной: другой материал, другая фактура, другой свет. Цвета сайта — в согласии с рисунком"});
export const heroSchema = {...object({subject: text(600, "что на первой картинке сайта: одна мысль, без стиля"), scale: {enum: ["detail", "object", "scene"]}, aspect: {enum: Object.keys(ASPECTS)}, empty: {enum: ["left", "right", "top", "bottom", "none"]}, alt: text(200)},
  ["subject", "aspect", "alt"]), description: "Картинка первого экрана: её нарисуют в каждом стиле, выбранная встанет на сайт"};

const channel = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }, light = hex => { const [r, g, b] = [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrastOf = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** [what is wrong with them]. `former` — techniques he has seen already. */
export function styleTroubles(items, b, {count = COUNT, former = []} = {}) {
  if (!Array.isArray(items) || items.length !== count) return ["styles — ровно " + count + ": name, feel, art, colors"];
  const wrong = [];
  for (const [i, one] of items.entries()) {
    const at = "styles, " + (i + 1) + "-й: ";
    if (String(one?.name ?? "").trim().length < 3 || String(one?.feel ?? "").trim().length < 10) wrong.push(at + "name и feel — для человека");
    wrong.push(...artTroubles(one?.art, b).map(t => at + t));
    const c = one?.colors ?? {};
    if (![c.background, c.text, c.accent].every(v => HEX.test(v ?? ""))) wrong.push(at + "colors — три цвета вида #1a2b3c");
    else if (contrastOf(c.background, c.text) < 4.5) wrong.push(at + "текст на фоне не читается, нужен контраст от 4,5");
    const hand = o => String(o?.art?.technique ?? "") + " " + String(o?.art?.texture ?? "");
    if (items.slice(0, i).some(other => shareOf(hand(one), hand(other)) >= 0.6 || shareOf(hand(other), hand(one)) >= 0.6)) wrong.push(at + "та же рука, что у другого: возьми другой материал и фактуру");
    if (former.some(t => shareOf(t, String(one?.art?.technique ?? "")) >= 0.6)) wrong.push(at + "такое человек уже видел");
  }
  return wrong;
}
export function heroTroubles(hero, styles, b) {
  if (!hero || String(hero.subject ?? "").trim().length < 8 || !ASPECTS[hero.aspect] || String(hero.alt ?? "").trim().length < 3) return ["hero — картинка первого экрана: subject, aspect, alt"];
  const no = (Array.isArray(styles) ? styles : []).map(one => one?.art && forbidden(hero.subject, withArt(b, {art: one.art}), hero.scale)).find(Boolean);
  return no ? ["hero: " + no] : [];
}
const line = (value, most) => String(value).replace(/\s+/g, " ").trim().slice(0, most);
export const cleanStyles = items => items.map(one => ({name: line(one.name, 40), feel: line(one.feel, 140), art: cleanArt(one.art), colors: {...one.colors}, file: null, mock: null}));
export const openStyles = (hero, items, round = 1, former = []) => ({round, hero: {...hero, subject: hero.subject.trim(), alt: hero.alt.trim()}, items: cleanStyles(items), former, choice: null, chosen: null});

/** The tool of «Нарисуй другие» and «Своими словами»: {text} or {refused}. */
export function siteStyle(s, args) {
  const st = s.passes?.style, want = st?.want;
  if (s.passes?.now !== "style" || !want) return {refused: "Стили картинок сейчас не нужны."};
  if (st.next) return {refused: "Стили уже приняты. Закончи ответ одной строкой."};
  const wrong = styleTroubles(args.styles, s.brief, {count: want === "words" ? 1 : COUNT, former: want === "more" ? [...st.former, ...st.items.map(one => one.art.technique)] : []});
  if (wrong.length && (st.tries = (st.tries ?? 0) + 1) <= 3) return {refused: "Не принято: " + wrong.slice(0, 8).join("; ") + "."};
  if (wrong.length) return {refused: "Не принято: " + wrong[0] + ". Закончи ответ, программа решит сама."};
  st.next = cleanStyles(args.styles);
  return {text: "Принято. Закончи ответ одной строкой, дальше — программа."};
}

/** His answer of the card, for these very pictures; null — there is none. */
export function choiceOf(s) {
  const given = s.brief?.styleChoice, st = s.passes?.style;
  if (!given || !st || given.round !== st.round) return null;
  if (Number.isInteger(given.pick)) return st.items[given.pick - 1]?.file ? {pick: given.pick} : null;
  return given.auto === true ? {auto: true} : given.more === true ? {more: true} : typeof given.words === "string" && given.words.trim() ? {words: given.words.trim().slice(0, 600)} : null;
}

const folder = s => join(dirname(s.buildFile), DIR);
/** The first picture in every hand, those that are not on the disk yet; each is written down as soon as it is there. How many there are. */
export async function drawStyles(s, saved) {
  const st = s.passes.style, left = st.items.map((one, i) => ({one, n: i + 1})).filter(({one}) => !one.file && !one.failed);
  if (left.length && !picturesUnavailable(s)) {
    await mkdir(folder(s), {recursive: true, mode: 0o700});
    s.imageLimits ??= windows => { const {account} = s.options.images.config; if (account) keepLimits(s.limits ??= new Map(), windows, account === s.engine?.id ? null : account); };
    await s.run.step(async signal => {
      const lines = Array.from({length: s.options.images.config.parallel ?? 1}, () => Promise.resolve());
      await Promise.all(left.map(({one, n}, i) => lines[i % lines.length] = lines[i % lines.length].then(async () => {
        if (signal.aborted) return;
        const label = "Стиль «" + one.name + "»", ready = await generated(s, {label, aspect: st.hero.aspect, first: true}, requestFor({...st.hero}, withArt(s.brief, {art: {...one.art, colors: one.colors}})), signal);
        if (!ready) { if (!signal.aborted) one.failed = true; return; }
        const name = st.round + "-" + n + "." + (ready.format ?? "webp");
        await writeFile(join(folder(s), name), ready.content, {mode: 0o600});
        Object.assign(one, {file: name, width: ready.width, height: ready.height, focus: ready.focus, format: ready.format});
        await saved();
      })));
      if (signal.aborted) throw signal.reason;
    }, 0);
  }
  return st.items.filter(one => one.file).length;
}
const picture = (s, one) => readFile(join(folder(s), one.file));

const esc = t => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** The fonts of the look, put into the page itself: nothing is loaded by it. Without them — the nearest of the system. */
export async function fontsOf(look) {
  const css = look?.fonts?.css;
  if (typeof css !== "string" || !/^(https:)?\/\/fonts\.googleapis\.com\/css2\?/.test(css)) return "";
  try {
    const get = async url => { const r = await fetch(url, {signal: AbortSignal.timeout(6000), headers: {"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"}}); if (!r.ok) throw new Error(String(r.status)); return r; };
    const sheet = await (await get(new URL(css, "https://fonts.googleapis.com"))).text(), faces = [...sheet.matchAll(/\/\*\s*(cyrillic|latin)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g)].map(m => m[2]).slice(0, 12), out = [], files = new Map();
    for (const face of faces) {
      const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+)\)/.exec(face)?.[1];
      if (!url) continue;
      if (!files.has(url)) files.set(url, Buffer.from(await (await get(url)).arrayBuffer()).toString("base64"));
      out.push(face.replace(url, "data:font/woff2;base64," + files.get(url)));
    }
    return out.join("\n");
  } catch { return ""; }
}
/** Up to `most` characters, never the half of a word: whole sentences while they fit, then whole words. */
export function headingOf(value, most = 70) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= most) return text;
  let out = "";
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) { if ((out + " " + sentence).trim().length > most) break; out = (out + " " + sentence).trim(); }
  return out || text.slice(0, most + 1).replace(/[\s,;:—–-]+\S*$/, "") + "…";
}
/** The short facts under it: what the heading has said already is not said again. */
export const factsUnder = (glance, heading) => (glance ?? []).map(t => String(t).replace(/\s+/g, " ").trim().replace(/\.$/, "")).filter(t => t && shareOf(t, heading) < 0.6).slice(0, 3);
/** In the page: the heading is made smaller until its longest word is whole and all of the column is in sight. */
export function fitHeading() {
  const h1 = document.querySelector("h1"), column = h1.parentElement;
  for (let size = 58; size > 20 && (h1.scrollWidth > h1.clientWidth || column.scrollHeight > column.clientHeight); size -= 2) h1.style.fontSize = size - 2 + "px";
}
/** How the first screen may look: the picture with the heading, the font and the colours. An example, not the layout of the site. */
export function mockOf(b, st, one, image, faces = "") {
  const v = field => b.fields?.[field]?.value, {background, text: ink, accent} = one.colors, fonts = b.look?.fonts, on = contrastOf(accent, "#ffffff") >= contrastOf(accent, "#111111") ? "#ffffff" : "#111111", heading = headingOf(v("pages.heading") ?? v("about.what")), say = factsUnder(st.glance, heading).join(" · ");
  const wide = ["16:9", "3:2", "4:3"].includes(st.hero.aspect);
  return '<!doctype html><html lang="ru"><meta charset="utf-8"><style>' + faces + "*{box-sizing:border-box}body{margin:0;width:1200px;height:750px;overflow:hidden;background:" + background + ";color:" + ink + ";font:400 22px/1.45 '" + esc(fonts?.text ?? "Arial") + "',Arial,sans-serif}"
    + "main{display:grid;grid-template-columns:" + (wide ? "42% 58%" : "50% 50%") + ";height:750px}div{min-width:0;height:750px;padding:44px 40px 44px 56px;display:flex;flex-direction:column}b{font-size:24px}h1{margin:auto 0 18px;font:600 58px/1.08 '" + esc(fonts?.heading ?? "Georgia") + "',Georgia,serif;overflow-wrap:normal;word-break:normal;hyphens:none}p{margin:0 0 26px}"
    + "span{align-self:flex-start;margin-bottom:auto;padding:16px 28px;border-radius:12px;background:" + accent + ";color:" + on + ";font-weight:600}img{width:100%;height:750px;object-fit:cover}</style><main><div><b>" + esc(v("about.name") ?? v("about.what") ?? "") + "</b><h1>" + esc(heading) + "</h1>" + (say ? "<p>" + esc(say) + "</p>" : "") + "<span>"
    + esc(b.action ? b.action[0].toUpperCase() + b.action.slice(1) : "Связаться") + '</span></div><img alt=""' + (one.focus ? ' style="object-position:' + Math.round((one.focus[0] + one.focus[1]) / 2 * 100) + '% 50%"' : "") + ' src="data:image/' + (one.format ?? "webp") + ";base64," + image.toString("base64") + '"></main></html>';
}
/** Pictures for the card, into the draft of the chat: with the words of the site, or, if the browser cannot, as they are. */
export async function showStyles(s) {
  const st = s.passes.style, list = st.items.filter(one => one.file && !one.mock);
  if (!list.length) return;
  const put = async (one, content, ext) => {
    const rel = "sborka/stil/" + st.round + "-" + (st.items.indexOf(one) + 1) + "." + ext, file = join(s.workspace.draftDir, ...rel.split("/"));
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, content);
    one.mock = rel;
  };
  try {
    const faces = await fontsOf(s.brief.look);
    await inLine(s, async () => {
      const {options} = s, {chromium} = createRequire(import.meta.url)(options.browser.playwright || "playwright"), guard = await launchGuarded(chromium, {channel: options.browser.channel, memoryMb: options.browser.check.memoryMb, measure: options.browser.measure});
      try {
        const context = await guard.browser.newContext({viewport: {width: 1200, height: 750}, javaScriptEnabled: false, serviceWorkers: "block"});
        await context.route("**/*", route => route.abort().catch(() => {}));
        for (const one of list) {
          const page = await context.newPage();
          await page.setContent(mockOf(s.brief, st, one, await picture(s, one), faces), {timeout: 20000});
          await page.evaluate(fitHeading);
          await put(one, await page.screenshot({type: "jpeg", quality: 84, timeout: 20000}), "jpg");
          await page.close();
        }
      } finally { await guard.close(); }
    });
  } catch (error) { if (error instanceof Stop) throw error; s.run.log.warn("style.mock", {run: s.run.id, error: String(error?.message ?? error).slice(0, 300)}); }
  for (const one of list) if (!one.mock) await put(one, await picture(s, one), one.format ?? "webp");
}

/** «Выбери сам»: a session that knows nothing of the build sees all of them under letters. The number, from 1; nothing chosen — the first there is. */
export async function pickSelf(s, words, aside) {
  const ready = s.passes.style.items.map((one, i) => ({one, n: i + 1})).filter(({one}) => one.file), taken = ready.length > 1 ? await pickStyle(await Promise.all(ready.map(async ({one, n}) => ({n, image: await shown(s, one)}))), words, aside) : null;
  return {n: taken?.n ?? ready[0]?.n ?? null, why: taken?.why ?? ""};
}
const shown = async (s, one) => (one.mock ? await readFile(join(s.workspace.draftDir, ...one.mock.split("/"))).catch(() => null) : null)?.toString("base64") ?? (await picture(s, one)).toString("base64");

/** The chosen one is the hand of the whole site from here on, its picture is the first one of the site. */
export function takeStyle(s, n) {
  const st = s.passes.style, one = st.items[n - 1];
  st.chosen = n;
  s.passes.plan.art = {...one.art, name: one.name, colors: one.colors};
}
/** The picture of the chosen one, ready to be put on the page: also after a restart, until it has its address on the site. */
export async function heroReady(s) {
  const st = s.passes?.style, one = st?.chosen ? st.items[st.chosen - 1] : null;
  if (!one?.file || s.pictures?.has("hero")) return;
  try { (s.pictures ??= new Map()).set("hero", {...st.hero, place: "hero", first: true, state: "ready", content: await picture(s, one), width: one.width, height: one.height, focus: one.focus, format: one.format}); }
  catch (error) { s.run.log.warn("style.hero", {run: s.run.id, error: String(error?.message ?? error).slice(0, 200)}); }
}
export const colorsWords = art => art?.colors ? "Цвета сайта — из выбранного стиля «" + art.name + "»: фон " + art.colors.background + ", текст " + art.colors.text + ", акцент " + art.colors.accent + "; оттенки между ними — твои. Палитра look.palette больше не действует, шрифты прежние." : null;
