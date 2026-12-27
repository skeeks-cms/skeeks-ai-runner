/**
 * A site made in passes (passes.mjs, site-plan.mjs, review.mjs, best.mjs; README, «Сборка в заходах»): what is a plan; what is a finding; the pictures of a page; then whole
 * builds: the program keeps the order whatever the engine says, a polish that has lost is put back to the letter, a stop, a crash and a spent engine in any pass.
 *
 *   node tests/passes-scenarios.mjs --playwright=<module> [--channel=chrome] [--mode=none|linux] [--part=plan|eyes|shots|win|lose-1|lose-2|lose-3|lose-4|stop-1|stop-2|said|stop-3|stop-4|crash-1|crash-2|cut-page|cut-page-before|cut-theme|cut-new|cut-new-before|cut-foreign|common|common-off|max|enough|enough-early|here|watch|trouble-1|trouble-2|trouble-3|trouble-4|trouble-5|trouble-6|wait|ask|gap|style|style-more|style-stop|style-fail|old]
 *
 * The parts do not depend on each other and may go at the same time (no more than four). Writes "OK: N checks" last; exit 1 on a failure.
 */
import {createRequire} from "node:module";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {checks, pictures, ok, rosa, start, order, deliver, go as short, press, revert, journal, waitFor, sleep, over, flag, draft, prompt, gone, executor, sites} from "./approval-bench.mjs";
import {factsOf, planTroubles, pricesOf, sitePlan} from "../src/executor/site-plan.mjs";
import {album, badFindings, badGaps, choose, chooseAll, findingsText, gapsWork, lookAtAll, lookOrder, sift, shotsOf} from "../src/executor/review.mjs";
import {artTroubles, withArt} from "../src/executor/art.mjs";
import * as style from "../src/executor/style.mjs";
import {choiceOf, contrastOf, mockOf, siteStyle, styleAsked, styleTroubles} from "../src/executor/style.mjs";
import {ORDERS, endLine, levelOf, passRefusal, pictureLimit, pictureRoom, roomOf, unbounded, repeated} from "../src/executor/passes.mjs";
import {commonLine, commonTrouble, judgeCommon} from "../src/executor/common.mjs";
import {claimsAsked} from "../src/executor/everywhere.mjs";
import {groundOf} from "../src/executor/claims.mjs";
import {cutPart} from "../src/executor/strike.mjs";
import {badNames, requestFor, sitePictures} from "../src/executor/site-pictures.mjs";

/** How long a scenario waits for a step of a build: a loaded machine opens a page for half a minute, and that is no failure of the build. */
const PATIENCE = 300000;
const part = flag("part"), want = name => !part || part === name;
const field = (value, from = "said") => ({value, from});
const LOOK = {hero: {code: "band", shape: "below", say: "заголовок, под ним фото"}, fonts: {heading: "Prata", text: "Manrope", css: "//fonts.googleapis.com/css2?family=Prata&family=Manrope:wght@400;700&display=swap"}, palette: {say: "ягода", dark: false}, order: "поля", footer: "строка", motion: "шторка"};
const FIELDS = {"about.what": field("пекарня"), "about.name": field("Зерно"), "contact.phone": field("+7 495 111-22-33"), "contact.address": field("Садовый переулок, 4"), "contact.hours": field("7:00–21:00"),
  "content.goods": field([{title: "Ржаной"}, {title: "Пшеничный"}, {title: "Бородинский"}]), "content.facts": field([{title: "Печём ночью в старой печи"}, {title: "Открываемся в семь утра"}]), "pages.own": field("печь, в которой к утру разгорается огонь", "chosen"), "pages.heading": field("Печём ночью", "chosen")};
const SCENES = [{id: "f1", fact: "Печём ночью в старой печи", scene: "main"}, {id: "f2", fact: "Открываемся в семь утра", scene: null}];
const brief = more => ({kind: "venue", words: "", fields: FIELDS, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: ["fonts", "motion", "hero"], state: "talk", action: "прийти", blocks: "", tone: "", personal: false, look: null, build: null, kinds: ["venue"], common: [],
  fieldsAll: Object.keys(FIELDS), scenes: SCENES, first: true, passes: {}, ...more});
const PLAN = {ideas: [{idea: "Старая печь разгорается к семи утра", gives: "видно, когда хлеб горячий"}, {idea: "Разрез ржаной буханки с закваской", gives: "понятно, из чего хлеб"}, {idea: "Ночь пекаря по часам", gives: "видно, чем он занят"}], chosen: 1, why: "посетитель сразу видит, когда прийти",
  pages: [{name: "Главная", question: "Когда приходить за горячим хлебом?", sections: [{id: "pech", facts: ["f1", "f2"], move: "печь, огонь в которой растёт к утру"}, {id: "hleb", facts: ["content.goods"], move: "буханки в разрезе, крупно"}]}, {name: "Контакты", question: "Как вас найти утром?", sections: [{id: "kak-nayti", facts: ["contact.address", "contact.hours", "contact.phone"], move: "адрес крупной строкой, рядом часы"}]}],
  glance: [{fact: "contact.hours", say: "7:00–21:00"}],
  visitor: [{question: "Когда хлеб горячий?", by: "section", sections: ["pech"]}, {question: "Какой хлеб есть?", by: "section", sections: ["hleb"]}, {question: "Где вас найти?", by: "section", sections: ["kak-nayti"]}, {question: "Есть ли у вас торты?", by: "nothing", why: "пекарня печёт только хлеб"}]};
const ART_ = {drawn: true, technique: "линогравюра в два оттиска", texture: "зерно бумаги, неровный край краски", light: "низкий утренний свет из окна", palette: "ржаной, уголь, белёная мука", like: "вывески старых пекарен", avoid: "гладкие заливки и мультяшный контур", why: "печь старая, хлеб пекут руками: рука должна быть видна"};
const MANNER_ = {code: "editorial", photo: false, figures: true, say: "редакционная иллюстрация: плоские формы", prompt: "Contemporary flat editorial illustration."};
const styleOf = (name, technique, texture, background = "#faf6ea") => ({name, feel: "впечатление: " + name + ", спокойно и по-домашнему", art: {...ART_, technique, texture}, colors: {background, text: "#1b2a24", accent: "#a63a1e"}});
const STYLES = [styleOf("Старая афиша", "гуашевая шелкография в четыре краски", "зерно сетки, сдвиг слоёв"), styleOf("Мука и уголь", "рисунок углём с растушёвкой пальцем", "шершавый картон, крошки пигмента", "#efe7da"), styleOf("Изразец", "роспись по глазури тонкой кистью", "кракелюр, блеск керамики", "#e8eef0")];
const HERO = {subject: "старая печь ночью FAKE:scene", scale: "scene", aspect: "3:2", empty: "left", alt: "Печь ночью"};
const find = more => ({shot: "1-pc-1", place: "правая половина экрана", seen: "огонь в печи нарисован, а печь закрыта", harm: "выглядит ненастоящим", done: "печь открыта, огонь внутри", weight: "heavy", about: "layout", ...more});

