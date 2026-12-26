import {commonIdea} from "./brief.mjs";
import {shareOf} from "./scene-rules.mjs";

/**
 * The plan of a site made in passes (README, «Сборка в заходах»): data, not a text. The engine writes it before the first change of the site, the program
 * takes it only when it stands on what the person has told: every section names its facts — a scene of the brief by its id or a field of the brief by its name —, no
 * scene is forgotten, neighbours are not made the same way, a page of its own has at least PAGE_FACTS grounds, one of them his. A section may stand on what is known to everybody about the thing
 * instead (common.mjs): then it names the question it answers. The number of sections and pages is nobody's aim.
 */
export const PAGE_FACTS = 3;
/** What is only a matter of quality is asked for this many times: an engine that cannot do better must not lose the site over it. */
const PATIENCE = 3;
const ID = /^[a-z][a-z0-9-]{1,29}$/;
const text = maxLength => ({type: "string", maxLength});
const object = (properties, required) => ({type: "object", additionalProperties: false, properties, required});
export const planSchema = object({
  sample: {type: "array", maxItems: 8, items: text(200), description: "Есть образец — его приёмы словами («товар в разрезе, начинка переключается»), а не вид, тексты и цвета"},
  ideas: {type: "array", minItems: 3, maxItems: 3, items: object({idea: text(300), gives: text(300)}, ["idea", "gives"]), description: "Три главные сцены из дела человека: idea — что на экране, gives — что посетитель поймёт, выберет или сделает"},
  chosen: {type: "integer", minimum: 1, maximum: 3}, why: text(400),
  pages: {type: "array", minItems: 1, maxItems: 12, items: object({name: text(100), question: {...text(200), description: "Вопрос посетителя, на который отвечает страница"},
    sections: {type: "array", minItems: 1, maxItems: 20, items: object({id: {...text(30), description: "латиницей; на странице раздел помечен data-part=\"id\""}, facts: {type: "array", maxItems: 20, items: text(60)}, common: {...text(200), description: "Раздел из общих знаний о предмете, а не со слов человека: вопрос посетителя, на который он отвечает"},
      move: {...text(300), description: "Приём раздела одной фразой: чем показан факт"}, script: {...text(300), description: "Только если посетитель сам двигает, считает или выбирает и на CSS этого не сделать: что он делает и что меняется (навык page_script)"}, picture: {...text(300), description: "Только если картинка делает факт видимым: что на ней"}}, ["id", "move"])}}, ["name", "question", "sections"])},
  ask: {type: "array", maxItems: 3, items: text(200), description: "До трёх вопросов человеку: чего не хватает, чтобы сайт убедил. Он ответит, если захочет, сборка его не ждёт"},
}, ["ideas", "chosen", "why", "pages"]);

const has = value => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length);
/** What a section may stand on: {code: how many facts there are in it}. */
export function factsOf(b) {
  const out = new Map((b.scenes ?? []).map(f => [String(f.id), 1]));
  for (const [field, f] of Object.entries(b.fields ?? {})) if (/^(about|goal|contact|content)\./.test(field) && has(f?.value)) out.set(field, Array.isArray(f.value) ? f.value.length : 1);
  return out;
}

