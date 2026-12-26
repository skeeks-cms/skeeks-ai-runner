import {numbersIn} from "./brief.mjs";
import {keptPlace} from "./text-rules.mjs";

/**
 * What the site says of the person and he has not (README, «Чего человек не говорил»; trials of 26.12.2026: «окошко с металлическим лотком», «можно попросить конкретную лодку»). Phones, hours and
 * figures are compared elsewhere; here are sentences. No browser, no network, no model: words of a sentence beside the words of the person, by their stems.
 *
 *   promise  a visitor will come and ask for it: an error of the build, until it is gone or its ground is named;
 *   fact     what he does, has or how it is made;
 *   mood     smells, light, silence — the last in every list.
 *
 * A program cannot tell a paraphrase from an invention, so facts and moods are given back to the engine once and never hold the build; what is left is told to the person.
 */
export const CLAIM_LIMITS = {alien: 2, share: 0.4, given: 12, told: 5, errors: 6};
const flat = text => String(text ?? "").toLowerCase().replace(/ё/g, "е");
/** The same said by another word: «в конце» and «на финише», «назад» and «обратно». */
const SAME = {фини: "конц", коне: "конц", обра: "наза", возв: "забр", верн: "забр", заби: "забр", забе: "забр", собс: "сами", имя: "имен", трех: "три", троя: "три", трои: "три", выда: "дает", отда: "дает", даем: "дает"};
const stem = word => SAME[word.slice(0, 4)] ?? word.slice(0, 4);
const EMPTY = new Set("чтобы который которая которое которые через после перед когда всегда очень будет есть быть была было были этого этот этой эти этом каждый каждая каждое каждую также только если даже того тому них него нее".split(" "));
/** Words of the talk with a visitor and the joints of a sentence: they claim nothing about the thing. */
const FREE = new RegExp("^(?:позвон|звон|напиш|напис|связат|свяж|выбер|выбир|назов|назва|посмот|смотр|откро|узна|приход|прид|приез|заход|зайд|подроб|контак|главн|страни|вопрос|отве|телеф|почт|адрес|час(?:а|ы|ов|ам)?$|врем|добра|пройт|пройд|найт|найд|хот|може|можно|сможе|нужн|вас$|вам$|ваш|здес|прям|сраз|пока|ниже|выше|кажд|один|одна|одну|перв|сам(?:а|о|и|ого|ой|ых)?$|свой|свое|своя|свои|своих|своем|своим|наш|тоже|просто|внутр|снова|потом|сначал|дальш|сегод|день|дня$|дней|цен[аыуе]?$|стоим|сайт|челов|люди|людей|гост|мест|вмест|уже|либо|кроме|около|между|любо|всей|всем|всех|весь|ради|плюс|вниз|вверх|удобн|понят|видно)");
const HARD = /(?:^|[^а-я])(гарант[а-я]*|бесплатн[а-я]*|даром|в подарок|подар(?:им|ок|ки)|скидк[а-я]*|рассрочк[а-я]*|в кредит|доставк[а-я]*|доставим|доставля[а-я]*|круглосуточн[а-я]*|без предоплат[а-я]*|вернем деньги|возврат денег|без очеред[а-я]*|страху(?:ем|ют)|застрахован[а-я]*)(?![а-я])/;
const SOFT = /(?:^|[^а-я])(можно|можете|сможете|успеете|даем|дадим|отдаем|отдадим|выдаем|выдадим|обеща[а-я]*|поможем|помогаем|ответим|отвечаем|подбер[а-я]*|подбираем|сделаем|подготовим)(?![а-я])/;
/** The act itself is the promise, however short the sentence: he has never named it. */
const ACT = /(?:^|[^а-я])(привез[а-я]*|привозим|приедем|подвез[а-я]*|перезвоним|обменяем|заменим|забронируем|отложим|вернем|возвращаем)(?![а-я])/;
/** «Можно позвонить» promises nothing. */
const CALLING = /(можно|можете|сможете)\s+(?:нам\s+|мне\s+|просто\s+|также\s+)?(?:по|на)?(?:звон|пис)[а-я]*/g;
const ORDERS = /^(?:позвоните|напишите|выберите|выбирайте|откройте|назовите|посмотрите|смотрите|приходите|заходите|приезжайте|узнайте|спросите|уточните|расскажите|звоните|пишите|оставьте|нажмите|вернитесь)(?![а-я])/;
/**
 * What a place is like is known to him alone, however common it sounds: «Идёте по течению» on the site of a man who has only said «назад грести не надо» (proba-27). A visitor plans by it. Short sentences
 * count too, a section of common knowledge does not cover it; «если дует ветер» claims nothing.
 */
