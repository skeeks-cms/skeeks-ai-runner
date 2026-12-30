import {randomBytes} from "node:crypto";
import os from "node:os";
import {browserLine} from "./browser-guard.mjs";

/**
 * A site a guest of the talk likes (README, «Образцы гостя»): what the program can tell of it without a guess, and then a word of the model — its subject, its mood
 * and up to five devices. The page is opened by web-view.mjs with all its limits: there is no second loader. The address is a stranger's, so is the page:
 *   - its words go only to a call of its own, which has neither the talk, nor the brief, nor the rules of the talk; the caller takes of the answer what it can check;
 *   - nothing of it is in the journal, neither the address nor a word; what was seen is kept in memory for KEEP and never on the disk;
 *   - runs go first: a look waits while the browser is theirs, and is refused when the memory is short. One look at a time.
 *
 * `own: true` — the present site of the guest himself, read deeper: the main page and up to OWN.pages of its menu, their words and what stands in the way of a visitor. No model is asked here:
 * the words hold contacts, and only the service can put marks in their place.
 *
 * start({url, system, own?}) → {id}; result(id) → {state: "looking"} | {state: "failed", why} | {state: "done", site, seen, facts, answer, usage, picture}; null — not known.
 */
const KEEP = 1800000, KEPT = 20, WAITING = 3;
const LOOK_DEFAULTS = {waitSeconds: 40, timeoutSeconds: 25, memoryMb: 900, minFreeMb: 700, modelSeconds: 25, heightPx: 3600};

/** A site of his own: more pages, more time, one address for all of them. */
const OWN = {pages: 8, seconds: 75, pageSeconds: 9, letters: 2600, maxRequests: 900, maxMb: 60};

export function normalizeLook(raw, problems) {
  if (raw === false || raw?.enabled === false) return null;
  // `params`, `model` — instead of those of the talk: a talk may think and take a stronger model, a description of a picture need not. The provider, its address and the key are the same.
  if (raw?.model !== undefined && (typeof raw.model !== "string" || !raw.model)) problems.push("talk.look.model — имя модели");
  const out = {vision: raw?.vision !== false, ...(raw?.params && typeof raw.params === "object" && !Array.isArray(raw.params) ? {params: raw.params} : {}), ...(typeof raw?.model === "string" && raw.model ? {model: raw.model} : {})};
  for (const [name, fallback] of Object.entries(LOOK_DEFAULTS)) {
    const value = raw?.[name];
    out[name] = fallback;
    if (value === undefined) continue;
    if (Number.isInteger(value) && value >= 0 && value <= 10000) out[name] = value; else problems.push("talk.look." + name + " — целое число");
  }
  return out;
}

// ---------- in the page ----------

