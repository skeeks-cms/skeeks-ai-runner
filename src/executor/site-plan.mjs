import {commonIdea} from "./brief.mjs";
import {artSchema, artTroubles, cleanArt} from "./art.mjs";
import {heroSchema, heroTroubles, openStyles, styleAsked, stylesSchema, styleTroubles, COUNT} from "./style.mjs";
import {questionOf} from "./review.mjs";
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
/** Questions of a visitor a plan must have thought of. Sections have no such number: a question may be closed by a section there is already, by the owner or by nothing. */
const VISITOR = 3;
/** From so many sections a page needs the action beside the decision and a menu. */
export const LONG = 4;
/** Questions to the person at once. */
const ASKS = 3;
const ID = /^[a-z][a-z0-9-]{1,29}$/;
const text = maxLength => ({type: "string", maxLength});
const object = (properties, required) => ({type: "object", additionalProperties: false, properties, required});
export const planSchema = object({
  sample: {type: "array", maxItems: 8, items: text(200), description: "Есть образец — его приёмы словами («товар в разрезе, начинка переключается»), а не вид, тексты и цвета"},
  ideas: {type: "array", minItems: 3, maxItems: 3, items: object({idea: text(300), gives: text(300)}, ["idea", "gives"]), description: "Три главные сцены из дела человека: idea — что на экране, gives — что посетитель поймёт, выберет или сделает"},
  chosen: {type: "integer", minimum: 1, maximum: 3}, why: text(400), art: artSchema,
  pages: {type: "array", minItems: 1, maxItems: 12, items: object({name: text(100), question: {...text(200), description: "Вопрос посетителя, на который отвечает страница"},
    sections: {type: "array", minItems: 1, maxItems: 20, items: object({id: {...text(30), description: "латиницей; на странице раздел помечен data-part=\"id\""}, facts: {type: "array", maxItems: 20, items: text(60)}, common: {...text(200), description: "Раздел из общих знаний о предмете, а не со слов человека: вопрос посетителя, на который он отвечает"},
      move: {...text(300), description: "Приём раздела одной фразой: чем показан факт"}, script: {...text(300), description: "Только если посетитель сам двигает, считает или выбирает и на CSS этого не сделать: что он делает и что меняется (навык page_script)"}, picture: {...text(300), description: "Только если картинка делает факт видимым: что на ней; дело о занятии — люди за ним, со спины или издали"},
      act: {...text(120), description: "Только там, где посетитель уже решился: какое действие стоит прямо в разделе («Позвонить и записаться»)"}}, ["id", "move"])}}, ["name", "question", "sections"])},
  glance: {type: "array", minItems: 1, maxItems: 5, description: "Что решает с первого взгляда и видно на первом экране главной коротко; подробно — в своём разделе", items: object({fact: {...text(60), description: "id сцены или поле брифа"}, say: {...text(100), description: "как это сказано на экране, словами человека («от 120 ₽ за буханку»)"}}, ["fact", "say"])},
  visitor: {type: "array", minItems: VISITOR, maxItems: 24, description: "Что посетитель спросит по порядку, пока решается, и чем каждый вопрос закрыт", items: object({question: {...text(200), description: "Вопрос его словами"},
    by: {enum: ["section", "ask", "nothing"], description: "section — отвечает раздел плана, из фактов или из общих знаний; ask — ответ знает только хозяин; nothing — осознанно без ответа"},
    sections: {type: "array", maxItems: 4, items: text(30), description: "section: id разделов, где ответ"}, ask: {...text(200), description: "ask: вопрос хозяину, готовая фраза на «вы» со знаком вопроса. Он ответит, если захочет, сборка его не ждёт"}, why: {...text(200), description: "nothing: почему ответ не нужен"}}, ["question", "by"])},
}, ["ideas", "chosen", "why", "pages", "glance", "visitor"]);

/** With «Показать варианты и спросить меня» there are three hands instead of one, and the first picture they are shown on. */
export const planSchemaOf = s => { if (!styleAsked(s)) return planSchema; const {art, ...properties} = planSchema.properties; return {...planSchema, properties: {...properties, styles: stylesSchema(COUNT), hero: heroSchema}, required: [...planSchema.required, "styles", "hero"]}; };

const has = value => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length);
/** What a section may stand on: {code: how many facts there are in it}. */
export function factsOf(b) {
  const out = new Map((b.scenes ?? []).map(f => [String(f.id), 1]));
  for (const [field, f] of Object.entries(b.fields ?? {})) if (/^(about|goal|contact|content)\./.test(field) && has(f?.value)) out.set(field, Array.isArray(f.value) ? f.value.length : 1);
  return out;
}

