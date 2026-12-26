import {claimIn, groundOf, keyOf, sentences} from "./claims.mjs";

/**
 * What is known to everybody about the thing — how ash differs from oak, what to take on a river — may be written on the site though the person has not said it (the owner, 26.12.2026). It stands apart
 * from his words: a section of its own, marked data-common="the visitor's question it answers" beside its data-part. In a build in passes only the sections the plan has as such count, a mark alone
 * lets nothing through.
 *
 * In such a section a sentence he has not said is no invention. It becomes one as soon as it speaks for him, gives a figure, promises, or tells a visitor what to do about health or law: an error of
 * the build. What of it is wrong or empty a program cannot tell — other eyes are asked (review.mjs), and the person is always told which sections are not from his words (commonLine).
 */
const FOR_HIM = /(?:^|[^а-я])(мы|нас|нам|нами|наш[а-я]*|я|мне|мой|моя|мое|мои|моих)(?![а-я])|(?:^|[^а-я])(печем|варим|шьем|куем|готовим|продаем|предлагаем|изготавливаем|изготовим|производим|работаем|привозим|доставляем|даем|выдаем|принимаем|отвечаем|ремонтируем|делаем|сделаем|собираем|берем|возим)(?![а-я])/;
const RISKY = /(?:^|[^а-я])(принимайте|пейте|дозиров[а-я]*|вылечи[а-я]*|излечи[а-я]*|лечит|диагноз[а-я]*|снижает давление|без врача|не обращайтесь|подавайте в суд|подайте в суд|можно не платить|не обязаны платить|безопасно для (?:детей|беременных)|не требует разрешения)(?![а-я])/;
const flat = text => String(text ?? "").toLowerCase().replace(/ё/g, "е");
const figures = text => text.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? [];

/** Why a sentence of such a section is not everybody's knowledge; null — it is, or it is his own word. */
export function commonTrouble(sentence, ground) {
  const text = flat(sentence), claim = claimIn(sentence, ground), alien = figures(sentence).filter(n => !ground.numbers.has(String(Number(n))));
  if (RISKY.test(text)) return "указание о здоровье, праве или безопасности: скажи, к кому обратиться, а что делать — не советуй";
  if (claim?.kind === "promise") return "обещание, которого человек не давал";
  if (alien.length) return "цифра «" + alien[0] + "», которой человек не называл";
  return claim && FOR_HIM.test(text) ? "говорит от имени хозяина, а он этого не говорил" : null;
}

/** Sections of the plan that are of common knowledge: {id: question}; null — there is no plan, a mark on the page is enough. */
export const plannedCommon = plan => plan ? new Map(plan.pages.flatMap(page => page.sections.filter(part => part.common).map(part => [part.id, part.common]))) : null;

/**
 * `found` — [{id, question, lines, page, name}] of all pages (page-probe.mjs, commonParts). {parts — those that count, keys — of their lines, left out of what is compared with his words (claims.mjs),
 * findings}.
 */
export function judgeCommon(found, plan, texts) {
  const planned = plannedCommon(plan), ground = groundOf(texts), parts = found.filter(c => c.id && String(c.question).trim().length >= 8 && (!planned || planned.has(c.id))), keys = new Set(), findings = [];
  for (const part of parts) for (const line of part.lines) {
    keys.add(keyOf(line));
    for (const sentence of sentences(line)) {
      const why = commonTrouble(sentence, ground);
      if (why) findings.push({id: "common " + keyOf(sentence), level: "error", rule: "бриф: общий раздел", page: part.page, view: null, common: false, brief: true, what: "в разделе из общих знаний — " + why + ": «" + sentence.slice(0, 200) + "»", fix: "скажи то же без «мы», цифр и обещаний или убери"});
    }
  }
  return {parts, keys, findings};
}

/** The line of the answer: always, however good they are. `button` — "now" | "after" | null (everywhere.mjs). */
export function commonLine(s) {
  const list = s.building ? s.common ?? [] : [];
  if (!list.length) return null;
  return "Написано не с ваших слов, это общие сведения: " + list.slice(0, 8).map(c => "«" + c.question.replace(/\s+/g, " ").trim().slice(0, 90) + "» (" + (c.page === "/" ? "главная страница" : "страница «" + String(c.name).slice(0, 40) + "»") + ")").join("; ") + (list.length > 8 ? "; и ещё " + (list.length - 8) : "") + ". Проверьте, согласны ли вы."
    + (s.commonButton === "now" ? " Убрать эти разделы можно кнопкой ниже." : s.commonButton === "after" ? " Кнопка «Убрать разделы» появится после той, что ниже." : "");
}