/** Runs in the page of a stranger: everything it returns is clipped again outside. */
function probe() {
  const seen = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none"; };
  const clean = (t, n) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const all = (sel, n = 400) => [...document.querySelectorAll(sel)].slice(0, n).filter(seen);
  const label = el => clean(el.getAttribute("aria-label") || el.innerText || (el.labels && el.labels[0]?.innerText) || "", 40);
  const page = document.documentElement.scrollHeight, h1 = all("h1")[0] ?? all("h2")[0], para = all("p").sort((a, b) => b.innerText.length - a.innerText.length)[0] ?? document.body;
  const font = el => { const s = getComputedStyle(el); return {family: clean(s.fontFamily, 90), size: Math.round(parseFloat(s.fontSize)), weight: s.fontWeight, upper: s.textTransform === "uppercase"}; };

  // Colours somebody has chosen: of buttons, links and big blocks, by the area they take.
  const accents = {};
  for (const el of all("a, button, [role=button], h1, h2, h3, section, header, footer, main > div", 500)) {
    const s = getComputedStyle(el), r = el.getBoundingClientRect(), small = /^(A|BUTTON)$/.test(el.tagName);
    for (const [value, weight] of [[s.backgroundColor, small ? 3000 + r.width * r.height : r.width * r.height * 0.2], [small || /^H/.test(el.tagName) ? s.color : "", 1500]]) {
      const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(value);
      // A big grey ground says nothing of the colour; a big coloured one does.
      if (m && Number(m[4] ?? 1) > 0.3 && (small || Math.max(m[1], m[2], m[3]) - Math.min(m[1], m[2], m[3]) > 48)) accents[m[1] + "," + m[2] + "," + m[3]] = (accents[m[1] + "," + m[2] + "," + m[3]] ?? 0) + Math.min(weight, 400000);
    }
  }

  // The order: headings from the top down, and what the part under each of them is made of.
  const heads = all("h1, h2, h3", 120).map(el => ({el, top: Math.round(el.getBoundingClientRect().top + scrollY), level: Number(el.tagName[1])})).sort((a, b) => a.top - b.top);
  const least = Math.min(...heads.map(h => h.level), 2), sections = [];
  for (const h of heads.filter((h, i) => h.level <= Math.max(2, least) && !heads.slice(0, i).some(o => o.el.innerText === h.el.innerText)).slice(0, 16)) {
    const box = h.el.closest("section, article, main > div, body > div > div") ?? h.el.parentElement, within = sel => [...box.querySelectorAll(sel)].filter(seen).length;
    const cards = [...box.querySelectorAll("ul, ol, div")].slice(0, 200).map(list => [...list.children].filter(c => seen(c) && c.getBoundingClientRect().width > 120 && c.getBoundingClientRect().height > 80)).filter(k => k.length >= 3 && new Set(k.map(c => c.tagName + Math.round(c.getBoundingClientRect().width / 20))).size === 1).sort((a, b) => b.length - a.length)[0]?.length ?? 0;
    const marks = [box.getBoundingClientRect().height < page * 0.7 && cards ? "карточек " + cards : "", within("img, picture, svg[width]") > 1 ? "картинки" : "", within("form") ? "форма" : "", within("table") ? "таблица" : "", within("video") ? "видео" : ""].filter(Boolean);
    sections.push({title: clean(h.el.innerText, 80), at: Math.round(h.top / page * 100), with: marks});
  }

  // What answers to the visitor.
  const act = {}, put = (name, list) => { const words = [...new Set(list.map(label).filter(Boolean))].slice(0, 6); if (list.length && (name !== "switch" || words.length > 1)) act[name] = words; };
  const radios = all("input[type=radio]", 200).concat([...document.querySelectorAll("input[type=radio]")].slice(0, 200).filter(r => r.labels?.[0] && seen(r.labels[0])));
  // A row of buttons one of which is on: most switches have no role at all.
  const rows = [...new Set(all("button, [role=button], a[href^='#'], li", 1500).filter(b => !b.closest("header, nav, footer, [role=tablist]")).map(b => b.parentElement))].filter(box => {
    const own = [...box.children].filter(c => seen(c) && c.innerText?.trim());
    return own.length >= 2 && own.length <= 8 && own.length === box.children.length && new Set(own.map(c => c.tagName)).size === 1 && own.every(c => c.innerText.length < 40 && c.clientHeight < 90) && own.filter(c => /(^|[\s_-])(on|active|selected|current|checked)(\s|$)/i.test(String(c.className))).length === 1; });
  put("tabs", all("[role=tab]"));
  put("switch", all("[aria-pressed], [role=switch]").concat(new Set(radios).size > 1 ? [...new Set(radios)] : [], rows.flatMap(box => [...box.children])));
  put("range", all("input[type=range], [role=slider]"));
  put("details", all("details > summary, [aria-expanded][aria-controls]").filter(el => !el.closest("header, nav")));
  put("calculator", all("form, section, div[class*=calc i], div[id*=calc i]").filter(el => /calc|кальк|расч[её]т|рассчита/i.test(el.className + " " + el.id + " " + clean(el.querySelector("h1,h2,h3,button")?.innerText, 80)) && el.querySelector("input, select, [role=slider]")).slice(0, 1));
  put("scroller", all("ul, ol, div, section", 3000).filter(el => /(auto|scroll)/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 60 && el.clientWidth > 280 && el.clientHeight > 90).slice(0, 4));
  put("slider", all(".swiper, .slick-slider, .splide, .owl-carousel, .flickity-enabled, [class*=carousel i]").slice(0, 3));
  put("canvas", all("canvas").filter(c => c.clientWidth > 200 && c.clientHeight > 150));

  // Only what takes a place on the page: a closed window and a slide aside are not its density.
  let letters = 0; { const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange(); for (let n, i = 0; (n = walk.nextNode()) && i < 6000; i++) { const t = n.data.trim(); if (!t || !n.parentElement?.checkVisibility({visibilityProperty: true})) continue; range.selectNodeContents(n); const r = range.getBoundingClientRect(); if (r.width > 1 && r.height > 1 && r.right > 0 && r.left < innerWidth) letters += t.length; } }

  const animations = (document.getAnimations?.() ?? []).filter(a => a.effect?.target && seen(a.effect.target));
  const every = [...document.querySelectorAll("body *")].slice(0, 4000);
  const motion = {endless: animations.filter(a => a.effect.getTiming().iterations === Infinity && a.playState === "running").length, now: animations.length,
    scroll: every.some(el => { const s = getComputedStyle(el); return s.animationTimeline && !/^(auto|none)/.test(s.animationTimeline); }),
    sticky: every.filter(el => getComputedStyle(el).position === "sticky" && el.clientHeight > innerHeight * 0.4 && !el.closest("header, nav")).length,
    video: all("video").length};
  const inside = new Set([...document.querySelectorAll("header a[href], nav a[href]")].filter(a => { try { const u = new URL(a.href); return u.origin === location.origin && u.pathname.replace(/\/$/, "") !== location.pathname.replace(/\/$/, ""); } catch { return false; } }).map(a => new URL(a.href).pathname));
  return {page, screens: Math.round(page / innerHeight * 10) / 10, letters, pictures: all("img, picture, video, canvas", 300).filter(el => el.clientWidth > 160 && el.clientHeight > 120).length,
    heading: h1 ? font(h1) : null, text: font(para), accents: Object.entries(accents).sort((a, b) => b[1] - a[1]).slice(0, 24), sections, act, motion, menu: inside.size};
}