export const alike = (a, b) => shareOf(a, b) >= 0.8 && shareOf(b, a) >= 0.8;
/** {hard: [what makes it no plan], soft: [what could be better]}. `words` — of the person. */
export function planTroubles(plan, b, words, scripts = true, asked = false) {
  const hard = [], soft = [], questions = [], known = factsOf(b), used = new Set(), ids = new Set(), scenes = b.off?.includes("scenes") ? [] : b.scenes ?? [];
  const filled = (value, least) => typeof value === "string" && value.trim().length >= least;
  if (!plan || !Array.isArray(plan.ideas) || plan.ideas.length !== 3 || !plan.ideas.every(i => filled(i?.idea, 12) && filled(i?.gives, 8))) hard.push("ideas — ровно три сцены, у каждой idea и gives");
  else {
    if (plan.ideas.some((one, i) => plan.ideas.slice(0, i).some(other => alike(one.idea, other.idea)))) soft.push("две сцены в ideas — одна и та же мысль");
    if (![1, 2, 3].includes(plan.chosen) || !filled(plan.why, 12)) hard.push("chosen — номер выбранной сцены от 1 до 3, why — почему она");
    else { const common = commonIdea(plan.ideas[plan.chosen - 1].idea, b.common ?? [], words); if (common) soft.push("главная сцена: " + common); }
  }
  if (!Array.isArray(plan?.pages) || !plan.pages.length) return {hard: [...hard, "pages — страницы с разделами, первая — главная"], soft};
  hard.push(...(asked ? [...styleTroubles(plan.styles, b), ...heroTroubles(plan.hero, plan.styles, b)] : artTroubles(plan.art, b)));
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
  const asks = [], answers = new Set();
  if (!Array.isArray(plan.visitor) || plan.visitor.length < VISITOR) hard.push("visitor — не меньше " + VISITOR + " вопросов, которые посетитель задаст, прежде чем решиться, и чем закрыт каждый");
  else for (const [i, v] of plan.visitor.entries()) {
    const at = "visitor, " + (i + 1) + "-й: ";
    if (!filled(v?.question, 4)) hard.push(at + "question — вопрос посетителя");
    else if (v.by === "section") {
      const where = Array.isArray(v.sections) ? v.sections.map(String) : [], lost = where.filter(id => !ids.has(id));
      if (!where.length || lost.length) hard.push(at + (lost.length ? "раздела " + lost.map(id => id.slice(0, 30)).join(", ") + " в плане нет" : "sections — в каких разделах ответ"));
      where.forEach(id => answers.add(id));
    }
    else if (v.by === "ask") { if (questionOf(v)) asks.push(v); else hard.push(at + "ask — вопрос хозяину одной фразой, со знаком вопроса"); }
    else if (v.by !== "nothing") hard.push(at + "by — section, ask или nothing");
    else if (!filled(v.why, 12)) hard.push(at + "why — почему посетителю хватит и без ответа");
  }
  // A section nobody has asked for is what makes a site long and says nothing.
  const idle = [...ids].filter(id => !answers.has(id));
  if (answers.size && idle.length) soft.push("на какой вопрос посетителя отвечают " + idle.slice(0, 6).join(", ") + ": добавь вопрос в visitor или убери раздел, а факт отдай соседнему");
  if (!Array.isArray(plan.glance) || !plan.glance.length || !plan.glance.every(g => filled(g?.say, 2))) hard.push("glance — что с первого взгляда решает посетитель: от одного до пяти, у каждого fact и say");
  else { const alien = plan.glance.filter(g => !known.has(String(g.fact))); if (alien.length) hard.push("glance: таких фактов в брифе нет — " + alien.map(g => String(g.fact).slice(0, 40)).join(", ")); }
  // On a short site the one button is always near.
  if (b.act !== "look") for (const page of plan.pages) if ((page?.sections?.length ?? 0) >= LONG && !page.sections.slice(1).some(part => filled(part?.act, 4))) soft.push("страница «" + String(page.name).slice(0, 60) + "»: действие только в начале. Где посетитель решается — впиши этому разделу act");
  if (asks.length > ASKS) soft.push("вопросов хозяину " + asks.length + ", а он ответит на " + ASKS + ": оставь те, без которых посетитель не решится");
  const forgotten = scenes.filter(f => !used.has(String(f.id)));
  if (forgotten.length) hard.push("в плане нет того, что рассказал человек: " + forgotten.slice(0, 8).map(f => f.id + " «" + String(f.fact).slice(0, 70) + "»").join("; "));
  return {hard, soft};
}

/** What the person has named a price for, in his own words: a price of nobody knows what is the first thing a visitor asks about. */
export function pricesOf(b) {
  const out = [], walk = v => { if (Array.isArray(v)) v.forEach(walk); else { const line = (v && typeof v === "object" ? Object.values(v).filter(x => ["string", "number"].includes(typeof x)).join(" — ") : String(v ?? "")).replace(/\s+/g, " ").trim(); if (/\d\s*(₽|руб|р\.)/i.test(line) || /\d/.test(v?.price ?? "")) out.push(line.slice(0, 160)); } };
  for (const [field, f] of Object.entries(b?.fields ?? {})) if (/^content\./.test(field)) walk(f?.value);
  return [...new Set(out)].slice(0, 8);
}