try {
  if (want("plan")) {
    const words = ["Печём ночью в старой печи, открываемся в семь утра. Ржаной, пшеничный"], b = brief({}), raw = change => { const p = structuredClone(PLAN); change(p); return p; },
      // A section of a case gets its question of the visitor by itself: the cases are about something else.
      clone = change => raw(p => { change(p); const named = new Set((p.visitor ?? []).flatMap(v => v.sections ?? [])); for (const part of (p.pages ?? []).flatMap(page => page.sections)) if (part.id && p.visitor?.length >= 3 && !named.has(part.id)) p.visitor.push({question: "Зачем мне это знать?", by: "section", sections: [part.id]}); }), hard = p => planTroubles(p, b, words).hard.join("|"), soft = p => planTroubles(p, b, words).soft.join("|");
    ok(hard(PLAN) === "" && soft(PLAN) === "", "a plan that stands on the person's facts is taken: " + hard(PLAN) + soft(PLAN));
    // What a visitor asks before he makes up his mind: every question is closed by something, and nobody counts the sections.
    const seen = (i, v) => clone(p => p.visitor.push({question: "Сколько стоит буханка?", ...v})), whose = "120 ₽ за ржаной — это за буханку или за килограмм?";
    ok(/visitor — не меньше 3/.test(hard(clone(p => delete p.visitor))) && /не меньше 3/.test(hard(clone(p => p.visitor.splice(2)))) && /раздела tseny в плане нет/.test(hard(seen(0, {by: "section", sections: ["tseny"]}))) && /знаком вопроса/.test(hard(seen(0, {by: "ask", ask: "Указано, за что цена"}))) && /почему посетителю хватит/.test(hard(seen(0, {by: "nothing"}))) && /section, ask или nothing/.test(hard(seen(0, {by: "x"}))), "a question left open, a section that is not there, a measure instead of a question");
    ok(hard(seen(0, {by: "ask", ask: whose})) === "" && /вопросов хозяину 4/.test(soft(clone(p => p.visitor.push(...Array.from({length: 4}, (_, i) => ({question: "Вопрос посетителя " + i, by: "ask", ask: "Что вы ответите на " + i + "?"})))))), "three questions to the person at most");
    ok(/отвечают rzhanoy: добавь вопрос в visitor или убери раздел/.test(soft(raw(p => p.pages[0].sections.push({id: "rzhanoy", facts: ["content.goods"], move: "два ломтя рядом, подписи к мякишу"})))), "a section nobody has asked for only makes the site longer");
    ok(/glance — что с первого взгляда/.test(hard(clone(p => delete p.glance))) && /glance: таких фактов в брифе нет — content\.prices/.test(hard(clone(p => p.glance = [{fact: "content.prices", say: "от 120 ₽"}]))), "the first glance stands on what he has told");
    const long = p => { for (const n of [1, 2]) p.pages[0].sections.push({id: "eshche-" + n, facts: ["content.goods"], move: ["печь ночью, огонь растёт", "полка у окна, утренний свет"][n - 1]}); };
    ok(/действие только в начале/.test(soft(clone(long))) && soft(clone(p => { long(p); p.pages[0].sections[2].act = "Позвонить и отложить хлеб"; })) === "" && planTroubles(clone(long), brief({act: "look"}), words).soft.join() === "", "a long page has the action where he makes up his mind; a portfolio is looked at");
    // Different things: the questions are of the thing, the short ones stay short.
    const one = (id, facts, move, more) => ({id, facts, move, ...more}), ask = (question, ...sections) => ({question, by: "section", sections}), ideas = PLAN.ideas;
    const cv = {kind: "resume", act: "write", fields: {"about.what": field("инженер-мостовик"), "about.name": field("Анна"), "content.experience": field([{title: "Мосты через Обь", year: "2019"}]), "contact.email": field("a@example.com")}, scenes: []}, cvPlan = {...PLAN, ideas, glance: [{fact: "about.what", say: "инженер-мостовик"}], pages: [{name: "Главная", question: "Кто это и что умеет?", sections: [one("kto", ["about.what", "about.name"], "имя крупно на пролёте моста"), one("opyt", ["content.experience"], "мосты по годам, силуэтами"), one("svyaz", ["contact.email"], "почта крупной строкой")]}], visitor: [ask("Кто это?", "kto"), ask("Что построила?", "opyt"), ask("Как написать?", "svyaz")]};
    const short = {brief: brief(cv), passes: {now: "plan"}}, got = sitePlan(short, cvPlan, ["Инженер-мостовик, волна, печь, буханка, ночь, хлеб"], {note() {}});
    ok(got.text && short.passes.plan.pages[0].sections.length === 3, "a resume of three sections is taken at once: nobody asks it to grow " + (got.refused ?? ""));
    const party = {...cv, kind: "event", act: "come", fields: {"about.what": field("свадьба"), "content.date": field("12 июня, 15:00"), "contact.address": field("Садовый переулок, 4")}}, wedding = {...cvPlan, glance: [{fact: "content.date", say: "12 июня, 15:00"}], pages: [{name: "Главная", question: "Когда и куда приходить?", sections: [one("kogda", ["content.date", "about.what"], "дата во весь экран"), one("gde", ["contact.address"], "дорога к дому")]}], visitor: [ask("Когда?", "kogda"), ask("Куда ехать?", "gde"), {question: "Что дарить?", by: "nothing", why: "хозяева об этом не просили"}]};
    const invited = sitePlan({brief: brief(party), passes: {now: "plan"}}, wedding, ["свадьба, печь, хлеб, буханка, ночь"], {note() {}});
    ok(invited.text, "so is an invitation of two " + invited.refused);
    const repair = {...cv, kind: "company", act: "call", fields: {"about.what": field("ремонт часов"), "content.services": field([{title: "Чистка", price: "2 500 ₽"}]), "contact.phone": field("+7 495 111-22-33")}}, watches = {...cvPlan, glance: [{fact: "content.services", say: "чистка — 2 500 ₽"}], pages: [{name: "Главная", question: "Возьмутся ли за мои часы?", sections: [one("mehanizm", ["about.what"], "механизм в разрезе"), one("tseny", ["content.services", "contact.phone"], "ценник на верстаке", {act: "Позвонить мастеру"})]}], visitor: [ask("Возьмутся ли за мои часы?", "mehanizm"), ask("Сколько стоит?", "mehanizm", "tseny"), ask("Как отдать часы?", "tseny")]}, shop = {brief: brief(repair), passes: {now: "plan"}};
    ok(/на скольких: «Чистка — 2 500 ₽»/.test(sitePlan(shop, watches, ["ремонт часов, печь, хлеб, буханка, ночь"], {note() {}}).refused), "a price of a repair: asked once what it is for");
    const rich = {brief: brief({look: {manner: {figures: true}}}), passes: {now: "sections", plan: clone(p => { long(p); p.pages[0].sections[2].act = "Позвонить и отложить хлеб"; })}}, first27 = ORDERS.first(rich), rest = ORDERS.sections(rich);
    ok(/«7:00–21:00»/.test(first27) && /меню: ссылки[^\n]*#hleb, #eshche-1/.test(first27) && /eshche-1 — «Позвонить и отложить хлеб»/.test(rest) && /раскрой полностью/.test(rest) && /дважды/.test(rest) && !/меню:/.test(ORDERS.first({...rich, passes: {plan: PLAN}})), "the first screen gets its few words and a menu, the sections their action; a short page has no menu");
    ok(/покажи людей за ним/.test(ORDERS.plan(rich)) && !/покажи людей/.test(ORDERS.plan({brief: brief({kind: "resume", look: {manner: {figures: true}}}), passes: {}})) && !/покажи людей/.test(ORDERS.plan({brief: b, passes: {}})), "people at the thing only where they may be drawn");
    const page = (...shown) => [{page: "/", shown}], line = "Пока вы гуляете, хлеб успеет остыть до тёплого";
    ok(repeated(page(line, "Хлеб горячий с семи утра", line)).length === 1 && !repeated(page(line, "Горячий хлеб — с семи")).length && !repeated([...page(line), ...page(line)]).length && !repeated(page("Садовый переулок, дом 4, вход со двора", "Садовый переулок, дом 4, вход со двора"), "Садовый переулок, дом 4, вход со двора").length, "the same words twice on a page; a fact told anew and the contacts are not");
    // The hand of the pictures (proba-27: nobody had decided it, and the pictures were smooth and from nowhere).
    const MANNER = {code: "editorial", photo: false, figures: true, say: "редакционная иллюстрация: плоские крупные формы", prompt: "Contemporary flat editorial illustration. No text, letters, numbers, logos or watermarks."}, seen2 = brief({look: {palette: {say: "ягода"}, manner: MANNER}});
    ok(/art — как нарисованы/.test(planTroubles(PLAN, seen2, words).hard.join()) && /art: скажи точнее — light \(свет\)/.test(artTroubles({...ART_, light: "да"}, seen2).join()) && /съёмка этому сайту не подходит/.test(artTroubles({...ART_, drawn: false}, seen2).join()) && !artTroubles(ART_, seen2).length && !artTroubles(undefined, b).length, "a site with pictures decides how they are made; one without them does not");
    const made2 = {brief: seen2, passes: {now: "plan"}}; for (let i = 0; i < 2; i++) sitePlan(made2, {...PLAN, art: ART_}, words, {note() {}});
    const series = ["печь ночью", "буханка на столе"].map(subject => requestFor({subject}, withArt(seen2, made2.passes.plan)));
    ok(series.every(text => /Technique: линогравюра в два оттиска\. Texture: зерно бумаги.*Light: низкий утренний.*Palette of the series: ржаной.*Avoid: гладкие заливки/.test(text) && /No text, letters/.test(text) && /without faces/.test(text) && !/flat editorial/.test(text)), "it is in every request, the ready manner is not: " + series[0].slice(0, 200));
    ok(/flat editorial/.test(requestFor({subject: "печь"}, withArt(seen2, null))) && /линогравюра/.test(requestFor({subject: "печь"}, withArt({...seen2, art: ART_}, null))), "no decision — the ready manner; one kept by the service — a picture of a later order too");
    const told2 = brief({fields: {...FIELDS, "look.manner": field("editorial")}, look: {manner: MANNER}}), his = requestFor({subject: "печь"}, withArt(told2, {art: ART_}));
    ok(/flat editorial/.test(his) && !/линогравюра/.test(his) && /Light: низкий/.test(his), "a manner he has named himself stays, only made exact");
    const shot = brief({look: {manner: {...MANNER, photo: true, figures: false}}});
    ok(withArt(shot, {art: {...ART_, drawn: false}}).look.manner.figures === false && withArt(shot, {art: ART_}).look.manner.figures === true && /Nobody in the picture/.test(requestFor({subject: "печь"}, withArt(shot, {art: {...ART_, drawn: false}}))), "a photo has nobody in it, a drawing may have small ones");
    ok(/в art, реши/.test(ORDERS.plan({brief: seen2, passes: {}})) && !/в art, реши/.test(ORDERS.plan({brief: b, passes: {}})) && /видна ли эта рука[^\n]*мультяшная/.test(lookOrder("full", [], "слова", 3, [], [], [], "линогравюра.")) && !/мультяшная/.test(lookOrder("full", [], "слова")), "it is asked for in the plan and looked for by other eyes");
    // «Показать варианты и спросить меня».
    const chooser = brief({passes: {style: "ask"}, look: {palette: {say: "ягода"}, manner: MANNER_, fonts: LOOK.fonts}}), three = {...PLAN, styles: STYLES, hero: HERO}, asks3 = p => planTroubles(p, chooser, words, true, true).hard.join();
    ok(styleAsked({brief: chooser}) && !styleAsked({brief: seen2}) && !styleAsked({brief: {...chooser, look: {}}}) && !styleAsked({brief: {...chooser, fields: {...FIELDS, "look.manner": field("gouache")}}}), "asked only when he wants it, there are pictures, and he has not named the manner himself");
    ok(asks3(three) === "" && /ровно 3/.test(asks3({...three, styles: STYLES.slice(0, 2)})) && /та же рука/.test(asks3({...three, styles: [STYLES[0], {...STYLES[0], name: "Афиша два"}, STYLES[2]]})) && /не читается/.test(asks3({...three, styles: [STYLES[0], STYLES[1], {...STYLES[2], colors: {background: "#ffffff", text: "#cccccc", accent: "#000000"}}]})) && /hero/.test(asks3({...three, hero: {...HERO, subject: "наша команда у печи"}})), "three different hands, colours one can read, a first picture that may be drawn");
    ok(/уже видел/.test(styleTroubles(STYLES, chooser, {former: ["гуашевая шелкография в четыре краски"]}).join()) && Math.round(contrastOf("#ffffff", "#000000")) === 21, "what he has seen is not offered again");
    const st3 = {round: 2, items: STYLES.map((one, i) => ({...one, file: i ? "2-" + i + ".webp" : null}))}, answer3 = styleChoice => choiceOf({brief: {styleChoice}, passes: {style: st3}});
    ok(answer3({round: 1, pick: 2}) === null && answer3({round: 2, pick: 1}) === null && answer3({round: 2, pick: 2}).pick === 2 && answer3({round: 2, auto: true}).auto && answer3({round: 2, more: true}).more && answer3({round: 2, words: " как в старой книге "}).words === "как в старой книге" && answer3({round: 2, words: "  "}) === null && answer3(null) === null, "an answer to other pictures, or to one that was not drawn, is none");
    const mock = mockOf({...chooser, action: "прийти", fields: {...FIELDS, "pages.heading": field("<b>Печём</b> ночью")}}, {hero: HERO, glance: ["7:00–21:00"]}, {...STYLES[0], format: "webp"}, Buffer.from("x"));
    ok(/&lt;b&gt;Печём/.test(mock) && /background:#faf6ea/.test(mock) && /Prata/.test(mock) && /7:00–21:00/.test(mock) && />Прийти</.test(mock) && !/https?:/.test(mock), "the picture is shown with the words, the font and the colours; nothing is loaded");
    ok(/refused/.test(JSON.stringify(siteStyle({passes: {now: "first"}}, {styles: STYLES}))) && /стиль картинок/.test(passRefusal({passes: {now: "style"}}, "write")), "the tool is for its pass only, and nothing is written in it");
    // proba-27: «3 200 ₽» written as he has said it, and the plan was sure that everything had been told.
    const river = brief({fields: {...FIELDS, "content.services": field([{title: "Маршрут 17 км", price: "3 200 ₽"}, {title: "Маршрут 9 км", price: "2100"}]), "content.facts": field([{title: "Печём ночью в старой печи"}, {title: "Открываемся в 7:00"}])}}), sure = clone(p => p.visitor.pop());
    const s27 = {brief: river, passes: {now: "plan"}}, hand = p => sitePlan(s27, p, words, {note() {}}), first = hand(sure);
    ok(pricesOf(river).join("|") === "Маршрут 17 км — 3 200 ₽|Маршрут 9 км — 2100" && /Цены из брифа: «Маршрут 17 км — 3 200 ₽»/.test(ORDERS.plan(s27)) && !/Цены из брифа/.test(ORDERS.plan({brief: b, passes: {now: "plan"}})), "the plan is shown the prices as he has told them: " + pricesOf(river));
    ok(/ни одного раздела из общих знаний.*на скольких: «Маршрут 17 км — 3 200 ₽»/.test(first.refused) && !s27.passes.plan && hand(sure).text && s27.passes.plan, "a plan that says everything has been told is asked once to look again, the same one is taken then: " + first.refused);
    const asks = {brief: river, passes: {now: "plan"}}, withCommon = clone(p => { p.pages[0].sections.push({id: "rzhanoy", common: "Чем ржаной хлеб отличается от пшеничного?", move: "два ломтя рядом, подписи к мякишу"}); p.visitor[3] = {question: "Чем ржаной лучше?", by: "section", sections: ["rzhanoy"]}; });
    const doubt = clone(p => p.visitor[3] = {question: "За что 3 200?", by: "ask", ask: "3 200 ₽ за 17 км — это за лодку или с человека?"});
    ok(/ни одного раздела/.test(sitePlan(asks, doubt, words, {note() {}}).refused) && sitePlan(asks, doubt, words, {note() {}}).text && asks.passes.questions.join() === "3 200 ₽ за 17 км — это за лодку или с человека?" && sitePlan({brief: river, passes: {now: "plan"}}, withCommon, words, {note() {}}).text, "the question goes to him; with a section of common knowledge a plan is taken at once");
    ok(factsOf(b).get("content.goods") === 3 && !factsOf(b).has("pages.own"), "a list is as many facts as it has lines; the engine's own ideas are no facts");
    ok(/таких фактов в брифе нет — content\.reviews/.test(hard(clone(p => p.pages[0].sections[1].facts = ["content.reviews"]))), "a fact nobody has told is no ground for a section");
    ok(/нет того, что рассказал человек: f2/.test(hard(clone(p => p.pages[0].sections[0].facts = ["f1"]))), "a fact of the person that is forgotten is named");
    ok(/показаны одним приёмом/.test(soft(clone(p => p.pages[0].sections[1].move = "печь, огонь в которой растёт к утру"))), "neighbours made the same way");
    ok(/держится на 1 опорах/.test(soft(clone(p => p.pages[1].sections[0].facts = ["contact.address"]))) && soft(clone(p => p.pages[1].sections[0].facts = ["content.goods"])) === "", "a page of one fact is a section, three goods are enough for a page");
    const wished = brief({fields: {...FIELDS, "pages.ideas": field(["Печь разгорается к утру"]), "look.moves": field(["крупные цифры"]), "pages.refused": field(["карусель"]), "pages.said": field(["Хочу, чтобы было по-новому"])}}), order = b => ORDERS.plan({brief: b, passes: {now: "plan"}});
    ok(["pages.ideas", "pages.said", "look.moves", "pages.refused"].every(f => !factsOf(wished).has(f) && planTroubles(clone(p => p.pages[0].sections[1].facts = [f]), wished, words).hard.join().includes("таких фактов в брифе нет — " + f)) && /pages\.said — его слова[^;]*content\.facts/.test(order(wished)) && /pages\.ideas — согласованные идеи.*look\.moves.*pages\.refused — чего он не хочет/.test(order(wished)) && !/ещё материал/.test(order(b)), "what was agreed upon in a talk is told to the plan, and is no ground for a section");
    // What is known to everybody: a ground of its own, with the question it answers.
    const shared = {id: "rzhanoy", common: "Чем ржаной хлеб отличается от пшеничного?", move: "два ломтя рядом, подписи к мякишу"}, more = {id: "hranit", common: "Как хранить хлеб, чтобы он не черствел?", move: "хлебница в разрезе"};
    ok(hard(clone(p => p.pages[0].sections.push(shared))) === "" && soft(clone(p => p.pages[0].sections.push(shared))) === "", "a section of common knowledge stands on the question it answers");
    const slider = {...PLAN.pages[0].sections[0], script: "двигает ползунок и видит печь ночью и утром"}, live = p => { p.pages[0].sections[0] = slider; };
    ok(hard(clone(live)) === "" && /скриптов на этом сайте нет/.test(planTroubles(clone(live), b, words, false).hard.join()) && /script — что посетитель делает/.test(hard(clone(p => p.pages[0].sections[0] = {...slider, script: "да"}))), "a section the visitor moves by hand: what he does, and only where scripts are allowed");
    ok(/впиши разделу script/.test(ORDERS.plan({brief: b, passes: {now: "plan"}, scripts: {off: false}})) && !/script/.test(ORDERS.plan({brief: b, passes: {now: "plan"}})), "the plan is asked for it only then");
    ok(soft(clone(p => { p.pages[1].sections = [{...p.pages[1].sections[0], facts: ["contact.address"]}, shared, more]; })) === "" && /вся из общих знаний/.test(soft(clone(p => p.pages.push({name: "Советы", question: "Как выбрать хлеб?", sections: [shared, more, {...shared, id: "tretiy", common: "Почему корка трескается при выпечке?"}]})))), "a page may stand on both, but not on common knowledge alone when nobody has asked for it");
    ok(/common — вопрос посетителя/.test(hard(clone(p => p.pages[0].sections.push({...shared, common: "хлеб"})))) && /уже отвечает другой раздел/.test(soft(clone(p => p.pages[0].sections.push(shared, {...shared, id: "esche"})))) && /или на какой вопрос/.test(hard(clone(p => p.pages[0].sections.push({id: "pusto", move: "красивый раздел"})))), "without a question, twice the same one, neither a fact nor a question");
    ok(planTroubles(clone(p => p.pages[1].sections[0].facts = ["contact.address"]), brief({fields: {...FIELDS, "pages.list": field(["Главная", "Контакты"])}}), words).soft.length === 0, "a page the person has asked for needs no count");
    ok(/ровно три сцены/.test(hard(clone(p => p.ideas.pop()))) && /одна и та же мысль/.test(soft(clone(p => p.ideas[1] = p.ideas[0]))) && /ничего из слов/.test(soft(clone(p => p.ideas[0].idea = "Красивый эффект волны"))), "three scenes, all different, the chosen one of his own thing");
    ok(/назван дважды/.test(hard(clone(p => p.pages[1].sections[0].id = "pech"))) && /id раздела/.test(hard(clone(p => p.pages[0].sections[0].id = "Печь"))) && hard(null) && hard({}) && hard({ideas: 1, pages: [null]}), "ids, and what is no plan at all");
    const s = {brief: b, passes: {now: "plan"}}, soft1 = clone(p => p.pages[1].sections[0].facts = ["contact.address"]), send = p => sitePlan(s, p, words, {note() {}});
    ok([1, 2, 3].every(() => /не принят/.test(send(soft1).refused)) && !s.passes.plan && send(soft1).text && s.passes.plan, "a matter of quality is asked for three times, then the plan is taken as it is");
    const s2 = {brief: b, passes: {now: "plan"}}; for (let i = 0; i < 6; i++) sitePlan(s2, clone(p => p.pages[0].sections[1].facts = ["x"]), words, {note() {}});
    ok(!s2.passes.plan && /уже принят/.test(sitePlan({brief: b, passes: {now: "first"}}, PLAN, words, {}).refused), "an invented fact is never taken; a plan is made once");
    const at = (now, plan) => ({passes: {now, plan}, pictures: new Map([["hero", {}]])});
    ok(/разбор и план/.test(passRefusal(at("plan"), "write")) && /План принят/.test(passRefusal(at("plan", PLAN), "write")) && passRefusal(at("first"), "write") === null && passRefusal({}, "write") === null, "nothing is written before the plan, and nothing in the same breath after it");
    ok(passRefusal(at("first"), "site_pictures", {items: [1]}) === null && /только его картинку/.test(passRefusal(at("first"), "site_pictures", {items: [1, 2, 3]})) && passRefusal(at("sections"), "site_pictures", {items: [1, 2, 3, 4, 5]}) === null, "pictures of the whole site wait for the first screen");
    const polish = {passes: {now: "polish", round: 1, pictured: 6}, pictures: new Map(Array.from({length: 9}, (_, i) => ["p" + i, {}]))};
    ok(passRefusal(polish, "site_pictures", {items: [1, 2]}) === null && /не больше 5 картинок, уже заказано 3/.test(passRefusal(polish, "site_pictures", {items: [1, 2, 3]})) && pictureRoom(polish) === 5 && pictureRoom(at("sections")) === 0, "a polish may order five pictures of its own, whatever the build has ordered");
    ok(roomOf({}) === 250000 && roomOf({contextWindow: 828400}) === 250000 && roomOf({contextWindow: 200000}) === 120000 && Math.round(roomOf({contextWindow: 828400, longFrom: 272000})) === 244800, "a session is left by its size and its price, not only by the share of a great window");
    // How strong: what the service sends, and what a build of the studio is not held by.
    const build = (passes, more = {}) => ({brief: {passes, pictureLimit: 16, ...more}, building: true, passes: {now: "polish", round: 1, pictured: 0}, pictures: new Map(Array.from({length: 40}, (_, i) => ["p" + i, {}]))});
    ok(JSON.stringify([levelOf(build({})), levelOf(build({rounds: 5, light: true, watch: true})), levelOf(build({rounds: 99})), levelOf(build({rounds: 0}))]) === '[{"rounds":2,"light":false,"watch":false},{"rounds":5,"light":true,"watch":true},{"rounds":2,"light":false,"watch":false},{"rounds":0,"light":false,"watch":false}]', "the level as the service sends it, an odd number is the ordinary one");
    const studio = build({}, {unbounded: true});
    ok(pictureLimit(studio) === Infinity && pictureLimit(build({pictures: 20}, {unbounded: true})) === 20 && pictureLimit(build({})) === 21 && passRefusal(studio, "site_pictures", {items: Array(9)}) === null && passRefusal(build({}), "site_pictures", {items: [1]}) !== null, "the studio's build has no count of pictures unless the employee has given one; a client's has");
    ok(unbounded(studio) && !unbounded({...studio, building: false}), "only while a site is being made: an ordinary edit keeps its limits");
    ok(endLine({}) === null && /прервался/.test(endLine({cut: true})) && /ответьте: Откуда зерно\? Кто печёт\?$/.test(endLine({ask: ["Откуда зерно?", "Кто печёт"]})), "what the person is told beside the answer");
    const open = {ask: ["Откуда зерно?"], questions: ["Кто печёт хлеб?", "Откуда зерно?"], asked: true};
    ok(endLine(open) === "Чтобы сайт стал сильнее, ответьте: Откуда зерно? Кто печёт хлеб?" && endLine({...open, answered: true}) === "Чтобы сайт стал сильнее, ответьте: Откуда зерно?" && endLine({...open, ask: [], answered: true}) === null, "a question of the plan he has not answered is told once more, never twice: " + endLine(open));
  }

  if (want("common")) {
    const ground = groundOf(["Печём хлеб ночью. Ржаной 120 ₽"]), trouble = text => commonTrouble(text, ground), why = text => trouble(text)?.why ?? null;
    ok(["Ржаной хлеб плотнее пшеничного и дольше остаётся мягким", "Хлеб хранят в тканевом мешке, в холодильнике он черствеет быстрее", "Закваска — это мука и вода, в которых живут дрожжи", "Выбирайте ржаной, если любите кислинку", "Печём хлеб ночью"].every(t => why(t) === null), "what everybody knows, and his own words beside it, are no trouble");
    ok(/от имени хозяина/.test(why("Мы замешиваем тесто вручную на старинной закваске")) && /величина «36»/.test(why("Тесто на закваске поднимается 36 часов")) && /обещание/.test(why("Бесплатная доставка тёплого хлеба по всему району")) && /здоровье/.test(why("Ржаной хлеб лечит желудок и снижает давление")), "speaking for him, a figure, a promise and advice on health are");
    // Only quantities are forbidden: counting and names everybody uses are not, what cannot be told is a remark.
    ok(["Три шага к хорошей корке", "5 вопросов перед покупкой хлеба", "1. Дайте хлебу остыть", "3 простых способа сохранить мякиш", "Лист А4 под буханку", "Масло обновляют раз в год"].every(t => trouble(t) === null), "counting, a list and «лист А4» are no trouble");
    ok(["Ржаной легче на 15 %", "Дверь печи 80 см", "Хранится 3 дня", "Стоит от 90 рублей", "Мякиш остывает за 2 часа", "Пекут при 220°"].every(t => trouble(t)?.level === "error"), "a share, a size, a term, a price are errors: " + ["Ржаной легче на 15 %", "Дверь печи 80 см", "Хранится 3 дня", "Стоит от 90 рублей", "Мякиш остывает за 2 часа", "Пекут при 220°"].map(t => trouble(t)?.level));
    ok(trouble("Кислинку ржаного впервые описали в 1360 словах")?.level !== "error" && trouble("Ржаная мука сорта 1370")?.level === "note" && trouble("Закваска зреет две-три недели в тёплом помещении")?.level === "note", "a number that may be anything is a remark");
    const part = (id, lines, question = "Чем ржаной хлеб отличается от пшеничного?") => ({id, question, lines, page: "/", name: "Главная"}), plan = {pages: [{sections: [{id: "rzhanoy", common: "Чем отличается?"}, {id: "pech", facts: ["f1"]}]}]}, line = "Окошко с металлическим лотком сохранилось с тех времён";
    const mine = judgeCommon([part("rzhanoy", ["Ржаной хлеб плотнее"]), part("pech", [line])], plan, ["Печём хлеб"]);
    ok(mine.parts.map(p => p.id).join() === "rzhanoy" && mine.keys.size === 1, "a mark on a section the plan has as his own lets nothing through");
    ok(judgeCommon([part("pech", [line])], null, ["Печём хлеб"]).parts.length === 1 && !judgeCommon([part("", [line]), part("a1", [line], "Хлеб")], null, []).parts.length, "without a plan the mark is enough, with an id and a question");
    ok(cutPart('<div><section class="x" data-part="ab" id="t"><section><p>в</p></section><img src="a>b"></section><section data-part="a">я</section></div>', "ab").text === '<div><section data-part="a">я</section></div>' && cutPart('<section data-part="a"><p>', "a").count === 0 && cutPart("<div data-part='a'>x</div>", "a").text === "", "a section goes whole, with what is inside; a broken one stays");
    ok(/не с ваших слов, это общие сведения: «Чем\?» \(главная страница\)/.test(commonLine({building: true, common: [{question: "Чем?", page: "/"}]})) && commonLine({building: false, common: [{question: "Чем?", page: "/"}]}) === null, "the person is told of them");
    const shots = [{path: "/", name: "Главная", views: {desktop: {screens: ["d"], sheet: "s"}}}];
    ok(/не со слов хозяина, а из общих знаний[^\n]*«Чем отличается\?»[^\n]*грубая находка/.test(lookOrder("full", album(shots).list, "слова", 3, [], ["Чем отличается?"])) && !/общих знаний/.test(lookOrder("full", album(shots).list, "слова")), "other eyes look for what is wrong and empty there");
  }

  if (want("eyes")) {
    const pages = (n, sheet = "s") => [{path: "/", name: "Главная", views: {desktop: {screens: Array(n).fill("d"), sheet, height: 900 * n}, phone: {screens: ["p"], sheet, height: 800}}}], {names, list} = album(pages(2)), b = brief({});
    ok([...names.keys()].join() === "1-pc,1-pc-1,1-pc-2,1-tel,1-tel-1" && list.length === 2 && !/до |после|новый|прежн/.test(JSON.stringify(list)), "pictures by their names; nothing tells which one is newer");
    ok(badFindings([find()], names, 1) === null && /нет снимка 7-pc/.test(badFindings([find({shot: "7-pc"})], names, 1)) && /где и что/.test(badFindings([find({seen: "плохо"})], names, 1)) && /вредит/.test(badFindings([find({harm: ""})], names, 1)) && /исправленным/.test(badFindings([find({done: ""})], names, 1)), "a finding without a picture, a place, the harm or the way it would look is none");
    ok(/хотя бы 3/.test(badFindings([find()], names, 3)) && badFindings([], names, 0) === null && badFindings(null, names, 0) !== null, "«everything is fine» is no answer when findings are asked for");
    const one = f => sift([find(f)], b);
    ok(/короткое имя из слов человека/.test(one({about: "picture", done: "на борту лодок читаемые имена, надписи на картинке"}).work[0].not) && /людей не создаём/.test(one({about: "picture", done: "новичка учит инструктор на берегу"}).work[0].not ?? "людей не создаём") && !one({about: "layout", done: "имена на бортах, нарисованных кодом"}).work[0].not, "advice that is not allowed keeps the trouble and loses the way");
    const done = "У обеих сумм явно указано, за кого или за что берут плату. Для 17 км единицу расчёта подтвердил владелец", ask = "3 200 ₽ за 17 км — это за лодку или с человека?";
    ok(one({about: "missing", done, ask}).ask.join() === ask && !one({about: "missing", done}).ask.length && !one({about: "missing", done, ask: done}).ask.length && !one({about: "layout", ask}).ask.length, "he is asked a question, never told the measure a finding is judged by");
    ok(/ask — вопрос хозяину/.test(badFindings([find({about: "missing", done})], names, 1)) && badFindings([find({about: "missing", done, ask})], names, 1) === null && badFindings([find({about: "missing", done})], names, 1, false) === null, "such a finding is handed in with its question");
    const gaps = [{question: "Что взять с собой?", known: "everyone"}, {question: "Что входит в цену?", known: "words"}, {question: "За что 3 200 ₽?", known: "owner", ask}], done2 = gapsWork(gaps, () => "otvet-1");
    ok(done2.ask.join() === ask && done2.work.length === 2 && /data-part="otvet-1" data-common="Что взять с собой\?"/.test(findingsText(done2.work)) && /словами хозяина/.test(done2.work[1].done), "what he has not learned becomes a section, a line or a question to the owner");
    ok(badGaps([]) === null && /чего не хватило/.test(badGaps(undefined)) && /known/.test(badGaps([{question: "Что взять?", known: "x"}])) && /ask/.test(badGaps([{question: "Почём это?", known: "owner"}])) && /decide/.test(lookOrder("full", list, "слова")) && !/decide/.test(lookOrder("first", list, "слова")), "it is asked apart from what is wrong, and an empty list is an answer");
    ok(/Хозяина уже спросили, об этом не пиши: Кто печёт хлеб\?/.test(lookOrder("full", list, "слова", 3, [], [], ["Кто печёт хлеб?"])) && !/уже спросили/.test(lookOrder("full", list, "слова")), "what the plan has asked is not asked twice");
    ok(!one({about: "missing"}).work.length && !one({place: "плашка cookie внизу"}).work.length, "what the person has not told is a question to him; our own notice is nobody's fault");
    ok(!/план|помощник|сделал/i.test(lookOrder("full", list, "слова")) && /Не хвали/.test(lookOrder("full", list, "слова")) && /последним|бывает ли так/.test(lookOrder("first", list, "слова")), "the order says nothing of who has made it");
    // A name on the thing itself: of the brief, letter for letter, read by other eyes.
    ok(badNames(["Щука", "Бабушка"], ["На каждой лодке имя: «Щука», «Цапля», «Бабушка»"]) === null && /«Щуки»/.test(badNames(["Щуки"], ["имя «Щука»"])) && /«Щук»/.test(badNames(["Щук"], ["имя «Щука»"])) && /до 16 знаков/.test(badNames(["Прокат байдарок на реке"], ["Прокат байдарок на реке"])) && /до трёх/.test(badNames(["а", "б", "в", "г"], ["а б в г"])), "a short name as the person has given it, nothing else");
    const drawn = {...b, look: {manner: {prompt: "Flat illustration. No text, letters, numbers, logos or watermarks. No recognisable real building or brand.", say: "плоская"}}}, plainAsk = requestFor({subject: "лодка у мостков"}, drawn), named = requestFor({subject: "лодка у мостков", lettering: ["Щука"]}, drawn);
    ok(/No text, letters/.test(plainAsk) && !/only lettering/.test(plainAsk) && !/No text, letters/.test(named) && /only lettering[^\n]+«Щука»[^\n]+No other text/.test(named) && /No recognisable real building/.test(named), "the ban on text is lifted for that name only");
    const shop = {brief: {...drawn, state: "build", pictures: "made", scenes: []}, building: true, options: {images: {unavailable: () => false, config: {}}}, run: {targets: {}}, history: [], asked: "лодка Щука у мостков", fileWords: {texts: [], site: [], pictures: new Map()}}, one1 = [{place: "hero", subject: "лодка у мостков", aspect: "16:9", alt: "Лодка", lettering: ["Щука"]}];
    ok(/надписей на картинках не делаем/.test((await sitePictures(shop, one1, {note() {}})).refused) && /в брифе со слов человека такого имени нет/.test((await sitePictures({...shop, passes: {now: "sections"}}, one1, {note() {}})).refused), "outside a build in passes, and without the brief, no name is painted");
    ok(/Прочитай крупно, буква за буквой/.test(lookOrder("full", list, "слова", 3, ["Щука"])) && !/буква за буквой/.test(lookOrder("full", list, "слова")), "other eyes are told what must be written there");
    ok(/страница продолжается/.test(JSON.stringify(album([{path: "/", name: "Главная", views: {phone: {screens: ["p"], sheet: "s", cut: true}}}]).list)) && !/продолжается/.test(JSON.stringify(list)), "a page that is longer than its pictures is told to be so");
    // The blind choice, whichever letter the newer one has.
    const run = (letter, args) => choose(pages(1), pages(3), "слова", async (text, tools) => { run.text = text; run.answers = []; for (const a of [args].flat()) run.answers.push(await tools[1].call(a)); run.shot = await tools[0].call({name: letter + "-1-pc-3"}); }, letter), why = "видно, что печь открыта и огонь внутри неё";
    const a = await run("А", {better: "А", why, left: [find({shot: "А-1-pc-1"})]});
    ok(a.better === "after" && a.left.length === 1 && run.shot.image === "d" && (await run("Б", {better: "А", why, left: []})).better === "before" && (await run("Б", {better: "Б", why, left: []})).better === "after" && (await run("Б", {better: "равны", why, left: [find({shot: "Б-1-pc-1"})]})).left.length === 1, "the letter is turned into the state it stands for, both ways");
    const twice = await run("А", [{better: "А", why, left: [find({shot: "Б-1-pc-1"})]}, {better: "А", why, left: []}, {better: "Б", why, left: []}]);
    ok(run.answers[0].isError && twice.better === "after" && run.answers[2].isError, "what is left must be of the chosen one; the choice is made once");
    // A site of any size: a session for every six pages, the bad ones first; only what looks different is compared.
    const many = (n, sheet = () => "s") => Array.from({length: n}, (_, i) => ({path: "/p" + i, name: "С" + i, views: {desktop: {screens: ["d" + sheet(i)], sheet: "s"}}})), seen = [];
    const all = await lookAtAll(many(14), "слова", {kind: "full", least: 3}, async (text, tools) => { seen.push(text); const n = seen.length; await tools[1].call({decide: n === 1 ? [{question: "Что взять с собой?", known: "everyone"}] : [], items: [find({shot: "2-pc-1", weight: n === 3 ? "heavy" : "light"}), find({shot: "1-pc-1", weight: "light"}), find({shot: "1-pc", weight: "trifle"})]}); });
    ok(seen.length === 3 && /С13/.test(seen[2]) && !/С13/.test(seen[0]) && all.items.length === 9 && all.items[0].weight === "heavy" && all.items[0].page === "С13" && all.items.at(-1).weight === "trifle", "every page of a large site is seen, a finding knows its page");
    const compared = [], pair = (better, n = 14) => chooseAll(many(n), many(n, i => i % 2 ? "s" : "новый"), "слова", async (text, tools) => { compared.push(text); const letter = /— страница «С/.test(text) ? [..."АБ"].find(l => new RegExp("- " + l + "-1-pc").test(text)) : "А"; await tools[1].call({better: better ?? letter, why, left: []}); });
    const equal = await pair("равны");
    ok(compared.length === 2 && !/С1»|С3»|С13»/.test(compared.join("")) && /С12»/.test(compared[1]) && equal.better === "equal" && /Часть 2 \(равны\)/.test(equal.why), "pages that look the same are not compared, seven others in two parts");
    ok(await chooseAll(many(3), many(3), "слова", async () => { throw Error("nobody is asked"); }) === null, "nothing looks different — nobody is asked");
    // The letter is drawn anew every time, and the order is the same to a sign whichever it is: there is nothing to know it by.
    const orders = new Set(), letters = new Set();
    for (let i = 0; i < 60; i++) letters.add((await choose(pages(2), pages(2), "слова", async (text, tools) => { orders.add(text); await tools[1].call({better: "равны", why, left: []}); })).letter);
    ok(letters.size === 2 && letters.has("А") && letters.has("Б"), "the newer one is under either letter: " + [...letters]);
    ok(orders.size === 1 && !/нов(ый|ее) вариант|прежн|доводк/i.test([...orders][0]), "whoever chooses is given the same words whichever letter is the newer");
    ok(await run("А", []) === null, "nobody has chosen — null, not a victory");
  }

  const HTML = (more = "", tail = "") => '<div class="pg"><section data-part="pech" data-scene="f1"><h1>Печём ночью, открываемся в семь</h1><p>Печём ночью в старой печи, открываемся в семь утра.</p><div class="own">7:00–21:00</div><p>Садовый переулок, 4</p><a href="tel:+74951112233">+7 495 111-22-33</a>' + more + "</section>" + tail + "</div>";
  const BREAD = '<section data-part="hleb"><h2>Хлеб</h2><p>Ржаной, пшеничный, бородинский</p></section>', TALL = '<div style="height:2600px;background:linear-gradient(#eee,#ccc)"></div>', CONTACTS = '<div class="pg"><section data-part="kak-nayti"><h1>Как нас найти</h1><p>Садовый переулок, 4. 7:00–21:00</p><a href="tel:+74951112233">+7 495 111-22-33</a></section></div>';
  const HEAD = '<header style="height:70px"><a href="/">Зерно</a> <a href="/contacts">Контакты</a></header>', CSS = "body{margin:0;font:18px sans-serif;color:#111;background:#fff}a{display:inline-block;padding:14px;color:#111}";
  const install = site => {
    site.pages.clear();
    for (const [id, name, path, body] of [[1, "Главная", "/", "<h1>Мой сайт</h1>"], [4, "Контакты", "/contacts", "<h1>Контакты</h1>"]]) site.pages.set(id, {id, pid: id === 1 ? null : 1, name, path, active: "Y", is_index: 1, description_full: body, url: path});
    site.theme.config = {css_code: "body{margin:0}"};
    site.page = path => { const found = [...site.pages.values()].find(p => p.path === path); return path.startsWith("/net-takoi-") ? 404 : !found ? null : found.redirect_tree_id ? 301
      : '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + found.name + '</title><meta name="description" content="Хлеб"><style>' + CSS + "</style></head><body>" + HEAD + "<main>" + found.description_full + '</main><div style="position:fixed;bottom:0">Мы используем cookie</div></body></html>'; };
  };
  const onBrief = (b, data) => { const fields = {...b.fields}; for (const one of data.set ?? []) fields[one.field] = field(one.value, one.from); return {...b, fields, ...(data.build ? {state: "build", look: LOOK} : {}), ...(data.made ? {state: "made", first: false} : {})}; };
  const coded = v => typeof v === "string" ? v.replace(/[0-9@ ]/g, c => String.fromCharCode(0xe000 + c.charCodeAt(0))) : Array.isArray(v) ? v.map(coded) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coded(x)])) : v;
  const say = (name, args) => "#mcp=" + name + ":" + JSON.stringify(coded(args)).replace(/[\ue000-\ue0ff]/g, c => "\\u" + (c.charCodeAt(0) - 0xe000).toString(16).padStart(4, "0"));
  const edit = (id, html, name) => say("site_call", {name: "cms_tree_update", arguments: {id, attributes: {view_file: "html-content", description_full: html, ...(name ? {meta_title: name} : {})}}}), css = value => say("site_call", {name: "cms_theme_update", arguments: {id: 1, config: value}});
  const b64 = text => Buffer.from(text).toString("base64"), pass = (name, text) => "#pass=" + name + ":" + b64(text), look = "#mcp=browser_check:" + JSON.stringify({site_path: "/", viewport: "phone", attach: false}) + " #mcp=browser_check:" + JSON.stringify({site_path: "/", viewport: "desktop", attach: false});
  const on = (name, text) => "#on" + name + "=" + b64(text), found = (...items) => say("findings", {decide: [], items, unused: "огонь растёт при прокрутке"});
  const three = [find(), find({place: "низ страницы"}), find({about: "missing", done: "указано, кто печёт хлеб", ask: "Кто печёт хлеб?"})], WORDS = "Печём ночью в старой печи. Открываемся в семь утра. Хлеб ржаной, пшеничный, бородинский. ";
  /** A whole build; every piece may be replaced. */
  const build = ({plan = say("site_plan", PLAN) + " " + say("site_plan", PLAN), first = edit(1, HTML()) + " " + look, sections = edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS), polish = [], eyes = on("first", found()) + " " + on("full", found(...three)), choice = ""} = {}) =>
    // The orders of other eyes come first: they are found in the person's words, and those are told only so far.
    WORDS + [eyes, choice && on("choice", choice), say("site_brief", {build: true}) + " " + plan, ...(Array.isArray(first) ? first : [pass("first", first)]), ...(Array.isArray(sections) ? sections : [pass("sections", sections)]), ...[polish].flat().map(t => pass("polish", t))].join(" ");
  /** A build has an hour and a half: with the ten minutes of the bench it would never come to the polish. */
  const TERM = {timeLimitSeconds: 5400}, go = async (text, more) => { const r = order(text, more); await deliver(r, TERM); await waitFor(() => r.finish, PATIENCE, "the end of the build"); return r; };
  const options = more => ({brief: brief({}), onBrief, ...more}), folder = r => join(draft(r), "sborka"), text = id => rosa.pages.get(id).description_full, titles = r => r.events.filter(e => /^(Продумываю|Собираю|Смотрю на сайт|Довожу)/.test(e)).join("|");
  const logged = (r, name) => journal.map(l => { try { return JSON.parse(l); } catch { return {}; } }).filter(l => (l.event ?? l.msg ?? l.message) === name && l.run === r.id);
  if (part?.startsWith("style") || !part) pictures(part === "style-stop" ? {parallel: 1} : {});
  if (!["plan", "eyes", "shots"].includes(part)) await start();

  if (want("shots")) {
    install(rosa);
    const pw = flag("playwright"), key = sites.issue("rosa", "shots", 600).key;
    rosa.pages.get(1).description_full = '<h1>Хлеб</h1><div style="height:3000px"><div style="position:sticky;top:0;height:900px;background:#063"><p style="color:#fff">Закреплённый раздел</p></div></div><div style="height:900px;background:#a00"></div>';
    const s = {options: {browser: {playwright: pw, channel: flag("channel") ?? "", check: {memoryMb: 700}}}, run: {id: 1, targets: {site: {origin: sites.origin("rosa"), key}}, service: {sites: {stand: true}}, checkStop() {}, log: {info() {}, warn: (...a) => console.log(a)}}};
    const [page, none] = [(await shotsOf(s, [{path: "/", name: "Главная"}, {path: "/net-takoi-x", name: "Нет"}])), null];
    ok(page.length === 1 && page[0].views.desktop.screens.length >= 3 && page[0].views.desktop.screens.length <= 6 && page[0].views.phone.screens.length >= 3, "screen by screen, on both windows; a page that does not open is left out: " + page[0].views.desktop.screens.length);
    const {chromium} = createRequire(import.meta.url)(pw), b = await chromium.launch({channel: flag("channel") || undefined}), tab = await b.newPage();
    // proba-28: «Ремонтируе|м механическ|ие часы», and the same words once more under it.
    const drawn = await b.newPage({viewport: {width: 1200, height: 750}}), mockFor = async (heading, glance) => {
      await drawn.setContent(mockOf({action: "позвонить", look: {fonts: {heading: "Georgia", text: "Arial"}}, fields: {"about.name": field("Второй ход"), "pages.heading": field(heading)}}, {hero: HERO, glance}, {...STYLES[0], format: "png"}, Buffer.from("x")));
      if (style.fitHeading) await drawn.evaluate(style.fitHeading);
      return drawn.evaluate(() => { const h = document.querySelector("h1"), node = h.firstChild, broken = [...node.data.matchAll(/[^\s]+/g)].filter(m => { const r = document.createRange(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size > 1; }).map(m => m[0]), column = h.parentElement;
        return {broken, heading: h.textContent, under: document.querySelector("p")?.textContent ?? "", wide: h.scrollWidth > h.clientWidth, tall: column.scrollHeight > 750, size: parseFloat(getComputedStyle(h).fontSize)}; });
    };
    const watch = await mockFor("Ремонтируем механические часы. Если детали нет, выточим её сами.", ["Ремонтируем механические часы.", "Если детали нет, выточим её сами.", "Бесплатный осмотр при вас, около десяти минут."]);
    ok(!watch.broken.length && !watch.wide && !watch.tall && watch.under === "Бесплатный осмотр при вас, около десяти минут", "no word is broken and nothing is said twice: " + JSON.stringify(watch));
    const monster = await mockFor("Электрогидравлическое оборудование для сельскохозяйственных предприятий и высокопроизводительных предпринимателей", ["от 900 ₽"]), brief2 = await mockFor("Печём ночью", ["7:00–21:00"]);
    ok(!monster.broken.length && !monster.wide && !monster.tall && monster.size < 40 && /…$/.test(monster.heading) && brief2.size === 58 && brief2.under === "7:00–21:00", "a long word makes the heading smaller, a short one keeps its size: " + JSON.stringify(monster));
    const tone = (image, x, y) => tab.evaluate(async ({image, x, y}) => { const i = new Image(); i.src = "data:image/jpeg;base64," + image; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return [...g.getImageData(x, y, 1, 1).data].slice(0, 3); }, {image, x, y});
    const green = await tone(page[0].views.desktop.screens[1], 700, 500), foot = await tone(page[0].views.desktop.screens[1], 60, 890), end = await tone(page[0].views.desktop.screens.at(-1), 700, 700);
    await b.close();
    ok(green[1] > 80 && green[0] < 40, "a section that holds the page is seen on the second screen, not a blank field: " + green);
    ok(end[0] > 120 && end[1] < 40, "the last screen is the end of the page: " + end);
    ok(foot[1] > 80 && foot[0] < 60, "the notice about cookies is not in the picture: " + foot);
  }

  if (want("win")) {
    install(rosa);
    const second = b64(JSON.stringify([find({place: "огонь мелкий"})]));
    // The first polish wins and leaves one bad thing, the second wins too: two rounds and no more.
    const r = await go(build({polish: [edit(1, HTML(TALL, BREAD)), edit(1, HTML(TALL + TALL, BREAD)), edit(1, HTML(TALL + TALL + TALL, BREAD))], choice: "#choose=high:" + second}), options());
    ok(titles(r) === "Продумываю сайт".slice(0, 0) + "Собираю первый экран|Собираю остальные разделы и страницы|Смотрю на сайт свежим взглядом|Довожу слабые места|Довожу слабые места, круг 2", "the passes go in their order: " + titles(r));
    ok(text(1) === HTML(TALL + TALL, BREAD) && logged(r, "passes.choice").length === 2, "what has won twice stays, a third round is not begun though something is left");
    ok(r.briefs.filter(b => b.made).length >= 1 && r.ops.indexOf("agentBrief") >= 0 && r.events.findIndex(e => /^Сайт готов/.test(e)) < r.events.findIndex(e => /^Довожу/.test(e)), "the service is told that the site is ready before the polish");
    ok(r.events.some(e => /Сайт уже можно открыть: https:\/\/rosa\.example/.test(e)), "the person may open the site after the first screen");
    ok(/ответьте: Кто печёт хлеб\?/.test(r.finish.text) && !/указано, кто/.test(r.finish.text) && !/взгляд|вслепую|находк/i.test(r.finish.text.split("Чтобы сайт")[1]), "what is missing is asked of the person: " + r.finish.text.slice(-300));
    const files = readdirSync(join(folder(r), "krug-1")).sort();
    ok(files.includes("do-1-pc.jpg") && files.includes("posle-1-tel.jpg") && files.includes("nahodki.md") && /Оставлено: после/.test(readFileSync(join(folder(r), "krug-1", "vybor.md"), "utf8")) && /Доказательства со снимков/.test(readFileSync(join(folder(r), "krug-1", "vybor.md"), "utf8")), "both states, the choice and its reason are kept for the studio: " + files);
    ok(r.finish.usage.input > 0 && !r.finish.failed, "the usage of all the launches is of this run");
    const back = await revert(r);
    ok(text(1) === "<h1>Мой сайт</h1>" && text(4) === "<h1>Контакты</h1>", "«Вернуть как было» leads to the site before the build: " + back.finish.text);
  }

  if (want("lose-1")) {
    install(rosa);
    const kept = HTML(TALL, BREAD), r = await go(build({sections: edit(1, kept) + " " + edit(4, CONTACTS) + " " + css({css_code: "body{margin:0}.a{}"}), polish: edit(1, HTML("", BREAD)) + " " + css({css_code: "body{margin:9px}", footer: "x"}) + " " + say("site_call", {name: "cms_tree_create", arguments: {parent_id: 1, name: "Лишняя", publish: true, attributes: {view_file: "html-content", description_full: CONTACTS}}}) + " " + say("site_call", {name: "cms_tree_update", arguments: {id: 101, publish: true}}), choice: "#choose=high"}), options());
    ok(text(1) === kept && rosa.theme.config.css_code === "body{margin:0}.a{}" && !("footer" in rosa.theme.config), "a polish that has lost is put back to the letter: the page, the styles, a setting it has added: " + JSON.stringify(rosa.theme.config));
    ok([...rosa.pages.values()].filter(p => p.name === "Лишняя").every(p => p.active === "N"), "a page it has added is taken off");
    ok(logged(r, "passes.choice")[0]?.kept === "before" && /Оставлено: до/.test(readFileSync(join(folder(r), "krug-1", "vybor.md"), "utf8")) && r.acts.every(a => a.state !== "doing"), "the choice is written down, every change is in the journal");
    await revert(r);
    ok(text(1) === "<h1>Мой сайт</h1>" && rosa.theme.config.css_code === "body{margin:0}", "after it «Вернуть как было» still leads to the very beginning: " + JSON.stringify(rosa.theme.config));
  }
  if (want("lose-2")) {
    // The program finds an error the polish has made: nobody is asked, the former site is back.
    install(rosa);
    const kept = HTML(TALL, BREAD), bad = HTML(TALL, BREAD + '<img src="/uploads/net.png" alt="Нет" style="width:300px;height:300px">'), e = await go(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: [edit(1, bad), ""], choice: "#choose=high"}), options());
    ok(text(1) === kept && logged(e, "passes.choice")[0].better === "none" && logged(e, "passes.choice")[0].kept === "before", "new errors lose without a choice");
  }

  if (want("lose-3")) {
    install(rosa);
    // A page nobody has touched before the polish: the best state knows nothing of it, and it goes back all the same.
    rosa.pages.set(2, {id: 2, pid: 1, name: "О нас", path: "/about", active: "Y", is_index: 1, description_full: '<div class="pg"><h1>О пекарне и людях</h1><p>Старый текст</p></div>', url: "/about"});
    const was = text(2), r = await go(build({sections: edit(1, HTML(TALL, BREAD)) + " " + edit(4, CONTACTS), polish: edit(1, HTML("", BREAD)) + " " + edit(2, '<div class="pg"><h1>О нас иначе</h1><p>Печём ночью</p></div>', "Новое"), choice: "#choose=high"}), options());
    ok(text(2) === was && !rosa.pages.get(2).meta_title && text(1) === HTML(TALL, BREAD) && !logged(r, "passes.back.partial").length, "a page changed for the first time by the polish that has lost: " + text(2));
  }

  if (want("lose-4")) {
    install(rosa);
    // The person has changed a page during the polish, after our own write to it. The polish has lost: his page stays, all the rest is as it was.
    const HIS = '<div class="pg"><h1>Печём ночью, открываемся в семь</h1><p>Правка человека</p></div>', kept = HTML(TALL, BREAD), r = order(build({sections: edit(1, kept) + " " + edit(4, CONTACTS) + " " + css({css_code: "body{margin:0}.a{}"}),
      polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " " + edit(4, CONTACTS.replace("Как нас найти", "Адрес иначе")) + " " + css({css_code: "body{margin:9px}"}) + " #sleep=4", choice: "#choose=high"}), options());
    await deliver(r, TERM);
    await waitFor(() => rosa.theme.config.css_code === "body{margin:9px}", PATIENCE, "the last write of the polish");
    rosa.pages.get(1).description_full = HIS;
    await waitFor(() => r.finish, PATIENCE, "the end of the build");
    ok(logged(r, "passes.choice")[0]?.kept === "before" && text(1) === HIS, "what the person has written meanwhile is not written over: " + text(1).slice(0, 120));
    ok(text(4) === CONTACTS && rosa.theme.config.css_code === "body{margin:0}.a{}", "the rest of the polish is put back: " + JSON.stringify(rosa.theme.config));
    ok(/cms_tree:1: description_full меняли без нас/.test(JSON.stringify(logged(r, "passes.back.partial"))), "and it is told what was left");
  }

  const begin = async (text, when) => { const r = order(text, options()); await deliver(r, TERM); await waitFor(() => when(r), PATIENCE, "the moment to stop"); r.cancel = true; await waitFor(() => r.finish, PATIENCE, "the end of a stopped run"); return r; };
  if (want("stop-1")) {
    // In the polish: the best state is back though the run is being stopped, and the site counts as made.
    install(rosa);
    const kept = HTML(TALL, BREAD), r = await begin(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " #hang"}), () => /Половина/.test(text(1)));
    ok(text(1) === kept && r.finish.canceled && /Сайт готов, на нём последний удачный вид/.test(r.finish.text) && r.briefs.some(b => b.made), "stopped in the polish: the last good state, told so: " + r.finish.text);
    ok(r.acts.some(a => a.closing) && r.acts.filter(a => a.closing).every(a => a.tool === "cms_tree_update"), "only the way back is let through after a stop");
  }
  if (want("stop-4")) {
    // An ordinary stop while the change is on its way to the site: it is finished first, then put back.
    install(rosa);
    const kept = HTML(TALL, BREAD), text1 = build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " #hang"}), r = order(text1, options());
    await deliver(r, TERM);
    await waitFor(() => r.events.some(e => /^Довожу/.test(e)), PATIENCE, "the polish");
    rosa.delay = 1500;
    await waitFor(() => rosa.writes.some(w => JSON.stringify(w.args).includes("Половина")), 30000, "the change is on its way");
    r.cancel = true;
    await waitFor(() => r.finish, PATIENCE, "the end of a stopped run");
    rosa.delay = 0;
    ok(text(1) === kept && /последний удачный вид/.test(r.finish.text) && !logged(r, "passes.back.partial").length, "stopped in the middle of a write: the last good state: " + r.finish.text);
  }
  if (want("stop-2")) {
    // Before the milestone: what is made stays, and nothing is called ready.
    install(rosa);
    const r = await begin(build({sections: "#hang", eyes: ""}), x => x.events.some(e => /остальные разделы/.test(e)));
    ok(text(1) === HTML() && r.finish.canceled && /Сайт ещё не закончен/.test(r.finish.text) && !r.briefs.some(b => b.made) && !r.acts.some(a => a.closing), "stopped before the site is ready: " + r.finish.text);
    // The next order of the same brief goes on from that pass.
    const next = await go(WORDS + on("full", found(find({place: "плашка cookie"}), find({place: "плашка cookie"}), find({place: "плашка cookie"}))) + " " + say("site_brief", {build: true}) + " " + pass("sections", edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS)), options({chat: r.chat}));
    ok(titles(next) === "Собираю остальные разделы и страницы|Смотрю на сайт свежим взглядом" && text(1) === HTML("", BREAD), "«Собрать сайт» again goes on from the pass that was cut off, with the plan there is: " + titles(next));
  }
  if (want("said")) {
    install(rosa);
    // A fact found in what he has said besides is written into the brief during the plan: the build that was cut off is still the same one.
    const fact = [{title: "Печём ночью в старой печи"}, {title: "Открываемся в семь утра"}, {title: "Хлеб бородинский"}], plan = say("site_brief", {set: [{field: "content.facts", value: fact, from: "said"}]}) + " " + say("site_plan", PLAN);
    const said = {fields: {...FIELDS, "pages.said": field(["Хлеб бородинский"])}}, r = order(build({plan, sections: "#hang", eyes: ""}), options({brief: brief(said)}));
    await deliver(r, TERM); await waitFor(() => r.events.some(e => /остальные разделы/.test(e)), PATIENCE, "the sections"); r.cancel = true; await waitFor(() => r.finish, PATIENCE, "the end");
    ok(r.briefs.some(b => b.set?.some(one => one.field === "content.facts")), "the fact is in the brief");
    const next = await go(WORDS + on("full", found(find({place: "плашка cookie"}), find({place: "плашка cookie"}), find({place: "плашка cookie"}))) + " " + say("site_brief", {build: true}) + " " + pass("sections", edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS)), options({chat: r.chat, brief: brief({fields: {...said.fields, "content.facts": field(fact)}})}));
    ok(/^Собираю остальные разделы/.test(titles(next)), "it goes on, not anew: " + titles(next));
  }
  if (want("stop-3")) {
    // Other words of the person are another site.
    install(rosa);
    const r = await begin(build({sections: "#hang"}), x => x.events.some(e => /остальные разделы/.test(e)));
    const other = await go(build({eyes: ""}), options({chat: r.chat, brief: brief({fields: {...FIELDS, "contact.hours": field("8:00–21:00")}})}));
    ok(/^Собираю первый экран/.test(titles(other)), "a brief that has changed begins anew: " + titles(other));
  }

  // The executor dies in the middle of a pass; the service hands the run over again.
  const again = async (text, when, more = options()) => {
      const r = order(text, more); await deliver(r, TERM); await waitFor(() => when(r), PATIENCE, "the moment of the crash");
      executor.kill("SIGKILL"); await gone(executor); await sleep(300); r.redelivered = true; r.mark = r.events.length; for (const a of r.acts) if (a.state === "doing") a.state = "done";
      await start(); await deliver(r, TERM); await waitFor(() => r.finish, PATIENCE, "the end after the crash"); return r;
  };
  /**
   * The same without chance: the executor is killed at one exact moment — `cutAct`: the change is allowed and is not on the site yet; `cutActed`: it is on the site and closed in the
   * journal, and our own file does not know it. The open actions are left as the service has them.
   */
  const cut = async (text, more, between = null) => {
    const r = order(text, options(more)); await deliver(r, TERM); await waitFor(() => r.cut, PATIENCE, "the cut");
    executor.kill("SIGKILL"); await gone(executor); await sleep(200); Object.assign(r, {redelivered: true, mark: r.events.length, cutAct: null, cutActed: null});
    between?.();
    await start(); await deliver(r, TERM); await waitFor(() => r.finish, PATIENCE, "the end after the cut"); return r;
  };
  const KEPT = HTML(TALL, BREAD), HALF = "Половина", ready = {sections: edit(1, KEPT) + " " + edit(4, CONTACTS) + " " + css({css_code: "body{margin:0}.a{}"})}, half = data => JSON.stringify(data.args).includes(HALF), idle = pass("polish", "#fread=nothing");
  const whole = r => !r.finish.failed && !logged(r, "passes.back.partial").length && !logged(r, "passes.save").length;
  if (want("cut-page")) {
    install(rosa);
    const r = await cut(build({...ready, polish: edit(1, HTML("<p>" + HALF + "</p>", BREAD))}) + " " + idle, {cutActed: half});
    ok(r.cut === "acted" && text(1) === KEPT && whole(r), "written, closed in the journal, not in our file: it is ours, and it is put back");
  }
  if (want("cut-page-before")) {
    install(rosa);
    const r = await cut(build({...ready, polish: edit(1, HTML("<p>" + HALF + "</p>", BREAD))}) + " " + idle, {cutAct: half});
    ok(r.cut === "act" && text(1) === KEPT && whole(r) && !rosa.writes.some(half), "meant and never written: nothing to put back");
  }
  if (want("cut-theme")) {
    install(rosa);
    // A setting changed and one the theme did not have, in one write.
    const r = await cut(build({...ready, polish: css({css_code: "body{margin:9px}/*" + HALF + "*/", footer: "x"})}) + " " + idle, {cutActed: half});
    ok(r.cut === "acted" && rosa.theme.config.css_code === "body{margin:0}.a{}" && !("footer" in rosa.theme.config) && whole(r), "the styles and a new setting of the theme: " + JSON.stringify(rosa.theme.config));
  }
  const fresh = say("site_call", {name: "cms_tree_create", arguments: {parent_id: 1, name: HALF, attributes: {view_file: "html-content", description_full: CONTACTS}}});
  if (want("cut-new")) {
    install(rosa);
    // The new page is found by its name, and what the next pass publishes of it is taken off when the polish has lost.
    const id = () => [...rosa.pages.values()].find(p => p.name === HALF)?.id, r = await cut(build({...ready, polish: fresh, choice: "#choose=high"}) + " " + pass("polish", say("site_call", {name: "cms_tree_update", arguments: {id: 101, publish: true}}) + " " + edit(1, HTML("", BREAD))), {cutActed: act => half(act)});
    ok(r.cut === "acted" && logged(r, "passes.reconciled")[0]?.found === 1 && [...rosa.pages.values()].filter(p => p.name === HALF).length === 1, "a page made at the very moment of the crash is known again, there is one of it");
    ok(rosa.pages.get(id()).active === "N" && text(1) === KEPT && whole(r), "and it goes with the polish that has lost");
  }
  if (want("cut-new-before")) {
    install(rosa);
    const r = await cut(build({...ready, polish: fresh}) + " " + idle, {cutAct: half});
    ok(r.cut === "act" && ![...rosa.pages.values()].some(p => p.name === HALF) && text(1) === KEPT && whole(r) && !logged(r, "passes.reconciled").length, "a page that was only meant is not looked for any more");
  }

  if (want("cut-foreign")) {
    install(rosa);
    // Both in one place: our own write our file does not know of, and another by the person before the executor is back.
    const HIS = '<div class="pg"><h1>Печём ночью, открываемся в семь</h1><p>Правка человека</p></div>';
    const r = await cut(build({...ready, polish: css({css_code: "body{margin:9px}"}) + " " + edit(1, HTML("<p>" + HALF + "</p>", BREAD))}) + " " + idle, {cutActed: half}, () => { rosa.pages.get(1).description_full = HIS; });
    ok(text(1) === HIS && rosa.theme.config.css_code === "body{margin:0}.a{}", "after a crash too: his page stays, ours goes back: " + text(1).slice(0, 100));
  }

  if (want("crash-1")) {
    install(rosa);
    const kept = HTML(TALL, BREAD), r = await again(build({sections: edit(1, HTML("<p>Начато</p>", BREAD)) + " #hang"}) + " " + pass("sections", edit(1, kept) + " " + edit(4, CONTACTS)), () => /Начато/.test(text(1)));
    const later = titles({events: r.events.slice(r.mark)});
    ok(later === "Собираю остальные разделы и страницы|Смотрю на сайт свежим взглядом|Довожу слабые места" && text(1).includes("height:2600px"), "after a crash the build goes on from the pass that was not finished: " + later);
    ok(r.finish.usage.input > 0 && !r.finish.failed, "the usage before the crash is not lost");
  }
  if (want("crash-2")) {
    install(rosa);
    const kept = HTML(TALL, BREAD), r = await again(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " #hang"}) + " " + pass("polish", "#fread=nothing"), () => /Половина/.test(text(1)));
    ok(text(1) === kept && titles({events: r.events.slice(r.mark)}) === "Довожу слабые места", "a polish cut off by a crash begins from the best state again: " + titles({events: r.events.slice(r.mark)}));
  }

  if (want("trouble-1")) {
    install(rosa);
    // The engine says it has done what it has not: sent back once, then the build goes on with an honest line.
    const r = await go(build({first: edit(1, HTML()), sections: edit(1, HTML()) + " " + edit(4, CONTACTS), eyes: on("full", found(find({place: "cookie"}), find({place: "cookie"}), find({place: "cookie"})))}) , options());
    ok(r.events.filter(e => /^Возвращаюсь и исправляю/.test(e)).length === 2 && /Не вошло разделов из задуманных: 1\./.test(r.finish.text), "a first screen nobody has looked at and a section that is not there are each sent back once: " + r.finish.text.slice(-300));
  }
  if (want("trouble-2")) {
    // A plan is not handed in at first: neither a page, nor the theme, nor a picture gets through before it.
    install(rosa);
    const early = "Рано", image = say("site_pictures", {items: [{place: "hero", subject: "старая печь", aspect: "16:9", alt: "Печь"}]});
    const r = await go(build({plan: edit(1, HTML("<p>" + early + "</p>")) + " " + css({css_code: "/*" + early + "*/"}) + " " + image + " #keep=rano.txt"}) + " " + pass("plan", say("site_plan", PLAN) + " " + say("site_plan", PLAN)), options({brief: brief({pictures: "made", pictureLimit: 4, fields: {...FIELDS, "look.drawing": field("none")}})}));
    const refused = readFileSync(join(draft(r), "rano.txt"), "utf8").split("\nmcp:").slice(1), planned = r.events.findIndex(e => /^План готов/.test(e));
    ok(refused.length === 3 && refused.every(line => /ошибка:Сейчас заход «разбор и план»: сайт пока не меняй и картинок не заказывай/.test(line)), "before the plan every one of them is sent back: " + refused.map(l => l.slice(0, 60)).join(" | "));
    ok(!rosa.writes.some(w => JSON.stringify(w.args).includes(early)) && !r.intents.some(i => JSON.stringify(i.args).includes(early)) && !r.events.slice(0, planned).some(e => /Создаю картинки/.test(e)) && planned > 0, "and the site has not changed: nothing has even been asked of the service");
    ok(titles(r).startsWith("Продумываю сайт|Собираю первый экран"), "the plan is asked for once more: " + titles(r));
  }
  if (want("trouble-6")) {
    // Sent back with remarks and never handed in again: that plan is the plan. One that was refused is none, and does not push the good one out.
    install(rosa);
    const bad = structuredClone(PLAN); bad.pages[0].sections[1].facts = ["content.reviews"];
    const once = await go(build({plan: say("site_plan", PLAN) + " " + say("site_plan", bad), eyes: ""}), options());
    ok(once.events.filter(e => /^План готов: Главная — разделов 2, Контакты — разделов 1/.test(e)).length === 1 && !logged(once, "passes.noplan").length && logged(once, "passes.plan.returned").length === 1 && /буханки в разрезе/.test(readFileSync(join(folder(once), "plan.md"), "utf8")) && !once.finish.failed, "a plan with remarks only is not lost: " + once.events.slice(0, 8).join("|"));
    install(rosa);
    const never = await go(build({plan: say("site_plan", bad), eyes: ""}), options());
    ok(!never.events.some(e => /^План готов/.test(e)) && logged(never, "passes.noplan").length === 1 && !existsSync(join(folder(never), "plan.md")), "a refused one is not taken");
  }
  if (want("trouble-3")) {
    // The provider refuses after the milestone: the site is made, before it — a failure, and the pass is kept.
    install(rosa);
    const kept = HTML(TALL, BREAD);
    const r = await go(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " #refuse"}), options());
    ok(!r.finish.failed && text(1) === kept && /довести его до конца не удалось/.test(r.finish.text) && r.briefs.some(b => b.made), "an engine that is over after the milestone leaves a ready site: " + r.finish.text.slice(-250));
  }
  if (want("trouble-4")) {
    install(rosa);
    const r = await go(build({sections: "#refuse"}), options());
    ok(r.finish.failed && !r.briefs.some(b => b.made) && text(1) === HTML(), "before the milestone it is a failure, as ever");
  }
  if (want("trouble-5")) {
    // Nothing handed in by the other eyes: the site stays as it is, without a polish.
    install(rosa);
    const r = await go(build({eyes: ""}), options());
    ok(!/Довожу/.test(titles(r)) && !r.finish.failed && text(1) === HTML("", BREAD), "no findings — no polish");
  }

  if (want("ask")) {
    install(rosa);
    // Three questions at most; the answer reaches the next pass, and the build has not waited for it.
    const drawnBy = (b, data) => { const next = onBrief(b, data); return next.look ? {...next, look: {...next.look, manner: {code: "editorial", photo: false, figures: true, say: "редакционная", prompt: "Flat."}}} : next; }, asked = {...PLAN, art: ART_, visitor: [...PLAN.visitor, ...["Долго ли хлеб горячий?", "Успею ли к вечеру?"].map(question => ({question, by: "ask", ask: "Сколько печь держит жар?"}))]};
    const r = order(build({plan: say("site_plan", asked) + " " + say("site_plan", asked), first: edit(1, HTML()) + " " + look + " #sleep=4", sections: "#promptdump=p.txt " + edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS), eyes: ""}), options({onBrief: drawnBy}));
    await deliver(r, TERM);
    await waitFor(() => r.briefs?.some(b => b.questions), PATIENCE, "the questions");
    ok(r.briefs.filter(b => b.questions).length === 1 && r.briefs.find(b => b.questions).questions.join() === "Сколько печь держит жар?", "asked once, the same question is not repeated: " + JSON.stringify(r.briefs.find(b => b.questions).questions));
    r.notes = ["Ответ на вопросы: жар держится до вечера"];
    await waitFor(() => r.finish, PATIENCE, "the end");
    ok(!r.finish.failed && /Человек добавил во время работы[\s\S]*жар держится до вечера/.test(prompt(r)) && !/ответьте: Сколько печь/.test(r.finish.text), "the answer is in the order of the next pass, and he is not asked again");
    ok(r.briefs.find(b => b.art)?.art.technique === ART_.technique && /## Рисунки\n- линогравюра/.test(readFileSync(join(folder(r), "plan.md"), "utf8")), "the hand of the pictures is kept by the service");
    ok(/Долго ли хлеб горячий\? — спросить хозяина: Сколько печь держит жар\?/.test(readFileSync(join(folder(r), "plan.md"), "utf8")) && /торты\? — без ответа: пекарня/.test(readFileSync(join(folder(r), "plan.md"), "utf8")), "how every question is closed is kept for the studio");
  }

  const SHARED = '<section data-part="rzhanoy" data-common="Чем ржаной хлеб отличается от пшеничного?" id="rzhanoy"><h2>Ржаной и пшеничный</h2><p>Ржаной хлеб плотнее и дольше остаётся мягким.</p><p>Пшеничный пышнее, но черствеет быстрее.</p></section>';
  const PLAN2 = {...PLAN, pages: [{...PLAN.pages[0], sections: [...PLAN.pages[0].sections, {id: "rzhanoy", common: "Чем ржаной хлеб отличается от пшеничного?", move: "два ломтя рядом, подписи к мякишу"}]}, PLAN.pages[1]], visitor: [...PLAN.visitor, {question: "Чем ржаной лучше?", by: "section", sections: ["rzhanoy"]}]};
  // The look of a site with pictures, and the brief of an employee who wants to choose.
  const styled = {onBrief: (b, data) => { const next = onBrief(b, data); return {...next, ...(next.look ? {pictures: "made", look: {...next.look, manner: MANNER_}} : {}), ...(data.art ? {art: data.art} : {})}; }}, wants = more => brief({passes: {style: "ask", rounds: 0}, pictures: "made", fields: {...FIELDS, "about.what": field("пекарня со старой печью")}, ...more});
  const THREE = say("site_plan", {...PLAN, styles: STYLES, hero: HERO}), SHOWN = HTML('<img src="picture:hero" alt="Печь ночью" style="width:100%;height:300px;object-fit:cover">'), drawnIn = r => r.events.filter(e => /^Стиль «.+ нарисован/.test(e)).length;
  const press3 = (r, styleChoice, more = {}) => go("Собери сайт по брифу.", options({...styled, chat: r.chat, brief: wants({state: "build", build: "auto", look: {...LOOK, manner: MANNER_}, styleChoice}), ...more}));
  if (want("style")) {
    install(rosa); rosa.uploads.length = 0;
    const first = await go(build({plan: THREE + " " + THREE, first: edit(1, SHOWN) + " " + look, sections: edit(1, SHOWN.replace("</div>", BREAD + "</div>")) + " " + edit(4, CONTACTS), eyes: ""}), options({...styled, brief: wants()})), asked = first.briefs.at(-1);
    ok(asked.paused === "style" && asked.styles.round === 1 && asked.styles.items.map(i => i.name).join() === "Старая афиша,Мука и уголь,Изразец" && !first.finish.failed && !first.finish.pending && !first.acts.length && !rosa.uploads.length, "three are shown, the run is over, nothing is on the site: " + JSON.stringify(asked).slice(0, 300));
    ok(asked.styles.items.every(i => { const image = readFileSync(join(draft(first), ...i.file.split("/"))); return image[0] === 0xff && image[1] === 0xd8 && image.length > 8000; }) && first.finish.usage.images === 3 && drawnIn(first) === 3 && /Выберите на карточке/.test(first.finish.text), "each is a picture of the first screen: " + first.finish.text.slice(0, 300));
    // The button without an answer, an answer to other pictures: he is asked again, and nothing is drawn.
    const twice = await press3(first, {round: 7, pick: 1});
    ok(twice.briefs.at(-1).paused === "style" && !drawnIn(twice) && !twice.finish.usage?.images && !twice.acts.length, "asked again, not drawn again");
    const taken = await press3(first, {round: 1, pick: 2});
    ok(taken.briefs.find(b => b.art)?.art.name === "Мука и уголь" && taken.briefs.find(b => b.art).art.colors.background === "#efe7da" && !drawnIn(taken) && !taken.finish.usage?.images && !taken.finish.failed, "the chosen hand goes into the brief, no picture is made anew: " + JSON.stringify(taken.briefs.find(b => b.art)).slice(0, 200));
    ok(rosa.uploads.length === 1 && text(1).includes(rosa.uploads[0].src) && !taken.briefs.some(b => b.paused), "its picture alone is on the site, and he is asked no more: " + rosa.uploads.length);
  }
  if (want("style-more")) {
    install(rosa);
    const other = [styleOf("Гравюра", "ксилография острым резцом", "следы стамески, волокна дерева"), styleOf("Акварель", "акварель по мокрому", "потёки, торшон"), styleOf("Вырезка", "аппликация из крашеной бумаги", "рваные края, тени слоёв")];
    const first = await go(build({plan: THREE + " " + THREE, first: edit(1, HTML()) + " " + look, eyes: "", choice: ""}) + " " + pass("style", say("site_style", {styles: STYLES}) + " " + say("site_style", {styles: other})) + " " + pass("style", say("site_style", {styles: [styleOf("Как в книге", "тушь пером и сепия", "жёлтая бумага, клякса")]})), options({...styled, brief: wants()}));
    const more = await press3(first, {round: 1, more: true}), asked = more.briefs.at(-1);
    ok(asked.paused === "style" && asked.styles.round === 2 && asked.styles.items.map(i => i.name).join() === "Гравюра,Акварель,Вырезка" && drawnIn(more) === 3, "three others, those he has seen are refused: " + JSON.stringify(asked.styles));
    const own = await press3(first, {round: 2, words: "как в старой книге, тушью"});
    ok(own.briefs.find(b => b.art)?.art.name === "Как в книге" && !own.briefs.some(b => b.paused) && !drawnIn(own) && !own.finish.failed, "in his own words: one hand made of them, and he is asked no more");
  }
  if (want("style-stop")) {
    // Stopped, or crashed, among the pictures: what is drawn is kept.
    install(rosa);
    const slow = say("site_plan", {...PLAN, styles: STYLES, hero: {...HERO, subject: "старая печь ночью FAKE:scene=4"}}), r = await again(build({plan: slow + " " + slow, first: edit(1, HTML()) + " " + look, eyes: on("style", say("style", {best: "Б", why: "Фактура угля видна крупно, свет один, запомнится именно он."}))}), r => drawnIn(r) === 1, options({...styled, brief: wants()}));
    ok(r.briefs.at(-1).paused === "style" && drawnIn(r) === 3 && r.finish.usage.images === 3, "a crash in the middle: every picture is made once: " + drawnIn(r));
    // «Остановить» among them, then «Собрать сайт»: those that are drawn are not drawn again.
    const halted = order(build({plan: slow + " " + slow}), options({...styled, brief: wants(), site: "mak"}));
    await deliver(halted, TERM); await waitFor(() => drawnIn(halted) === 1, PATIENCE, "the first picture"); halted.cancel = true; await waitFor(() => halted.finish, PATIENCE, "the stop");
    const on2 = await go(WORDS + say("site_brief", {build: true}), options({...styled, chat: halted.chat, site: "mak", brief: wants({state: "build", build: "auto", look: {...LOOK, manner: MANNER_}})}));
    ok(halted.finish.canceled && !halted.briefs.some(b => b.paused) && on2.briefs.at(-1).paused === "style" && drawnIn(halted) + drawnIn(on2) === 3, "stopped among them, then built again: " + drawnIn(halted) + " + " + drawnIn(on2));
    const self = await press3(r, {round: 1, auto: true});
    ok(["Старая афиша", "Мука и уголь", "Изразец"].includes(self.briefs.find(b => b.art)?.art.name) && self.events.some(e => /^Стиль картинок: «/.test(e)) && !self.briefs.some(b => b.paused) && /Выбран вслепую/.test(readFileSync(join(folder(self), "stil", "vybor.md"), "utf8")), "«Выбери сам»: other eyes choose blindly");
  }
  if (want("style-fail")) {
    install(rosa);
    const poor = say("site_plan", {...PLAN, styles: STYLES, hero: {...HERO, subject: "старая печь ночью FAKE:refused"}}), r = await go(build({plan: poor + " " + poor, first: edit(1, HTML()) + " " + look, eyes: ""}), options({...styled, brief: wants()}));
    ok(!r.briefs.some(b => b.paused) && r.briefs.find(b => b.art)?.art.name === "Старая афиша" && !r.finish.failed && text(1) === HTML("", BREAD), "nothing could be drawn: the build is not held up: " + r.events.filter(e => /тил/.test(e)).join("|"));
  }

  if (want("gap")) {
    // What decides at the first glance is asked for once; a question other eyes have found no answer to becomes a section, and it is no invention; the owner's one goes to him.
    install(rosa);
    const line = "Хлеб остаётся свежим, если хранить его в тканевом мешке.", answer = '<section data-part="otvet-1" data-common="Как хранить хлеб?"><h2>Как хранить хлеб</h2><p>' + line + "</p></section>", lacks = [{question: "Как хранить хлеб?", known: "everyone"}, {question: "Почём буханка?", known: "owner", ask: "Сколько стоит буханка ржаного?"}];
    const poor = HTML().replace('<div class="own">7:00–21:00</div>', '<div class="own">Огонь к утру</div>'), deed = structuredClone(PLAN), r = (deed.pages[0].sections[1].act = "Позвонить и отложить", await go(build({plan: say("site_plan", deed) + " " + say("site_plan", deed), sections: [edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS), "#promptdump=s.txt " + edit(1, HTML("", BREAD.replace("</p>", '</p><a href="tel:+74951112233">Позвонить и отложить</a>')))].map(t => pass("sections", t)), first: [edit(1, poor) + " " + look, "#promptdump=p.txt " + edit(1, HTML()) + " " + look].map(t => pass("first", t)), eyes: on("first", say("findings", {items: []})) + " " + on("full", say("findings", {decide: lacks, items: three, unused: ""})), polish: edit(1, HTML(TALL, BREAD + answer)), choice: "#choose=high"}), options()));
    ok(/на первом экране нет того, что решает с первого взгляда: «7:00–21:00»/.test(prompt(r)), "the few words of the first glance: " + prompt(r).slice(-400));
    ok(/в разделе нет действия — hleb \(«Позвонить и отложить»\)/.test(readFileSync(join(draft(r), "s.txt"), "utf8")), "the action is asked for where he makes up his mind");
    ok(text(1).includes(line) && /Чего не хватило, чтобы решиться: Как хранить хлеб\? \(общие знания\)/.test(readFileSync(join(folder(r), "krug-1", "nahodki.md"), "utf8")), "the polish has added what was missing");
    ok(/не с ваших слов[^\n]*«Как хранить хлеб\?»/.test(r.finish.text) && !/этого не было в ваших сообщениях/.test(r.finish.text) && /ответьте: Сколько стоит буханка ржаного\? Кто печёт хлеб\?/.test(r.finish.text), "the section is named as common knowledge, the owner is asked his own: " + r.finish.text.slice(-500));
  }

  if (want("common-off")) {
    install(rosa);
    // The whole way: no invention, told to the person, the button takes the section out and nothing else.
    const r = await go(build({plan: say("site_plan", PLAN2), sections: edit(1, HTML("", BREAD + SHARED)) + " " + edit(4, CONTACTS), eyes: ""}), options());
    ok(/общие сведения: «Чем ржаной хлеб отличается от пшеничного\?» \(главная страница\)/.test(r.finish.text) && !/этого не было в ваших сообщениях/.test(r.finish.text) && !r.events.some(e => /Возвращаюсь и исправляю/.test(e)), "it is not taken for an invention, and it is told: " + r.finish.text.slice(-400));
    ok(r.finish.pending?.tool === "site_replace" && r.finish.pending.args.parts[0].id === "rzhanoy" && /кнопкой ниже/.test(r.finish.text), "with a button of its own");
    const alone = {building: true, confirmAll: true, claims: [], common: [{id: "rzhanoy", question: "Чем?", page: "/"}], run: {targets: {site: {origin: sites.origin("rosa")}}, log: {warn() { alone.tried = true; }}}};
    await claimsAsked(alone);
    ok(!alone.pending && !alone.tried && /Не нужны — напишите, уберу/.test(commonLine(alone)) && !/кнопк/.test(commonLine(alone)), "asked nothing at all, he is only told of them: they are allowed and are not taken out by themselves");
    const off = await press(r);
    ok(text(1) === HTML("", BREAD) && text(4) === CONTACTS && /Убраны разделы из общих сведений: «Чем ржаной/.test(off.finish.text), "the section is gone whole, all the rest is as it was: " + off.finish.text);
  }
  if (want("max")) {
    install(rosa);
    // «Максимум»: new eyes after every round, light findings too; a round that has not helped is the last.
    const more = on("full", found(find({weight: "light"}), find({weight: "light", place: "низ"}), find({weight: "light", place: "верх"})));
    const r = await go(build({polish: [1, 2, 3].map(n => edit(1, HTML(TALL.repeat(n), BREAD))).concat(edit(1, HTML(TALL, BREAD)), edit(1, HTML(TALL.repeat(5), BREAD))), eyes: more, choice: "#choose=high"}), options({brief: brief({passes: {rounds: 5, light: true}, unbounded: true})}));
    ok(logged(r, "passes.choice").map(c => c.kept).join() === "after,after,after,before" && text(1) === HTML(TALL.repeat(3), BREAD), "goes on while it helps, stops at the first round that does not, of five: " + logged(r, "passes.choice").map(c => c.kept));
    ok((r.told ?? []).length === 4 && /^Круг 1 готов, сайт стал лучше\. Поправил: /.test(r.told[0].text) && /^Круг 4 не сделал сайт лучше/.test(r.told[3].text) && r.told.every((t, i) => t.usage.input >= (r.told[i - 1]?.usage.input ?? 0) && "output" in t.usage), "after every round: what has changed and what it has taken: " + (r.told ?? []).map(t => t.text).join("|"));
    ok(r.events.filter(e => /^Смотрю на сайт свежим взглядом/.test(e)).length === 4 && existsSync(join(folder(r), "krug-3", "nahodki.md")), "every round begins with new eyes");
  }
  if (want("enough")) {
    install(rosa);
    // «Хватит» in the middle of a round: the last good state, an ordinary end, no more rounds.
    const kept = HTML(TALL, BREAD), r = order(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD)) + " #hang", choice: "#choose=high"}), options({brief: brief({passes: {rounds: 5, light: true}, unbounded: true})}));
    await deliver(r, TERM);
    await waitFor(() => /Половина/.test(text(1)), PATIENCE, "the middle of a round");
    r.enough = true;
    await waitFor(() => r.finish, PATIENCE, "the end");
    ok(text(1) === kept && !r.finish.failed && !r.finish.canceled && /Остановились на последнем удачном виде/.test(r.finish.text), "the round is taken back and the run ends as usual: " + r.finish.text.slice(-200));
    ok(!logged(r, "passes.choice").length && r.events.filter(e => /^Довожу/.test(e)).length === 1, "nothing is compared and no round begins");
  }
  if (want("enough-early")) {
    install(rosa);
    // Pressed while the site is looked at: nothing of the polish begins.
    const kept = HTML(TALL, BREAD), r = order(build({sections: edit(1, kept) + " " + edit(4, CONTACTS), polish: edit(1, HTML("<p>Половина</p>", BREAD))}), options());
    await deliver(r, TERM);
    await waitFor(() => r.events.some(e => /^Смотрю на сайт свежим/.test(e)), PATIENCE, "the pictures are being taken");
    const launched = logged(r, "engine.started").length;
    r.enough = true;
    await waitFor(() => r.finish, PATIENCE, "the end");
    ok(launched >= 3 && logged(r, "engine.started").length === launched, "no engine is started after it, not even to look: " + launched + " → " + logged(r, "engine.started").length);
    ok(text(1) === kept && !r.finish.failed && !r.events.some(e => /^Довожу/.test(e)) && /последнем удачном виде/.test(r.finish.text), "the site as it was made: " + titles(r));
  }
  if (want("here")) {
    install(rosa);
    // The card has a stronger model than this chat: he is told, and nothing begins until he insists.
    const level = {title: "Сильный · Terra", offer: "Сильный · Astra"}, weak = await go(WORDS + say("site_brief", {build: true}) + " #mcplist", options({brief: brief({level})}));
    ok(!weak.briefs.some(b => b.build) && !weak.acts.length && !weak.events.some(e => /^Сборка:/.test(e)) && /«Сильный · Astra», а этот чат работает на модели слабее \(«Сильный · Terra»\)/.test(weak.finish.text), "told of both, not begun: " + weak.finish.text.slice(0, 400));
    const own = await go(build({eyes: ""}).replace(say("site_brief", {build: true}), say("site_brief", {build: true, here: true})), options({brief: brief({level})}));
    ok(own.briefs.some(b => b.build) && own.events.indexOf("Сборка: Сильный · Terra") >= 0 && own.events.indexOf("Сборка: Сильный · Terra") < own.events.findIndex(e => /^Продумываю|^План/.test(e)), "he insists: the model and the level are said before the first pass: " + own.events.slice(0, 4).join("|"));
  }
  if (want("watch")) {
    install(rosa);
    // «Покажи и жди меня»: the run ends, the machine is free, the button goes on; what he has changed in the chat stays.
    const level = {passes: {rounds: 1, watch: true}}, first = await go(build({polish: edit(1, HTML(TALL, BREAD)), choice: "#choose=low"}), options({brief: brief(level)}));
    ok(/План сайта готов[\s\S]*Дальше — первый экран/.test(first.finish.text) && !first.acts.length && !first.finish.failed && first.briefs.at(-1).paused === "first", "the plan is shown and nothing is made yet: " + first.finish.text.slice(0, 200));
    const next = (b = {}) => go("Собери сайт по брифу.", options({chat: first.chat, brief: brief({...level, state: "build", build: "auto", look: LOOK, ...b})}));
    const second = await next();
    ok(titles(second) === "Собираю первый экран" && text(1) === HTML() && /Первый экран готов: https:\/\/rosa\.example/.test(second.finish.text) && second.briefs[0].paused === null, "the button goes on with the next pass only: " + titles(second));
    const third = await next();
    ok(titles(third) === "Собираю остальные разделы и страницы" && third.briefs.some(b => b.made) && third.briefs.at(-1).paused === "review", "then the sections; the site is ready");
    const HIS = HTML("<p>Поправил сам</p>", BREAD); rosa.pages.get(1).description_full = HIS;
    const last = await next({first: false, state: "made"});
    ok(titles(last) === "Смотрю на сайт свежим взглядом|Довожу слабые места" && text(1) === HIS && !logged(last, "passes.back.partial").length, "a polish that has lost goes back to the site with his change in it: " + titles(last));
  }

  if (want("wait")) {
    install(rosa); install(sites.sites.mak);
    // One site at a time on the machine; an edit is not in its way, and the brief is kept.
    const first = order(build({plan: "#hang"}), options());
    await deliver(first, TERM);
    await waitFor(() => first.briefs?.some(b => b.build), PATIENCE, "the first build has begun");
    const second = await go(build(), options({site: "mak"})), edited = await short("Поправь " + edit(4, CONTACTS), options({site: "mak", brief: brief({state: "made", first: false, look: LOOK})}));
    ok(/собирается другой сайт/.test(second.finish.text) && !second.briefs.some(b => b.build) && second.briefs.length > 0 && !second.acts.length, "a second build is not begun, its brief is kept: " + second.finish.text.slice(0, 200));
    ok(edited.acts.length === 1, "an edit goes on beside a build");
    first.cancel = true; await waitFor(() => first.finish, PATIENCE, "the end of a stopped run");
  }

  if (want("old")) {
    // A service that says nothing of passes, a site already made, the mode with a button for every step: the former way, not one launch more.
    install(rosa);
    const tools = r => /site_plan/.test(r.finish.text), text1 = say("site_brief", {build: true}) + " " + edit(1, HTML("", BREAD)) + " " + edit(4, CONTACTS) + " #mcplist";
    for (const [name, more] of [["an older service", {brief: brief({passes: undefined})}], ["a site already made", {brief: brief({first: false})}]]) {
      install(rosa);
      const r = await go(WORDS + text1, options(more));
      ok(!tools(r) && !titles(r) && r.acts.length === 2 && /ход 1\b/.test(r.finish.text), name + ": the former way: " + r.finish.text.slice(0, 80));
    }
    install(rosa);
    const small = await short("Поправь " + edit(4, CONTACTS), options({brief: brief({state: "made", first: false, look: LOOK})}));
    ok(!titles(small) && small.acts.length === 1 && /ход 1\b/.test(small.finish.text) && !existsSync(folder(small)), "a small edit is one launch, as before");
    const ask = await go(WORDS + say("site_brief", {build: true}) + " #mcplist", options({auto: false}));
    ok(!tools(ask) && !titles(ask), "«Спрашивать разрешение» has no passes");
  }
  console.log("OK: " + checks + " checks");
  await over();
} catch (error) { await over(error); }