/** The words of a page of his own site, without the menu and the footer they all share; contacts apart. */
function told(limit) {
  const line = (t, n) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, n), body = document.body.cloneNode(true);
  const contact = scheme => [...new Set([...document.querySelectorAll('a[href^="' + scheme + '"]')].map(a => { try { return decodeURIComponent(a.getAttribute("href").slice(scheme.length).split("?")[0]).trim().slice(0, 80); } catch { return ""; } }).filter(Boolean))].slice(0, 4);
  const footer = line([...document.querySelectorAll("footer, [class*=footer i]")][0]?.innerText, 900);
  for (const el of body.querySelectorAll("script, style, noscript, svg, header, nav, footer, form, iframe, [class*=cookie i]")) el.remove();
  const holder = document.createElement("div"); holder.style.cssText = "position:absolute;left:-99999px;width:900px"; holder.append(...body.childNodes); document.body.append(holder);
  const text = holder.innerText.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, limit); holder.remove();
  return {title: line(document.title, 160), heads: [...document.querySelectorAll("h1, h2")].slice(0, 12).map(h => line(h.innerText, 100)).filter(Boolean), text, footer, phones: contact("tel:"), mails: contact("mailto:"), chats: [...new Set([...document.querySelectorAll('a[href*="t.me/"], a[href*="wa.me/"], a[href*="whatsapp"], a[href*="max.ru/"]')].map(a => a.href.slice(0, 120)))].slice(0, 4),
    prices: (document.body.innerText.match(/\d[\d\s]{1,9}(₽|руб|р\.)/g) ?? []).length, forms: [...document.querySelectorAll("form")].filter(f => f.querySelector("input[type=tel], input[type=email], textarea, input[name*=phone i], input[name*=email i]")).length};
}
/** What a visitor meets first on this screen: is there a way to call or to ask, how small the words are. */
function meets() {
  const here = el => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4 && r.top < innerHeight && r.bottom > 0 && el.checkVisibility?.({visibilityProperty: true, opacityProperty: true}) !== false; };
  const small = [...document.querySelectorAll("p, li")].slice(0, 300).filter(el => el.innerText?.trim().length > 40 && el.checkVisibility?.()), sizes = small.map(el => parseFloat(getComputedStyle(el).fontSize)).sort((a, b) => a - b);
  const over = [...document.querySelectorAll("body *")].slice(0, 3000).filter(el => { const s = getComputedStyle(el); return s.position === "fixed" && here(el) && el.getBoundingClientRect().width * el.getBoundingClientRect().height > innerWidth * innerHeight * 0.55 && s.pointerEvents !== "none" && Number(s.opacity) > 0.2; }).length > 0;
  return {call: [...document.querySelectorAll('a[href^="tel:"]')].some(here), ask: [...document.querySelectorAll("a, button, input[type=submit]")].some(el => here(el) && /заяв|заказ|рассчит|расч[её]т|куп|запис|связ|звон|консульт|корзин/i.test(el.innerText || el.value || "")), letters: sizes.length ? sizes[Math.floor(sizes.length / 2)] : 16, over, fits: document.documentElement.scrollWidth <= innerWidth + 4};
}
const PAGES = [[/услуг|service|uslug/i, 6], [/цен|прайс|price|tarif|тариф/i, 6], [/контакт|contact/i, 6], [/о\s?(нас|компан)|about|company/i, 5], [/каталог|товар|продукц|catalog|product|shop/i, 4], [/достав|оплат|deliver/i, 3], [/портфолио|работ|проект|объект|works|portfolio/i, 3], [/отзыв|вопрос|faq|гарант/i, 2]];
/** Pages of the menu worth reading: what they are about first, the order of the menu then. */
export function worth(links, home) {
  const at = new URL(home), seen = new Set([at.pathname.replace(/\/$/, "")]), bare = h => h.replace(/^www\./, ""), out = [];
  for (const [i, {href, text}] of links.entries()) {
    let url; try { url = new URL(href); } catch { continue; }
    const path = url.pathname.replace(/\/$/, "");
    if (!/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(at.hostname) || seen.has(path) || /\.(pdf|docx?|xlsx?|zip|rar|jpe?g|png|webp|mp4)$/i.test(path) || /login|logout|auth|cart|basket|admin|policy|politik|soglas|privacy|lichn|account|search|compare|favorite/i.test(url.pathname)) continue;
    seen.add(path); url.search = ""; url.hash = "";
    let name = path; try { name = decodeURIComponent(path); } catch {}
    out.push({url: url.href, path, score: (PAGES.find(([p]) => p.test(text) || p.test(name))?.[1] ?? 1) - path.split("/").length * 0.5 - i * 0.01});
  }
  return out.sort((a, b) => b.score - a.score).slice(0, OWN.pages).map(({url}) => url);
}