export const alike = (a, b) => shareOf(a, b) >= 0.8 && shareOf(b, a) >= 0.8;
/** {hard: [what makes it no plan], soft: [what could be better]}. `words` — of the person. */
export function planTroubles(plan, b, words, scripts = true) {
  const hard = [], soft = [], questions = [], known = factsOf(b), used = new Set(), ids = new Set(), scenes = b.off?.includes("scenes") ? [] : b.scenes ?? [];
  const filled = (value, least) => typeof value === "string" && value.trim().length >= least;
  if (!plan || !Array.isArray(plan.ideas) || plan.ideas.length !== 3 || !plan.ideas.every(i => filled(i?.idea, 12) && filled(i?.gives, 8))) hard.push("ideas — ровно три сцены, у каждой idea и gives");
  else {
    if (plan.ideas.some((one, i) => plan.ideas.slice(0, i).some(other => alike(one.idea, other.idea)))) soft.push("две сцены в ideas — одна и та же мысль");
    if (![1, 2, 3].includes(plan.chosen) || !filled(plan.why, 12)) hard.push("chosen — номер выбранной сцены от 1 до 3, why — почему она");
    else { const common = commonIdea(plan.ideas[plan.chosen - 1].idea, b.common ?? [], words); if (common) soft.push("главная сцена: " + common); }
  }
  if (!Array.isArray(plan?.pages) || !plan.pages.length) return {hard: [...hard, "pages — страницы с разделами, первая — главная"], soft};
  const listed = b.fields?.["pages.list"]?.from === "said" ? b.fields["pages.list"].value : [];
  for (const [number, page] of plan.pages.entries()) {
    const name = "«" + String(page?.name ?? number + 1).slice(0, 60) + "»";
    if (!filled(page?.name, 2) || !filled(page?.question, 8) || !Array.isArray(page?.sections) || !page.sections.length) { hard.push("страница " + name + ": нужны name, question и sections"); continue; }
    const own = new Set();
    let shared = 0;
    for (const [i, part] of page.sections.entries()) {
      if (!ID.test(part?.id ?? "")) { hard.push(name + ": id раздела — латинские буквы, цифры и дефис"); continue; }
      if (ids.has(part.id)) hard.push("раздел " + part.id + " назван дважды");
      ids.add(part.id);
      if (part.script !== undefined && !filled(part.script, 12)) hard.push(part.id + ": script — что посетитель делает руками и что от этого меняется");
      else if (part.script && !scripts) hard.push(part.id + ": скриптов на этом сайте нет, покажи приём на CSS (radio, details, :has) и убери script");
      if (!filled(part.move, 10)) hard.push(part.id + ": move — приём раздела одной фразой");
      const facts = Array.isArray(part.facts) ? part.facts.map(String) : [], alien = facts.filter(f => !known.has(f));
      if (part.common !== undefined && !filled(part.common, 12)) hard.push(part.id + ": common — вопрос посетителя, на который отвечает раздел");
      else if (part.common) { shared++; if (questions.some(q => alike(q, part.common))) soft.push(part.id + ": на этот вопрос уже отвечает другой раздел"); questions.push(part.common); }
      if (!facts.length && !part.common) hard.push(part.id + ": не сказано, на каких фактах он стоит (facts), или на какой вопрос отвечает из общих знаний (common)");
      if (alien.length) hard.push(part.id + ": таких фактов в брифе нет — " + alien.slice(0, 5).join(", "));
      for (const f of facts) if (known.has(f)) { used.add(f); own.add(f); }
      if (i && typeof part.move === "string" && alike(part.move, String(page.sections[i - 1].move ?? ""))) soft.push("соседние разделы " + page.sections[i - 1].id + " и " + part.id + " показаны одним приёмом");
    }
    const count = [...own].reduce((sum, f) => sum + known.get(f), 0);
    if (number && !listed.some(l => String(l).toLowerCase() === page.name.trim().toLowerCase())) {
      if (!count) soft.push("страница " + name + " вся из общих знаний, а человек её не просил: дай ей хотя бы один его факт или сделай разделом");
      else if (count + shared < PAGE_FACTS) soft.push("страница " + name + " держится на " + (count + shared) + " опорах: это раздел, а не страница");
    }
  }
  const forgotten = scenes.filter(f => !used.has(String(f.id)));
  if (forgotten.length) hard.push("в плане нет того, что рассказал человек: " + forgotten.slice(0, 8).map(f => f.id + " «" + String(f.fact).slice(0, 70) + "»").join("; "));
  return {hard, soft};
}

/** The tool: {text} or {refused}. The plan accepted is s.passes.plan. */
export function sitePlan(s, plan, words, {note}) {
  const p = s.passes;
  if (!p) return {refused: "План нужен только при сборке сайта: сначала site_brief с build: true."};
  if (p.now !== "plan") return {refused: "План уже принят, сборка идёт по нему. Продолжай свой заход."};
  const {hard, soft} = planTroubles(plan, s.brief, words, !!s.scripts && !s.scripts.off), tries = p.planTries = (p.planTries ?? 0) + 1;
  if (hard.length || (soft.length && tries <= PATIENCE)) return {refused: "План не принят: " + [...hard, ...soft].slice(0, 12).join("; ") + ". Факты, на которых может стоять раздел: " + [...factsOf(s.brief).keys()].join(", ") + ". Исправь и пришли снова целиком."};
  p.plan = {sample: plan.sample ?? [], ideas: plan.ideas, chosen: plan.chosen, why: plan.why, pages: plan.pages};
  p.questions = [...new Set((Array.isArray(plan.ask) ? plan.ask : []).filter(q => typeof q === "string" && q.trim().length >= 8).map(q => q.replace(/\s+/g, " ").trim().slice(0, 200)))].slice(0, 3);
  note("План готов: " + plan.pages.map(page => page.name.trim() + " — разделов " + page.sections.length).join(", ").slice(0, 300));
  return {text: "План принят. Больше в этом заходе ничего не делай: закончи ответ одной строкой, следующий заход начнёт программа."};
}

/** The plan in words for the next passes. */
export const planText = plan => plan ? JSON.stringify({scene: plan.ideas[plan.chosen - 1], why: plan.why, pages: plan.pages, ...(plan.sample?.length ? {sample: plan.sample} : {})}) : "Плана нет: иди от фактов брифа.";