/**
 * Nothing but his own facts: it may be so, but it is what a plan says that has not looked (proba-27: the comparison of the routes, the course of the day, what to take came only when asked for, by an order
 * of its own for 3.6 million units). Asked once, the same plan is taken then.
 */
const unasked = (plan, b) => {
  const common = new Set(plan.pages.flatMap(page => page.sections.filter(part => part.common).map(part => part.id)));
  if (common.size) return null;
  const prices = pricesOf(b);
  // A page of one person and an invitation are short, and should be.
  if (["resume", "portfolio", "event"].includes(b.kind) && !prices.length) return null;
  return "В плане нет ни одного раздела из общих знаний: человеку, который здесь впервые, отвечают одни факты. Проверь план его глазами: чем варианты отличаются и какой ему; как всё проходит по шагам; что подготовить; чего он опасается и о чём постесняется спросить. Дело другое — и вопросы другие." + (prices.length ? " У каждой ли цены сказано, за что она и на скольких: " + prices.map(p => "«" + p + "»").join("; ") + "?" : "") +
    " Что он спросит, прежде чем решиться, а в словах человека ответа нет? Такой вопрос закрой: общеизвестное о предмете — раздел с common, знает только хозяин — by: ask, не нужно — by: nothing и why. Правда ничего не нужно — пришли тот же план, он будет принят";
};

/** The tool: {text} or {refused}. The plan accepted is s.passes.plan. */
export function sitePlan(s, plan, words, {note}) {
  const p = s.passes;
  if (!p) return {refused: "План нужен только при сборке сайта: сначала site_brief с build: true."};
  if (p.now !== "plan") return {refused: "План уже принят, сборка идёт по нему. Продолжай свой заход."};
  const asked = styleAsked(s), {hard, soft} = planTroubles(plan, s.brief, words, !!s.scripts && !s.scripts.off, asked), tries = p.planTries = (p.planTries ?? 0) + 1;
  // Sent back for its quality alone, it is still a plan: kept in case the engine hands in no other (planReturned).
  if (!hard.length) p.returned = plan;
  if (hard.length || (soft.length && tries <= PATIENCE)) return {refused: "План не принят: " + [...hard, ...soft].slice(0, 12).join("; ") + ". Факты, на которых может стоять раздел: " + [...factsOf(s.brief).keys()].join(", ") + ". Исправь и пришли снова целиком."};
  const missed = !soft.length && !p.planAsked ? unasked(plan, s.brief) : null;
  if (missed) { p.planAsked = true; return {refused: missed + "."}; }
  accept(s, plan, note);
  return {text: "План принят. Больше в этом заходе ничего не делай: закончи ответ одной строкой, следующий заход начнёт программа."};
}

/** The pass is over and no plan is accepted: the last one that had remarks and no refusal is taken as it is — a site without any plan is worse. Looked at again, the brief may have grown since. */
export function planReturned(s, words, {note}) {
  const p = s.passes, plan = p.returned;
  if (p.plan || !plan || planTroubles(plan, s.brief, words, !!s.scripts && !s.scripts.off, styleAsked(s)).hard.length) return false;
  accept(s, plan, note);
  return true;
}

function accept(s, plan, note) {
  const p = s.passes, asked = styleAsked(s);
  delete p.returned;
  p.plan = {sample: plan.sample ?? [], ideas: plan.ideas, chosen: plan.chosen, why: plan.why, art: !asked && s.brief.look?.manner ? cleanArt(plan.art) : null, pages: plan.pages, glance: plan.glance, visitor: plan.visitor};
  p.style = asked ? {...openStyles(plan.hero, plan.styles), glance: plan.glance.map(g => g.say)} : null;
  p.questions = [...new Set(plan.visitor.filter(v => v.by === "ask").map(questionOf))].slice(0, ASKS);
  note("План готов: " + plan.pages.map(page => page.name.trim() + " — разделов " + page.sections.length).join(", ").slice(0, 300));
}

/** The plan in words for the next passes. */
export const planText = plan => plan ? JSON.stringify({scene: plan.ideas[plan.chosen - 1], why: plan.why, ...(plan.art ? {art: plan.art} : {}), ...(plan.glance ? {glance: plan.glance} : {}), pages: plan.pages, ...(plan.visitor ? {visitor: plan.visitor.filter(v => v.by === "section").map(v => ({question: v.question, sections: v.sections}))} : {}), ...(plan.sample?.length ? {sample: plan.sample} : {})}) : "Плана нет: иди от фактов брифа.";