/** Runs in an empty page of the same browser: a picture is read by its points. `again` — the same screen a moment later. */
async function points({whole, first, again}) {
  const read = async (src, w, h) => { const img = new Image(); img.src = src; await img.decode(); const c = document.createElement("canvas"); c.width = w; c.height = h ?? Math.max(1, Math.round(w * img.height / img.width)); const x = c.getContext("2d", {willReadFrequently: true}); x.drawImage(img, 0, 0, c.width, c.height); return {c, d: x.getImageData(0, 0, c.width, c.height).data}; };
  const {d} = await read(whole, 160), bins = new Map(); let dark = 0, light = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; y < 85 ? dark++ : y > 170 ? light++ : 0;
    const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4, b = bins.get(k) ?? [0, 0, 0, 0];
    b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2]; bins.set(k, b);
  }
  const n = d.length / 4, out = [];
  for (const b of [...bins.values()].sort((a, b) => b[0] - a[0])) {
    const c = [b[1] / b[0], b[2] / b[0], b[3] / b[0]], near = out.find(o => Math.hypot(o.c[0] - c[0], o.c[1] - c[1], o.c[2] - c[2]) < 42);
    if (near) near.n += b[0]; else if (out.length < 12) out.push({c, n: b[0]});
  }
  const one = await read(first, 240, 150), two = await read(again, 240, 150); let moved = 0;
  for (let i = 0; i < one.d.length; i += 4) if (Math.abs(one.d[i] - two.d[i]) + Math.abs(one.d[i + 1] - two.d[i + 1]) + Math.abs(one.d[i + 2] - two.d[i + 2]) > 36) moved++;
  let screen = 0;
  for (let i = 0; i < one.d.length; i += 4) if (0.299 * one.d[i] + 0.587 * one.d[i + 1] + 0.114 * one.d[i + 2] < 85) screen++;
  const small = await read(first, 720);
  return {colors: out.sort((a, b) => b.n - a.n).slice(0, 6).map(o => ({color: "#" + o.c.map(v => Math.round(v).toString(16).padStart(2, "0")).join(""), share: Math.round(o.n / n * 100)})).filter(o => o.share >= 2), dark: dark / n, light: light / n, screen: screen / (one.d.length / 4), moved: moved / (one.d.length / 4), picture: small.c.toDataURL("image/jpeg", 0.72)};
}

