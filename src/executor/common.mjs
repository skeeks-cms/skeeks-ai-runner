import {claimIn, groundOf, keyOf, sentences} from "./claims.mjs";

/**
 * What is known to everybody about the thing — how ash differs from oak, what to take on a river — may be written on the site though the person has not said it (the owner, 26.12.2026). It stands apart
 * from his words: a section of its own, marked data-common="the visitor's question it answers" beside its data-part. In a build in passes only the sections the plan has as such count, a mark alone
 * lets nothing through.
 *
 * A figure is an error when it is a quantity: a price, a term, a size, a share. Counting («три шага», «5 вопросов») and names everybody uses («лист А4») are none; what cannot be told is a remark.
 *
 * In such a section a sentence he has not said is no invention. It becomes one as soon as it speaks for him, gives a figure, promises, or tells a visitor what to do about health or law: an error of
 * the build. What of it is wrong or empty a program cannot tell — other eyes are asked (review.mjs), and the person is always told which sections are not from his words (commonLine).
 */
const FOR_HIM = /(?:^|[^а-я])(мы|нас|нам|нами|наш[а-я]*|я|мне|мой|моя|мое|мои|моих)(?![а-я])|(?:^|[^а-я])(печем|варим|шьем|куем|готовим|продаем|предлагаем|изготавливаем|изготовим|производим|работаем|привозим|доставляем|даем|выдаем|принимаем|отвечаем|ремонтируем|делаем|сделаем|собираем|берем|возим)(?![а-я])/;
const RISKY = /(?:^|[^а-я])(принимайте|пейте|дозиров[а-я]*|вылечи[а-я]*|излечи[а-я]*|лечит|диагноз[а-я]*|снижает давление|без врача|не обращайтесь|подавайте в суд|подайте в суд|можно не платить|не обязаны платить|безопасно для (?:детей|беременных)|не требует разрешения)(?![а-я])/;
const flat = text => String(text ?? "").toLowerCase().replace(/ё/g, "е");
const figures = text => text.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? [];

const UNIT = "%|‰|°|₽|руб[а-я.]*|тыс[а-я.]*|млн|доллар[а-я]*|евро|процент[а-я]*|градус[а-я]*|мм|см|дм|м|м2|м²|м³|км|мг|г|гр|кг|т|мл|л|вт|квт|секунд[а-я]*|мин(?:ут[а-я]*)?|час(?:а|ов|ы)?|сут[а-я]*|дн(?:я|ей|и)|день|недел[а-я]*|месяц[а-я]*|год[а-я]*|лет|раз(?:а)?|метр[а-я]*|сантиметр[а-я]*|километр[а-я]*|литр[а-я]*|килограмм[а-я]*|грамм[а-я]*";
const QUANTITY = new RegExp("\\d[\\d\\s\\u00a0\\u202f.,–—-]*(?:" + UNIT + ")(?![а-яa-z0-9])|(?:№|от|до|за|на|около|примерно|почти|более|менее|больше|меньше|дороже|дешевле)\\s+\\d", "i"), SPELLED = new RegExp("(?:^|[^а-я])(?:дв(?:а|е|ух)|тр(?:и|ех)|четыр[а-я]+|пят(?:ь|и)|шест(?:ь|и)|сем(?:ь|и)|вос(?:е|ь)м[а-я]*|девят(?:ь|и)|десят(?:ь|и|ок)|двадцат[а-я]+|тридцат[а-я]+|сорок|пятьдесят|сто|полтор[а-я]+)(?:[-–\\s]+[а-я]+)?\\s+(?:" + UNIT + ")(?![а-яa-z0-9])");
/** Numbers that measure nothing: a mark in a list, «3 шага», «топ-5», «А4», «М8». */
const counted = text => text.replace(/^\s*\d{1,2}[.)]\s+/, "").replace(/(?:^|[^а-яa-z0-9])[а-яa-z]{1,3}-?\d{1,3}(?![\d%°])/gi, " ").replace(/топ[-\s]?\d{1,2}/gi, " ").replace(/(?<![\d.,])\d{1,2}(?=\s+(?:главн|прост|важн|частн?|основн|полезн|типичн|верн|распростран)?[а-я]*\s*(?:шаг|вопрос|способ|вид|тип|признак|причин|ошиб|правил|совет|отлич|вариант|пункт|част|этап|пример|вещ|момент|свойств|слов|пород|сорт|случа|ответ)[а-я]*)/gi, " ");
/**
 * Why a sentence of such a section is not everybody's knowledge: {why, level: "error"|"note"}; null — it is, or it is his own word.
 */
export function commonTrouble(sentence, ground) {
  const error = why => ({why, level: "error"}), text = flat(sentence), claim = claimIn(sentence, ground), left = counted(text), alien = figures(left).filter(n => !ground.numbers.has(String(Number(n))));
  if (RISKY.test(text)) return error("указание о здоровье, праве или безопасности: скажи, к кому обратиться, а что делать — не советуй");
  if (claim?.kind === "promise") return error("обещание, которого человек не давал");
  if (claim && FOR_HIM.test(text)) return error("говорит от имени хозяина, а он этого не говорил");
  if (alien.length) return QUANTITY.test(left) ? error("величина «" + alien[0] + "», которой человек не называл") : {why: "число «" + alien[0] + "»: проверь, что его знают все", level: "note"};
  return SPELLED.test(left) && claim ? {why: "величина словами: проверь, что её знают все", level: "note"} : null;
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
      const trouble = commonTrouble(sentence, ground), why = trouble?.why;
      if (why) findings.push({id: "common " + keyOf(sentence), level: trouble.level, rule: "бриф: общий раздел", page: part.page, view: null, common: false, brief: true, what: "в разделе из общих знаний — " + why + ": «" + sentence.slice(0, 200) + "»", fix: "скажи то же без «мы», цифр и обещаний или убери"});
    }
  }
  return {parts, keys, findings};
}

/** The line of the answer: always, however good they are. `button` — "now" | "after" | null (everywhere.mjs). */
export function commonLine(s) {
  const list = s.building ? s.common ?? [] : [];
  if (!list.length) return null;
  return "Написано не с ваших слов, это общие сведения: " + list.slice(0, 8).map(c => "«" + c.question.replace(/\s+/g, " ").trim().slice(0, 90) + "» (" + (c.page === "/" ? "главная страница" : "страница «" + String(c.name).slice(0, 40) + "»") + ")").join("; ") + (list.length > 8 ? "; и ещё " + (list.length - 8) : "") + ". Проверьте, согласны ли вы."
    + (s.confirmAll ? " Не нужны — напишите, уберу." : s.commonButton === "now" ? " Убрать эти разделы можно кнопкой ниже." : s.commonButton === "after" ? " Кнопка «Убрать разделы» появится после той, что ниже." : "");
}
