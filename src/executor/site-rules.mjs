import {createHash} from "node:crypto";
import {judgeDrawing} from "./drawing.mjs";
import {judgePictures} from "./picture-rules.mjs";
import {judgeScenes, shareOf} from "./scene-rules.mjs";
import {judgeText} from "./text-rules.mjs";

/**
 * What of the measured page is an error, what is a remark, and how it is told (README, «Проверка сайта»). No browser and no network
 * here: facts in, words out. An error is what a visitor sees broken; a remark never sends the engine back to work by itself.
 *
 * A finding: {id, level: "error"|"note", rule, page, view, common, what, fix}. `id` names the trouble, not its place on the page:
 * the same trouble before and after a change has one id. `common` — it is in the header, the footer or the whole site.
 */
const VIEW = {phone: "телефон", desktop: "компьютер"};
const quote = text => "«" + String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 60) + "»";
/** A colour without its shades: 64 steps to a channel. */
const coarse = hex => [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) / 64)).join("");
const idOf = (...parts) => createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);

const STUBS = [
  [/\{\{[^{}]{0,80}\}\}/, "метка образца"], [/lorem\s+ipsum|dolor\s+sit\s+amet/i, "«Lorem ipsum»"], [/текст[- ]заглушк|здесь (будет|должен быть) (ваш )?текст|вставьте (сюда )?текст|ваш текст здесь/i, "заглушка"],
  [/\b(example\.(com|ru|org)|your-?(site|domain|company))\b/i, "адрес из примера"], [/(?:\+7|\b8)[\s(-]*(?:999|000|123|900)[\s)-]*(?:999|000|123)[\s-]*(?:99|00|45)[\s-]*(?:99|00|67)(?!\d)/, "телефон из примера"],
  [/\[(телефон|адрес|почта|email|имя|название|цена|фото|дата)[^\]]{0,30}\]/i, "незаполненное место"], [/Мой магазин/, "заводское название сайта"],
];
/** Factory hours of the template: a real shop may keep the same, so this is only a remark. */
const FACTORY_HOURS = /Пн, Вт, Ср, Чт, Пт\s+09:00\s*-\s*18:00[\s\S]{0,40}Сб\s+09:00\s*-\s*16:00/;
const digits = text => String(text).replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7");