// ---------- what it means ----------

const HUES = [[18, "red"], [42, "orange"], [68, "yellow"], [172, "green"], [262, "blue"], [318, "violet"], [361, "red"]];
export function hueOf(accents) {
  const sum = {}; let gray = 0;
  for (const [rgb, weight] of accents) {
    const [r, g, b] = String(rgb).split(",").map(Number), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (max < 40 || d < 48 || d / max < 0.28) { gray += weight; continue; }
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
    const name = HUES.find(([to]) => h < to)[1]; sum[name] = (sum[name] ?? 0) + weight * (d / 255);
  }
  const best = Object.entries(sum).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > gray * 0.03 ? best[0] : "neutral";
}

const ACTS = {tabs: "вкладки", switch: "переключатель", range: "ползунок", details: "раскрывающиеся ответы", calculator: "расчёт на странице", scroller: "ряд с горизонтальной прокруткой", slider: "листаемая лента", canvas: "живая графика"};
const clip = (value, depth = 0) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").slice(0, 160) : typeof value === "number" ? (Number.isFinite(value) ? value : 0) : typeof value === "boolean" || value === null ? value
  : depth > 5 ? null : Array.isArray(value) ? value.slice(0, 24).map(v => clip(v, depth + 1)) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).slice(0, 24).map(([k, v]) => [k.slice(0, 40), clip(v, depth + 1)])) : null;
