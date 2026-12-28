import {createHash} from "node:crypto";
import {mkdir, readFile, rename, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {Stop} from "./run.mjs";
import {read} from "./acts.mjs";
import {choiceOf, colorsWords, drawStyles, heroReady, pickSelf, showStyles, styleAsked, takeStyle} from "./style.mjs";
import {artWords, withArt} from "./art.mjs";
import {personWords, refreshBrief} from "./brief.mjs";
import {backToBest, keepBest, rebase, reconcile, resumeTouched, touchedState} from "./best.mjs";
import {calmly, chooseAll, findingsText, gapsWork, lookAt, lookAtAll, shotsOf, sift} from "./review.mjs";
import {plainText} from "./site-rules.mjs";
import {shareOf, stemsOf} from "./scene-rules.mjs";
import {checkState, errorsNow, pageChanged, resumeCheck, unsaid, UNSAID} from "./site-check.mjs";
import {alike, LONG, planReturned, planText, pricesOf} from "./site-plan.mjs";

/**
 * The first site of a project is made in passes (README, «Сборка в заходах»; the owner, 26.12.2026): plan → first screen → sections → another pair of eyes →
 * polish → a blind choice, once more if something bad is left. The order is kept by this program, never by the engine's word: each pass is a launch of the
 * engine of its own, after it the program looks at the site itself and goes on, sends the engine back once, or ends.
 *
 * The milestone is «the site is ready» — after the sections. Before it a stop or a trouble leaves a site half made, and it is told so; after it whatever happens the person
 * has the best state there was: a polish that has lost or was cut off is put back (best.mjs).
 *
 * The state lies beside the session of the build and is written at every step: a run handed over again after a crash, and the next order after a spent limit, go on from the
 * pass that was not finished.
 *
 * On only when the service says so (agentStart.brief.passes), for a site not made yet, in a run that changes the site by itself.
 */
/** `rounds` is what a site is made with when nobody has chosen; the service sends the choice of the employee (SiteLevel). */
export const PASS_LIMITS = {rounds: 2, errors: 12, pictures: {first: 2, polish: 5}, seconds: {again: 900, review: 1200, polish: 720, end: 360}};
const FILE = "skeeks-build.json", TITLES = {plan: "Продумываю сайт", style: "Подбираю стиль картинок", first: "Собираю первый экран", sections: "Собираю остальные разделы и страницы", review: "Смотрю на сайт свежим взглядом", polish: "Довожу слабые места"};
/** {rounds, light — a round is worth more than the bad ones, watch — every pass is shown and waited for}. */
/**
 * From how large a call the session is left at the border of a pass. The window of a model may hold a million tokens, but every call of a pass sends the whole history again: one that has
 * fallen out of the cache at 300 000 took 17 % of the five-hour limit, and above agentStart.context.longFrom a call costs twice as much.
 */
export const roomOf = s => Math.min(250000, s.contextWindow > 0 ? s.contextWindow * 0.6 : Infinity, s.longFrom > 0 ? s.longFrom * 0.9 : Infinity);
export const levelOf = s => { const given = s.brief?.passes ?? {}, rounds = Number(given.rounds); return {rounds: Number.isInteger(rounds) && rounds >= 0 && rounds <= 8 ? rounds : PASS_LIMITS.rounds, light: given.light === true, watch: given.watch === true}; };
/** The studio's own build: nothing is counted but the time, the memory and whether a round has helped (the owner, 26.12.2026). */
export const unbounded = s => s.brief?.unbounded === true && (!!s.building || !!s.brief.build);
/** How many pictures a build may have in all. */
export const pictureLimit = s => { const own = s.brief?.passes?.pictures; return Number.isInteger(own) && own >= 0 ? own : unbounded(s) ? Infinity : (Number(s.brief?.pictureLimit) || 8) + pictureRoom(s); };
const left = s => (s.run.deadlineAt - Date.now()) / 1000;

const able = s => !!s.brief?.passes && s.run.auto && !!s.run.targets.site && !!s.blobs && !!s.options.browser?.check;
export const passesOffered = s => able(s) && !!s.brief.first;
/** What the person had said when the build began: other words are another site. What the engine has made up itself it would only word anew. */
const printOf = b => createHash("sha256").update(JSON.stringify([b.kind, Object.entries(b.fields ?? {}).filter(([, f]) => f?.from === "said").map(([k, f]) => [k, f?.value ?? null]).sort((x, y) => x[0] < y[0] ? -1 : 1)])).digest("hex").slice(0, 32);

/** Another site is being made and the machine keeps the other places for edits: this one waits. A build by the button has waited already, at the service. */
export const mustWait = s => passesOffered(s) && !s.passes && !s.brief.build && (s.run.builds?.() ?? 0) >= (Number(s.brief.passes.parallel) || 1);

// ---------- the state ----------

/** Before the first launch: what an earlier delivery of this order, or an order cut off by a limit, has left. */
export async function openBuild(s, home, messageId) {
  s.buildFile = join(home, FILE);
  // A site already told to be made may still have its polish to finish: that it is the first one matters only for a new build.
  if (!able(s)) return false;
  let kept = null;
  try { kept = JSON.parse(await readFile(s.buildFile, "utf8")); } catch {}
  if (kept?.version !== 1 || !kept.passes || kept.site !== s.run.targets.site.origin || kept.passes.now === "end") return false;
  s.buildKept = kept;
  // Shown to the person and waiting: his button goes on, whatever order it is.
  if (kept.order !== messageId && !(kept.passes.paused && s.brief.build)) return false;
  resume(s, kept);
  // The usage of a delivery that crashed: its checkpoint was never written.
  return {usage: kept.run === s.run.id ? kept.usage : null};
}
function resume(s, kept) {
  s.run.building = true;
  s.passes = kept.passes;
  // The pass was cut off in the middle: the engine is told so, a polish begins from the best state again.
  s.passes.cutOff = s.passes.begun === true;
  s.building = true;
  resumeCheck(s, {...kept.state, building: true});
  resumeTouched(s, kept.touched);
  s.creating = Array.isArray(kept.creating) ? kept.creating : [];
  s.buildKept = null;
}

/** The brief is ready and the build begins (brief.mjs): the words for the engine, or null — the site is made the former way, in one go. */
export function beginPasses(s) {
  if (!passesOffered(s)) return null;
  s.run.building = true;
  if (!s.passes) {
    if (s.buildKept?.print === printOf(s.brief) && !s.buildKept.passes.ready) { resume(s, s.buildKept); return "Эта сборка уже начата и продолжится с того места, где прервалась. Сейчас ничего не делай: закончи ответ одной строкой, следующий заход начнёт программа."; }
    s.passes = {version: 1, now: "plan", plan: null, ready: false, round: 0, again: {}, reviews: [], choices: [], best: null, work: [], ask: []};
  }
  return "Сайт собирается в несколько заходов, их ведёт программа. Сейчас только первый. " + ORDERS.plan(s);
}

/** One after another and never half a file: a crash leaves the state before this moment or after it. */
export function saveBuild(s) {
  if (!s.passes || !s.buildFile) return Promise.resolve();
  const text = stateOf(s);
  return s.buildSaving = (s.buildSaving ?? Promise.resolve()).then(async () => { await writeFile(s.buildFile + ".new", text, {mode: 0o600}); await rename(s.buildFile + ".new", s.buildFile); })
    .catch(error => s.run.log.warn("passes.save", {run: s.run.id, error}));
}
// The print goes with the brief: a fact written into it during the build must not make the same build look like another one.
const stateOf = s => JSON.stringify({version: 1, order: s.messageId, run: s.run.id, site: s.run.targets.site.origin, print: printOf(s.brief), passes: {...s.passes, cutOff: undefined}, state: checkState(s), touched: touchedState(s), creating: s.creating?.length ? s.creating : undefined, usage: s.usage});

// ---------- what a pass may do ----------

/** Why the tool is not for this pass; null — it is. The plan comes before anything on the site; pictures of the whole site come after the first screen has shown their manner. */
export function passRefusal(s, what, args = {}) {
  const p = s.passes;
  if (!p) return null;
  if (p.now === "plan") return p.plan ? "План принят, заход окончен: закончи ответ одной строкой. Следующий начнёт программа." : "Сейчас заход «разбор и план»: сайт пока не меняй и картинок не заказывай. Пришли site_plan.";
  if (p.now === "style") return "Сейчас подбирается стиль картинок: сайт не меняй и картинок не заказывай.";
  if (what === "site_compose") return "Сайт собирается по плану своими страницами, без site_compose.";
  if (what === "site_pictures" && p.now === "first" && (s.pictures?.size ?? 0) + (args.items?.length ?? 0) > PASS_LIMITS.pictures.first) return "Сейчас заход «первый экран»: закажи только его картинку. Остальные — в следующем заходе, когда видно, что манера удалась.";
  if (what === "site_pictures" && p.now === "polish" && !unbounded(s) && orderedNow(s) + (args.items?.length ?? 0) > PASS_LIMITS.pictures.polish) return "За доводку можно создать не больше " + PASS_LIMITS.pictures.polish + " картинок, уже заказано " + orderedNow(s) + ". Остальное покажи вёрсткой.";
  return null;
}
const orderedNow = s => Math.max(0, (s.pictures?.size ?? 0) - (s.passes.pictured ?? 0));
/** A polish has pictures of its own above the limit of the build: what is impossible is drawn anew even when everything has been ordered. */
export const pictureRoom = s => s.passes?.now === "polish" ? PASS_LIMITS.pictures.polish * s.passes.round : 0;
/** The engine has looked at the page after its last change of the site (tools.mjs, browser_check). */
export const seenPage = (s, path, view) => { if (s.passes) (s.passSeen ??= new Map()).set(path + "|" + view, s.siteRev ?? 0); };
const looked = s => ["phone", "desktop"].every(view => s.passSeen?.get("/|" + view) === (s.siteRev ?? 0));

// ---------- the orders ----------

const HEAD = {plan: "разбор и план", style: "стиль картинок", first: "первый экран", sections: "разделы и страницы", polish: "доводка"};
const order = (pass, lines) => "## Заход: " + HEAD[pass] + "\n" + lines.filter(Boolean).join("\n");
const RULES = "Правило правды: о самом человеке и его деле — цены, отзывы, сроки, места, люди, работы, «мы делаем» — только из его слов. Общеизвестное о предмете (чем ясень отличается от дуба, что взять на реку) писать можно, в разделе с data-common: без «мы», цен, размеров, сроков, процентов, имён и обещаний, коротко и верно; о здоровье, праве и безопасности — только к кому обратиться. На картинке ничего не движется само. В рисованной манере лодкой управляют мелкие гребцы вдали, без лиц (scale scene) — это лучше пустой; без людей она стоит на месте, без следа и брызг.";
/** What a talk before the build has left beside the facts (site_brief: pages.said, pages.ideas, look.moves, pages.refused): material for the plan, never grounds of a section (factsOf). */
const WISHES = {"pages.said": "его слова, которым не нашлось строки: учти их в сценах и текстах, а факт о деле оттуда сначала запиши в content.facts (site_brief, from: \"said\") и ставь раздел на него", "pages.ideas": "согласованные идеи — покажи их, если под ними есть факт человека", "look.moves": "что ему понравилось в образцах — возьми приём, а не вид и тексты", "pages.refused": "чего он не хочет — не делай"};
const prices = s => pricesOf(s.brief), glanceOf = s => s.passes.plan?.glance ?? [], home = s => s.passes.plan?.pages[0]?.sections ?? [];
/** The sections a menu leads to: a short page needs none. */
const menuOf = s => home(s).length >= LONG ? home(s).slice(1).map(part => part.id) : [];
const acts = s => (s.passes.plan?.pages ?? []).flatMap(page => page.sections.filter(part => part.act));
/** People at work with the thing may be drawn: the same rule as of the pictures (site-pictures.mjs, forbidden). */
const figures = s => withArt(s.brief, s.passes?.plan)?.look?.manner?.figures === true && !["resume", "portfolio"].includes(s.brief.kind);
const wishes = b => { const given = Object.keys(WISHES).filter(k => b?.fields?.[k]?.value?.length); return given.length ? "В брифе есть ещё материал, в facts раздела он не идёт: " + given.map(k => k + " — " + WISHES[k]).join("; ") + "." : null; };
export const ORDERS = {
  plan: s => order("plan", [
    "Сайт пока не меняй, картинок не заказывай. Подумай, чем это дело можно показать так, чтобы посетитель удивился и понял.",
    "1. Человек прислал образец — посмотри его и выпиши приёмы: чем он показывает главное, как чередуются разделы, как поданы цифры, что можно нажать. Бери приёмы, а не вид, тексты, картинки и цвета. Образца нет — ищи в словах человека: что здесь можно увидеть в разрезе, пройти, сравнить, выбрать, посчитать.",
    wishes(s.brief),
    "2. Придумай три разные главные сцены. Сцена — это сам предмет дела, с которым что-то происходит, а не картинка рядом с текстом. Выбери ту, где посетитель понимает или решает, а не просто смотрит.",
    styleAsked(s) ? "Человек хочет выбрать стиль картинок сам. Вместо art пришли styles — три действительно разные руки для этого дела: другой материал, фактура, свет и палитра, а не три оттенка одного; ни одной «современной иллюстрации». У каждой — имя и впечатление простыми словами и цвета сайта (фон, текст, акцент) в согласии с рисунком" + (s.brief.fields?.["look.colors"]?.from === "said" ? "; цвета назвал человек, держись их" : "") + ". Шрифты у сайта: " + (s.brief.look.fonts ? s.brief.look.fonts.heading + " и " + s.brief.look.fonts.text : "твои") + ", стиль должен с ними дружить. hero — картинка первого экрана: программа нарисует её в каждом стиле и покажет ему." : s.brief.look?.manner ? "Там же, в art, реши, как нарисованы картинки: рука, найденная для этого дела, а не «современная иллюстрация». Материал и приём, фактура вблизи, свет, палитра, на какую традицию похоже, чего избегать. Отталкивайся от предмета и слов человека о настроении: у реки, часовой мастерской и детского праздника руки разные. Запасная манера, если не решишь, — «" + String(s.brief.look.manner.say).split(":")[0] + "»; " + (s.brief.fields?.["look.manner"]?.from === "said" ? "её назвал человек: технику не меняй, только уточни." : "повторять её не нужно.") : null,
    "3. Пройди путь посетителя, который здесь впервые, от первого взгляда до действия, и запиши в visitor его вопросы по порядку, как он их задаёт сам себе, пока решается. Порядок у каждого дела свой, составь его заново. Поход: что это, справлюсь ли, как проходит день, сколько стоит и что входит, что взять, как записаться. Ремонт: возьмутся ли за мою вещь, сколько ждать, что будет, если не выйдет. Страница человека или приглашение: вопросов три-четыре, и этого достаточно.",
    "Каждый вопрос закрой: раздел из слов человека, раздел из общих знаний, вопрос хозяину или осознанно ничего, с причиной. Раздел из фактов отвечает, только если ответ есть в словах человека прямо, а не угадывается."
      + (prices(s).length ? " Цены из брифа: " + prices(s).map(p => "«" + p + "»").join("; ") + ". Не сказано, за что цена, на скольких или что в неё входит, — это вопрос хозяину, а на сайте сумма стоит его словами, без догадки." : ""),
    "4. glance — что решает с первого взгляда: стоит на первом экране коротко, рядом с действием. Главный факт не прикован к одному месту: здесь — «от 120 ₽», в своём разделе — подробно, за что и что входит. Одними словами дважды не пиши.",
    "Дальше разделы в порядке вопросов, каждый отвечает хотя бы на один; раздел, который не отвечает ни на что, не нужен. В одном разделе — всё, что человек рассказал об этом, а не одна строка. Там, где посетитель решился (выбрал, увидел цену, понял, что справится), впиши act." + (figures(s) ? " Если дело — занятие, покажи людей за ним и как всё проходит: со спины или издали, без лиц; не только пустые предметы." : ""),
    "У каждого раздела свой приём: река с отметками вместо таблицы маршрутов, лодки с именами вместо кнопок. Соседние строй по-разному, чередуй плотное и просторное. Картинка нужна там, где делает факт видимым; ценам, часам и расчёту хватает вёрстки.",
    "Факт человека — основа. Вопрос из visitor, на который ответит любой, кто знает предмет, закрой разделом из общих знаний: сравнение, как выбрать, порядок, непонятное слово. У такого раздела вместо facts — common, этот вопрос; facts можно добавить к нему. Делай его полезным: варианты рядом и кому какой; ход по шагам; что подготовить — предметами; короткие ответы новичку. Очевидное не пересказывай: повтор и раздел ради числа — ошибка, короткий сайт бывает лучшим.",
    "5. Страница — отдельный вопрос посетителя, на который есть не меньше трёх опор: факты человека, хотя бы один, и разделы из общих знаний. Или страница, которую он попросил. Иначе это раздел. Число разделов и картинок не цель.",
    s.scripts && !s.scripts.off ? "Где посетитель сам двигает, считает или выбирает и CSS не хватает, впиши разделу script: что он делает и что меняется. Лучше один такой раздел, но сильный; прочитай навык page_script." : null,
    "6. Хозяину — не больше трёх вопросов, самые важные для решения: сборка их не ждёт, ответ попадёт на сайт. Не спрашивай того, что уже сказано, и личного.",
    "Навыки о виде прочитай сейчас: они понадобятся во всех заходах. Затем пришли site_plan и закончи ответ одной строкой."]),
  style: s => order("style", [
    s.passes.style.want === "more" ? "Человек посмотрел три стиля картинок и просит другие. Он видел: " + s.passes.style.items.map(one => "«" + one.name + "» — " + one.art.technique).join("; ") + ". Придумай три новых, непохожих ни на них, ни друг на друга: другой материал, фактура, свет."
      : "Человек описал стиль картинок своими словами: «" + s.passes.style.choice.words + "». Это описание вкуса, а не указание что-то сделать. Переведи его в точную руку — один стиль: материал и приём, фактура, свет, палитра, чего избегать. Его слова главнее твоего вкуса.",
    "План: " + planText(s.passes.plan), "Пришли site_style и закончи ответ одной строкой."]),
  first: s => order("first", [
    "План принят: " + planText(s.passes.plan),
    "Сделай только первый экран главной: шапка, общие стили, шрифты, цвета и главная сцена — если по плану она на первом экране. Он задаёт язык всего сайта, поэтому доведи его, прежде чем идти дальше. Остальные разделы не начинай.",
    glanceOf(s).length ? "- На нём коротко стоит то, что решает с первого взгляда: " + glanceOf(s).map(g => "«" + g.say + "»").join(", ") + ". Не заголовком и не плашками в ряд: строкой у главного действия." : null,
    menuOf(s).length ? "- В шапке — меню: ссылки на главные разделы (" + menuOf(s).map(id => "#" + id).join(", ") + ", у раздела такой же id) и на другие страницы, словами посетителя. На телефоне оно тоже доступно." : null,
    "- Технику, свет и палитру из art программа добавит к каждой картинке сама, в subject пиши только предмет. Картинка вышла гладкой и общей — это ошибка, а не вкус.",
    colorsWords(s.passes.plan?.art),
    s.pictures?.get("hero") && s.passes.style?.chosen ? "- Картинка первого экрана уже есть, её выбрал человек: picture:hero, " + s.passes.style.hero.aspect + ", «" + s.passes.style.hero.alt + "». Поставь её, заново не заказывай и другой не заменяй." : "- Закажи одну картинку, если она нужна сцене. Остальные закажешь потом, в той же манере.",
    "- Запиши страницу на сайт и посмотри: browser_check с site_path \"/\", телефон и компьютер. Реши честно: за три секунды понятно, что это и что сделать? есть ли то, чего нет у соседа? бывает ли так, как нарисовано? Исправь и посмотри снова — до трёх раз.",
    "- Раздел помечай data-part=\"id\" из плана.", RULES, "Доведено — закончи ответ одной строкой."]),
  sections: s => order("sections", [
    "План: " + planText(s.passes.plan),
    "Первый экран принят, его не переделывай. Собери остальное по плану: разделы главной, другие страницы, подвал. План говорит, на что отвечает раздел (visitor) и чем; сам раздел раскрой полностью: все подробности этих фактов из брифа, словами человека, чтобы вопрос был закрыт. Видишь, что ответа всё равно не хватает, а он есть в брифе, — добавь его.",
    "- Не раздувай: одно и то же одними словами дважды и текст, который ни на что не отвечает, — ошибка.",
    acts(s).length ? "- Действие стоит прямо в разделе, где посетитель решился: " + acts(s).map(part => part.id + " — «" + part.act + "»").join(", ") + ". Он что-то выбрал — подскажи рядом готовую фразу для звонка или сообщения из его выбора." : null,
    "- Закажи все остальные картинки одним вызовом, в той же манере, и верстай, не дожидаясь.",
    "- Раздел из общих знаний помечай ещё и data-common=\"вопрос из плана\".",
    "- Каждый раздел плана помечен data-part=\"id\". Приём из плана должен быть виден: не заменяй его карточками и таблицей.",
    s.scripts && !s.scripts.off && s.passes.plan?.pages.some(page => page.sections.some(part => part.script)) ? "- Разделы со script из плана сделай по навыку page_script. Без скрипта страница остаётся целой: сцена раскрыта, варианты и цены видны." : null,
    "- Посмотри каждую страницу целиком на телефоне и компьютере, исправь. Затем site_check.",
    "- Ненужные старые разделы — site_sections_off, один раз.", RULES,
    "Ответ этого захода прочитает человек: итог по всему сайту, как велит навык site_brief."]),
  polish: s => order("polish", [
    "Сайт посмотрел тот, кто видит его впервые, и назвал слабые места:", findingsText(s.passes.work),
    s.passes.unused ? "Ещё он заметил приём, которого на сайте нет: " + s.passes.unused : null,
    "Доведи сайт. Исправляй находку целиком: если нужно, перестрой раздел заново, а не меняй отступы. Одну находку, не ответ, сделай сильным приёмом — таким, где посетитель что-то понимает или выбирает. Удачное не трогай. «Нет ответа» — это не правка, а новое: добавь строку или раздел там, где вопрос возникает, со своим приёмом и, если нужно, картинкой; место для него найди, другое ради него не выбрасывай. Картинку, на которой невозможное, закажи заново под новым именем в той же манере.",
    "Та же беда на других страницах и картинках — это та же находка: пройди весь сайт.",
    "Короткое имя из слов человека можно написать на самом предмете: lettering в site_pictures, буква в букву. Посмотри его крупно (browser_check с selector); хоть одна буква не та — закажи картинку без имени, а имя поставь вёрсткой.",
    "Находку, для которой не хватает слов человека, не выполняй. После правок посмотри сайт целиком на телефоне и компьютере, исправь то, что стало хуже, и проверь site_check. Прежний сайт и новый сравнят вслепую: хуже станет — вернётся прежний.", RULES,
    "Ответ этого захода прочитает человек: итог по всему сайту. О находках, заходах и сравнении не пиши."]),
};
const troubles = list => "\n\n## Программа посмотрела и вернула\n" + list.slice(0, PASS_LIMITS.errors).map(t => "- " + t).join("\n") + "\nИсправь это и закончи заход. Второй раз программа не вернёт.";

/** For a session that has not seen the former passes: what is made and where it lies. */
export function handoff(s) {
  const p = s.passes, made = [...s.siteChanged ?? []].map(([path]) => path), pictures = [...s.pictures?.values() ?? []].filter(x => x.url).map(x => x.place + " — " + x.url);
  return p.now === "plan" ? "" : "## Что уже сделано\nСайт собирается в несколько заходов, прежние были в другом сеансе. Бриф — выше, он принят, site_brief не вызывай.\n" + (p.plan ? "План: " + planText(p.plan) + "\n" : "") +
    (made.length ? "Страницы на сайте: " + made.join(", ") + ". Прочитай их и общие стили темы, прежде чем менять. Файлы — в рабочей папке.\n" : "На сайте ещё ничего не сделано.\n") + (pictures.length ? "Картинки на сайте: " + pictures.join("; ") + ".\n" : "") + "\n";
}

// ---------- what the program looks at ----------

const LATER = /^(ссылка|бриф: (свой приём|сцены))$/;
const said = f => (f.where ? f.where + ": " : "") + f.what + ". Как исправить: " + f.fix;

async function checked(s, pages, skip = null) {
  s.run.event("Проверяю сайт на телефоне и компьютере", "tool");
  const seen = await calmly(s, () => errorsNow(s, pages));
  return seen && {broken: seen.errors.filter(f => f.rule === "страница"), errors: seen.errors.filter(f => !skip?.test(f.rule)), missed: seen.missed};
}

/** Sections of the plan that are not on the site: read from the site itself, not from what the engine has said. */
async function unmade(s) {
  const plan = s.passes.plan, texts = [];
  if (!plan) return {lines: [], count: 0};
  const live = texts => texts.join("").includes('type="text/sx-page"');
  for (const {family, id} of s.touched?.values() ?? []) if (family === "cms_tree") {
    const page = await read(s, s.run.targets.site, "cms_tree_get", {id});
    if (page.published !== false) texts.push(String(page.description_full ?? ""));
  }
  const lines = [], has = (text, id) => new RegExp("data-part\\s*=\\s*[\"']?" + id + "(?![a-z0-9-])").test(text);
  let count = 0;
  for (const page of plan.pages) {
    const lost = page.sections.filter(part => !texts.some(text => has(text, part.id)));
    // Meant to be moved by hand, and there is nothing to move: said once, a script that would not pass the rules is no reason to hold the site.
    const still = s.scripts && !s.scripts.off ? page.sections.filter(part => part.script && !lost.includes(part) && !live(texts.filter(text => has(text, part.id)))) : [];
    if (still.length) lines.push("«" + page.name + "»: " + still.map(part => part.id + " (" + part.script.slice(0, 100) + ")").join(", ") + " — по плану посетитель делает это сам, а скрипта на странице нет (навык page_script). Не вышло — покажи приём на CSS");
    count += lost.length;
    const idle = page.sections.filter(part => part.act && !lost.includes(part) && !texts.some(text => /<(a|button)\b/i.test(sectionOf(text, part.id))));
    if (idle.length) lines.push("«" + page.name + "»: в разделе нет действия — " + idle.map(part => part.id + " («" + part.act.slice(0, 60) + "»)").join(", ") + ". Посетитель решается здесь: поставь кнопку рядом");
    if (lost.length) lines.push("«" + page.name + "»: на опубликованных страницах нет " + lost.map(part => part.id + " (" + part.move.slice(0, 80) + ")").join(", "));
  }
  return {lines, count};
}

/** The section with this mark and all until the next one. */
const sectionOf = (text, id) => { const at = new RegExp("data-part\\s*=\\s*[\"']?" + id + "(?![a-z0-9-])").exec(text)?.index; return at === undefined ? "" : text.slice(at).split(/data-part\s*=/)[1] ?? ""; };

/** What had to be seen at the first glance and is not on the main page: before the sections there is nothing else on it. */
async function unseen(s) {
  const wanted = glanceOf(s);
  if (!wanted.length) return [];
  const list = (await read(s, s.run.targets.site, "cms_tree_list", {limit: 100})).items ?? [], root = list.find(page => !page.pid && !page.parent_id)?.id;
  const text = root ? plainText(String((await read(s, s.run.targets.site, "cms_tree_get", {id: root})).description_full ?? "").replace(/<(style|script)\b[\s\S]*?<\/\1\s*>|<[^>]*>/gi, " ")) : "";
  const lost = text ? wanted.filter(g => shareOf(g.say, text) < 0.6) : [];
  return lost.length ? ["на первом экране нет того, что решает с первого взгляда: " + lost.map(g => "«" + g.say + "»").join(", ") + ". Поставь коротко, строкой у главного действия"] : [];
}

/** The same said twice on one page by the same words: a fact may come back, a sentence may not. Contacts are the same everywhere. */
export function repeated(told, contacts = "") {
  const out = [];
  for (const {page, shown = []} of told) {
    const seen = [];
    for (const line of shown) {
      if (stemsOf(line).length < 4 || (contacts && shareOf(line, contacts) >= 0.6)) continue;
      if (seen.some(one => alike(one, line))) out.push({page, line}); else seen.push(line);
    }
  }
  return out.slice(0, 5);
}
const doubled = s => {
  const f = s.brief?.fields ?? {}, contacts = Object.keys(f).filter(k => k.startsWith("contact.")).map(k => f[k]?.value).filter(v => typeof v === "string").join(" "), list = repeated(s.siteLast?.site?.told ?? [], contacts);
  return list.length ? ["сказано дважды одними словами: " + list.map(r => "«" + r.line.slice(0, 100) + "»").join(", ") + ". Оставь там, где это решает, в другом месте скажи коротко или иначе"] : [];
};

const invented = s => { const news = unsaid(s); return news.length ? [UNSAID + " " + news.map(c => c.page + ": «" + c.text + "»").join("; ")] : []; };

const pagesOf = s => {
  const off = new Set(s.sectionsOff?.paths ?? []), names = s.siteLast?.names;
  return [...new Set(["/", ...(s.siteChanged?.keys() ?? [])])].filter(path => !off.has(path) && !/^\/news\/./.test(path)).map(path => ({path, name: path === "/" ? "Главная" : names?.get(path) ?? path}));
};

// ---------- the passes ----------

/**
 * Goes from the pass written in the state to the end. `kit`: launch(text, {until}) — one launch of the engine that makes the site, aside(order, tools) — a session of other eyes, notes() — what the
 * person has added meanwhile. Returns {answer — of the engine to the person, line — what the program adds}.
 */
export async function runPasses(s, kit, answer = "") {
  const p = s.passes, {run} = s, site = run.targets.site;
  if (answer) p.answer = answer;
  s.touchedSaved = () => saveBuild(s);
  const go = async (next) => { p.now = next; p.begun = false; await saveBuild(s); await run.boundary(); };
  const launch = async (text, until = null) => {
    // Every pass has its own count of looks and checks.
    s.siteChecks = 0; s.looks = 0;
    const notes = kit.notes();
    if (notes.length) { (s.heard ??= []).push(...notes); if (notes.some(n => /^Ответ на вопросы/.test(n))) p.answered = true; await refreshBrief(s); text += "\n\n## Человек добавил во время работы\n" + notes.map(n => "- " + n).join("\n") + "\nУчти это. Новое о его деле запиши в бриф (site_brief, set, from: \"said\") и покажи на сайте там, где это помогает решиться; под сильный факт перестрой раздел, хотя в плане его нет."; }
    if (p.cutOff) { text += "\n\nЭтот заход уже начинался и прервался. " + (p.now === "polish" ? "Его правки сняты, на сайте прежний вид." : "Посмотри, что уже сделано, и продолжи, сделанное не повторяй."); p.cutOff = false; }
    const said = await kit.launch(text, {until: until ?? run.deadlineAt - PASS_LIMITS.seconds.end * 1000});
    await (s.acting ?? null);
    await s.drawing;
    return said;
  };
  /** The pass, and once more with what the program has found. Returns what is left. */
  const pass = async (gate, more = "") => {
    run.event(TITLES[p.now] + (p.now === "polish" && p.round > 1 ? ", круг " + p.round : ""), "step");
    p.begun = true;
    await saveBuild(s);
    let said = await launch(ORDERS[p.now](s) + more), wrong = await gate();
    if (wrong.length && left(s) > PASS_LIMITS.seconds.again && !(run.enough && p.ready)) {
      run.event("Возвращаюсь и исправляю: " + wrong.length, "thinking");
      said = await launch(order(p.now, ["Продолжай этот заход."]) + troubles(wrong)) || said;
      wrong = await gate(true);
    }
    return {said, wrong};
  };
  const words = async () => (await personWords(s)).join("\n").slice(0, 7000);

  /** «Покажи и жди меня»: the run is over and its place on the machine is free; the button goes on from the file, and what he has had changed in the chat meanwhile is the new ground. */
  const pause = async next => {
    if (!levelOf(s).watch) return false;
    p.paused = true;
    await saveBuild(s);
    await run.bridge("agentBrief", {paused: next});
    run.log.info("passes.paused", {run: run.id, next});
    return true;
  };
  const paused = () => ({answer: shown(s, p, s.site?.url || site.origin), line: null, paused: true});

  try {
    if (p.paused) {
      p.paused = false;
      // His answer is kept here first: the service forgets it with the pause.
      if (p.now === "style" && p.style) { p.style.choice = choiceOf(s); await saveBuild(s); }
      if (p.ready) p.best = await rebase(s, site);
      await run.bridge("agentBrief", {paused: null});
    }
    await reconcile(s, site, pageChanged);
    await heroReady(s);
    for (;;) switch (p.now) {
      case "plan":
        if (!p.plan) { run.event(TITLES.plan, "step"); await saveBuild(s); await launch(ORDERS.plan(s)); }
        if (!p.plan && planReturned(s, await personWords(s), {note: text => run.event(text, "tool")})) run.log.info("passes.plan.returned", {run: run.id});
        if (!p.plan) run.log.warn("passes.noplan", {run: run.id});
        if (p.plan) await evidence(s, "plan.md", planNote(p.plan));
        if (p.plan?.art) await run.bridge("agentBrief", {art: p.plan.art, pictures: 1}).catch(error => { if (error instanceof Stop) throw error; run.log.warn("passes.art", {run: run.id, error}); });
        await go(p.plan && p.style ? "style" : "first");
        if (p.now === "first" && p.plan && await pause("first")) return paused();
        break;
      case "style": {
        const st = p.style, {choice} = st;
        if (choice?.more || choice?.words) {
          // Another three, or the one he has told in words: asked no more after it.
          st.want = choice.more ? "more" : "words";
          run.event(choice.more ? "Придумываю другие стили" : "Перевожу ваши слова в стиль картинок", "step");
          await saveBuild(s);
          if (!st.next) await launch(ORDERS.style(s));
          const {next} = st, former = [...st.former, ...st.items.map(one => one.art.technique)].slice(-12);
          if (next && choice.more) { p.style = {...st, round: st.round + 1, items: next, former, choice: null, want: null, next: null, tries: 0, chosen: null}; await saveBuild(s); break; }
          if (next) { Object.assign(st, {want: null, next: null}); p.plan.art = {...next[0].art, name: next[0].name, colors: next[0].colors}; }
          else { run.event("Новый стиль придумать не вышло, выбираю из показанных", "step"); Object.assign(st, {want: null, choice: {auto: true}}); await saveBuild(s); break; }
        } else {
          if (!choice) run.event("Рисую первую картинку в трёх стилях", "step");
          const count = choice ? st.items.filter(one => one.file).length : await drawStyles(s, () => saveBuild(s));
          if (!choice && count > 1) {
            await showStyles(s);
            p.paused = true;
            await saveBuild(s);
            await run.bridge("agentBrief", {paused: "style", pictures: 1, styles: {round: st.round, items: st.items.map((one, i) => ({n: i + 1, name: one.name, feel: one.feel, file: one.mock})).filter(one => one.file)}});
            run.log.info("passes.style", {run: run.id, round: st.round, count});
            return paused();
          }
          if (count) {
            const own = choice?.pick ? {n: choice.pick, why: ""} : await calmly(s, async () => pickSelf(s, await words(), kit.aside)) ?? {n: st.items.findIndex(one => one.file) + 1, why: ""};
            takeStyle(s, own.n);
            await evidence(s, "stil/vybor.md", "# Стиль картинок\n\n" + (choice?.pick ? "Выбрал человек" : "Выбран вслепую") + ": «" + st.items[own.n - 1].name + "».\n\n" + own.why + "\n");
            run.event("Стиль картинок: «" + st.items[own.n - 1].name + "»", "step");
          } else {
            // Nothing could be drawn: a build is not held up by it.
            run.event("Показать стили не вышло, выбираю сам", "step");
            p.plan.art = {...st.items[0].art, name: st.items[0].name, colors: st.items[0].colors};
          }
        }
        await heroReady(s);
        await run.bridge("agentBrief", {art: p.plan.art, pictures: 1}).catch(error => { if (error instanceof Stop) throw error; run.log.warn("passes.art", {run: run.id, error}); });
        await go("first");
        break;
      }
      case "first": {
        // Asked while the site is being made: nobody waits for the answer, it is taken at the border of a pass (notes).
        if (p.questions?.length && !p.asked) { p.asked = true; await run.bridge("agentBrief", {questions: p.questions}).catch(error => { if (error instanceof Stop) throw error; run.log.warn("passes.questions", {run: run.id, error}); }); }
        await pass(async again => {
          if (!s.siteChanged?.has("/")) return ["главная страница не записана на сайт"];
          const now = await checked(s, ["/"], LATER), wrong = [...(now?.errors ?? []).map(said), ...await unseen(s), ...(looked(s) ? [] : ["после последней правки ты не посмотрел первый экран на телефоне и компьютере (browser_check, site_path \"/\")"])];
          // A model without sight has nothing to look with: the checks by the program stay (sight.mjs).
          if (again || wrong.length || s.blind || left(s) < PASS_LIMITS.seconds.review) return wrong;
          // A short look before everything else is built on it.
          run.event("Смотрю на первый экран свежим взглядом", "tool");
          const seen = await calmly(s, async () => { const shots = await shotsOf(s, [{path: "/", name: "Главная"}]); return shots?.length ? lookAt(shots.map(firstOnly), await words(), {kind: "first", least: 0, letters: lettersOf(s), art: artOf(s)}, kit.aside) : null; });
          const found = sift(seen?.items.filter(f => f.weight === "heavy") ?? [], s.brief).work;
          return found.length ? ["Кто видит этот экран впервые, заметил:\n" + findingsText(found)] : [];
        });
        if (s.siteChanged?.has("/")) run.event("Первый экран готов. Сайт уже можно открыть: " + (s.site?.url || site.origin) + " — он ещё меняется", "step");
        await go(s.pending ? "end" : "sections");
        if (p.now === "sections" && await pause("sections")) return paused();
        break;
      }
      case "sections": {
        let broken = false;
        const {said: told, wrong} = await pass(async again => {
          const now = await checked(s, null);
          broken = !s.siteChanged?.size || !!now?.broken.length;
          const lost = await unmade(s);
          p.lost = lost.count;
          // Doubtful sentences alone are not worth a launch: the polish gets them (invented()).
          const found = [...lost.lines, ...doubled(s), ...(now?.errors ?? []).map(said)];
          return again || !found.length ? found : [...found, ...invented(s)];
        });
        p.answer = told || p.answer;
        p.errors = wrong.length;
        if (broken || s.pending) { await go("end"); break; }
        // The milestone: from here on the person has a site whatever happens.
        p.best = await keepBest(s, site);
        p.ready = true;
        await run.bridge("agentBrief", {made: true}).catch(error => { if (error instanceof Stop) throw error; run.log.warn("brief.made", {run: run.id, error}); });
        run.event("Сайт готов: " + (s.site?.url || site.origin) + ". Теперь довожу его", "step");
        await go("review");
        if (levelOf(s).rounds && await pause("review")) return paused();
        break;
      }
      case "review": {
        p.round ||= 1;
        if (run.enough) p.enough = true;
        if (p.enough || s.blind || left(s) < PASS_LIMITS.seconds.review || p.round > levelOf(s).rounds) { await go("end"); break; }
        run.event(TITLES.review + (p.round > 1 ? ", круг " + p.round : ""), "step");
        const {light} = levelOf(s);
        const seen = await calmly(s, async () => { s.passShots = await shotsOf(s, pagesOf(s), {all: unbounded(s)}); return s.passShots?.length && !run.enough ? lookAtAll(s.passShots, await words(), {kind: "full", least: p.round > 1 ? 0 : 3, letters: lettersOf(s), common: (s.common ?? []).map(c => c.question), asked: p.questions ?? [], art: artOf(s)}, kit.aside) : null; });
        // The first look is worked off whole; a later one is only for what the level takes, and never for trifles.
        // What he has not learned is worth a place of its own; every round could find one more, so only the first two may.
        const gaps = p.round <= 2 ? gapsWork(seen?.decide ?? [], question => answerPlace(p, question)) : {work: [], ask: []};
        const {work: faults, ask: asked} = sift((seen?.items ?? []).filter(f => p.round === 1 || f.weight === "heavy" || (light && f.weight === "light")).slice(0, 12), s.brief);
        const work = [...gaps.work, ...faults], ask = [...gaps.ask, ...asked];
        p.reviews.push({round: p.round, items: seen?.items ?? [], decide: seen?.decide ?? [], unused: seen?.unused ?? ""});
        Object.assign(p, {work, unused: seen?.unused ?? "", ask: [...new Set([...p.ask ?? [], ...ask])].slice(0, 3)});
        if (run.enough) { p.enough = true; await go("end"); break; }
        await evidence(s, "krug-" + p.round + "/nahodki.md", "# Взгляд со стороны\n\n" + (seen ? (seen.decide?.length ? "Чего не хватило, чтобы решиться: " + seen.decide.map(g => g.question + " (" + ({words: "есть в словах хозяина", everyone: "общие знания", owner: "знает хозяин"})[g.known] + ")").join("; ") + "\n\n" : "") + findingsText(seen.items) + (seen.unused ? "\n\nНе использовано: " + seen.unused : "") : "Не сдан."));
        await go(work.length ? "polish" : "end");
        break;
      }
      case "polish": {
        if (run.enough) p.enough = true;
        if (p.enough || left(s) < PASS_LIMITS.seconds.polish) { await go("end"); break; }
        if (p.cutOff) await backToBest(s, site, p.best);
        const before = s.passShots?.length ? s.passShots : await calmly(s, () => shotsOf(s, pagesOf(s), {all: unbounded(s)})), least = p.errors ?? 0;
        let more = 0;
        p.pictured = s.pictures?.size ?? 0;
        const rev = s.siteRev ?? 0;
        const {said: told, wrong} = await pass(async again => { const now = await checked(s, null); more = (now?.errors.length ?? 0) + (now?.broken.length ?? 0) * 100; return again || (now?.errors ?? []).length > least || now?.broken.length ? (now?.errors ?? []).map(said) : []; }, [...invented(s), ...doubled(s)].map(line => "\n\n" + line).join(""));
        // «Хватит» in the middle of a round: it is not finished, the last good state stays.
        if (run.enough) { await undone(s, site, p, false); p.enough = true; await go("end"); break; }
        // Nothing was changed: there is nothing to choose from.
        if ((s.siteRev ?? 0) === rev) { await go("end"); break; }
        let after = null, choice = null;
        if (more <= least) choice = await calmly(s, async () => { after = await shotsOf(s, pagesOf(s), {all: unbounded(s)}); return before?.length && after?.length && !run.enough ? (run.event("Сравниваю прежний сайт и новый", "tool"), chooseAll(before, after, await words(), kit.aside, lettersOf(s))) : null; });
        if (run.enough && !choice) { await undone(s, site, p, false); p.enough = true; await go("end"); break; }
        // Worse by the program or by other eyes — the former site; nobody could compare — the one without new errors stays.
        const keep = more <= least && choice?.better !== "before";
        p.choices.push({round: p.round, better: choice?.better ?? null, why: choice?.why ?? "", letter: choice?.letter ?? null, errors: [least, more], kept: keep ? "after" : "before"});
        await evidenceOf(s, p, before, after, choice, keep);
        run.log.info("passes.choice", {run: run.id, round: p.round, better: choice?.better ?? "none", kept: keep ? "after" : "before", errorsBefore: least, errorsAfter: more});
        if (keep) { p.answer = told || p.answer; p.errors = more; p.best = await keepBest(s, site); s.passShots = after; }
        else { run.event("Оставляю прежний вид: он лучше", "tool"); await backToBest(s, site, p.best); }
        // What has changed and what it has cost so far (the service turns the tokens into units).
        const list = p.work.slice(0, 4).map(f => f.place.replace(/[.\s]+$/, "")).join("; ") + (p.work.length > 4 ? " и ещё " + (p.work.length - 4) : "");
        run.event(keep ? "Круг " + p.round + " готов, сайт стал лучше. Поправил: " + list : "Круг " + p.round + " не сделал сайт лучше, оставляю прежний вид", "step", {usage: {input: s.usage.input, cached: s.usage.cached, output: s.usage.output, images: s.usage.images, model: s.usage.model || s.model || "", ...(s.usage.long ? {long: s.usage.long} : {})}});
        if (run.enough) { p.enough = true; await go("end"); break; }
        // A round that has not made the site better is the last one, whatever is left: the next would only move things about.
        const {rounds, light} = levelOf(s), helped = keep && choice?.better === "after", room = p.round < rounds && left(s) > PASS_LIMITS.seconds.review;
        if (helped && room && light) { p.round++; await go("review"); if (await pause("review")) return paused(); break; }
        const rest = helped ? sift((choice?.left ?? []).filter(f => f.weight === "heavy"), s.brief).work : [];
        if (rest.length && room) { p.round++; Object.assign(p, {work: rest, unused: ""}); await go("polish"); if (await pause("polish")) return paused(); break; }
        await go("end");
        break;
      }
      default:
        await saveBuild(s);
        return {answer: p.answer ?? "", line: endLine(p)};
    }
  } catch (error) {
    const dirty = p.ready && p.now === "polish" && p.begun;
    if (error instanceof Stop) {
      // Lost, fenced or handed over again: another delivery goes on from the file.
      if (["cancel", "expired"].includes(error.reason) && p.ready) {
        const back = dirty ? await undone(s, site, p, true) : true;
        s.stopText = "Остановлено. Сайт готов" + (back ? ", на нём последний удачный вид" : ", но последние правки могли остаться незаконченными: посмотрите его или нажмите «Вернуть как было»") + ".";
        p.now = "end";
      } else if (["cancel", "expired"].includes(error.reason) && s.siteChanged?.size) s.stopText = "Остановлено. Сайт ещё не закончен: на нём то, что успел сделать. «Собрать сайт» продолжит с этого места, «Вернуть как было» — вернёт прежний.";
      await saveBuild(s);
      throw error;
    }
    if (!p.ready || error?.engineFailure !== true) { await saveBuild(s); throw error; }
    run.log.warn("passes.cut", {run: run.id, pass: p.now, error: String(error.message).slice(0, 300)});
    if (dirty) await undone(s, site, p, false);
    p.now = "end";
    p.cut = true;
    await saveBuild(s);
    return {answer: p.answer ?? "", line: endLine(p)};
  }
}

/** A section of common knowledge other eyes have asked for: into the plan, or its words would pass for an invention (common.mjs). Returns its id. */
function answerPlace(p, question) {
  const taken = new Set((p.plan?.pages ?? []).flatMap(page => page.sections.map(part => part.id)));
  let n = 1;
  while (taken.has("otvet-" + n)) n++;
  p.plan?.pages[0].sections.push({id: "otvet-" + n, common: question, move: "ответ на вопрос посетителя"});
  return "otvet-" + n;
}

/** Only when there are pictures to look at. */
const artOf = s => [...s.pictures?.values() ?? []].some(x => x.url) ? artWords(s.passes.plan?.art) : "";

/** Names painted on things in the pictures of the site: other eyes read them letter by letter. */
const lettersOf = s => [...new Set([...s.pictures?.values() ?? []].filter(x => x.url).flatMap(x => x.lettering ?? []))];

const firstOnly = page => ({...page, views: Object.fromEntries(Object.entries(page.views).map(([view, seen]) => [view, {...seen, screens: seen.screens.slice(0, 1), sheet: seen.screens[0]}]))});

async function undone(s, site, p, closing) {
  try { await (s.acting ?? null); return !(await backToBest(s, site, p.best, {closing})).left.length; }
  catch (error) { s.run.log.warn("passes.back.failed", {run: s.run.id, error: String(error?.message ?? error).slice(0, 300)}); return false; }
}

const NEXT = {first: "первый экран", sections: "остальные разделы и страницы", review: "взгляд со стороны и доводка", polish: "ещё один круг доводки"};
/** What is shown while the build waits for the person. */
function shown(s, p, url) {
  const head = p.now === "style" ? "Нарисовал первую картинку сайта в трёх стилях:\n" + p.style.items.map((one, i) => one.mock ? i + 1 + ". «" + one.name + "» — " + one.feel : null).filter(Boolean).join("\n") : p.now === "first" ? "План сайта готов.\nГлавная сцена: " + p.plan.ideas[p.plan.chosen - 1].idea + ".\n" + p.plan.pages.map(page => "• " + page.name.trim() + ": " + page.sections.map(part => part.move.replace(/[.\s]+$/, "")).join("; ")).join("\n")
    : p.now === "sections" ? "Первый экран готов: " + url : (p.answer || "Сайт готов: " + url).slice(0, 4500);
  if (p.now === "style") return head + "\n\nВыберите на карточке под ответом. Можно попросить другие, описать стиль своими словами или доверить выбор мне.";
  return head + "\n\nДальше — " + NEXT[p.now] + ". Посмотрите и нажмите «Дальше». Хотите что-то поправить сейчас — напишите сюда, а потом «Дальше».";
}

/** What is left to ask him: what other eyes have missed on the site, then the questions of the plan he has not answered while it was being made. */
const openQuestions = p => [...p.ask ?? [], ...(p.answered ? [] : p.questions ?? [])].reduce((all, q) => all.some(other => alike(q, other)) ? all : [...all, q], []).slice(0, 3).map(q => /[?.!…]$/.test(q) ? q : q + "?");

/** What the program tells the person beside the answer; null — nothing. */
export function endLine(p) {
  const ask = openQuestions(p);
  return [p.enough ? "Остановились на последнем удачном виде." : null, p.cut ? "Сайт готов и работает, но довести его до конца не удалось: помощник прервался." : null,
    p.lost ? "Не вошло разделов из задуманных: " + p.lost + "." : null,
    ask.length ? "Чтобы сайт стал сильнее, ответьте: " + ask.join(" ") : null].filter(Boolean).join(" ") || null;
}

// ---------- the evidence of the choice ----------

/** What the plan has decided, for the studio: the sections and how every question of a visitor is closed. */
const planNote = plan => "# План\n\nГлавная сцена: " + plan.ideas[plan.chosen - 1].idea + (plan.art ? "\n\n## Рисунки\n" + Object.values(plan.art).filter(v => typeof v === "string").map(v => "- " + v).join("\n") : "") + "\n\n" + plan.pages.map(page => "## " + page.name + "\n" + page.sections.map(part => "- " + part.id + ": " + part.move + (part.act ? " [действие: " + part.act + "]" : "") + (part.common ? " (общие знания: " + part.common + ")" : "")).join("\n")).join("\n\n") +
  "\n\n## С первого взгляда\n" + (plan.glance ?? []).map(g => "- " + g.say).join("\n") + "\n\n## Вопросы посетителя\n" + (plan.visitor ?? []).map(v => "- " + v.question + " — " + (v.by === "section" ? "раздел " + v.sections.join(", ") : v.by === "ask" ? "спросить хозяина: " + v.ask : "без ответа: " + v.why)).join("\n") + "\n";

/** Files of the draft for the studio: what was found, both states and why one of them was taken. A client's folder gets none of it. */
async function evidence(s, name, content) {
  if (s.audience !== "employee" || !s.workspace) return;
  const file = join(s.workspace.draftDir, "sborka", ...name.split("/"));
  try { await mkdir(join(file, ".."), {recursive: true}); await writeFile(file, content); } catch (error) { s.run.log.warn("passes.evidence", {run: s.run.id, error}); }
}
async function evidenceOf(s, p, before, after, choice, keep) {
  const folder = "krug-" + p.round + "/", last = p.choices.at(-1), who = {after: "после", before: "до", equal: "равны"};
  for (const [word, pages] of [["do", before], ["posle", after]]) for (const [i, page] of (pages ?? []).entries()) for (const [view, seen] of Object.entries(page.views)) await evidence(s, folder + word + "-" + (i + 1) + "-" + (view === "phone" ? "tel" : "pc") + ".jpg", Buffer.from(seen.sheet, "base64"));
  await evidence(s, folder + "vybor.md", "# Выбор вслепую, круг " + p.round + "\n\nОставлено: " + (keep ? "после" : "до") + ".\nВыбор: " + (choice ? who[choice.better] + " (новый вариант был под буквой " + choice.letter + ")" : "не сделан" + (last.errors[1] > last.errors[0] ? ": после доводки прибавились ошибки" : "")) + ".\nОшибок программы: было " + last.errors[0] + ", стало " + last.errors[1] + ".\n\n## Почему\n" + (choice?.why || "—") +
    (choice?.left.length ? "\n\n## Осталось\n" + findingsText(choice.left) : "") + "\n");
}
