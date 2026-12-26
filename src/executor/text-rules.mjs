/**
 * What is wrong with the words of a page as a whole (README, «Повторы и пустые места»): a place kept for a photo that is not there, one fact told again and again, one list shown
 * twice. No browser and no network: `lines` — blocks of text a visitor sees on the page itself, without the header, the footer and buttons (page-probe.mjs, facts).
 */
export const TEXT_LIMITS = {times: 2, words: 3, list: 3};
const THING = "(?:фото|снимк|изображен|картинк|иллюстрац|видео|логотип)[а-я]*";
/** Said to a visitor by a page that is not finished. The first is a thing a real place may have («место для фото у мельницы»): the words of the person let it stand. */
const PLACES = [
  [new RegExp("^[\\d\\s—–.,:()«»-]*(?:здесь\\s+)?место\\s+(?:для|под)\\s+" + THING, "i"), true],
  [new RegExp("(?:здесь|тут|сюда|скоро)[^.!?]{0,30}?(?:будет|будут|появ[а-я]+|встан[а-я]+|добав[а-я]+)[^.!?]{0,30}?" + THING, "i")],
  [new RegExp("(?:^|[^а-я])" + THING + "(?:\\s+[а-я]+){0,3}\\s+(?:скоро\\s+)?(?:будут?\\s+(?:здесь|позже|добавлен|скоро)|появ[а-я]+|добавлю|добавим|добавят|в пути|готов[а-я]+тся)", "i")],
  [/\b(?:image|photo|picture)\s+(?:placeholder|goes here|coming soon)\b|\bplaceholder\b/i],
];
const flat = text => String(text ?? "").toLowerCase().replace(/ё/g, "е");

/** The first words of a place kept for a picture, null — there is none. `said` — the words of the person. */
export function keptPlace(lines, said = "") {
  for (const line of lines) for (const [pattern, his] of PLACES) {
    const m = pattern.exec(flat(line));
    if (m && !(his && flat(said).includes(m[0].replace(/^[^а-я]+/, "")))) return line.slice(0, 90);
  }
  return null;
}

/** Words that carry the sense, as stems of five letters with the place in the text: endings and small words do not hide a repeat. A figure breaks a phrase: prices and hours are alike by right. */
const SMALL = new Set("для под над при или что как это все его она они нас вас вам нам уже еще тоже без про так если чтобы можно".split(" "));
const phrases = line => {
  const out = [];
  let run = [];
  for (const m of flat(line).matchAll(/[a-zа-я]+|\d+|[.!?;:]/g)) {
    if (!/^[a-zа-я]/.test(m[0])) { run = []; continue; }
    if (m[0].length < 3 || SMALL.has(m[0])) continue;
    run = [...run, {stem: m[0].slice(0, 5), from: m.index, to: m.index + m[0].length}].slice(-TEXT_LIMITS.words);
    if (run.length === TEXT_LIMITS.words) out.push({key: run.map(w => w.stem).join(" "), text: line.slice(run[0].from, run.at(-1).to)});
  }
  return out;
};

/** Facts told on one page more than twice: [{text, times}], the most repeated first. `names` — what is right to be repeated: names of works and goods, the address, the hours. */
export function repeats(lines, names = []) {
  const allowed = new Set(names.flatMap(name => phrases(name).map(p => p.key))), found = new Map();
  lines.forEach((line, i) => { for (const p of phrases(line)) if (!allowed.has(p.key)) { const f = found.get(p.key) ?? found.set(p.key, {text: p.text, at: new Set()}).get(p.key); f.at.add(i); } });
  const out = [];
  for (const [key, f] of [...found].filter(([, f]) => f.at.size > TEXT_LIMITS.times).sort((a, b) => b[1].at.size - a[1].at.size)) {
    // «Здании бывшей железнодорожной» and «бывшей железнодорожной кассы» are one repeat.
    const stems = key.split(" ");
    if (out.some(o => stems.filter(s => o.stems.has(s)).length >= 2)) { for (const o of out) if (stems.filter(s => o.stems.has(s)).length >= 2) stems.forEach(s => o.stems.add(s)); continue; }
    out.push({text: f.text, times: f.at.size, stems: new Set(stems)});
  }
  return out.map(({text, times}) => ({text, times}));
}

/** Is a list of goods or services shown twice? How many of its entries stand on the page in more than one row; 0 — it is not. */
export function listTwice(lines, titles) {
  const rows = lines.map(flat), list = [...new Set(titles.map(t => flat(t).trim()).filter(t => t.length > 2))];
  const again = list.filter(t => rows.filter(r => r.startsWith(t) && r.length <= t.length + 40).length > 1).length;
  return again >= TEXT_LIMITS.list && again >= list.length / 2 ? again : 0;
}

/** All of it, in the words of the check (site-rules.mjs, judge): add(level, rule, key, what, fix). */
export function judgeText({lines = [], frames = []}, {said = "", names = [], goods = [], building = false}, view, add) {
  const kept = keptPlace(lines, said);
  if (kept) add("error", "пустое место", "kept", "посетителю видна заглушка вместо фото: «" + kept + "»", "убери её вместе с рамкой: нет фото — нет и места под него, вместо него крупное название, год или цена; о том, что фото можно добавить, скажи человеку в ответе");
  for (const f of frames.slice(0, 2)) add(f.dashed ? "error" : "note", f.dashed ? "пустое место" : "вид: пустая рамка", "frame " + f.what, "пустая рамка " + f.what + " " + f.w + "×" + f.h + ": внутри ничего нет", "убери её или поставь содержание; украшению — aria-hidden=\"true\"");
  // Only of a site that is being made: a small edit is no reason to rewrite what stands, and without the brief nobody knows the names.
  if (view !== "desktop" || !building) return;
  const often = repeats(lines, names);
  if (often.length) add("note", "вид: повторы", "often", "одно и то же больше двух раз: " + often.slice(0, 4).map(f => "«" + f.text + "» — " + f.times).join(", "), "оставь факт там, где он нужнее всего, самое большее в двух местах; остальное убери, не заменяя водой");
  const twice = listTwice(lines, goods);
  if (twice) add("note", "вид: повторы", "list", "список показан дважды: повторяются названий — " + twice, "оставь один список; если приём помогает выбрать, пусть он и будет этим списком");
}