const clean = (value, n) => typeof value === "string" ? value.replace(/[\u0000-\u0009\u000b-\u001f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").slice(0, n) : "";
const list = (value, n, size) => (Array.isArray(value) ? value : []).slice(0, n).map(v => clean(v, size)).filter(Boolean);
const clip200 = value => (Array.isArray(value) ? value : []).slice(0, 200).map(v => ({href: clean(v?.href, 300), text: clean(v?.text, 60)}));
/** The page answers for itself, so its answer is measured anew. */
const told2 = v => ({title: clean(v?.title, 160), heads: list(v?.heads, 12, 100), text: clean(v?.text, OWN.letters), footer: clean(v?.footer, 900), phones: list(v?.phones, 4, 80), mails: list(v?.mails, 4, 80), chats: list(v?.chats, 4, 120), prices: Number(v?.prices) || 0, forms: Number(v?.forms) || 0});
/** What stands in the way of a visitor, as codes: the words are the service's. Only what was measured. */
export function troublesOf(pages, phone, screen, year = new Date().getFullYear()) {
  const sum = key => pages.reduce((n, p) => n + p[key], 0), out = [], old = /(?:©|copyright|\(c\))\D{0,20}(20\d\d)(?:\s*[-–—]\s*(20\d\d))?/i.exec(pages.map(p => p.footer).join(" "));
  if (phone?.over) out.push("phone-covered");
  if (phone && !phone.fits) out.push("phone-wide");
  if (phone && phone.letters < 14) out.push("phone-small");
  if (phone && !phone.call && !phone.ask) out.push("phone-no-action");
  if (screen && !screen.call && !screen.ask) out.push("no-action");
  if (!sum("prices")) out.push("no-prices");
  if (!sum("forms")) out.push("no-form");
  if (old && year - Number(old[2] ?? old[1]) >= 3) out.push("old-year");
  return out;
}
const familyOf = text => String(text ?? "").split(",")[0].replace(/["']/g, "").trim().slice(0, 40);

/** {seen: values of closed lists, signs: what is remarkable in the program's own words, facts: all of it for the model}. */
export function understood(raw, shot, phone) {
  const mixed = shot.screen > 0.5 && shot.dark <= 0.6 && shot.light > 0.25, tone = shot.dark > 0.5 || mixed ? "dark" : shot.light > 0.45 ? "light" : null, load = raw.screens ? raw.letters / raw.screens : 0;
  const seen = {...(tone ? {tone} : {}), hue: hueOf(raw.accents ?? []), ...(load > 1300 ? {density: "dense"} : load < 650 ? {density: "airy"} : {})};
  const size = raw.heading?.size ?? 0, moving = shot.moved > 0.004 || raw.motion?.endless > 0;
  const acts = Object.keys(ACTS).filter(a => raw.act?.[a]);
  const motion = [moving ? "первый экран движется сам" : "", raw.motion?.scroll || raw.motion?.sticky ? "сцены меняются при прокрутке" : "", raw.motion?.video ? "видео" : ""].filter(Boolean);
  const signs = [mixed ? "тёмный первый экран" : tone === "dark" ? "тёмный фон" : tone === "light" ? "светлый фон" : "", size >= 64 ? "крупные буквы" : "", seen.density === "airy" ? "много воздуха" : seen.density === "dense" ? "плотная подача" : ""].filter(Boolean);
  return {seen, signs, acts: acts.map(a => ACTS[a]), motion, facts: {цвета: shot.colors, тон: mixed ? "тёмный первый экран, ниже светлые части" : tone === "dark" ? "тёмный" : tone === "light" ? "светлый" : "смешанный", шрифты: {заголовок: {...raw.heading, family: familyOf(raw.heading?.family)}, текст: {...raw.text, family: familyOf(raw.text?.family)}}, экранов: raw.screens, "букв на экран": Math.round(load), картинок: raw.pictures,
    разделы: raw.sections, интерактив: Object.fromEntries(acts.map(a => [ACTS[a], raw.act[a]])), движение: motion, "страниц в меню": raw.menu, телефон: phone}};
}

const WHY = [[/капч|робот|запрет доступа/, "blocked"], [/войти/, "login"], [/не сайт|файл/, "file"], [/не найден/, "name"], [/не ответил вовремя|объём/, "slow"], [/закрыт|частный|публичн|порт|http/, "address"]];
const whyOf = text => WHY.find(([p]) => p.test(String(text)))?.[1] ?? "failed";
/** The journal of a look: how it has ended, never where. */
const hushed = log => { const only = f => Object.fromEntries(Object.entries(f ?? {}).filter(([, v]) => typeof v === "number" || typeof v === "boolean")); return {info: (e, f) => log.info(e, only(f)), warn: (e, f) => log.warn(e, only(f)), error: (e, f) => log.error(e, only(f)), debug: () => {}}; };

export function createSampleLook({config, talk, webView, unavailable = async () => null, log, freeMb = () => os.freemem() / 1048576, line = browserLine, pause = 500}) {
  const looks = new Map(), quiet = hushed(log);
  let last = Promise.resolve(), waiting = 0;
  const forget = () => { for (const [id, l] of looks) if (Date.now() - l.at > KEEP || looks.size > KEPT) looks.delete(id); };
  const refusal = (status, reason, error) => Object.assign(Error(error), {status, reason});

  async function study(page, {context, shot}) {
    const raw = clip(await page.evaluate(probe));
    await page.evaluate(() => scrollTo(0, 0));
    const picture = async () => "data:image/jpeg;base64," + (await page.screenshot({type: "jpeg", quality: 80, timeout: 10000})).toString("base64");
    const first = await picture(); await page.waitForTimeout(700); const again = await picture();
    const empty = await context.newPage();
    let colors;
    try { colors = await empty.evaluate(points, {whole: "data:image/jpeg;base64," + shot.toString("base64"), first, again}); } finally { await empty.close().catch(() => {}); }
    await page.setViewportSize({width: 390, height: 844}); await page.waitForTimeout(500);
    const narrow = clip(await page.evaluate(() => { const h = document.querySelector("h1, h2"); return {fits: document.documentElement.scrollWidth <= innerWidth + 4, links: [...document.querySelectorAll("header a, nav a")].filter(a => a.getBoundingClientRect().width > 1 && a.checkVisibility?.({visibilityProperty: true, opacityProperty: true}) !== false).length, size: h ? Math.round(parseFloat(getComputedStyle(h).fontSize)) : 0}; }).catch(() => null));
    return {raw, colors, first, phone: narrow && {"меню свёрнуто": narrow.links < 3, "размер заголовка": narrow.size}};
  }

  /** His own site: the same open browser goes over the pages of the menu; pictures and fonts of theirs are not loaded. */
  async function walk(page, started) {
    const home = page.url(), pages = [], links = clip200(await page.evaluate(() => [...document.querySelectorAll("header a[href], nav a[href], footer a[href], [class*=menu i] a[href], main a[href]")].slice(0, 200).map(a => ({href: a.href.slice(0, 300), text: (a.innerText || a.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60)}))));
    await page.setViewportSize({width: 1440, height: 900});
    const screen = clip(await page.evaluate(meets).catch(() => null)), take = async () => told2(await page.evaluate(told, OWN.letters));
    pages.push({path: "/", ...await take()});
    await page.route("**/*", route => ["image", "font", "media"].includes(route.request().resourceType()) ? route.abort().catch(() => {}) : route.fallback());
    for (const url of worth(links, home)) {
      if (Date.now() - started > (OWN.seconds - OWN.pageSeconds) * 1000) break;
      try {
        const answer = await page.goto(url, {waitUntil: "domcontentloaded", timeout: OWN.pageSeconds * 1000});
        if (!answer?.ok() || new URL(page.url()).hostname !== new URL(home).hostname || !/html/i.test(answer.headers()["content-type"] ?? "")) continue;
        await page.waitForTimeout(300);
        const one = await take();
        if (one.text.length > 40) pages.push({path: new URL(page.url()).pathname.slice(0, 200), ...one});
      } catch (error) { if (page.isClosed()) throw error; }
    }
    return {pages, screen};
  }

  /** The runs first: their browser, then ours; no memory — no look. */
  async function room() {
    const until = Date.now() + config.waitSeconds * 1000;
    while (line.busy || webView.busy()) { if (Date.now() > until) throw refusal(429, "busy", "Браузер занят."); await new Promise(r => setTimeout(r, pause)); }
    if (freeMb() < config.minFreeMb) throw refusal(429, "busy", "Мало памяти.");
  }

  async function once(look, url, system, own, pass) {
    const started = Date.now();
    try {
      await room();
      if (await unavailable()) throw refusal(503, "off", "Браузер не работает.");
      const seen = await webView.view({url, full_page: true}, {run: "guest", log: quiet, study: own ? async (page, more) => ({...await study(page, more), own: await walk(page, started)}) : study, ...(own ? {maxRequests: OWN.maxRequests, maxMb: OWN.maxMb} : {}), seconds: own ? OWN.seconds : config.timeoutSeconds, memoryMb: config.memoryMb, maxHeightPx: config.heightPx});
      if (seen.refused || !seen.study) throw refusal(422, whyOf(seen.refused ?? seen.evidence?.error ?? seen.evidence?.obstacle ?? ""), "Не открылся.");
      if (own) {
        // A phone is shown the page of a phone: many sites choose it by the name of the browser, a narrow window would accuse them in vain.
        const small = await webView.view({url, viewport: "phone"}, {run: "guest", log: quiet, study: async page => { await page.waitForTimeout(1200); return clip(await page.evaluate(meets)); }, seconds: config.timeoutSeconds, memoryMb: config.memoryMb}).catch(() => null);
        const {pages, screen} = seen.study.own;
        seen.study.own = {pages, troubles: troublesOf(pages, small?.study ?? null, screen)};
      }
      const {raw, colors, first, phone} = seen.study, u = understood(raw, colors, phone);
      if (raw.letters < 60 && !raw.pictures) throw refusal(422, "empty", "Пустая страница.");
      const facts = {заголовок: clip(seen.evidence.title), ...u.facts};
      const said = own ? {answer: null, usage: null, reason: "own"} : await talk.describe({pass, system, text: JSON.stringify({сайт: facts}), pictures: config.vision ? [first, "data:image/jpeg;base64," + seen.base64] : [], seconds: config.modelSeconds});
      // The caller compares the devices with the page's own words: a line of its text is not a device.
      Object.assign(look, {state: "done", seen: u.seen, signs: u.signs, acts: u.acts, motion: u.motion, facts, words: String(seen.evidence.text ?? "").slice(0, 5000), ...(own ? {own: seen.study.own} : {}), answer: said.answer, usage: said.usage, model: said.reason ?? "ok", picture: colors.picture, host: new URL(seen.evidence.finalUrl).hostname});
    } catch (error) {
      Object.assign(look, {state: "failed", why: error.reason ?? "failed"});
    } finally {
      look.at = Date.now();
      log.info("talk.look", {state: look.state, why: look.why, model: look.model, ms: Date.now() - started, ...(look.usage ?? {})});
    }
  }

  function start(request, service, pass) {
    if (!request || request.version !== 1 || typeof request.url !== "string" || typeof request.system !== "string" || !request.system) throw refusal(400, "request", "Некорректный запрос просмотра.");
    const address = webView.check(request.url);
    if (address.refused) throw refusal(422, "address", "Адрес не открывается.");
    if (waiting >= WAITING) throw refusal(429, "busy", "Просмотр занят.");
    forget();
    const id = randomBytes(16).toString("hex"), own = request.own === true, look = {state: "looking", service, at: Date.now()};
    looks.set(id, look);
    waiting++;
    last = last.then(() => once(look, address.url.href, request.system, own, pass)).finally(() => { waiting--; });
    return {id};
  }
  function result(id, service) {
    forget();
    const look = looks.get(id);
    if (!look || look.service !== service) return null;
    const {service: _, at: __, ...rest} = look;
    return rest;
  }
  return {start, result, idle: () => last};
}
