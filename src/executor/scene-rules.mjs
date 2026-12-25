/**
 * What the person has told of his thing alone, and whether each of it has a place of its own on the site (README, «Сцены»). No browser and no network. The scenes are of
 * the service (SiteBrief::scenes): [{id, fact}]; on the page a section names its scene: data-scene="id".
 */
export const SCENE_LIMITS = {height: 0.25, width: 0.4, words: 0.5, behind: 0.25};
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
/**
 * `scenes` — [{id, fact, scene: "main"|"side"|null}], `found` — [{ids, text, words, w, h, nested, look}] in the order of the pages in the window of a computer (page-probe.mjs, brief), `text` — of the
 * whole site as it opens, `pressed` — [what is seen only after a press, by places]. An error is one thing only: the person has told it and the visitor does not see it — it is nowhere, or a
 * scene is behind a press. How it is shown — a remark: the rounds of correction are for what is wrong.
 */
export function judgeScenes(scenes, found, text, add, pressed = []) {
  // «Кто построил лодки?» has half of the words of the answer: a fact is behind a press when more of it is there than in sight.
  const behind = f => Math.max(0, ...pressed.map(t => shareOf(f.fact, t))), seenPart = f => shareOf(f.fact, text);
  const hidden = scenes.filter(f => f.scene && behind(f) >= SCENE_LIMITS.words && behind(f) - seenPart(f) >= SCENE_LIMITS.behind);
  const lost = scenes.filter(f => !hidden.includes(f) && seenPart(f) < SCENE_LIMITS.words && (f.scene || behind(f) < SCENE_LIMITS.words)), own = scenes.filter(f => f.scene && !lost.includes(f) && !hidden.includes(f)), none = [], small = [];
  if (hidden.length) add("error", "hidden", "главное видно только после нажатия: " + hidden.slice(0, 5).map(f => short(f.fact)).join(", "), "вынеси из раскрывающегося блока на саму страницу, крупно, в раздел с data-scene");
  if (lost.length) add("error", "lost", "на сайте нет того, что рассказал человек: " + lost.slice(0, 5).map(f => short(f.fact)).join(", "), "скажи это его словами: " + (lost.some(f => f.scene) ? "сцене из scenes — свой раздел с data-scene, остальному — место рядом с делом" : "места рядом с делом хватит"));
  const seen = [];
  for (const {id, fact} of own) {
    const best = found.filter(f => f.ids.includes(id)).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (!best) { none.push(fact); continue; }
    seen.push(best);
    if (best.nested) add("note", "together " + id, "сцена " + short(fact) + " вложена в другую", "дай ей своё место");
    if (best.h < SCENE_LIMITS.height || best.w < SCENE_LIMITS.width) small.push(fact);
    if (shareOf(fact, best.text) >= SCENE_LIMITS.words && best.words > 60 + 6 * fact.split(/\s+/).length) add("note", "water " + id, "в разделе о " + short(fact) + " слов намного больше, чем сказал человек: " + best.words, "оставь его слова, лишнее убери");
  }
  if (none.length) add("note", "none", "сказано мимоходом, без своей сцены: " + none.map(short).join(", "), "дай этому раздел с data-scene");
  if (small.length) add("note", "small", "сцена меньше четверти экрана: " + small.map(short).join(", "), "дай больше места: крупный текст, картинка");
  const order = found.filter(f => seen.includes(f)), same = order.filter((f, i) => i && f.look && f.look === order[i - 1].look);
  if (same.length) add("note", "alike", "соседние сцены построены одинаково (" + same.length + ")", "меняй строение: картинка с другой стороны, за текстом или без неё, другая ширина и выравнивание");
  const size = f => f.w * f.h, big = order.map(size).sort((a, b) => b - a);
  if (big.length >= 3 && big[0] < big[Math.floor(big.length / 2)] * 1.25) add("note", "even", "все сцены одного размера, главной не видно", "главную (main) сделай заметно крупнее остальных");
}
