/**
 * What the person has told of his thing alone, and whether each of it has a place of its own on the site (README, «Сцены»). No browser and no network. The scenes are of
 * the service (SiteBrief::scenes): [{id, fact}]; on the page a section names its scene: data-scene="id".
 */
export const SCENE_LIMITS = {height: 0.25, width: 0.4, words: 0.5};
const EMPTY = new Set("чтобы который которая которое которые через после перед когда всегда очень можно нужно будет есть быть была было были этого этот этой каждый каждая каждое каждую также только если".split(" "));
export const stemsOf = text => [...new Set(String(text ?? "").toLowerCase().replace(/ё/g, "е").match(/[a-zа-я]{4,}|\d+/g) ?? [])].filter(w => !EMPTY.has(w)).map(w => w.slice(0, 5));
/** What part of the words of one text is in another. */
export const shareOf = (text, where) => { const list = stemsOf(text), have = new Set(stemsOf(where)); return list.length ? list.filter(w => have.has(w)).length / list.length : 1; };

/** Sentences that are an order or a question to the assistant, not a word about the thing. */
const ORDER = /(^|[^а-я])(сайт|страниц|страничк|сдела|собер|покаж|добав|убер|постав|подтвер|хочу|хотел|хочется|нужен|нужн|пусть|давай|решай|спасибо|привет|здравствуй|можешь|телефон|почт|адрес|цвет|шрифт|картин|фото|логотип)/i;
/** What he has told in the chat and the brief says nothing of: whole sentences, each worth a line of content.facts. `fields` — values of the brief as text. */
export function untold(words, fields) {
  const out = [];
  for (const sentence of words.join("\n").split(/[.!;\n]+|\?(?=\s|$)/)) {
    const text = sentence.trim();
    if (stemsOf(text).length < 3 || text.length > 400 || /[{}<>\\=]|:\/\//.test(text) || ORDER.test(text.toLowerCase().replace(/ё/g, "е")) || shareOf(text, fields) >= 0.5) continue;
    out.push(text.slice(0, 200));
  }
  return [...new Set(out)].slice(0, 8);
}

const short = text => "«" + String(text).replace(/\s+/g, " ").trim().slice(0, 90) + "»";
/** `found` — [{ids, text, words, w, h, nested}] of all pages in the window of a computer (page-probe.mjs, brief). `add(level, key, what, fix)`. */
export function judgeScenes(scenes, found, add) {
  const none = [], small = [], strange = [];
  for (const {id, fact} of scenes) {
    const mine = found.filter(f => f.ids.includes(id));
    if (!mine.length) { none.push(fact); continue; }
    const best = mine.sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (best.ids.length > 1 || best.nested) { add("error", "together " + id, "факт " + short(fact) + " сложен в один раздел с другим", "дай каждому свой раздел с data-scene"); continue; }
    if (best.h < SCENE_LIMITS.height || best.w < SCENE_LIMITS.width) small.push(fact);
    if (shareOf(fact, best.text) < SCENE_LIMITS.words) strange.push(fact);
    else if (best.words > 60 + 6 * fact.split(/\s+/).length) add("note", "water " + id, "в разделе о " + short(fact) + " слов намного больше, чем сказал человек: " + best.words, "оставь его слова, лишнее убери");
  }
  if (none.length) add("error", "none", "нет раздела для того, что рассказал человек: " + none.slice(0, 5).map(short).join(", "), "каждому факту — своя сцена: раздел с data-scene из scenes, заголовком и своим строением");
  if (small.length) add("error", "small", "сказано мимоходом, раздел меньше четверти экрана: " + small.slice(0, 5).map(short).join(", "), "дай этому место: крупный текст, картинка, своё строение");
  if (strange.length) add("error", "words", "в разделе нет самих слов факта: " + strange.slice(0, 5).map(short).join(", "), "скажи это его словами");
}