const SITE = /(?:^|[^а-я])((?<!в )течени(?:е|я|ю|ем|и)|глубин[а-я]*|мелководь[а-я]*|неглубок[а-я]*|перекат[а-я]*|дно|дна|парковк[а-я]*|парковаться|стоянк[а-я]*|остановк[а-я]*|автобус[а-я]*|электричк[а-я]*|метро|туалет[а-я]*|душ|душев[а-я]*|раздевалк[а-я]*|розетк[а-я]*|вай-?фай|wi-?fi|пляж[а-я]*|тенист[а-я]*|безлюдн[а-я]*|безопасн[а-я]*)(?![а-я])/, OPEN = /\?\s*$|(?:^|[^а-я])(?:если|бывает|уточн[а-я]*|спросите|узнайте|вдруг|возможно|обычно)(?![а-я])/;
export function placeGuess(sentence, ground) {
  const text = flat(sentence), word = OPEN.test(text) ? null : SITE.exec(text)?.[1];
  // «В течение часа» is no word about a river.
  const told = word && (word.startsWith("течени") ? /(?<!в )течени/.test(ground.given) : ground.stems.has(stem(word)) || ground.given.includes(word.slice(0, 5)));
  return word && !told ? {kind: "fact", text: sentence, word, place: true} : null;
}
const MOOD = /пахн|аромат|запах|уют|тепл(?:о|ая|ый|ое)|тих(?:о|ая|ий|ое)|атмосфер|душевн|спокойн(?:ый|ая|ое|ые) (?:свет|мест|утр|вечер)|свет у окна|сует|пафос|напускн|важност|честн|настроен|неспешн|ладони|дышит/;
const DOES = /(?:^|[^а-я])(?:мы|я|наш[а-я]*|у нас|мой|моя|мое|мои)(?![а-я])|[а-я]{2,}(?:аем|яем|уем|аю|яю|ирую|ашу)(?![а-я])|(?:вар|гото|готов|стро|дерз|держ|воз|уч|суш|шь|леп|пил)им(?![а-я])|печем|(?:сво|на)им (?:рук|сил)/;

const wordsOf = text => (flat(text).match(/[a-zа-я]{4,}/g) ?? []).filter(w => !EMPTY.has(w));
export const sentences = line => line.split(/(?<=[.!?…])\s+(?=[А-ЯЁA-Z«„"\d])/).map(s => s.trim()).filter(Boolean);

/** What the words of the person give: stems and numbers. */
export function groundOf(texts) {
  const text = texts.join("\n");
  return {stems: new Set((flat(text).match(/[a-zа-я]{3,}/g) ?? []).map(stem)), numbers: numbersIn(text).all,
    // «Доставка не нужна» is no word for a delivery.
    given: flat(text).split(/[.!?;\n]+/).filter(s => !/не (?:нужн|надо|делаем|бывает|даем|возим)|(?:^|[^а-я])нет(?![а-я])/.test(s)).join("\n")};
}

/** Words of a piece that he has not said, null — too short to judge or everything is his. */
function alienIn(piece, ground, skip) {
  const words = [...new Set(wordsOf(piece))], figures = (piece.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) ?? []).filter(n => !ground.numbers.has(String(Number(n))));
  if (words.length < 3) return null;
  const alien = [...words.filter(w => !ground.stems.has(stem(w)) && !FREE.test(w) && !skip?.test(" " + w)), ...figures];
  return alien.length >= CLAIM_LIMITS.alien && alien.length / (words.length + figures.length) >= CLAIM_LIMITS.share ? alien : null;
}

/** One sentence: {kind, text} or null. */
export function claimIn(sentence, ground) {
  const text = flat(sentence).replace(CALLING, " "), hard = HARD.exec(text);
  if (hard && !ground.given.includes(hard[1].replace(/^(?:без|в|вернем|возврат)\s+/, "").slice(0, 5))) return {kind: "promise", text: sentence, word: hard[1]};
  const act = ACT.exec(text);
  if (act && !ground.stems.has(stem(act[1]))) return {kind: "promise", text: sentence, word: act[1]};
  const guess = placeGuess(sentence, ground);
  if (guess) return guess;
  const soft = SOFT.exec(text);
  if (!soft && ORDERS.test(flat(sentence))) return null;
  // Half of a sentence may be his: every part is looked at by itself, and the whole one too.
  const parts = [sentence, ...sentence.split(/\s[—–]\s|[;:]\s/)];
  if (!parts.some(p => alienIn(p, ground, soft ? SOFT : null))) return null;
  if (soft && parts.some(p => SOFT.test(flat(p).replace(CALLING, " ")) && alienIn(p, ground, SOFT))) return {kind: "promise", text: sentence, word: soft[1]};
  return {kind: MOOD.test(text) && !DOES.test(text.replace(MOOD, " ")) ? "mood" : "fact", text: sentence};
}

const RANK = {promise: 0, fact: 1, mood: 2};
/**
 * `pages` — [{page, name, lines}], `texts` — everything he has said, `chosen` — thoughts of the brief the engine was asked to make up (the heading). [{kind, text, page, name}]: promises
 * first, then what he does and has, moods last; the same sentence is told once.
 */
export function claimsOf(pages, texts, chosen = []) {
  const ground = groundOf(texts), seen = new Set(), out = [], mine = chosen.filter(Boolean).map(t => flat(t).replace(/[^a-zа-я0-9]+/g, " ").trim());
  for (const {page, name, lines} of pages) for (const line of lines) if (!keptPlace([line])) for (const sentence of sentences(line)) {
    const key = flat(sentence).replace(/[^a-zа-я0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const claim = claimIn(sentence, ground);
    if (claim && !(claim.kind !== "promise" && mine.includes(key))) out.push({...claim, page, name});
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || !!b.place - !!a.place);
}

export const keyOf = text => flat(text).replace(/[^a-zа-я0-9]+/g, " ").trim();
/** The ground named by the engine: words of the person to the letter, about the same thing. «Бесплатно» has no other ground than the word itself. */
export function grounded(claim, quote, texts) {
  const said = keyOf(quote);
  return wordsOf(quote).length >= 2 && texts.some(t => keyOf(t).includes(said)) && wordsOf(quote).some(w => wordsOf(claim.text).some(x => stem(x) === stem(w))) && !HARD.test(flat(claim.text));
}