/** Findings of one page in one window. `site`: {own(url) → path|null, broken: Map(path → status), shop, menu, phones, own404}. */
export function judge(facts, {page, view, site = {}, file = false}) {
  const out = [], seen = new Set();
  const add = (level, rule, key, what, fix, common = false) => {
    const id = idOf(rule, key);
    if (seen.has(id)) return;
    seen.add(id); out.push({id, level, rule, page, view, common, what, fix});
  };
  const away = zone => zone !== "page";

  if (facts.sideways) {
    const who = facts.sideways.who[0];
    add("error", "прокрутка вбок", "sideways", "страница шире экрана на " + facts.sideways.by + " px" + (who ? ", выступает " + who.what + (who.text ? " " + quote(who.text) : "") : ""),
      "убери жёсткую ширину и большие отступы, дай блоку max-width:100% или свою прокрутку overflow-x:auto", !!who && away(who.zone));
  }
  if (facts.covered) add("error", "заголовок закрыт", facts.covered.text, "заголовок " + quote(facts.covered.text) + " закрыт прилипшей шапкой " + facts.covered.by, "добавь отступ сверху на высоту шапки");
  if (facts.h1.length !== 1) add("error", "h1", facts.h1.length ? "many" : "none", facts.h1.length ? "заголовков h1 " + facts.h1.length + ": " + facts.h1.slice(0, 3).map(quote).join(", ") : "нет заголовка h1", facts.h1.length ? "оставь один h1, остальные сделай h2" : "добавь один h1 — о чём страница");
  if (!file) {
    if (!facts.title || /^(Мой магазин|Магазин одежды)$/.test(facts.title)) add("error", "название для поиска", facts.title, facts.title ? "у страницы заводское название " + quote(facts.title) : "у страницы нет названия (title)", "запиши meta_title раздела");
    if (!facts.description || /^(Мой магазин|Магазин одежды)$/.test(facts.description)) add("error", "описание для поиска", facts.description, facts.description ? "у страницы заводское описание " + quote(facts.description) : "у страницы нет описания для поиска", "запиши meta_description раздела: одно-два предложения");
  }

  for (const image of facts.images.filter(i => i.broken)) {
    if (!site.own?.(image.src) && !/^data:/.test(image.src)) { add("note", "чужая картинка", image.src, "картинка с чужого адреса " + image.src.slice(0, 100) + " не проверялась", "положи картинку на сайт через site_publish"); continue; }
    add("error", "картинка не открывается", site.own?.(image.src) ?? image.src.slice(0, 80), "картинка " + (site.own?.(image.src) ?? "").slice(0, 120) + (image.altText ? " " + quote(image.altText) : "") + " не показывается", "проверь адрес: он должен быть из ответа сайта, /uploads/…", away(image.zone));
  }
  const shownBroken = facts.images.filter(i => i.broken).map(i => site.own?.(i.src));
  for (const [path, status] of facts.lost ?? []) if (!shownBroken.includes(path)) add("error", "файл не открывается", path, "файл " + path.slice(0, 120) + " не открывается (" + status + ")", "исправь адрес в стилях или в тексте страницы", /^\/assets\//.test(path));
  for (const link of facts.links) {
    const common = away(link.zone), label = link.text ? " " + quote(link.text) : "";
    if (link.lost && !link.helped && link.zone !== "window") add(common ? "note" : "error", "ссылка", link.raw, "ссылка" + label + " ведёт на место " + link.raw + ", которого на странице нет", "поставь такой id нужному блоку или исправь ссылку", common);
    else if (/^(#|)$/.test(link.raw) && !link.helped && !common && link.shown) add("error", "ссылка", "пустая " + link.text, "ссылка" + label + " никуда не ведёт", "поставь адрес или убери ссылку");
    const path = site.own?.(link.href);
    if (path && site.broken?.has(path)) add("error", "ссылка", path, "ссылка" + label + " ведёт на " + path + ", а там страницы нет (" + site.broken.get(path) + ")", "исправь адрес ссылки", common);
  }
  for (const form of facts.forms) {
    if (!form.fields) continue;
    const path = site.own?.(form.url);
    // Taken: the site's own forms (form2), its service addresses («/~…») and a search by GET.
    const taken = form.code !== null || (path !== null && path !== undefined && (/^\/(~|form2\/)/.test(path) || (form.method === "get" && /search|poisk/i.test(path))));
    if (!taken) add("error", "форма", form.action ?? "", "форму" + (form.text ? " " + quote(form.text) : "") + " никто не принимает: заявка пропадёт", "вместо неё поставь форму сайта [sx]w=form&form_code=callback[/sx] или кнопку, которая открывает «Заказать звонок»", away(form.zone));
  }
  for (const error of facts.scripts ?? []) add(error.own ? "error" : "note", "скрипт", error.text, "ошибка скрипта: " + error.text, error.own ? "исправь или убери этот скрипт" : "это общий код сайта, тебе его не исправить: скажи человеку", !error.own);

  const all = [facts.text, facts.title, facts.description, ...facts.images.map(i => i.altText), ...facts.links.filter(l => /^(tel|mailto):/.test(l.raw)).map(l => l.raw.replace(/^\w+:/, ""))].join("\n");
  // A word of the person himself is never a factory one: his mail may be at example.org, his phone may have three zeros.
  const said = String(site.said ?? "").toLowerCase(), saidDigits = digits(said), his = text => said.includes(text.toLowerCase()) || (digits(text).length >= 10 && saidDigits.includes(digits(text).slice(-10)));
  for (const [pattern, kind] of STUBS) {
    const found = [...all.matchAll(new RegExp(pattern.source, pattern.flags.replace("g", "") + "g"))].find(m => !his(m[0]));
    if (found) add("error", "временный текст", found[0].toLowerCase(), "на странице остался временный текст " + quote(found[0]) + " (" + kind + ")", kind === "заводское название сайта" ? "название сайта меняет человек в карточке сайта; из своих текстов убери" : "впиши настоящее или убери; настоящего не знаешь — спроси человека", kind === "заводское название сайта");
  }
  judgeText(facts, {said: site.said, names: site.brief?.names, goods: site.brief?.goods, building: !!site.brief?.building}, view, add);
  if (FACTORY_HOURS.test(facts.text) && !site.brief) add("note", "часы работы", "factory", "показаны заводские часы работы: пн–пт 9–18, сб 9–16", "уточни часы у человека; если они другие, сделай «Контакты» своей страницей");
  if (facts.logo) add("error", "заводской логотип", "logo", "показан заводской логотип", "поставь логотип или название человека: своя шапка либо ключ темы logo", true);
  if (site.shop === false && facts.shop.length) add("error", "магазин не нужен", "shop", "видны ссылки магазина, хотя каталога на сайте нет: " + facts.shop.slice(0, 4).map(quote).join(", "), "скрой их общими стилями или сделай свою шапку (header = custom)", true);
  if (facts.menu && !facts.menu.ok) add("error", "меню на телефоне", "menu", facts.menu.by ? "меню на телефоне не открывается: нажата " + facts.menu.by + ", видно ссылок " + facts.menu.seen + " из " + facts.menu.offered : "на телефоне нет меню: из " + facts.menu.offered + " ссылок шапки видно " + facts.menu.seen, "сделай видимые ссылки или кнопку, которая открывает меню", true);
  // How the page looks, as far as a program can tell: remarks that name the habit, never errors.
  const h = facts.habits;
  if (h?.marker) add("note", "вид: стандартный треугольник", "marker", "у раскрывающегося меню или вопроса стандартный треугольник браузера", "спрячь его (list-style:none и ::-webkit-details-marker) и поставь свой знак");
  if (h?.fonts?.length) add(h.made ? "error" : "note", "системный шрифт", "font", "буквы страницы — системный шрифт " + h.fonts.join(", ") + ", а не шрифт характера", h.made ? "верни переменные --display и --text характера: site_compose с replace [\"styles\"]" : "возьми пару шрифтов с характером: ключ темы font_css");
  for (const block of facts.changed ?? []) add("note", "вид: потеряно от образца", "lost " + page + block.name, block.name + ": " + block.lost.join("; "), "верни это или собери блок заново: site_compose, change и replace [\"" + block.name + "\"]");
  for (const name of facts.gone ?? []) add("note", "вид: потеряно от образца", "gone " + page + name, name + ": блока, собранного в этом поручении, на странице больше нет", "верни его через site_compose, если убрал не нарочно");
  if (h && view === "desktop") {
    if (h.kicker.some(k => k.tag === "h1") || h.kicker.length > 1) add("note", "вид: надпись над заголовком", "kicker", "мелкая надпись над заголовком: " + h.kicker.slice(0, 3).map(k => quote(k.text)).join(", "), "убери: название уже в шапке, смысл — в самом заголовке");
    if (h.short !== null && h.short < 45) add("note", "вид: пустой экран", "short " + page, "содержания на " + h.short + " % экрана компьютера, остальное пусто", "добавь то, что нужно посетителю: как пройти, фото входа, цены, вопросы — или собери страницу с другой");
    if (h.off > 12 && h.off < 160) add("note", "вид: шапка не по сетке", "off", "левый край шапки не совпадает с левым краем заголовка на " + h.off + " точек", "дай шапке и страницам одни поля: общие --pad и --wide, блок .in");
    if (h.cards) add("note", "вид: одинаковые карточки", "cards", "ряд одинаковых карточек в " + h.cards, "замени строками во всю ширину или плитками разного размера: образцы services");
    if (page === "/" && !h.moves) add("note", "вид: первый экран стоит на месте", "still", "на первом экране ничего не движется, пока посетитель не тронул страницу", "покажи запоминающийся приём сразу, одним движением при открытии: образцы hero");
  }
  for (const item of facts.unseen) add("error", "текст не виден", item.what, "текст " + quote(item.text) + " не появляется, если у посетителя отключено движение", "в @media (prefers-reduced-motion: reduce) показывай его сразу: opacity:1, без анимации");

  const shaky = [], dim = new Map();
  for (const text of facts.texts) {
    const c = text.contrast;
    if (!c || text.clip) { if (text.clip) shaky.push(text); continue; }
    const need = text.size >= 24 || (text.size >= 18.6 && text.bold) ? 3 : 4.5;
    if (c.mid < need - 0.05) {
      // One pair of colours is one trouble, whatever texts it has: a gradient under a menu is not ten errors.
      const key = [away(text.zone) ? "common" : "page", coarse(c.ink), coarse(c.back)].join("|"), found = dim.get(key);
      if (!found) dim.set(key, {key, texts: [text.text], c, need, common: away(text.zone)});
      else { if (!found.texts.includes(text.text)) found.texts.push(text.text); if (c.mid < found.c.mid) Object.assign(found, {c, need}); }
    }
    else if (c.low < need - 0.3) shaky.push(text);
  }
  for (const {key, texts, c, need, common} of dim.values()) add("error", "контраст", key, "плохо виден текст " + texts.slice(0, 3).map(quote).join(", ") + (texts.length > 3 ? " и ещё " + (texts.length - 3) : "") + ": " + c.ink + " на " + c.back + ", контраст " + c.mid + " при норме " + need,
    common ? "поправь цвета темы (main_theme_color1, menu_font_color, footer_color…) или сделай свою шапку" : "сделай текст темнее или светлее фона", common);
  if (shaky.length) add("note", "контраст на картинке", shaky[0].what, "текст " + shaky.slice(0, 3).map(t => quote(t.text)).join(", ") + " местами сливается с фоном", "посмотри глазами; подложи под текст затемнение или ровный фон", shaky.every(t => away(t.zone)));

  if (view === "phone") {
    const small = facts.small.filter(b => !away(b.zone));
    if (small.length) add("note", "мелкие кнопки", "small", "на телефоне трудно попасть: " + small.slice(0, 4).map(b => quote(b.text || b.what) + " " + b.w + "×" + b.h).join(", "), "сделай кнопки и ссылки высотой от 44 px");
  } else for (const p of facts.long.slice(0, 1)) add("note", "длинные строки", p.what, "в тексте " + quote(p.text) + " строки по " + p.chars + " знаков", "ограничь ширину текста: max-width около 65ch");
  for (const [path, bytes] of facts.heavy ?? []) add("note", "тяжёлая картинка", path, "картинка " + path.slice(0, 120) + " весит " + Math.round(bytes / 1024) + " КБ", "уменьши её до показываемого размера", /^\/assets\//.test(path));
  const noAlt = facts.images.filter(i => !i.alt && !away(i.zone));
  if (noAlt.length) add("note", "нет подписи картинки", "alt", "у картинок нет alt: " + noAlt.length, "опиши, что на картинке; украшению поставь пустой alt");
  if (facts.foreignFonts) add("note", "чужой шрифт", "fonts", "шрифт пока загружается с чужого адреса", "обычно сайт сам кладёт копию к себе за несколько минут; на снимках до этого запасной шрифт", true);
  if (site.phones?.length) for (const link of facts.links.filter(l => /^tel:/.test(l.raw))) if (!site.phones.includes(digits(link.raw)) && !his(link.raw)) add("note", "телефон", digits(link.raw), "телефон " + link.raw.slice(4) + " не совпадает с контактами сайта", "сверь номер у человека", away(link.zone));
  return out;
}

/** What concerns the whole site, once. */
export function judgeSite({unknown}) {
  // The engine cannot correct it: a remark for the person, never an error to work on.
  return unknown && unknown !== 404 ? [{id: idOf("404", ""), level: "note", rule: "страница 404", page: "", view: null, common: true, what: "несуществующий адрес отвечает кодом " + unknown + " вместо 404", fix: "это общий код сайта, тебе его не исправить: скажи человеку"}] : [];
}
export const pageError = (page, view, why) => ({id: idOf("страница", page), level: "error", rule: "страница", page, view, common: false, what: "страница не открывается: " + why, fix: "найди ошибку в последнем изменении"});

/** One trouble on several pages and windows is told once. */
export function merge(findings, label = page => page) {
  const found = new Map();
  for (const f of findings) {
    const was = found.get(f.id) ?? found.set(f.id, {...f, places: new Map()}).get(f.id);
    if (f.page) was.places.set(f.page, new Set([...(was.places.get(f.page) ?? []), ...(f.view ? [f.view] : [])]));
  }
  const where = places => { const list = [...places].map(([page, views]) => label(page) + (views.size === 1 ? " (" + VIEW[[...views][0]] + ")" : "")); return list.length > 4 ? list.slice(0, 3).join(", ") + " и ещё " + (list.length - 3) : list.join(", ") || "весь сайт"; };
  return [...found.values()].sort((a, b) => (a.level === "error" ? 0 : 1) - (b.level === "error" ? 0 : 1)).map(f => ({level: f.level, id: f.id, common: f.common, rule: f.rule, where: where(f.places), what: f.what, fix: f.fix}));
}

const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return n + " " + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); };
const errors = n => plural(n, "ошибка", "ошибки", "ошибок");
const list = found => found.slice(0, 3).map(f => f.what + " (" + f.where + ")").join("; ") + (found.length > 3 ? "; и ещё " + (found.length - 3) : "");

/** The last line of the answer, for the person: {fresh, old: merged errors, pages, missed: [paths], failed: why}. Never better than it is. */
export function verdict({fresh = [], old = [], pages = 0, missed = [], failed = null, aside = 0}) {
  if (failed) return "Проверка сайта не выполнена: " + failed + ".";
  const parts = [];
  const looked = plural(pages, "страница", "страницы", "страниц") + ", телефон и компьютер";
  if (fresh.length) parts.push((fresh.length === 1 ? "осталась " : "осталось ") + errors(fresh.length) + ": " + list(fresh));
  else if (pages) parts.push((aside ? "кроме названного ниже, ошибок не найдено" : old.length ? "новых ошибок нет" : "ошибок не найдено") + " (" + looked + ")");
  if (old.length) parts.push((old.length === 1 ? "была и раньше " : "были и раньше ") + errors(old.length) + ": " + list(old));
  if (missed.length) parts.push("не проверено: " + missed.slice(0, 5).join(", ") + (missed.length > 5 ? " и ещё " + (missed.length - 5) : ""));
  return "Проверка сайта: " + parts.join(". Кроме того, ") + ".";
}

/** For the engine: errors first, then remarks, no more than it can take in at once. */
export function report(merged, {pages, missed, left}) {
  const cut = (level, size) => { const all = merged.filter(f => f.level === level), shown = all.slice(0, size).map(({rule, where, what, fix}) => ({rule, where, what, fix})); return all.length > size ? [...shown, "и ещё " + (all.length - size)] : shown; };
  const bad = merged.some(f => f.level === "error");
  return {result: bad ? "есть ошибки" : missed.length ? "на проверенных страницах ошибок нет" : "ошибок нет", pages, ...(missed.length ? {notChecked: missed} : {}), errors: cut("error", 20), remarks: cut("note", 12), checksLeft: left,
    advice: bad ? "Исправь ошибки и проверь снова. Замечания «вид» исправь заодно, остальные — на твоё усмотрение. Не исправить — скажи об этом в ответе прямо." : "Замечания «вид» исправь: по ним узнают сайт, собранный по привычке. Остальные — на твоё усмотрение. Посмотри страницы и глазами: программа не судит о красоте."};
}

// ---------- the brief ----------

export const plainText = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
const SHAPE = {none: "без фото", right: "фото справа от заголовка", left: "фото слева от заголовка", cover: "фото под всем экраном", below: "фото под заголовком", above: "фото над заголовком", row: "ряд из трёх фото", over: "заголовок наезжает на фото"};
/** Hours of the text as pairs «from — to»: «7:00–21:00», «с 7 до 21», «09:00 - 18:00». */
const spans = text => [...String(text).matchAll(/(?<![\d.:])(\d{1,2})(?:[:.](\d{2}))?\s*(?:-|–|—|до)\s*(\d{1,2})(?:[:.](\d{2}))?(?![\d.:])/g)].filter(m => (m[2] || m[4] || /до/.test(m[0]) && /(^|\s)с\s*$/i.test(text.slice(Math.max(0, m.index - 3), m.index))) && Number(m[1]) <= 24 && Number(m[3]) <= 24)
  .map(m => ({key: Number(m[1]) * 60 + Number(m[2] ?? 0) + "-" + (Number(m[3]) * 60 + Number(m[4] ?? 0)), text: m[0].trim()}));
const phonesOf = text => [...String(text).matchAll(/(?:\+7|(?<!\d)8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/g)].map(m => ({key: digits(m[0]).slice(-10), text: m[0].trim()}));

/**
 * One page beside the brief of the site: `want` — brief.mjs, expected; `seen` — page-probe.mjs, brief. Only what belongs to this kind of site and is
 * filled in: no address on a resume is no error. What the program cannot tell for sure is a remark. Findings have `brief: true`: they are the
 * work of the run that builds the site on whatever page they are.
 */
export function judgeBrief(want, facts, seen, {page, view}) {
  const out = [], add = (level, rule, key, what, fix, common = false) => { const id = idOf("бриф", rule, key); if (!out.some(f => f.id === id)) out.push({id, level, rule: "бриф: " + rule, page, view, common, brief: true, what, fix}); };
  const main = page === "/", whole = facts.text + "\n" + facts.links.filter(l => /^tel:/.test(l.raw)).map(l => l.raw.slice(4)).join("\n");
  const phones = [digits(want.phone ?? "").slice(-10), ...phonesOf(want.facts).map(p => p.key)].filter(Boolean);
  for (const p of phonesOf(whole)) if (!phones.includes(p.key)) add("error", "телефон", p.key, want.phone ? "телефон " + p.text + " не тот, что в брифе: " + want.phone : "показан телефон " + p.text + ", а в брифе его нет", want.phone ? "поставь телефон из брифа" : "убери его; если его дал человек — сначала запиши в бриф", facts.zones?.[p.key] === "common");
  const known = new Set(spans(want.facts).map(s => s.key)), factory = FACTORY_HOURS.test(facts.text);
  for (const s of spans(facts.text)) if (!known.has(s.key)) add("error", "часы", s.key, (factory ? "заводские часы работы " : "часы ") + s.text + " не из брифа" + (want.hours ? ": там " + want.hours : ", там часов нет"), want.hours ? "поставь часы из брифа; «Контакты» нового сайта сделай своей страницей" : "убери их; заводские «Контакты» замени своей страницей или сними", false);
  for (const secret of want.secrets ?? []) if (secret.find.test(facts.text)) add("error", "личное из файла", secret.what, "на странице " + secret.what + " из файла человека: он не разрешал это показывать", "убери со страницы; нужно на сайте — сначала спроси человека");
  if (seen.empty.length) add("error", "пустое место", seen.empty.join(), "подпись без значения: " + seen.empty.map(quote).join(", "), "впиши значение из брифа или убери подпись; заводскую страницу замени своей");
  if (seen.running.length && view === "desktop") add("error", "движение", "running", "движение не остановлено для тех, кто его отключил: " + seen.running.map(quote).join(", "), "все анимации — только внутри @media (prefers-reduced-motion: no-preference)");
  if (want.made && facts.pictures) judgePictures(want.made, facts.pictures, facts.texts ?? [], view, (level, key, what, fix) => add(level, "картинки", key, what, fix));
  if (main) judgeDrawing(want, facts.drawing, view, (level, key, what, fix) => add(level, "рисунок", key, what, fix));
  if (view !== "desktop") return out;
  if (want.fonts && seen.headFont && (main || seen.made)) {
    const {heading, text} = want.fonts;
    if (seen.unlinked.length) add("error", "шрифты", "link", "не подключён шрифт " + seen.unlinked.join(", "), "ключ темы font_css — ровно адрес look.fonts.css");
    if (seen.headFont !== heading && (main || seen.headFont !== text)) add("error", "шрифты", "heading", "заголовок набран шрифтом " + seen.headFont + ", а не " + heading, "font-family заголовков: \"" + heading + "\"");
    if (seen.textFont && seen.textFont !== text) add("error", "шрифты", "text", "текст набран шрифтом " + seen.textFont + ", а не " + text, "font-family текста: \"" + text + "\"");
  }
  if (!main) return out;
  if (want.motion && !seen.moves) add("error", "движение", "still", seen.trifle ? "движется только кнопка или мелочь, а первый экран стоит" : "на первом экране ничего не движется при открытии", "привяжи приём к самому первому экрану — фону, заголовку, фото или рисунку, а не к кнопке: " + want.motion);
  if (want.motion && seen.moves && typeof seen.motion === "number" && seen.motion < MOTION_LEAST) add("error", "движение", "faint", "движение первого экрана почти незаметно: меняется " + seen.motion + " % экрана, а нужно от " + MOTION_LEAST + " %", "дай приёму размах — больше путь, заметная разница цвета или масштаба, 1–2 секунды: " + want.motion);
  if (want.motion && seen.endless) add("note", "движение", "endless", "движение первого экрана повторяется без конца", "пусть пройдёт один раз при открытии и остановится");
  if (want.thought && typeof seen.firstText === "string" && shareOf(want.thought, seen.firstText) < 0.5) add("error", "мысль заголовка", "thought", "на первом экране нет мысли из брифа: " + quote(want.thought), "имя может быть крупнее, но мысль — рядом с ним, на первом экране; изменил её — запиши в pages.heading");
  const way = wayOf(want, facts, seen);
  if (way) add("error", "главное действие", "act", way, "поставь на главной кнопку «" + (want.action ?? "связаться") + "» со связью из брифа; проверка ругала контакт — исправь его, а не убирай");
  if (want.hero && seen.shape !== want.hero.shape) add(seen.shape ? "error" : "note", "первый экран", "shape", "строение первого экрана: " + (SHAPE[seen.shape] ?? "не определить") + ", а нужно — " + SHAPE[want.hero.shape], want.hero.say);
  if (want.name && seen.heading) {
    const h = plainText(seen.heading), name = plainText(want.name);
    if (name && (h === name || (" " + h + " ").includes(" " + name + " ") && h.replace(name, "").split(" ").filter(Boolean).length <= 2)) add("error", "заголовок", "name", "заголовок " + quote(seen.heading) + " — только название", "поставь мысль из pages.heading, название уже есть в шапке");
  }
  if (want.own && !seen.own) add("error", "свой приём", "own", "на главной нет блока с классом own — своего приёма из брифа", "сделай его: " + String(want.own).slice(0, 160));
  return out;
}

/**
 * A section about to be taken off (site-check.mjs, leavingOf) has no troubles worth a turn of the engine or a line for the person: they go with it.
 * Only one thing is told of it — that somebody else's phone or hours are there for a visitor while it stays.
 */
export const foreignOn = (want, facts, seen, at) => judgeBrief(want, facts, seen, at).some(f => ["бриф: телефон", "бриф: часы"].includes(f.rule));
export const leavingLine = names => names.length ? "Снимите " + (names.length === 1 ? "раздел " : "разделы ") + names.slice(0, 5).map(quote).join(", ") + ": на " + (names.length === 1 ? "нём" : "них") + " чужие сведения." : null;

const CHAT = /^(?:https?:\/\/)?(?:t\.me|telegram\.me|wa\.me|api\.whatsapp\.com|vk\.(?:me|com)|max\.ru|viber|tg:|whatsapp:)/i;
/** Why a visitor of the main page cannot do what the site is for; null — he can, or there is nothing in the brief to do it by. */
function wayOf(want, facts, seen) {
  const links = facts.links.map(l => l.raw), tel = links.some(l => /^tel:/i.test(l)), mail = links.some(l => /^mailto:/i.test(l)), chat = links.some(l => CHAT.test(l));
  if (!want.phone && !want.email && !want.messenger) return null;
  if (want.act === "call" && want.phone) return tel ? null : "на главной нельзя позвонить: нет ссылки с телефоном";
  if (["look", "come"].includes(want.act)) return null;
  return tel || mail || chat || seen.callback ? null : "на главной нет главного действия — «" + (want.action ?? "связаться") + "»: ни одна ссылка не ведёт к человеку";
}

/** The least part of the first screen its motion changes for the eye, in percent of cells of 24 px (page-probe.mjs, cells). */
export const MOTION_LEAST = 4;

/** What must be found somewhere on the site: the way to reach the person, and a scene for each of his facts. `texts` — of all pages looked at, `scenes` — sections found on them. */
export function judgeBriefSite(want, texts, scenes = [], pressed = []) {
  const all = texts.join("\n"), out = [], add = (rule, what) => out.push({id: idOf("бриф", "нет", rule), level: "error", rule: "бриф: " + rule, page: "", view: null, common: true, brief: true, what, fix: "добавь из брифа там, где посетитель это ищет"});
  if (!texts.length) return out;
  if (want.scenes?.length) judgeScenes(want.scenes, scenes, all, (level, key, what, fix) => out.push({id: idOf("бриф", "сцены", key), level, rule: "бриф: сцены", page: "", view: null, common: false, brief: true, what, fix}), pressed);
  if (want.phone && !phonesOf(all).some(p => p.key === digits(want.phone).slice(-10)) && !digits(all).includes(digits(want.phone).slice(-10))) add("телефон", "на сайте нет телефона " + want.phone);
  if (want.email && !all.toLowerCase().includes(want.email.toLowerCase())) add("почта", "на сайте нет почты " + want.email);
  if (want.messenger) {
    const name = want.messenger.trim().replace(/[/?].*$/s, m => /^\/\/?$/.test(m) ? "" : m).replace(/^.*[/@\s]/, "").toLowerCase(), figures = digits(want.messenger).slice(-10);
    if (!(name && all.toLowerCase().includes(name)) && !(figures.length === 10 && digits(all).includes(figures))) add("мессенджер", "на сайте нет мессенджера " + want.messenger);
  }
  if (want.address) { const said = plainText(all), figures = want.address.match(/\d+/g) ?? [], stems = plainText(want.address).split(" ").filter(w => w.length >= 5).map(w => w.slice(0, 5)); if (!figures.every(n => new RegExp("(^| )" + n + "( |$)").test(said)) || (stems.length && !stems.some(w => said.includes(w)))) add("адрес", "на сайте нет адреса: " + want.address); }
  const need = spans(want.hours ?? "").map(s => s.key), have = new Set(spans(all).map(s => s.key));
  if (need.some(k => !have.has(k))) add("часы", "на сайте нет часов: " + want.hours);
  if (want.date) { const day = /\d{1,2}/.exec(want.date)?.[0]; if (day && !new RegExp("(^|\\D)0?" + Number(day) + "(\\D|$)").test(all)) add("дата", "на сайте нет даты: " + want.date); }
  return out;
}
