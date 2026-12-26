/**
 * The brief of a site on the side of the executor (brief.mjs, brief-turn.mjs, judgeBrief): what counts as said by the person, by sense and not by letters;
 * every first screen is told from the others; a site beside its brief — fonts, motion, the heading, contacts of all pages, factory blocks; then
 * the drawing of a site without photos — what may be in it, how much of the screen it takes, what it must not push away; then
 * whole runs: nothing before the brief is ready, one correction and an honest line, the old sections by one button without the model.
 *
 *   node tests/brief-scenarios.mjs --playwright=<module> [--channel=chrome] [--mode=none|linux] [--part=said|page|drawing|pictures|scenes|runs-1|runs-2|runs-3|runs-4|runs-5|runs-6|runs-7]
 *
 * The parts do not depend on each other and may go at the same time. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {createRequire} from "node:module";
import {checks, ok, sites, rosa, mak, start, order, deliver, ended, go, press, pictures, imageLogin, journal, PYTHON, sleep, waitFor, prompt, call, write, over, flag, revert} from "./approval-bench.mjs";
import {commonIdea, expected, freshWords, heardAs, lookFor, privateOf, wishes, withoutFiles} from "../src/executor/brief.mjs";
import {judge, judgeBrief, judgeBriefSite} from "../src/executor/site-rules.mjs";
import * as probe from "../src/executor/page-probe.mjs";
import {readFileSync, rmSync} from "node:fs";
import {judgeScenes, shareOf, untold} from "../src/executor/scene-rules.mjs";
import {keptPlace, listTwice, repeats} from "../src/executor/text-rules.mjs";
import {typeset, typesetArgs} from "../src/executor/typeset.mjs";
import {motionOf} from "../src/executor/site-check.mjs";
import {spawnSync} from "node:child_process";
import {judgePictures} from "../src/executor/picture-rules.mjs";
import {forSite} from "../src/executor/pictures.mjs";
import {imageInfo} from "../src/images/index.mjs";
import {forbidden, requestFor, sitePictures, withPictures} from "../src/executor/site-pictures.mjs";
import {DRAWING_LIMITS, drawingRules, drawingRefusal, drawnLine, judgeDrawing, svgsOf, svgTroubles} from "../src/executor/drawing.mjs";

const part = flag("part"), want = name => !part || part === name;
const LOOK = {hero: {code: "band", shape: "below", say: "заголовок во всю ширину, под ним полоса фото"}, fonts: {heading: "Prata", text: "Manrope", css: "//fonts.googleapis.com/css2?family=Prata&family=Manrope:wght@400;700&display=swap"},
  palette: {say: "ягода", dark: false}, order: "поля", footer: "строка", motion: "шторка"};
const field = (value, from = "said") => ({value, from});
const FIELDS = {"about.what": field("пекарня"), "about.name": field("Зерно"), "contact.phone": field("+7 495 111-22-33"), "contact.address": field("Садовый переулок, 4"), "contact.hours": field("7:00–21:00"), "pages.own": field("окно пекарни, в котором к утру разгорается печь", "chosen"), "pages.heading": field("Печём ночью", "chosen")};
const brief = more => ({kind: "venue", words: "", fields: FIELDS, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: [], state: "talk", action: "прийти", blocks: "", tone: "", personal: false, look: null, build: null, kinds: ["venue", "resume", "other"], fieldsAll: [...Object.keys(FIELDS), "contact.email", "content.goods", "look.tone", "look.mood", "look.avoid"], ...more});

try {
  if (want("said")) {
    const yes = (f, v, h) => heardAs(f, v, [h]) === true, no = (f, v, h) => heardAs(f, v, [h]) === false;
    ok(yes("contact.phone", "+7 926 123-45-67", "8 (926) 1234567") && yes("contact.phone", "+7 926 123-45-67", "восемь девятьсот двадцать шесть сто двадцать три сорок пять шестьдесят семь") && no("contact.phone", "+7 926 123-45-68", "89261234567"), "a phone: with 8 or +7, in figures or in words; another one is not said");
    ok(yes("contact.hours", "7:00–21:00", "с 7 до 21") && yes("contact.hours", "7:00–21:00", "с семи утра до девяти вечера") && yes("contact.hours", "9:30–18:00", "с половины десятого, то есть 9:30, до шести вечера") && yes("contact.hours", "круглосуточно", "работаем круглые сутки") && no("contact.hours", "9:00–18:00", "с 7 до 21"), "hours by sense");
    ok(yes("content.goods", [{title: "Ржаной", price: "1 200 ₽"}], "ржаной тысяча двести") && yes("content.goods", [{title: "Торт", price: "1 500 ₽"}], "торт полторы тысячи") && yes("content.goods", [{title: "Торт", price: "12 000 ₽"}], "торт за 12 тыс") && no("content.goods", [{title: "Ржаной", price: "250 ₽"}], "ржаной 240"), "prices in words and thousands; an invented one is told");
    ok(yes("content.date", "20 июня 2027", "свадьба двадцатого июня") && yes("content.date", "20 июня", "20.06 в 15:00") && no("content.date", "21 июня", "двадцатого июня"), "a date");
    ok(yes("contact.address", "Садовый пер., 4", "в садовом переулке, дом четыре") && no("contact.address", "Садовый пер., 14", "в садовом переулке, дом 4") && no("contact.address", "Липовая ул., 4", "в садовом переулке, дом 4"), "an address");
    ok(yes("contact.email", "marina@example.org", "марина собака example точка org") && yes("contact.messenger", "https://t.me/marina_arch", "телега @marina_arch") && yes("contact.messenger", "WhatsApp +7 926 123-45-67", "вотсап 89261234567") && no("contact.messenger", "@petya", "@marina_arch"), "mail and messengers");
    ok(yes("content.reviews", [{title: "Ольга", text: "Лучший хлеб в районе, беру каждый день"}], "Ольга написала: лучший хлеб в районе, беру каждый день!") && no("content.reviews", [{title: "Ольга", text: "Потрясающее качество и сервис"}], "Ольга написала: лучший хлеб"), "a review word by word");
    ok(yes("content.experience", [{title: "Архитектор", place: "Бюро «Линия»", year: "2018–2024"}], "с 2018 по 2024 — архитектор, бюро линия") && no("content.experience", [{title: "Архитектор", place: "Бюро «Линия»", year: "2010–2024"}], "с 2018 по 2024 — архитектор, бюро линия"), "years and places of work");
    const CV = "Марина Орлова\nДата рождения: 12.05.1990\nПаспорт серия 4509 № 123456\nТел. +7 926 123-45-67\nСНИЛС 112-233-445 95", secret = privateOf([CV], ["сделай резюме"]);
    const hit = page => secret.filter(x => x.find.test(page)).map(x => x.what).join();
    ok(secret.length === 3 && hit("родилась 12 мая 1990 года") === "дата рождения" && hit("12.5.1990") === "дата рождения" && hit("паспорт 45 09 123456") === "номер документа" && hit("Опыт с 12.2015 по 05.1990, проект 1990 года") === "", "a date of birth and numbers of documents of a file are known in any writing, other dates are left alone");
    ok(privateOf([CV], ["можно указать, что я родилась 12 мая 1990"]).length === 2 && !privateOf(["Свадьба 12.05.2027, дом 4"], [""]).length, "what she has said herself is not a secret");
    const nothing = () => false, look = (text, has = nothing) => wishes([text], has).join("|");
    ok(look("Сайт свадьбы 12 июня. Хочется тепло и без пафоса") === "Хочется тепло и без пафоса" && look("Пусть буквы будут строгие") === "Пусть буквы будут строгие" && look("Сайт светлый, лучше зелёный") !== "" && look("Делаем тёплые полы, телефон 123") === "" && look("Печём простой хлеб") === "", "wishes about the look are told from words about the trade");
    ok(look("Хочется тепло и без пафоса", f => f === "look.mood") === "" && look("Хочется тепло и светлые цвета", f => f === "look.mood") !== "", "what the brief has already is not asked for again, the rest is");
    ok(freshWords(["Спокойно и свежо, как утро на реке. Телефон 8 800"]).join() === "Спокойно и свежо, как утро на реке" && freshWords(["Тихо и свежо"]).length === 1 && freshWords(["Хочется свежий сайт"]).length === 1 && !freshWords(["Печём свежий хлеб каждый день. Хотим продавать свежую выпечку", "Освежим мебель"]).length, "«свежо» is about the look, fresh bread is not");
    const RES = ["хронолог", "лента", "опыт"], EV = ["расписан", "программ"], her = ["архитектор, библиотека, дом у озера, макеты из дерева"], them = ["свадьба, усадьба «Липки», сбор гостей, танцы на лужайке"];
    ok(/есть у каждого/.test(commonIdea("хронология опыта по годам", RES, her)) && /есть у каждого/.test(commonIdea("Расписание по часам", EV, them)) && /нет ничего из слов/.test(commonIdea("красивый эффект волны", EV, them)), "what every neighbour has, and what is about nobody, is not an idea of one's own");
    ok(commonIdea("разрез дома: проекты стоят на своих этажах", RES, her) === null && commonIdea("липовая аллея, по которой гость идёт к танцам", EV, them) === null, "an idea made of the person's words is");
    ok(withoutFiles("Собрал страницу (`resume.html`, invitation.css). Главная — resume.html.\n- `site/invitation.css`\nАдрес: https://proba.ru/index.html, прайс.xlsx") === "Собрал страницу. Главная — страница.\nАдрес: https://proba.ru/index.html, прайс.xlsx", "names of the engine's files go from the answer, addresses and documents stay");
    ok(heardAs("about.what", "пекарня", [""]) === null && heardAs("goal.words", "x", [""]) === null, "the engine's own words about it are not looked for");
  }

  if (want("page")) {
    // --- rules without a browser ---
    const base = {kind: "venue", fonts: LOOK.fonts, motion: LOOK.motion, hero: LOOK.hero, own: "шкала", name: "Зерно", phone: "+7 495 111-22-33", address: "Садовый переулок, 4", hours: "7:00–21:00", date: null, facts: JSON.stringify(Object.values(FIELDS).map(f => f.value))};
    const good = {heading: "Печём ночью, открываемся в семь", headFont: "Prata", textFont: "Manrope", unlinked: [], running: [], moves: true, own: true, callback: false, trifle: false, empty: [], shape: "below", made: true};
    const facts = (text, tel = ["+74951112233"], more = []) => ({text, links: [...tel.map(raw => ({raw: "tel:" + raw})), ...more.map(raw => ({raw}))]});
    const rules = (seen, f = facts("Звоните 8 (495) 111-22-33, открыты с 7 до 21"), w = base, at = {page: "/", view: "desktop"}) => judgeBrief(w, f, {...good, ...seen}, at).map(x => (x.level === "note" ? "note:" : "") + x.rule.replace("бриф: ", "")).join();
    ok(rules({}) === "", "a page as the brief says has no findings: the same phone and hours in other letters");
    ok(rules({headFont: "Georgia"}) === "шрифты" && rules({textFont: "Open Sans"}) === "шрифты" && rules({unlinked: ["Prata"]}) === "шрифты", "a system font, another font of the text, a font that is not linked");
    ok(rules({headFont: "Open Sans", textFont: "Open Sans", made: false}, undefined, base, {page: "/news", view: "desktop"}) === "" && rules({headFont: "Open Sans"}, undefined, base, {page: "/about", view: "desktop"}) === "шрифты", "a page of the template keeps its letters, a page made by the brief does not");
    ok(rules({moves: false}) === "движение" && rules({running: ["строка"]}) === "движение", "no motion, or motion that does not stop for those who switched it off");
    ok(rules({shape: "right"}) === "первый экран" && rules({shape: null}) === "note:первый экран", "another first screen is an error, one that cannot be told — a remark");
    ok(rules({heading: "Зерно"}) === "заголовок" && rules({heading: "Пекарня «Зерно»"}) === "заголовок" && rules({heading: "Зерно печёт хлеб, пока город спит"}) === "", "a name for a heading is an error, a thought with the name in it is not");
    ok(rules({own: false}) === "свой приём", "no own idea on the page — an error: without it the site is anybody's");
    ok(rules({}, facts("Тел. +7 999 000-11-22")) === "телефон" && rules({}, facts("", ["+79990001122"])) === "телефон" && rules({}, facts("с 9:00 до 18:00")) === "часы" && rules({}, facts("Пн, Вт, Ср, Чт, Пт 09:00 - 18:00\nСб 09:00 - 16:00"), base, {page: "/contacts", view: "phone"}).startsWith("часы"), "somebody else's phone and hours on any page");
    ok(rules({empty: ["Телефон", "Email"]}, undefined, base, {page: "/contacts", view: "phone"}) === "пустое место", "a label without a value");
    ok(rules({}, facts("Хлеб 240 ₽, 7-9 штук, дом 7-21, 2018–2024 годы, артикул 12-44")) === "", "figures that are not hours are left alone");
    const resume = {...base, kind: "resume", name: null, phone: null, address: null, hours: null, facts: "[\"Марина\"]"};
    ok(rules({heading: "Марина"}, facts("Пишите @marina", []), resume) === "" && !judgeBriefSite(resume, ["Пишите @marina"]).length, "a resume: the name may be the heading, no address, hours or phone is no error");
    ok(rules({}, facts("Родилась 12 мая 1990", []), {...resume, secrets: privateOf(["Дата рождения 12.05.1990"], [])}) === "личное из файла", "a date of birth from a file on the page is an error");
    // The resume of the first real trial: the check called her own mail an example, the engine took the mail and the button away, and nobody noticed.
    const her = {...resume, act: "write", action: "написать", email: "marina@example.org", messenger: "https://t.me/marina_arch", facts: "[\"marina@example.org\"]"}, bare = facts("Марина Лаврова", []);
    ok(rules({}, bare, her) === "главное действие" && rules({}, facts("", [], ["mailto:marina@example.org"]), her) === "" && rules({}, facts("", [], ["https://t.me/marina_arch"]), her) === "" && rules({callback: true}, bare, her) === "", "nothing on the main page leads to her — an error; mail, a messenger or the site's own form will do");
    ok(rules({}, facts("8 495 111-22-33", [], ["mailto:a@b.ru"]), {...base, act: "call", action: "позвонить"}) === "главное действие" && rules({}, bare, {...resume, act: "write"}) === "", "a call needs a phone to press; with no contact in the brief there is nothing to ask for");
    const miss = texts => judgeBriefSite(her, texts).map(f => f.rule.replace("бриф: ", "")).join();
    ok(miss(["Марина"]) === "почта,мессенджер" && miss(["mailto:Marina@example.org", "https://t.me/marina_arch?text=x"]) === "" && miss(["marina@example.org, телеграм @marina_arch"]) === "", "every contact of the brief must be found on the site");
    const own = (text, said) => judge({text, title: "Марина", description: "x", h1: ["Марина"], images: [], links: [{raw: "mailto:marina@example.org", href: "mailto:marina@example.org", text: "", zone: "page", shown: true}], forms: [], texts: [], unseen: [], small: [], long: [], shop: []}, {page: "/", view: "phone", site: {said}}).map(f => f.what).join();
    ok(/example\.org/.test(own("Пишите", "")) && own("Пишите marina@example.org, +7 999 123-45-67", "marina@example.org\n8 (999) 123-45-67") === "" && /lorem/i.test(own("marina@example.org Lorem ipsum", "marina@example.org")), "her own mail and phone are never an example, a real stub beside them still is");
    ok(rules({moves: false, trifle: true}) === "движение", "only a button moves — the first screen stands still");
    ok(rules({}, facts("+7 495 111-22-33"), resume) === "телефон", "but a phone nobody has let out is");
    const lacks = texts => judgeBriefSite(base, texts).map(f => f.rule.replace("бриф: ", "")).join();
    ok(lacks(["Садовый пер., дом 4, 8 495 111 22 33", "с 7 до 21"]) === "" && lacks(["Хлеб"]) === "телефон,адрес,часы" && lacks([]) === "", "the site as a whole: what the brief has must be found somewhere");
    const off = expected({brief: brief({state: "made", look: LOOK, off: ["fonts", "motion", "hero", "heading", "own"], fields: {...FIELDS, "look.font": field("Arial")}})});
    ok(off.fonts === null && off.motion === null && off.hero === null && off.name === null && off.own === null && off.phone, "rules the person has put aside are not asked for again");
    ok(expected({brief: brief({state: "made", look: LOOK, act: "come", fields: {...FIELDS, "contact.email": field("a@b.ru")}})}).email === "a@b.ru", "mail and messengers of the brief are compared too");
    ok(expected({brief: brief({fields: {...FIELDS, "look.font": field("Arial")}, state: "made", look: LOOK})}).fonts === null && expected({brief: brief({})}) === null, "his own font is above the choice; no look — nothing to compare with");

    // --- the first screens in a browser ---
    const {chromium} = createRequire(import.meta.url)(flag("playwright")), b = await chromium.launch({channel: flag("channel") || undefined}), c = await b.newContext({viewport: {width: 1440, height: 900}, reducedMotion: "reduce"}), page = await c.newPage();
    const img = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900" fill="#865"/></svg>');
    const i = style => '<img alt="" src="' + img + '" style="object-fit:cover;' + style + '">', H = '<h1 style="margin:0;font-size:64px;width:fit-content">Печём ночью,<br>открываемся в семь</h1>';
    const measure = async (body, css = "", families = ["Prata", "Manrope"]) => { await page.setContent('<!doctype html><style>body{margin:0;font:18px Manrope}h1{font-family:Prata}header{height:70px}' + css + '</style><header><a href="/"><img alt="" src="' + img + '" style="width:60px;height:60px"></a></header><main>' + body + "</main>"); await page.evaluate(probe.install); return page.evaluate(probe.brief, {families}); };
    const SCREENS = {
      split: ["right", '<div style="display:flex"><div style="flex:2;padding:80px">' + H + '</div><div style="flex:3">' + i("width:100%;height:760px") + "</div></div>"],
      mirror: ["left", '<div style="display:flex"><div style="flex:3">' + i("width:100%;height:800px") + '</div><div style="flex:3;padding:300px 60px 0">' + H + "</div></div>"],
      cover: ["cover", '<div style="position:relative;height:830px">' + i("position:absolute;width:100%;height:100%") + '<div style="position:relative;padding:200px 80px;color:#fff">' + H + "</div></div>"],
      "cover-background": ["cover", '<div style="height:830px;background:url(&quot;' + img + '&quot;)"><div style="padding:200px 80px">' + H + "</div></div>"],
      band: ["below", '<div style="padding:60px">' + H + "</div>" + i("width:100%;height:320px")],
      stage: ["below", '<div style="text-align:center;padding:40px"><h1 style="margin:0 auto;width:fit-content">Печём ночью</h1><p>Хлеб</p>' + i("width:560px;height:420px") + "</div>"],
      window: ["above", i("width:100%;height:520px;display:block") + '<div style="padding:30px">' + H + "</div>"],
      trio: ["row", '<div style="padding:40px">' + H + '</div><div style="display:flex;gap:20px;padding:0 40px;align-items:end">' + i("width:300px;height:480px") + i("width:300px;height:400px") + i("width:300px;height:440px") + "</div>"],
      poster: ["over", '<div style="position:relative;height:800px">' + i("position:absolute;right:0;top:0;width:60%;height:100%") + '<h1 style="position:absolute;left:60px;top:260px;font-size:150px;margin:0">Печём ночью</h1></div>'],
      letters: ["none", '<div style="padding:120px 60px;height:640px">' + H + "</div>" + i("width:100%;height:600px;margin-top:200px")],
      halves: ["none", '<div style="display:flex;height:830px"><div style="flex:3;background:#b33;padding:80px">' + H + '</div><div style="flex:1;background:#eec">Садовый, 4</div></div>'],
      icon: ["none", '<div style="padding:80px">' + H + i("width:120px;height:120px") + "</div>"],
    };
    const wrong = [];
    for (const [name, [shape, body]] of Object.entries(SCREENS)) { const seen = await measure(body); if (seen.shape !== shape) wrong.push(name + ": " + seen.shape + " вместо " + shape); }
    ok(!wrong.length, Object.keys(SCREENS).length + " first screens are told apart: " + (wrong.join("; ") || "all right"));
    let seen = await measure(H + '<p style="font-family:Manrope">Хлеб</p><p>Булки</p><div class="own">шкала</div>', "@keyframes a{from{opacity:0}}@media(prefers-reduced-motion:no-preference){h1{animation:a 1s}}");
    ok(seen.headFont === "Prata" && seen.textFont === "Manrope" && seen.unlinked.join() === "Prata,Manrope" && seen.moves && !seen.running.length && seen.own, "fonts, motion for those who want it, the own idea; a font only named and not linked is told");
    const still = "@keyframes a{from{opacity:0}}@media(prefers-reduced-motion:no-preference){", go = '<a class="go" href="#" style="display:inline-block;padding:14px">Написать</a>';
    const what = async (css, more = "") => { const x = await measure(H + go + more, still + css + "{animation:a 1s}}"); return x.moves ? "moves" : x.trifle ? "trifle" : "still"; };
    ok(await what(".go") === "trifle" && await what("h1") === "moves" && await what("main") === "moves" && await what(".none") === "still" && await what("path", '<svg width="700" height="400"><path d="M0 0L700 400" stroke="#000"/></svg>') === "moves" && await what("i", "<i style=\"display:block;width:20px;height:20px\"></i>") === "trifle", "motion of a button or a dot is not motion of the first screen; of the heading, the ground and a drawing it is");
    // The size does not make a button the first screen, and a button inside does not make the ground a trifle.
    const big = '<a class="big" href="#" style="display:block;width:700px;height:160px;background:#b33"><span style="display:block;height:150px">Записаться</span></a>', tile = '<a class="tile" href="#" style="display:block;width:700px;height:300px">' + H + "</a>", ground = '<section class="ground" style="width:1200px;height:500px;background:#eec">' + go + "</section>";
    const of = async (css, body) => { const x = await measure(body, still + css + "{animation:a 1s}}"); return x.moves ? "moves" : x.trifle ? "trifle" : "still"; };
    const sizes = [await of(".big", H + big), await of(".big span", H + big), await of(".big", H + big.replace("<a", "<button").replace("</a>", "</button>")), await of(".tile", tile), await of(".ground", H + ground)];
    ok(sizes.join() === "trifle,trifle,trifle,trifle,moves", "a large button and a link around the heading are still a button; the ground with a button inside is the first screen: " + sizes);
    seen = await measure(H + "<p>Хлеб</p>", "@keyframes a{to{opacity:.5}}h1{animation:a 9s infinite}");
    ok(seen.running.length === 1 && !seen.own, "motion that goes on for a person who has switched it off");
    seen = await measure('<div style="display:flex"><div style="flex:1"><h3>Телефон</h3></div><div style="flex:1"><h3>Email</h3></div><div style="flex:1"><h3>Время работы</h3><p>09:00 - 18:00</p></div></div>');
    ok(seen.empty.join() === "Телефон,Email", "the factory contacts: labels without a phone and mail, hours beside theirs: " + seen.empty);
    seen = await measure('<h1>Контакты</h1><dl><dt>Телефон</dt><dd>+7 495 111-22-33</dd></dl><div><b>Адрес</b> Садовый, 4</div><p><span>Почта</span><br><a href="mailto:a@b.ru">a@b.ru</a></p><div style="display:flex"><div style="width:200px">Часы работы</div><div>с 7 до 21</div></div>');
    ok(!seen.empty.length, "labels with their values are left alone: " + seen.empty);
    await b.close();
  }

  // ---------- the drawing ----------
  const WAYS = {line: 8, scheme: 8, pattern: 12, cutout: 12, horizon: 12}, svg = Object.fromEntries(Object.keys(WAYS).map(way => [way, readFileSync(new URL("fixtures/drawings/" + way + ".svg", import.meta.url), "utf8").trim()]));
  if (want("drawing")) {
    // What may be inside. Good ones pass as they are; every bad one is told by its own name.
    ok(Object.values(svg).every(one => svgsOf(one).length === 1 && !svgTroubles(svgsOf(one)[0]).length && drawingRefusal({attributes: {description_full: "<div class=\"pg\"><style>.pg{background:url(/uploads/a.webp)}</style>" + one + "</div>"}}) === null), "five honest drawings are written as they are");
    const inner = body => '<div class="pg"><svg class="drawing" viewBox="0 0 9 9" aria-hidden="true">' + body + "</svg></div>", said = html => drawingRefusal({html}) ?? "";
    const BAD = {
      "<script>": "<script>1</script>", "<foreignobject>": "<foreignObject><p>x</p></foreignObject>", "<image>": '<image href="#a"/>', "<animate>": '<animate attributeName="x"/>', "<a>": '<a href="#a"><path d="M0 0"/></a>', "<p>": "<p>x</p>", "<svg:script>": "<svg:script>1</svg:script>",
      onload: '<path d="M0 0" onload=alert(1) />', onclick: "<path d='M0 0' ONCLICK='x()'/>", 'href="https': '<use href="https://chuzhoi.ru/a.svg#b"/>', 'xlink:href="data': '<use xlink:href="data:image/svg+xml,x"/>', 'href="javascript': '<use href="java&#115;cript:alert(1)"/>', 'href="/uploads': '<use href="/uploads/a.svg#b"/>',
      "url(https://chuzhoi.ru/a)": '<path d="M0 0" fill="url(https://chuzhoi.ru/a)"/>', "url(//chuzhoi.ru/b)": "<style>.x{fill:url(//chuzhoi.ru/b)}</style>", "url(https://chuzhoi.ru/c)": "<style>.x{fill:u\\72l('https://chuzhoi.ru/c')}</style>", "url(https://chuzhoi.ru/d)": '<path style="fill:/**/url(&quot;https://chuzhoi.ru/d&quot;)"/>',
      "url(https://chuzhoi.ru/e)": '<style>.x{background:image-set("https://chuzhoi.ru/e" 1x)}</style>', "@import": '<style>@import "https://chuzhoi.ru/f.css";</style>', "разметка не разбирается": '<path d="M0 0" <b',
    };
    const missed = Object.entries(BAD).filter(([word, body]) => !said(inner(body)).includes(word)).map(([word, body]) => word + " → " + said(inner(body)).slice(0, 160));
    ok(!missed.length, Object.keys(BAD).length + " things that may not be in a drawing are told before the write: " + (missed.join("; ") || "all"));
    ok(said(inner('<defs><linearGradient id="g"/></defs><!-- небо --><path fill="url(#g)" d="M0 0"/><use href="#g"/><style>.x{fill:url("#g");clip-path:url(#g)}</style>')) === "", "links to its own parts and a comment are fine");
    ok(/не разбирается/.test(said('<svg class="drawing"><path d="M0 0">')) && /не разбирается/.test(said('<svg class="drawing"><path ' + "a ".repeat(20000) + '"<')), "a drawing that is not closed is not written, and a broken one does not hang the check");
    ok(/chuzhoi/.test(said("<style>.drawing path{fill:url(https://chuzhoi.ru/x)}</style>" + svg.line)) && /chuzhoi/.test(drawingRefusal({config: {css_code: ".drawing{background:url(https://chuzhoi.ru/x)}"}}) ?? "") && /chuzhoi/.test(said('<div style="background:url(//chuzhoi.ru/x)">' + svg.line + "</div>")), "somebody else's address in the styles beside it is told too, in the css of the theme as well");
    const own = url => /^https:\/\/moi\.ru\//.test(url) ? "/" : null;
    ok(drawingRefusal({html: "<style>.a{background:url(https://moi.ru/a.webp)}.b{background:url(data:image/png;base64,AA)}@import url(//fonts.googleapis.com/css2?family=Prata)</style>" + svg.line}, {own}) === null, "a picture of the site itself and the fonts are fine");
    const former = '<div class="pg"><svg viewBox="0 0 9 9"><image href="https://chuzhoi.ru/logo.png"/></svg></div>';
    ok(drawingRefusal({html: former}) === null && drawingRefusal({html: former}, {building: true}) !== null, "a page made before is edited as before; a site being made is not");

    const {chromium} = createRequire(import.meta.url)(flag("playwright") || "playwright"), b = await chromium.launch({channel: flag("channel") || undefined}), SIZE = {desktop: {width: 1440, height: 900}, phone: {width: 390, height: 844}};
    const FACTS = "Аня и Боря 20 июня 15:30 Сбор гостей 16:00 Обряд 17:00 Ужин 20:00 Танцы", FIG = ["20", "15", "30", "16", "17", "0"];
    /** Measured as onePage does it: {seen, told: ["error|key"]}. */
    const see = async (view, body, {way = "line", css = "", ...more} = {}) => {
      const c = await b.newContext({viewport: SIZE[view], reducedMotion: "reduce"}), p = await c.newPage();
      await p.setContent("<!doctype html><html lang=ru><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><style>body{margin:0;font:18px/1.4 Arial}.pg{--a:#d9481c;--b:#16324f;--c:#f0b429;--d:#fff;--g:#eee;background:#eee;color:#123;padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:center;min-height:800px;box-sizing:border-box}h1{font-size:44px;margin:0 0 20px}.go{display:inline-block;padding:16px}.drawing{display:block;width:100%;height:auto}@media(max-width:700px){.pg{grid-template-columns:minmax(0,1fr);align-content:start}}" + css + "</style>" + body);
      await p.evaluate(probe.install);
      const seen = await p.evaluate(probe.drawing);
      if (seen.first && view === "desktop") {
        const shot = async () => (await p.screenshot({type: "png"})).toString("base64"), withIt = await shot();
        await p.addStyleTag({content: "svg.drawing,.drawing svg{opacity:0!important}"});
        const without = await shot(), paper = await c.newPage();
        seen.cells = await paper.evaluate(probe.cells, {withIt, without, size: DRAWING_LIMITS.cell});
      }
      await c.close();
      const told = []; judgeDrawing({drawing: {code: way, floor: WAYS[way], say: "…"}, facts: FACTS, figures: FIG, ...more}, seen, view, (level, key, what) => told.push(level + "|" + key + "|" + what));
      return {seen, told, keys: told.map(t => t.split("|").slice(0, 2).join("|")).join()};
    };
    const T = '<div><h1>Чиню велосипеды</h1><p>Двенадцать лет</p><a class="go" href="tel:+74951112233">Написать</a></div>', page = (drawing, text = T) => '<div class="pg">' + text + drawing + "</div>";
    const wide = ".horizon .pg{display:block;position:relative;min-height:860px}.horizon .drawing{position:absolute;left:0;bottom:0;height:330px}@media(max-width:700px){.horizon .pg{min-height:800px}.horizon .drawing{height:200px}}";
    const body = way => way === "horizon" ? '<div class="horizon">' + page(svg.horizon) + "</div>" : page(svg[way]);
    const good = await Promise.all(Object.keys(WAYS).flatMap(way => ["desktop", "phone"].map(async view => [way, view, await see(view, body(way), {way, css: wide})])));
    ok(good.every(([, , r]) => !r.told.length), "all five ways pass on both screens: " + good.map(([way, view, r]) => view === "desktop" ? way + " " + r.seen.cells + " %" + (r.told.length ? " " + r.told : "") : r.told.length ? way + " телефон " + r.told : "").filter(Boolean).join(", "));
    const small = await Promise.all(Object.keys(WAYS).map(async way => [way, await see("desktop", page(svg[way]), {way, css: ".drawing{width:200px;height:120px}"})]));
    ok(small.every(([, r]) => r.keys.includes("error|cells")), "each of them drawn small does not: " + small.map(([way, r]) => way + " " + r.seen.cells + " %").join(", "));
    // Between the two thresholds: enough for a line, not for a pattern.
    const box = n => '<svg class="drawing" aria-hidden="true" style="position:absolute;left:0;bottom:0;width:480px;height:' + n + 'px"><rect width="100%" height="100%" fill="#d9481c"/></svg>';
    const mid = await see("desktop", page(box(270)), {way: "line"}), mid2 = await see("desktop", page(box(270)), {way: "pattern"});
    ok(!mid.keys.includes("cells") && mid2.keys.includes("error|cells") && Math.abs(mid.seen.cells - 10) < 1.5, "10 % is enough for a line and not for a pattern: " + mid.seen.cells);
    const tile = at => page('<svg class="drawing" aria-hidden="true" style="position:absolute;left:' + at + 'px;top:' + (480 + at) + 'px;width:480px;height:240px"><rect width="100%" height="100%" fill="#d9481c"/></svg>');
    const [exact, moved] = await Promise.all([see("desktop", tile(0)), see("desktop", tile(12))]);
    ok(exact.seen.cells === 9 && moved.seen.cells === 10.4, "cells of 24 px from the upper left corner: 20 by 10 of 60 by 37, moved by half a cell — 21 by 11: " + exact.seen.cells + ", " + moved.seen.cells);
    let r = await see("desktop", page(""));
    ok(r.keys === "error|none", "no drawing at all: " + r.told);
    r = await see("desktop", page("") + '<div style="height:900px"></div>' + svg.line);
    ok(r.keys === "error|none" && /не на первом экране/.test(r.told[0]), "a drawing below the first screen");
    ok(!(await see("desktop", page(""), {drawing: null})).told.length && (await see("desktop", page(svg.line), {drawing: null, bare: true})).keys === "error|bare" && !(await see("desktop", page(""), {drawing: null, bare: true})).told.length, "nobody asks for it — not judged; «без рисунка» — it is not there and is not asked for");
    // A phone.
    r = await see("phone", page(T, svg.line.replace("<svg", '<svg style="height:700px"')));
    ok(r.keys === "error|pushed" && /заголовок и главную кнопку/.test(r.told[0]), "a phone: the drawing has pushed the heading and the button away: " + r.told);
    r = await see("phone", page('<a class="go" href="tel:+7">Написать</a>', "<div><h1>Чиню велосипеды</h1></div>" + svg.line.replace("<svg", '<svg style="height:760px"')));
    ok(r.keys === "error|pushed" && !/заголовок/.test(r.told[0]), "or the button alone");
    r = await see("phone", page("", '<div style="height:900px"></div>' + T + svg.line));
    ok(!r.keys.includes("pushed"), "what is not on the first screen without it either is no fault of the drawing");
    r = await see("phone", page(svg.scheme), {way: "scheme", css: ".drawing text{font-size:20px}"});
    ok(r.keys === "error|small" && /мельче 12 px \(телефон\)/.test(r.told[0]), "labels that cannot be read on a phone: " + r.told[0].slice(0, 160));
    const hide = "@media(max-width:700px){.drawing text{display:none}}";
    ok((await see("phone", page(svg.scheme), {way: "scheme", css: hide})).keys === "error|lost" && !(await see("phone", page(svg.scheme, T + "<p>15:30 Сбор гостей, 16:00 Обряд, 17:00 Ужин, 20:00 Танцы</p>"), {way: "scheme", css: hide})).told.length, "hidden on a phone — then the same words stand beside it");
    // What it lies over.
    r = await see("desktop", '<div class="pg" style="position:relative">' + T + '<svg class="drawing" aria-hidden="true" style="position:absolute;inset:0;height:100%;pointer-events:none"><rect width="100%" height="100%" fill="#d9481c"/></svg></div>');
    ok(r.keys.startsWith("error|covers") && /заголовок и кнопку/.test(r.told[0]) && !(await see("desktop", '<div class="pg" style="position:relative"><svg class="drawing" aria-hidden="true" style="position:absolute;inset:0;height:100%"><rect width="100%" height="100%" fill="#d9481c"/></svg><div style="position:relative">' + T + "</div></div>")).keys.includes("covers"), "it lies over the heading — told; under it — fine: " + r.told);
    // Limits and words.
    const many = n => svg.line.replace("</g></svg>", '<path d="M0 0H9"/>'.repeat(n - svgsOf(svg.line)[0].tags.filter(t => /^(path|circle)$/.test(t.name)).length) + "</g></svg>");
    ok(!(await see("desktop", page(many(40)))).told.length && (await see("desktop", page(many(41)))).keys === "error|shapes", "40 figures and 41");
    const heavy = kb => svg.line.replace("</g></svg>", '<path d="M0 0' + "L1 1".repeat(kb * 256) + '"/></g></svg>');
    ok(!(await see("desktop", page(heavy(7)))).told.length && (await see("desktop", page(heavy(8)))).keys === "error|bytes", "under 8 KB and over");
    ok((await see("desktop", page(svg.line.replace("</g></svg>", '<image href="/a.png"/></g></svg>')))).keys === "error|inside", "written past the assistant, it is told on the page");
    r = await see("desktop", page(svg.scheme.replaceAll("17:00", "18:45")), {way: "scheme"});
    ok(r.keys === "error|facts" && /«18:45»/.test(r.told[0]), "a time nobody has said: " + r.told);
    ok((await see("desktop", page(svg.scheme.replace("20:00 — танцы", "23:10 — танцы")), {way: "scheme"})).keys === "error|facts", "nor in the words for the screen reader");
    ok(!(await see("desktop", page(svg.scheme.replaceAll("15:30", "1").replaceAll("16:00", "2")), {way: "scheme"})).told.length, "a single figure is the number of a step");
    r = await see("desktop", page(svg.scheme.replaceAll("Танцы", "Фейерверк")), {way: "scheme"});
    ok(r.keys === "note|words", "a word that is not in the brief is a remark: " + r.told);
    const silent = one => one.replace(/ aria-hidden="true"| role="img"| aria-label="[^"]*"/g, "");
    ok((await see("desktop", page(silent(svg.line)))).keys === "error|voice" && (await see("desktop", page(silent(svg.scheme)), {way: "scheme"})).keys === "error|voice" && (await see("desktop", page(silent(svg.scheme).replace("<svg", '<svg aria-hidden="true"')), {way: "scheme"})).keys === "error|voice" && !(await see("desktop", page(silent(svg.line).replace("aria", "x").replace(/(<svg[^>]*>)/, "$1<title>Велосипед</title>")))).told.length, "an ornament is hidden from the screen reader or named, a drawing with words is read");
    const other = await Promise.all([["line", "cutout"], ["pattern", "line"], ["cutout", "line"], ["horizon", "cutout"]].map(([way, drawn]) => see("desktop", page(svg[drawn]), {way})));
    ok(other.every(r => r.keys.includes("note|way")) && good.every(([, , r]) => !r.keys.includes("way")), "drawn another way than chosen — a remark: " + other.map(r => r.keys).join());
    ok(drawnLine({building: true, siteLast: {site: {drawn: true}}}, "Сайт готов.")?.includes("можно заменить") && !drawnLine({building: true, siteLast: {site: {drawn: true}}}, "На главной рисунок, его можно заменить.") && !drawnLine({building: true, siteLast: {site: {}}}, "Сайт готов.") && !drawnLine({siteLast: {site: {drawn: true}}}, "Поправил телефон."), "the person is told that it is a drawing, once");
    ok(/не меньше 8 %.*до 40 фигур и 8 КБ.*не мельче 12 px/.test(drawingRules({drawing: {say: "одна линия", floor: 8}})) && drawingRules({}) === null && drawingRules(null) === null, "how to draw is told by the program, with its own limits, and only when there is something to draw");
    ok(wishes(["Сделай без картинок"], () => false).length === 1 && wishes(["Рисунки не нужны"], () => false).length === 1 && wishes(["Хочу простую графику"], () => false).length === 1 && !wishes(["Сделай без картинок"], () => false, ["look.tone"]).length && !wishes(["Фото у меня нет"], () => false).length && !wishes(["Есть картинки работ"], () => false).length, "«без картинок» is a wish about the look; an older service is not told of what it does not know");
    await b.close();
  }

  // ---------- spaces that do not break ----------
  if (want("said")) {
    const t = typeset, same = x => t(x) === x;
    ok(t("<p>Ржаной 250 г, 9:00 до 19:00</p>") === "<p>Ржаной 250&nbsp;г, 9:00&nbsp;до&nbsp;19:00</p>" && t("<li>17 км, 3 часа, 1 900 ₽ с лодки</li>") === "<li>17&nbsp;км, 3&nbsp;часа, 1&nbsp;900&nbsp;₽ с лодки</li>" && t("<p>с 9:00 до 19:00, 7:00 – 21:00</p>") === "<p>с&nbsp;9:00&nbsp;до&nbsp;19:00, 7:00&nbsp;–&nbsp;21:00</p>", "a number and its unit, the hours: " + t("<li>17 км, 3 часа, 1 900 ₽ с лодки</li>"));
    ok(t("<b>250</b> г и 5\n кг") === "<b>250</b>&nbsp;г и 5&nbsp;кг" && t("<td>250</td><td> г</td>") === "<td>250</td><td> г</td>", "over an inline tag, never over a cell");
    ok(["<a href=\"/a 5 кг\" title='9:00 до 19:00'>x</a>", "<style>.a{margin:0 5 г}</style>", "<!-- 5 кг -->", "<pre>5 кг</pre>", "<p>5&nbsp;кг, 5\u00a0кг</p>", "<p>+7 495 000-56-78</p>", "<p>дом 5 готов, 8 маршрутов, 3 лодки</p>", "<svg><text>5 кг</text></svg>", "<p>без чисел</p>"].every(same), "tags, styles, comments, a phone and other words are as they were");
    const a = typesetArgs({id: 5, name: "5 кг", attributes: {name: "<b>5 кг</b>", description_full: "<p>5 кг</p>", view_file: "html-content"}, config: {css_code: "a{b:5 г}", header_custom_html: "<b>9:00 до 19:00</b>"}});
    ok(a.name === "5 кг" && a.attributes.name === "<b>5 кг</b>" && a.attributes.description_full === "<p>5&nbsp;кг</p>" && a.config.css_code === "a{b:5 г}" && a.config.header_custom_html.includes("&nbsp;") && a.id === 5, "only pages, the header and the footer: " + JSON.stringify(a));
    ok(t(t("<p>с 9:00 до 19:00, 1 900 ₽</p>")) === t("<p>с 9:00 до 19:00, 1 900 ₽</p>") && (() => { const at = Date.now(); t("<p>" + "5 кг и <b ".repeat(20000)); return Date.now() - at < 3000; })(), "twice is as once, a broken page takes no time");
  }

  // ---------- the pictures ----------
  const MANNER = {code: "gouache", photo: false, say: "плакатная гуашь: плотные мазки", prompt: "Gouache poster illustration. No people, no faces, no hands. No text"};
  if (want("pictures")) {
    const b = more => ({kind: "venue", look: {...LOOK, manner: MANNER}, fields: {"content.goods": field([{title: "Ржаной хлеб"}, {title: "Круассан"}]), "content.works": field([{title: "Дом у озера"}, {title: "Библиотека"}])}, ...more});
    const no = (subject, more) => forbidden(subject, b(more));
    ok(["Наша команда у печи", "портрет пекаря", "гости за столом", "невеста в саду", "диплом на стене", "отзывы клиентов", "фасад пекарни", "зал кофейни", "наша мастерская вечером"].every(x => no(x)), "people, papers and rooms are not made: they would pass for the real ones");
    ok(["ржаной хлеб на доске", "круассан крупно", "дом у озера в соснах", "библиотека с окнами"].every(x => /Нет её фото/.test(no(x) ?? "")), "nor his goods and works by their names");
    ok(["колосья ржи в утреннем свете", "мука на тёмном столе", "сосны у воды без людей", "медная турка", "пламя в печи"].every(x => no(x) === null) && no("фасад дома", {kind: "resume", fields: {}}) === null, "things, materials, nature and imaginary places are");
    const asked = requestFor({subject: " колосья ржи ", empty: "left"}, b({}));
    ok(asked.includes("\nколосья ржи\n") && asked.includes(MANNER.prompt) && asked.includes("in harmony with, they do not change the colour mode: ягода") && /keep the left half calm and almost empty/.test(asked) && requestFor({subject: "x"}, b({fields: {"look.colors": field("пудра и олива")}})).includes("пудра и олива"), "every request has the manner, the palette and the empty side of the program, his own colours first");

    // One colour mode for the series, in the same words for every picture: a palette with «один насыщенный цвет» is of the site.
    const mode = (subject, more) => requestFor({subject}, b(more)).split("\n")[0], INK = {look: {...LOOK, manner: MANNER, palette: {say: "холодная белая бумага, один насыщенный цвет"}}};
    ok(/FULL COLOUR/.test(mode("весло")) && ["весло на берегу", "три байдарки", "жилеты"].every(x => mode(x, INK) === mode("весло")), "full colour is said first, the same for all, whatever the palette of the site is");
    ok(["чёрно-белый с красным", "серый и одно красное пятно", "белый, один яркий акцент"].every(v => /ONE ACCENT/.test(mode("весло", {fields: {"look.colors": field(v)}}))) && /FULL/.test(mode("весло", {fields: {"look.colors": field("чёрный, белый и красный")}})), "one accent — by the word of the person only");
    ok(/ONE ACCENT/.test(requestFor({subject: "весло"}, b({colour: "accent"}))), "or by the skills that choose the look");
    const order6 = async (more, ...orders) => {
      const seen = [], s6 = {brief: b({state: "build", ...more}), building: true, history: [], asked: "весло лодка река жилет", heard: [], workspace: {tmpDir: "."}, run: {id: 1, auto: true, targets: {}, project: {id: 1}, event() {}, checkStop() {}, log: {warn() {}, info() {}}, bridge: async () => ({})}, options: {images: {config: {parallel: 2}, unavailable: () => null, generate: async ({prompt}) => { seen.push(prompt.split("\n")[0]); throw new Error("enough"); }}}};
      for (const [place, colour] of orders) { const said = await sitePictures(s6, [{place, subject: "весло у реки", aspect: "3:2", alt: "Весло"}], {note() {}, colour}); if (said.refused && !/Создаются/.test(said.text ?? "")) throw new Error(said.refused); await s6.drawing; }
      return seen.map(x => /ONE ACCENT/.test(x) ? "accent" : /FULL COLOUR/.test(x) ? "full" : "none").join();
    };
    ok(await order6({lookBy: "skills"}, ["hero", "accent"], ["reka", "full"], ["lodka"]) === "accent,accent,accent" && await order6({}, ["hero", "accent"], ["reka"]) === "full,full", "the first order rules the series; where the program has chosen the look the engine has no say");
    // People: in a drawn manner — small, far away, nobody's; in a photo — by no word at all.
    const DRAWN = {look: {...LOOK, manner: {...MANNER, figures: true}}}, small = (subject, scale = "scene", more = {}) => forbidden(subject, b({...DRAWN, ...more}), scale);
    const SLY = ["двое на красной байдарке", "показывают, как держать весло", "кто-то идёт по берегу", "гребцы на реке", "силуэты людей у воды", "река без единого облака, вдвоём в лодке", "люди вдали"];
    ok(SLY.every(x => no(x)) && no("руки с тестом") && no("ладони в муке"), "in a photo nobody, whatever the word: " + SLY.filter(x => !no(x)));
    ok(SLY.every(x => forbidden(x, b({look: {...LOOK, manner: {...MANNER, photo: true, figures: false}}}), "scene")), "a photo of a wide view too");
    ok(SLY.every(x => small(x) === null), "in a drawn manner small figures are a part of the view: " + SLY.filter(x => small(x)));
    ok(/scale scene/.test(small("двое на байдарке", "detail")) && /scale scene/.test(small("двое на байдарке", null)), "but only far away");
    ok(["портрет гребца", "наша команда на берегу", "хозяева у лодок", "братья строят лодку", "инструктор показывает весло", "наши гребцы на реке", "пекарь у печи", "руки с веслом", "лицо крупно"].every(x => small(x)), "no portrait, no team, none of the hosts, no hands");
    ok(["resume", "portfolio"].every(kind => small("двое у реки", "scene", {kind})), "on the site of one person anybody would be taken for him");
    ok(["байдарка «Бабушка» у причала", "три наши лодки на песке", "весло в траве", "река без единого человека", "тетрадь с рецептами"].every(x => no(x) === null && small(x) === null), "things are not people");
    ok(!JSON.stringify(lookFor(b({}).look)).includes("Gouache") && lookFor(b({}).look).manner === MANNER.say && lookFor(LOOK) === LOOK && lookFor(null) === null, "the line of the request is not given to the engine, the name of the manner is");
    // For the web: the weight and what must stay in the frame.
    const png4 = spawnSync(PYTHON, ["-c", "import io,sys,random\nfrom PIL import Image,ImageDraw\nrandom.seed(3)\ni=Image.new('RGB',(1536,1024),(236,226,205))\nd=ImageDraw.Draw(i)\nfor n in range(9000):\n x=random.randint(960,1340);y=random.randint(200,900);d.rectangle((x,y,x+9,y+9),fill=tuple(random.randint(0,255) for _ in 'rgb'))\no=io.BytesIO();i.save(o,'PNG');sys.stdout.buffer.write(o.getvalue())"], {maxBuffer: 2 ** 26}).stdout;
    const s4 = {options: {python: PYTHON}, run: {id: 1, log: {warn(...a) { console.log("warn", ...a); }}}}, web = await forSite(s4, png4, {side: 1760, bytes: 240 * 1024}), tight = await forSite(s4, png4, {side: 1200, bytes: 40 * 1024});
    ok(web.format === "webp" && imageInfo(web.content).width === web.width && web.content.length <= 240 * 1024 && tight.content.length <= 40 * 1024 && tight.width < 1200, "WebP within its weight: quality first, then the size: " + [web.width, web.content.length, tight.width, tight.content.length]);
    ok(Math.abs(web.focus[0] - 0.63) < 0.06 && Math.abs(web.focus[1] - 0.87) < 0.06, "where the subject is: " + web.focus);
    ok((await forSite({...s4, run: {id: 1, log: {warn() {}}}, options: {python: "net-takogo-python"}}, png4, {side: 1200, bytes: 9e4})).format === "png", "no Python — the picture goes as it is");

    // The address in the page.
    const kept = more => ({place: "hero", alt: "Рожь \"в поле\"", state: "ready", url: "/uploads/r.webp", width: 1600, height: 1067, focus: [0.62, 0.88, 0.2, 0.9], first: true, done: Promise.resolve(), ...more});
    const s5 = {run: {auto: true, event() {}, checkStop() {}}, pictures: new Map([["hero", kept()], ["muka", kept({place: "muka", url: "/uploads/m.webp", first: false, focus: [0, 1, 0, 1]})]])}, put = async html => (await withPictures(s5, {}, {attributes: {description_full: html}})).values?.attributes.description_full;
    const page5 = await put('<img class="a" src="picture:hero" loading="lazy"><img src=\'picture:muka\' alt="Мука"/><div style="background:url(picture:muka)"></div>');
    ok(page5.includes('<img class="a" src="/uploads/r.webp" alt="Рожь &quot;в поле&quot;" width="1600" height="1067" fetchpriority="high" style="object-position:75% 50%">') && page5.includes("<img src='/uploads/m.webp' alt=\"Мука\" width=\"1600\" height=\"1067\" loading=\"lazy\">") && page5.includes("url(/uploads/m.webp)") && !page5.includes("picture:"), "the word becomes an address with the size, the loading and the frame: " + page5);
    ok(!(await put('<style>.a{object-position:left}</style><img src="picture:hero" alt="x">')).includes("object-position:75%"), "the frame the engine has thought of stays");
    ok(/Таких картинок не заказано: net/.test((await withPictures(s5, {}, {a: "picture:net"})).refused) && (await withPictures({}, {}, {a: "<p>x</p>"})).values.a === "<p>x</p>", "a picture nobody has ordered; a page without pictures is not touched");

    // What a visitor gets.
    const {chromium} = createRequire(import.meta.url)(flag("playwright") || "playwright"), br = await chromium.launch({channel: flag("channel") || undefined}), SIZE = {desktop: {width: 1440, height: 900}, phone: {width: 390, height: 844}};
    const data = web.content, made = [{url: "/r.webp", width: web.width, height: web.height, focus: web.focus}];
    const see = async (view, body, {bytes = 200 * 1024, css = "", want = made} = {}) => {
      const c = await br.newContext({viewport: SIZE[view], reducedMotion: "reduce"}), p = await c.newPage();
      await p.route("**/*", r => r.request().resourceType() === "document" ? r.fulfill({contentType: "text/html; charset=utf-8", body: "<!doctype html><html lang=ru><meta name=viewport content=\"width=device-width,initial-scale=1\"><style>body{margin:0;font:18px/1.4 Arial;color:#123}h1{font-size:56px;margin:0}.go{display:inline-block;padding:16px;background:#123;color:#fff}.hero{position:relative;height:800px}.hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.hero div{position:relative;padding:40px;width:560px;max-width:100%;box-sizing:border-box}" + css + "</style>" + body}) : /webp/.test(r.request().url()) ? r.fulfill({contentType: "image/webp", body: data}) : r.abort());
      await p.goto("http://site.test/", {waitUntil: "load"});
      await p.evaluate(probe.install);
      await p.evaluate(probe.walk, 4000);
      const facts = await p.evaluate(probe.facts, {width: SIZE[view].width, limit: 4000}), seen = await p.evaluate(probe.pictures, want);
      await p.evaluate(probe.blank);
      const image = await p.screenshot({type: "png", fullPage: true}), paper = await c.newPage(), ratios = await paper.evaluate(probe.contrast, {image: image.toString("base64"), texts: facts.texts.map(({x, y, w, h, color, dim}) => ({x, y, w, h, color, dim}))});
      facts.texts.forEach((t, i) => { t.contrast = ratios[i]; });
      for (const i of seen.images) i.bytes = bytes;
      await c.close();
      const told = []; judgePictures(want, seen, facts.texts, view, (level, key, what, fix) => told.push(level + "|" + key.split(" ")[0] + "|" + what + "|" + fix));
      return {seen, told, keys: told.map(t => t.split("|")[1]).join()};
    };
    const at = pos => '<div class="hero"><img src="/r.webp" alt="Рожь в поле" style="object-position:' + pos + '"><div><h1>Печём ночью</h1><p>Хлеб</p><a class="go" href="#a" id="a">Написать</a></div></div>', low = (more = "") => '<div style="height:900px"></div><img src="/r.webp" alt="Мука на столе" style="width:300px;display:block"' + more + ">";
    let r = await see("desktop", at("50% 50%") + low(' loading="lazy"'));
    ok(!r.told.length, "text on the calm side, one light picture, the rest waits: " + r.told);
    r = await see("desktop", at("50% 50%"), {css: ".hero div{margin-left:860px;padding-top:260px}"});
    ok(r.keys === "motley" && /заголовок первого экрана лежит на пёстром месте: «Печём ночью»/.test(r.told[0]), "the heading lies on the subject: " + r.told);
    r = await see("desktop", at("50% 50%"), {css: ".hero div{margin-left:860px;padding-top:260px;background:#f7f3e8}"});
    ok(!r.told.length, "with a plain ground under it — fine: " + r.told);
    r = await see("desktop", at("50% 50%"), {css: "h1,.hero p{display:none}.go{background:none;color:#123;margin-left:900px;margin-top:300px}"});
    ok(r.keys === "motley" && /кнопка/.test(r.told[0]), "a button without a ground of its own: " + r.told);
    ok((await see("desktop", at("50% 50%"), {bytes: 251 * 1024})).keys === "heavy" && (await see("desktop", at("50% 50%"), {bytes: 250 * 1024})).keys === "" && (await see("desktop", at("50% 50%") + low(' loading="lazy"'), {bytes: 240 * 1024})).keys === "", "250 KB of the first screen, what is below does not count");
    ok((await see("desktop", at("50% 50%") + low())).keys === "lazy", "a picture far below that loads at once");
    ok((await see("desktop", at("50% 50%").replace(' alt="Рожь в поле"', ""))).keys === "alt" && (await see("desktop", at("50% 50%").replace("Рожь в поле", "hero.webp"))).keys === "alt" && (await see("desktop", at("50% 50%").replace("Рожь в поле", ""))).keys === "alt" && !(await see("desktop", at("50% 50%").replace('alt="Рожь в поле"', 'alt="" aria-hidden="true"'))).told.length, "no words for a picture, a file name, an empty one; an ornament says that it is one");
    r = await see("phone", at("0% 50%"), {css: ".hero img{top:320px;height:480px}"});
    ok(r.keys === "crop" && /на телефоне предмет картинки r\.webp обрезан: видно 0 %/.test(r.told[0]) && /object-position: 100% 50%/.test(r.told[0]), "a phone shows the empty side: the place to set is told: " + r.told);
    const right = /object-position: (\d+% 50%)/.exec(r.told[0])[1];
    ok(!(await see("phone", at(right), {css: ".hero img{top:320px;height:480px}"})).told.length, "set as told — the subject is in the frame");
    r = await see("phone", '<div class="hero" style="background:url(/r.webp) 0% 50%/cover"><div><h1>Хлеб</h1></div></div>');
    ok(r.keys === "crop" && /background-position/.test(r.told[0]), "the same for a picture of the styles");
    ok(!(await see("phone", at("0% 50%"), {css: ".hero img{top:320px;height:900px}", want: [{...made[0], focus: [0.05, 0.95, 0, 1]}]})).told.length, "a picture that is detail from edge to edge has nothing to lose");
    await br.close();
  }

  // ---------- the scenes ----------
  if (want("scenes")) {
    // The words of a page as a whole: a place kept for a photo, a fact told again and again, a list shown twice (trials of 26.12.2026).
    for (const stub of ["2024 — место для снимков предмета до и после работы", "Здесь будет фото", "Здесь появятся снимки буфета", "Фото скоро появится", "Фотографии работ добавлю позже", "Image placeholder"]) ok(keptPlace(["Буфет", stub]) === stub, "a place kept for a photo: " + stub);
    ok(["Приносите старые фото стула, посмотрим на них вместе", "Фотографирую вещь до работы", "Готовые снимки отдаём через неделю", "Есть тихое место для фото у воды", "Здесь будет ярмарка", "На фото видно резьбу", "Логотип и вывеска за три дня"].every(t => keptPlace([t]) === null), "words about photos are no stub");
    ok(keptPlace(["Место для фото у мельницы"], "у нас есть место для фото у мельницы") === null && keptPlace(["Место для фото у мельницы"]) !== null, "a real place for photos — by the word of the person");
    const often = (lines, names) => repeats(lines, names).map(f => f.text + " " + f.times).join("; ");
    ok(often(["По течению — назад грести не надо", "Забираем вас, назад грести не надо", "Идёте вниз"]) === "" && often(["По течению — назад грести не надо", "Забираем вас, назад грести не надо", "Назад грести не надо!"]) === "назад грести не надо 3", "twice is right, three times is too many");
    ok(often(["Окошко бывшей железнодорожной кассы", "В здании бывшей железнодорожной кассы", "Здание бывшей железнодорожной кассы"]).endsWith(" 3") && repeats(["жилеты и гермомешок входят", "Жилет и гермомешки входят в прокат", "Входит всё: жилеты, гермомешок входят"]).length === 1, "endings do not hide it, one phrase is told once");
    ok(often(["Секретер из карельской берёзы", "Секретер из карельской берёзы, 2024", "Вернула ящик: секретер из карельской берёзы"], ["Секретер из карельской берёзы"]) === "" && often(["1 900 ₽ с лодки за день", "3 200 ₽ с лодки за день", "900 ₽ с лодки за день"]) === "" && often(["Лодка 8 км целый день", "Лодка 17 км целый день", "Лодка 25 км целый день"]) === "", "a name of a work and prices may be repeated");
    const MENU = ["Эспрессо", "Капучино", "Фильтр", "Сырник"], rows = MENU.map(m => m + " 150 ₽");
    ok(listTwice([...rows, ...rows], MENU) === 4 && listTwice(rows, MENU) === 0 && listTwice([...rows, ...["Эспрессо", "Фильтр", "Сырник"].map(m => m + " готовим сами с самого утра и подаём сразу, пока не остыл")], MENU) === 0 && listTwice([...rows, "Сырник 260 ₽"], MENU) === 0, "a menu shown twice, not a menu and a word about it");
    // What he has told and the brief has not.
    const told = "Сделай сайт кофейни. Мы в бывшей железнодорожной кассе, окошко кассира сохранили и выдаём через него кофе. Обжариваем зерно сами по вторникам. Утром забегают перед электричкой! Телефон 84951112233. Хочу тепло и без пафоса. А можно с картинками?";
    const all = untold([told], "кофейня");
    ok(all.length === 3 && /окошко кассира/.test(all[0]) && /вторникам/.test(all[1]) && /электричкой/.test(all[2]), "his own facts are told, orders, wishes and contacts are not: " + all.join(" | "));
    ok(untold([told], "кофейня; Окошко кассира в бывшей железнодорожной кассе, через него выдаём кофе; Обжариваем зерно по вторникам").join() === "Утром забегают перед электричкой", "what is in the brief already is not repeated");
    ok(!untold(["Нам три года. Спасибо, решай сам"], "").length, "nothing to tell — nothing is asked");
    ok(heardAs("content.facts", [{title: "Обжариваем зерно по вторникам"}], [told]) === true && heardAs("content.facts", [{title: "Печём круассаны по бабушкиному рецепту"}], [told]) === false, "a fact is his word, not an invention");
    ok(heardAs("content.goods", [{title: "Круассан миндальный"}], ["эспрессо 150"]) === false && heardAs("content.goods", [{title: "Эспрессо", price: "150"}], ["эспрессо 150"]) === true, "goods without a place are looked at as well");
    // The sections of the page: an error is one thing only — it is not on the site; how it is shown is a remark.
    const F = [{id: "fa", fact: "Окошко кассира сохранили, выдаём через него кофе", scene: "main"}, {id: "fb", fact: "Обжариваем зерно по вторникам небольшими партиями", scene: "side"}, {id: "fc", fact: "На пачке пробиваем дату компостером", scene: null}];
    const A = "Окошко кассира на месте: через него выдаём кофе", B = "Обжариваем по вторникам, зерно небольшими партиями", C = "Дату на пачке пробиваем билетным компостером", all7 = [A, B, C].join(" ");
    const judge7 = (found, text = all7, scenes = F) => { const out = []; judgeScenes(scenes, found, text, (level, key, what) => out.push(level + "|" + key.split(" ")[0] + "|" + what)); return out; };
    const sec = (ids, text, more) => ({ids: [ids].flat(), text, words: text.split(" ").length, w: 1, h: 0.5, nested: false, look: "right near 2", ...more}), good7 = [sec("fa", A, {h: 0.9}), sec("fb", B, {look: "none centre 1"})];
    ok(!judge7(good7).length && !judge7([], "", []).length, "two scenes and a small fact beside the thing — fine; no facts — nothing is asked");
    let t = judge7(good7, A + " " + B);
    ok(t.length === 1 && t[0].startsWith("error|lost") && /компостером/.test(t[0]) && !/кассира/.test(t[0]), "what is nowhere on the site is an error, named by its words: " + t);
    t = judge7([good7[0]]);
    ok(t.length === 1 && t[0].startsWith("note|none") && /вторникам/.test(t[0]), "told, but in passing — a remark: " + t);
    // The strongest fact of the trial of 25.12.2026 stood behind «Кто построил эти лодки?».
    const BOAT = [{id: "fx", fact: "Мы с братом сами построили первые три байдарки", scene: "main"}], ask7 = "Наши байдарки. На каждой из наших первых трёх лодок написано её имя. Кто построил эти лодки?", under7 = "Мы с братом сами построили первые три байдарки.";
    const press7 = (text, pressed, scenes = BOAT) => { const out = []; judgeScenes(scenes, [sec("fx", ask7)], text, (level, key) => out.push(level + "|" + key.split(" ")[0]), pressed); return out.join(); };
    ok(press7(ask7, [under7]) === "error|hidden" && press7("Прокат", [under7]) === "error|hidden", "a scene seen only after a press is an error, though its question has half of the words");
    ok(press7(ask7 + " " + under7, [under7]) === "" && press7(ask7 + " Построили с братом сами", [under7]) === "" && press7("Прокат", [under7], [{...BOAT[0], scene: null}]) === "", "in sight and once more in a question; a fact that is no scene may stay there");
    ok(judge7([good7[0], sec("fb", B, {h: 0.1, look: "x"})]).join().startsWith("note|small") && !judge7([sec(["fa", "fb"], A + " " + B, {h: 0.9})]).length, "a small one — a remark; two facts of one sentence may stand together");
    ok(judge7([good7[0], sec("fb", B)]).join().startsWith("note|alike"), "neighbours built alike — a remark");
    const three7 = [...F.slice(0, 2), {...F[2], scene: "side"}];
    ok(judge7([sec("fa", A), sec("fb", B, {look: "a"}), sec("fc", C, {look: "b"})], all7, three7).join().startsWith("note|even") && !judge7([...good7, sec("fc", C, {look: "b"})], all7, three7).length, "all of one size: the main one is not seen");
    ok(judge7([sec("fa", A + " слово".repeat(140), {h: 0.9}), good7[1]])[0].startsWith("note|water"), "a lot of words around a short fact — a remark");
    ok([good7.slice(0, 1), [sec("fa", A), sec("fb", B, {h: 0.1, nested: true})]].every(x => judge7(x).every(y => y.startsWith("note"))), "nothing of how it looks costs a round of correction");
    const {chromium} = createRequire(import.meta.url)(flag("playwright") || "playwright"), br = await chromium.launch({channel: flag("channel") || undefined});
    const open = async body => { const c = await br.newContext({viewport: {width: 1440, height: 900}, reducedMotion: "reduce"}), p = await c.newPage(); await p.setContent("<!doctype html><html lang=ru><meta charset=utf-8><style>body{margin:0;font:18px/1.4 Arial}</style>" + body); await p.evaluate(probe.install); return {c, p}; };
    const look7 = async body => { const {c, p} = await open(body), seen = await p.evaluate(probe.brief, {families: []}); await c.close(); return seen; };
    const tell = async (body, brief, view = "desktop") => { const {c, p} = await open(body), facts = await p.evaluate(probe.facts, {width: 1440, limit: 6000}); await c.close(); return judge(facts, {page: "/", view, site: {brief}, file: true}).filter(f => /повторы/.test(f.rule)).map(f => f.level + " " + f.what).join(); };
    const THRICE = '<div class="pg"><h1>Река</h1><p>По течению: назад <b>грести</b> не надо</p><p>Заберём, назад грести не надо</p><div>Назад грести не надо</div><p hidden>назад грести не надо</p></div><footer>Назад грести не надо</footer><nav>Назад грести не надо</nav>';
    ok(await tell(THRICE, {building: true}) === "note одно и то же больше двух раз: «назад грести не надо» — 3", "said three times on the page itself, a word in bold does not hide it; the footer, the menu and what is hidden are not counted");
    ok(await tell(THRICE, {building: false}) === "" && await tell(THRICE, null) === "" && await tell(THRICE, {building: true}, "phone") === "", "a small edit is no reason to rewrite the page");
    let seen = await look7('<div class="pg"><section data-scene="fa" style="height:450px"><h2>Окошко</h2><p>' + A + '</p></section><section data-scene="fb fc" style="display:none">x</section><div data-scene="fd" style="width:720px"><i data-scene="fe" style="display:block">' + B + "</i></div></div>");
    ok(seen.scenes.map(x => x.ids + ":" + x.h.toFixed(1) + ":" + x.w + ":" + x.nested).join(" ") === "fa:0.5:1:false fd:0.0:0.5:true fe:0.0:0.5:true", "sections with their size, hidden ones are not there: " + JSON.stringify(seen.scenes.map(x => x.ids)));
    const shut = await look7('<div class="pg"><details><summary>Кто построил?</summary>Мы с <b>братом</b><style>.x{}</style></details><details open><summary>Где?</summary><p>У мельницы</p></details><p style="display:none">скрыто <i>внутри</i></p><p>видно</p><dialog>окно</dialog></div>');
    ok(JSON.stringify(shut.pressed) === JSON.stringify(["Мы с братом", "скрыто внутри", "окно"]), "what is behind a press, each place once: " + JSON.stringify(shut.pressed));
    const S7 = (id, img, more = "") => '<section data-scene="' + id + '" style="display:flex;' + more + '">' + img + '<div style="flex:1"><h2>Окошко</h2><p>Кофе</p></div></section>', I7 = '<svg width="600" height="400"><rect width="600" height="400"/></svg>';
    seen = await look7('<div class="pg">' + S7("a", I7) + S7("b", I7) + S7("c", I7, "flex-direction:row-reverse") + S7("d", "") + S7("e", "", "text-align:center") + "</div>");
    const looks7 = seen.scenes.map(x => x.look);
    ok(looks7[0] === looks7[1] && new Set(looks7).size === 4 && looks7[0].startsWith("left") && looks7[2].startsWith("right"), "how a section is built: " + looks7.join(" | "));
    // The thought of the heading beside a name.
    const want7 = (body, more) => look7(body).then(seen => judgeBrief({facts: "", thought: "У каждой вещи своя тетрадь", ...more}, {text: "", links: []}, {...seen, running: []}, {page: "/", view: "desktop"}).map(f => f.rule + "|" + f.what).join());
    const name7 = "<h1 style=\"font-size:90px\">Вера Примерова</h1>";
    ok(/^бриф: мысль заголовка\|на первом экране нет мысли из брифа: «У каждой вещи своя тетрадь»/.test(await want7('<div class="pg">' + name7 + '<p>Ищу работу</p><div style="height:900px"></div><h2>У каждой вещи своя тетрадь</h2></div>')), "a name alone, the thought is below");
    ok(await want7('<div class="pg">' + name7 + "<p>Для каждой вещи веду свою тетрадь</p></div>") === "" && await want7('<div class="pg"><h1>У каждой вещи своя тетрадь</h1></div>') === "" && await want7('<div class="pg">' + name7 + "</div>", {thought: null}) === "", "the thought beside it, in other forms of the words, or as the heading; nobody asks when it is put aside");
    // Motion one can see.
    const moves = async (css, body = '<section style="height:900px;background:#211f1c"><h1 style="color:#fff;font-size:120px">Печём ночью, открываемся в семь</h1></section>') => { const {c, p} = await open("<style>@media(prefers-reduced-motion:no-preference){" + css + "}</style>" + body), n = await motionOf(p, c, () => 20000), after = await p.evaluate(() => matchMedia("(prefers-reduced-motion:reduce)").matches); await c.close(); if (!after) throw new Error("the page was left moving"); return n; };
    const dull = await moves("section{animation:a 1.65s ease-out both}@keyframes a{from{background-color:#073b3e}}"), bright = await moves("section{animation:a 1.65s ease-out both}@keyframes a{from{background-color:#efd740}}"), slide = await moves("h1{animation:a 1.2s ease-out both}@keyframes a{from{transform:translateX(-600px)}}"), line = await moves("path{stroke-dasharray:1;animation:a 2s linear both}@keyframes a{from{stroke-dashoffset:1}}", '<svg width="1440" height="900"><path pathLength="1" d="M0 100L1400 800M0 800L1400 100M0 450H1400" stroke="#000" stroke-width="6" fill="none"/></svg>'), none = await moves("");
    ok(dull < 1 && bright > 90 && slide > 4 && line > 4 && none === 0, "from a dark tone to another nobody sees it; a bright colour, a line across the screen — yes: " + [dull, bright, slide, line, none]);
    const late = await moves("section{animation:a 1s ease-out 5s both}@keyframes a{from{background-color:#efd740}}");
    ok(late === 0, "what begins after the first two seconds nobody waits for: " + late);
    const round7 = await look7("<style>@media(prefers-reduced-motion:no-preference){h1{animation:a 1s infinite}.go{animation:a 1s infinite}}@keyframes a{to{opacity:.5}}</style><h1>Печём</h1>"), once7 = await look7('<style>@media(prefers-reduced-motion:no-preference){h1{animation:a 1s}.go{animation:a 1s infinite}}@keyframes a{to{opacity:.5}}</style><h1>Печём</h1><a class="go" href="#">x</a>');
    ok(round7.endless && !once7.endless && judgeBrief({facts: "", motion: "x"}, {text: "", links: []}, {...round7, running: [], motion: 30}, {page: "/", view: "desktop"}).some(f => f.level === "note" && /без конца/.test(f.what)), "round and round on the first screen — a remark, a button may");
    const faint = n => judgeBrief({facts: "", motion: "фон"}, {text: "", links: []}, {empty: [], running: [], moves: true, motion: n, shape: "none", own: true}, {page: "/", view: "desktop"}).map(f => f.what).join();
    ok(/почти незаметно: меняется 0.3 % экрана/.test(faint(0.3)) && faint(25) === "" && faint(undefined) === "", "told with the number");
    await br.close();
  }

  // ---------- whole runs ----------
  const HEAD = '<header><nav><a href="/">Зерно</a><a href="/about">О нас</a><a href="/contacts">Контакты</a></nav></header>';
  const CSS = "body{margin:0;font:18px/1.5 Manrope,sans-serif;color:#222}header{background:#234;padding:12px}header a{color:#fff;display:inline-block;padding:14px}h1,h2{font-family:Prata,serif}.pg{padding:16px}.pg a{display:inline-block;padding:12px 0}@media(prefers-reduced-motion:no-preference){.pg{animation:a 1s}}@keyframes a{from{opacity:0}}";
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const GOOD = '<div class="pg"><h1>Печём ночью, открываемся в семь</h1><img src="/uploads/bread.png" alt="Хлеб" style="width:100%;height:400px"><div class="own">7:00–21:00</div><p>Садовый переулок, 4</p><a href="tel:+74951112233">+7 495 111-22-33</a></div>';
  const FACTORY = "<h1>Контакты</h1><div style=\"display:flex\"><div style=\"flex:1\"><h3>Телефон</h3></div><div style=\"flex:1\"><h3>Email</h3></div><div style=\"flex:1\"><h3>Время работы</h3><p>Пн, Вт, Ср, Чт, Пт 09:00 - 18:00</p><p>Сб 09:00 - 16:00</p></div></div>";
  const install = site => {
    site.files.set("/uploads/bread.png", PNG);
    site.pages.clear();
    for (const [id, name, path, body] of [[1, "Главная", "/", "<h1>Мой сайт</h1>"], [2, "О нас", "/about", '<div class="pg"><h1>О пекарне и людях</h1><p>Садовый</p></div>'], [4, "Контакты", "/contacts", FACTORY], [5, "Каталог", "/catalog", "<h1>Каталог</h1><p>Звоните +7 495 999-88-77 с 9:00 до 18:00</p>"], [6, "Новости", "/news", "<h1>Новости</h1>"]])
      site.pages.set(id, {id, pid: id === 1 ? null : 1, name, path, active: "Y", published: true, is_index: 1, description_full: body, url: path});
    site.page = path => {
      if (path.startsWith("/net-takoi-")) return 404;
      if (/^\/(uploads|assets)\//.test(path)) return null;
      // As the real site does: a section that is off still opens by its address and stays in the map, one that leads elsewhere does neither (quick site of the stand, 25.12.2026).
      const leads = p => p.redirect_tree_id && !site.leaky;
      if (path === "/sitemap.xml") return "<urlset>" + [...site.pages.values()].filter(p => !leads(p)).map(p => "<url><loc>https://" + site.code + ".example" + p.path + "</loc></url>").join("") + "</urlset>";
      const found = [...site.pages.values()].find(p => p.path === path);
      if (found && leads(found)) return 301;
      return found ? "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + found.name + "</title><meta name=\"description\" content=\"Хлеб\"><link rel=\"stylesheet\" href=\"https:" + LOOK.fonts.css.replace(/&/g, "&amp;") + "\"><style>" + CSS + "</style></head><body>" + HEAD + "<main>" + found.description_full + "</main></body></html>" : null;
    };
  };
  const onBrief = (b, data) => { const fields = {...b.fields}; for (const name of data.clear ?? []) delete fields[name]; for (const one of data.set ?? []) fields[one.field] = field(one.value, one.from); return {...b, fields, ...(data.kind ? {kind: data.kind} : {}), ...(data.build ? {state: "build", look: LOOK} : {}), ...(data.made ? {state: "made"} : {})}; };
  /** A call in the words of the test engine: it takes no spaces. */
  // The order holds the calls themselves: figures and mail in them are written by codes, or everything would be «said by the person».
  const coded = v => typeof v === "string" ? v.replace(/[0-9@ ]/g, c => String.fromCharCode(0xe000 + c.charCodeAt(0))) : Array.isArray(v) ? v.map(coded) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coded(x)])) : v;
  const say = (name, args) => "#mcp=" + name + ":" + JSON.stringify(coded(args)).replace(/[\ue000-\ue0ff]/g, c => "\\u" + (c.charCodeAt(0) - 0xe000).toString(16).padStart(4, "0")), edit = (id, html) => say("site_call", {name: "cms_tree_update", arguments: {id, attributes: {view_file: "html-content", description_full: html}}});
  const later = text => "#later=" + Buffer.from(text).toString("base64");
  if (want("runs-5")) pictures({parallel: 3});
  if (["runs-1", "runs-2", "runs-3", "runs-4", "runs-5", "runs-6", "runs-7"].some(want)) await start();
  if (want("runs-1")) {
    install(rosa); install(mak);
    let r = await go("Телефон 84951112233, садовый переулок дом 4 " + say("site_brief", {set: [{field: "contact.phone", value: "+7 495 111-22-33", from: "said"}, {field: "contact.email", value: "a@b.ru", from: "said"}, {field: "contact.hours", value: "9:00–18:00", from: "said", quote: "садовый переулок"}, {field: "look.tone", value: "dark", from: "seen"}]}) + " " + call("mcplist") + " #mcplist", {brief: brief({kind: null, fields: {}, ready: false, missing: [{fields: ["kind"], why: "x"}]}), onBrief});
    const sent = r.briefs[0].set;
    ok(sent.length === 3 && sent.map(x => x.field).join() === "contact.phone,contact.hours,look.tone" && sent[1].note.startsWith("понято со слов") && !JSON.stringify(sent).includes("quote"), "what the person has not said is not sent; his own passage lets it in with a note; a sample needs no words");
    ok(/contact\.email: такой почты в словах человека/.test(r.finish.text) && /site_brief/.test(r.finish.text) && /site_sections_off/.test(r.finish.text), "the engine is told why, and has both tools");
    ok(r.bodies[0].includes('"brief":2'), "the executor says that it knows of the brief");
    // The wishes of the person come before the choice of the look, an idea everybody has is sent back; twice at most.
    const wed = {...brief({kind: "event", common: ["расписан"], fields: {...FIELDS, "pages.own": undefined}})};
    r = await go("Свадьба_усадьба_Липки. Хочется тепло и без пафоса. " + say("site_brief", {build: true, set: [{field: "pages.own", value: "расписание по часам", from: "chosen"}]}) + " " + say("site_brief", {build: true, set: [{field: "look.mood", value: ["warm"], from: "said"}, {field: "pages.own", value: "расписание по часам", from: "chosen"}]}) + " " + say("site_brief", {build: true, set: [{field: "look.mood", value: ["warm"], from: "said"}, {field: "pages.own", value: "липовая аллея усадьбы вместо меню", from: "chosen"}]}), {brief: wed, onBrief});
    ok(r.briefs.filter(b => b.build).length === 1 && r.briefs[0].set[0].field === "look.mood" && /человек говорил о нём: «Хочется тепло и без пафоса»/.test(r.finish.text) && /есть у каждого сайта такого вида/.test(r.finish.text), "his wish and an idea of everybody are told before the look is chosen");
    r = await go("Хочется тепло и без пафоса. " + [1, 2, 3, 4].map(() => say("site_brief", {build: true, set: [{field: "pages.own", value: "расписание по часам", from: "chosen"}]})).join(" "), {brief: wed, onBrief});
    ok(r.briefs.filter(b => b.build).length === 1, "an engine that does not listen is not sent back for ever");
    r = await go("Вот фото " + say("site_brief", {set: [{field: "contact.email", value: "a@b.ru", from: "said"}, {field: "contact.address", value: "Липовая, 9", from: "said", file: "vizitka.jpg"}, {field: "contact.phone", value: "+7 495 777-88-99", from: "said", file: "net.jpg"}]}), {brief: brief({}), onBrief, files: ["hleb.jpg", "vizitka.jpg"].map((name, i) => ({id: 5 + i, name, base64: PNG.toString("base64")}))});
    ok(r.briefs[0].set.map(x => x.field + "|" + x.note).join() === "contact.address|прочитано с картинки «vizitka.jpg»", "photos in the chat vouch for nothing: only a named picture does, with a note: " + JSON.stringify(r.briefs[0].set));
    // What only the file of the person says of him.
    const cv = [{id: 9, name: "rezume.txt", base64: Buffer.from("Марина Орлова. Дата рождения: 12.05.1990. Тел. +7 926 123-45-67. Адрес: Липовая улица, 7. 2018-2024 архитектор, бюро Линия").toString("base64")}];
    const about = {brief: brief({kind: "resume", personal: true, personalKinds: ["resume", "other"], fields: {}}), onBrief, files: cv};
    const want7 = (quote = {}) => [{field: "contact.phone", value: "+7 926 123-45-67", from: "said", ...quote}, {field: "contact.address", value: "Липовая улица, 7", from: "said"}, {field: "about.different", value: "Родилась 12 мая 1990", from: "chosen"}, {field: "content.education", value: ["x"], from: "chosen"}];
    r = await go("Сделай мне резюме " + say("site_brief", {set: want7()}), about);
    ok(r.briefs[0].set.map(x => x.field).join() === "content.education" && /есть только в файле, а сайт открыт всем/.test(r.finish.text), "a phone, a home address and a date of birth that only the file has are not taken for the person's word");
    r = await go("Телефон_из_файла_можно_показать " + say("site_brief", {set: want7({quote: "Телефон из файла можно показать"})}), {...about, brief: brief({kind: "resume", personal: true, personalKinds: ["resume"], fields: {}})});
    ok(r.briefs[0].set[0].field === "contact.phone" && r.briefs[0].set[0].note.startsWith("из файла, разрешено словами") && r.briefs[0].set.length === 2, "let out by his words in the chat, with a note on the card; the address still is not");
    r = await go("Сайт бюро " + say("site_brief", {kind: "company", set: want7().slice(0, 2)}), {...about, brief: brief({kind: null, personalKinds: ["resume"], fields: {}})});
    ok(r.briefs[0].set.length === 2, "a company's file is its own word: its phone and address are taken");
    r = await go("Собери #promptdump=p.txt " + edit(1, GOOD) + " " + say("site_brief", {build: true}), {brief: brief({fields: {...FIELDS, "pages.own": undefined}}), onBrief});
    ok(!r.acts.length && /ещё не готов к сборке/.test(r.finish.text) && /pages\.own/.test(r.finish.text), "whole pages wait for the build; without an own idea there is no build");
    ok(/## Бриф сайта/.test(prompt(r)) && /Садовый переулок/.test(prompt(r)), "the brief of the project is told at the start");
    r = await go("Поправь " + say("site_call", {name: "cms_tree_update", arguments: {id: 2, attributes: {description_full: "<div class=\"pg\"><h1>О пекарне и людях</h1></div>"}}}), {brief: brief({}), onBrief});
    ok(r.acts.length === 1 && r.finish.text.includes("Проверка сайта: ошибок не найдено") && !/бриф/i.test(r.finish.text.split("Проверка сайта")[1]), "a small edit needs no build and is not compared with a brief nobody has built by");
    r = await go("Собери " + say("site_brief", {build: true}), {auto: false, brief: brief({}), onBrief});
    ok(!r.briefs[0].build && /Жди кнопку/.test(r.finish.text), "in the mode «Спрашивать разрешение» the build waits for the button of the card");
  }
  if (want("runs-2")) {
    install(rosa); install(mak);
    // A site made with every trouble the program must see, on a page nobody has touched too.
    const BAD = '<div class="pg"><h1 style="font-family:Georgia">Пекарня «Зерно»</h1><p>+7 495 111-22-33</p><p>Садовый переулок, 4. 7:00–21:00</p></div>';
    const [bad, one] = await Promise.all([
      go("Собери " + say("site_brief", {build: true}) + " " + edit(1, BAD) + " " + say("site_sections_off", {ids: [5, 6]}) + " " + later("#fwrite=again.txt:1"), {site: "rosa", brief: brief({}), onBrief}),
      go("Собери " + say("site_brief", {build: true}) + " " + edit(1, GOOD) + " " + edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6, 5]}), {site: "mak", brief: brief({}), onBrief}),
    ]);
    const line = bad.finish.text.split("Проверка сайта: ")[1];
    ok(bad.events.filter(e => /Исправляю ошибки, которые нашла проверка/.test(e)).length === 1, "one correction, not two, though nothing has become better");
    ok(/осталось \d+ ошиб/.test(line) && !/не найдено/.test(line), "then an honest line: " + line.slice(0, 200));
    ok(/заводские часы работы 09:00 - 18:00 не из брифа.*«Контакты»/.test(line) && !bad.acts.some(a => a.args.id === 4), "the factory «Контакты» nobody has touched are looked at too");
    ok(bad.finish.pending?.tool === "site_sections_off" && bad.finish.pending.args.names.join() === "Каталог,Новости", "the button of the old sections has not taken the correction away");
    ok(one.finish.text.includes("Проверка сайта: ошибок не найдено") && one.briefs.some(b => b.made), "a site as its brief says has no errors, the service is told that it is made: " + one.finish.text.split("Проверка сайта: ")[1].slice(0, 200));
    ok(one.finish.text.endsWith("Снимите раздел «Каталог»: на нём чужие сведения.") && !/Новости/.test(one.finish.text.split("Проверка сайта: ")[1]) && !one.events.some(e => /Исправляю ошибки/.test(e)), "sections that are leaving cost no correction and no errors, somebody else's phone there is told in one line");
    ok(one.finish.pending.args.ids.join() === "5,6" && one.acts.every(a => a.args.id !== 5) && mak.pages.get(5).published !== false, "nothing is taken off without the button");
    const off = await press(one);
    ok(off.acts.map(a => a.args.id + ":" + a.args.publish + ":" + a.state).join() === "5:false:done,6:false:done" && off.acts.every(a => a.beforeKey) && new Set(off.acts.map(a => a.ref)).size === 2, "one button, each section with its own way back");
    ok(off.acts.every(a => a.args.attributes?.redirect_tree_id === 1 && a.args.attributes.redirect_code === 301) && [5, 6].every(id => mak.pages.get(id).active === "N" && mak.pages.get(id).redirect_tree_id === 1), "off means led away: a permanent redirect to the main page goes with it");
    ok(/Сняты с сайта: «Каталог», «Новости»\. Старые адреса ведут на главную\./.test(off.finish.text) && !off.finish.usage && !/Тестовый ответ/.test(off.finish.text), "done by the program, the model was not started: " + off.finish.text);
    const twice = await press(one);
    ok(!twice.acts.length && /Сняты с сайта/.test(twice.finish.text), "what is off already is passed over");
    const back = await revert(one);
    ok([5, 6].every(id => mak.pages.get(id).active === "Y" && !mak.pages.get(id).redirect_tree_id), "«Вернуть как было»: they are on the site and lead nowhere again: " + back.finish.text);
    // Taken off the menu alone, as it was before: the button finishes the work. The site that does not lead away is told of.
    Object.assign(mak.pages.get(5), {active: "N"});
    const old = await press(one);
    ok(old.acts.length === 2 && mak.pages.get(5).redirect_tree_id === 1, "a section that is only out of the menu is led away as well");
    for (const id of [5, 6]) Object.assign(mak.pages.get(id), {active: "Y", redirect_tree_id: null});
    mak.leaky = true;
    const open = await press(one);
    mak.leaky = false;
    ok(/По прямому адресу ещё открываются: «Каталог», «Новости»/.test(open.finish.text) && /В карте сайта пока остались: «Каталог», «Новости»/.test(open.finish.text) && !/ведут на главную/.test(open.finish.text), "the address itself is asked, not the answer of the API: " + open.finish.text);
    Object.assign(mak.pages.get(5), {active: "Y", redirect_tree_id: null}); mak.pages.delete(6);
    const half = await press(one);
    ok(half.acts.length === 1 && /Сняты с сайта: «Каталог»/.test(half.finish.text) && /Не сняты: «Новости»/.test(half.finish.text), "a break in the middle is told: " + half.finish.text);
  }
  if (want("runs-3")) {
    install(rosa); install(mak);
    const fine = edit(1, GOOD) + " " + edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>'), theme = say("site_call", {name: "cms_theme_update", arguments: {id: rosa.theme.id, config: {css_code: ".x{color:red}"}}});
    const drop = {...FIELDS, "pages.drop": field(["Каталог", "новости"], "chosen")};
    // Named in the brief, the button is not proposed; the look of the whole site is changed, so «Каталог» is a changed page as well.
    const [named, kept] = await Promise.all([
      go("Собери " + say("site_brief", {build: true}) + " " + fine + " " + theme + " " + call("site_check", {}), {site: "rosa", brief: brief({fields: drop}), onBrief}),
      go("Собери " + say("site_brief", {build: true}) + " " + fine + " " + say("site_sections_off", {ids: [5, 6]}), {site: "mak", brief: brief({fields: drop}), onBrief}),
    ]);
    const line = named.finish.text.split("Проверка сайта: ").at(-1);
    ok(line === "ошибок не найдено (3 страницы, телефон и компьютер). Снимите раздел «Каталог»: на нём чужие сведения.", "named in pages.drop is enough, a change of the whole look does not bring them back: " + line);
    ok(named.events.every(e => !/Исправляю ошибки/.test(e)) && /mcp:site_check=\{"result":"ошибок нет"/.test(named.finish.text), "the engine is not sent to correct them, its own check has no errors either");
    ok(!named.briefs.some(b => b.clear) && kept.briefs.some(b => b.clear?.join() === "pages.drop" && b.made), "the button proposed, the brief lets the sections go");
    // The person has said no: they are pages like all the others.
    const chat = kept.chat, again = await go("Собери ещё раз " + say("site_brief", {build: true}) + " " + edit(1, GOOD), {site: "mak", chat, brief: kept.brief, onBrief});
    const back = again.finish.text.split("Проверка сайта: ").at(-1);
    ok(/осталась 1 ошибка|осталось \d+ ошиб/.test(back) && /телефон \+7 495 999-88-77 не тот/.test(back) && !/Снимите/.test(back), "the person has said no — they are checked again: " + back.slice(0, 220));
    ok(again.events.some(e => /Исправляю ошибки/.test(e)), "and are worth the correction");
    // What lies in a section goes with it.
    rosa.pages.set(7, {id: 7, pid: 5, name: "Торты", path: "/catalog/torty", active: "Y", published: true, is_index: 1, description_full: "<h1>Торты</h1>"});
    const deep = await go("Сними каталог " + say("site_sections_off", {ids: [5]}), {site: "rosa", brief: brief({}), onBrief});
    ok(deep.finish.pending.args.names.join() === "Каталог,Торты", "what lies in a section goes with it, and is named on the button");
  }
  if (want("runs-6")) {
    install(rosa); install(mak);
    // The studio pays: nothing but the site or its brief comes out of such a run, and the build waits for the button.
    const asked = "Собери " + say("site_brief", {build: true}), more = " #fwrite=esse.txt:1 " + call("attach_to_answer", {path: "esse.txt"}) + " " + call("project_transfer_propose", {files: ["esse.txt"]}) + " " + call("image_generate", {prompt: "Открытка"}), page = edit(1, GOOD);
    const [auto, plain] = await Promise.all([go(asked + " " + page + " #promptdump=p.txt", {site: "rosa", brief: brief({button: true}), onBrief}), go(asked + " " + page, {site: "mak", brief: brief({}), onBrief})]);
    ok(!auto.briefs[0].build && /Жди кнопку/.test(auto.finish.text) && !auto.acts.length && plain.acts.length === 1, "by the button only: «Подтверждать за меня» does not build by itself where the card must tell the price; elsewhere it does");
    const [talk, rich, build] = await Promise.all([
      go("Сделай " + say("site_brief", {set: [{field: "about.what", value: "пекарня", from: "chosen"}]}) + " " + say("site_call", {name: "cms_tree_update", arguments: {id: 2, attributes: {description_full: "<p>x</p>"}}}) + more + " #promptdump=p.txt", {site: "rosa", brief: brief({state: "made"}), onBrief, free: {mode: "talk", only: true}}),
      go("Сделай " + say("site_call", {name: "cms_tree_update", arguments: {id: 2, attributes: {description_full: "<div class=\"pg\"><h1>О пекарне и людях</h1></div>"}}}) + more, {site: "mak", brief: brief({state: "made"}), onBrief, free: {mode: "talk", only: false}}),
      go(asked + " " + page + more + " #promptdump=p.txt", {site: "rosa", brief: brief({build: "auto", button: true}), onBrief, free: {mode: "build", only: true}}),
    ]);
    ok(talk.briefs.length === 1 && !talk.acts.length && /Сейчас идёт только разговор о будущем сайте/.test(talk.finish.text) && !talk.finish.attachments?.length && !talk.finish.transferProposal && /Идёт разговор о первом сайте/.test(prompt(talk)), "a talk of one who cannot pay: the brief and nothing else");
    ok(rich.acts.length === 1 && rich.finish.attachments?.length === 1, "one who can is not held: it is his own work");
    ok(build.acts.length === 1 && !build.finish.attachments?.length && !build.finish.transferProposal && /Эту сборку оплачивает студия/.test(prompt(build)), "a build: the site is made, no file and no proposal goes out with it");
  }
  if (want("runs-7")) {
    install(rosa); install(mak);
    const FACT = [{id: "fa1", fact: "Окошко кассира, через него выдаём хлеб", scene: "main"}, {id: "fb2", fact: "Печём ночью в старой печи", scene: "side"}, {id: "fc3", fact: "По вторникам ржаной на закваске", scene: "side"}];
    const onScenes = (b, data) => { const next = onBrief(b, data); return {...next, scenes: next.fields["content.facts"] ? FACT : []}; }, words = "Окошко кассира сохранили, выдаём через него хлеб. Печём по ночам в старой печи. По вторникам бывает ржаной на закваске. ";
    const facts = {field: "content.facts", value: FACT.map(f => ({title: f.fact})), from: "said"}, start7 = more => brief({scenes: [], fieldsAll: [...brief({}).fieldsAll, "content.facts"], ...more});
    const sect = (id, h = 400) => '<section data-scene="' + id + '" style="min-height:' + h + 'px"><h2>' + FACT.find(f => f.id === id).fact.split(",")[0] + "</h2><p>" + FACT.find(f => f.id === id).fact + "</p></section>", page7 = more => GOOD.replace(/<\/div>$/, more + "</div>");
    const fine = edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6]});
    const [good, poor, brief7] = await Promise.all([
      go(words + "Собери " + say("site_brief", {build: true}) + " " + say("site_brief", {build: true, set: [facts]}) + " " + edit(1, page7(sect("fa1") + sect("fb2"))) + " " + edit(2, '<div class="pg"><h1>О пекарне и людях</h1>' + sect("fc3") + "</div>") + " " + fine, {site: "rosa", brief: start7({}), onBrief: onScenes}),
      go(words + "Собери " + say("site_brief", {build: true, set: [facts]}) + " " + edit(1, page7(sect("fa1", 60).replace("<h2>", "<b>").replace("</h2>", "</b>") + sect("fb2"))) + " " + fine, {site: "mak", brief: start7({}), onBrief: onScenes}),
      go(words + "Собери " + say("site_brief", {build: true}), {site: "mak", brief: brief({}), onBrief}),
    ]);
    ok(good.briefs.filter(b => b.build).length === 1 && /Человек это рассказал, а в брифе этого нет: «Окошко кассира сохранили/.test(good.finish.text), "his words that are not in the brief are told before the look is chosen, once");
    ok(/ошибок не найдено/.test(good.finish.text.split("Проверка сайта: ").at(-1)), "every fact has its scene, on whatever page: " + good.finish.text.split("Проверка сайта: ").at(-1).slice(0, 260));
    const line = poor.finish.text.split("Проверка сайта: ").at(-1);
    ok(/на сайте нет того, что рассказал человек: «По вторникам/.test(line) && !/Окошко/.test(line) && poor.events.filter(e => /Исправляю ошибки/.test(e)).length === 1, "a lost one: one correction, then an honest line; one in passing is no error: " + line.slice(0, 330));
    ok(brief7.briefs.some(b => b.build), "a service that knows no scenes: nothing is asked");
    // The first site of a project: a second round, never a third.
    const rounds = r => r.events.filter(e => /Исправляю ошибки/.test(e)).length, two = await go(words + "Собери " + say("site_brief", {build: true, set: [facts]}) + " " + edit(1, GOOD) + " " + fine, {site: "mak", brief: start7({first: true, build: "auto"}), onBrief: onScenes});
    ok(rounds(two) === 2 && rounds(poor) === 1 && /осталась 1 ошибка|осталось \d+ ошиб/.test(two.finish.text), "two rounds for the first site, one for the others: " + rounds(two) + ", " + rounds(poor));
    const shut7 = await go(words + "Собери " + say("site_brief", {build: true, set: [facts]}) + " " + edit(1, page7('<details><summary>Как пекут?</summary>' + sect("fb2") + "</details>" + sect("fa1") + sect("fc3"))) + " " + fine, {site: "mak", brief: start7({}), onBrief: onScenes}), last7 = shut7.finish.text.split("Проверка сайта: ").at(-1);
    ok(/главное видно только после нажатия: «Печём ночью в старой печи»/.test(last7) && !/Окошко|вторникам/.test(last7), "a scene behind a question is told by the check of the site: " + last7.slice(0, 260));
    // A build has a session of its own: the talk does not get into it, nor it into the talk.
    install(rosa);
    const talk = await go("Расскажу про пекарню, секрет-разговора", {site: "rosa", brief: brief({}), onBrief}), made7 = await go("Собери " + say("site_brief", {build: true}) + " " + edit(1, GOOD) + " " + edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6]}) + " #promptdump=p.txt", {site: "rosa", chat: talk.chat, brief: brief({build: "auto"}), onBrief}), seen7 = prompt(made7);
    const after = await go("Поправь телефон #promptdump=p.txt", {site: "rosa", chat: talk.chat, brief: brief({state: "made", look: LOOK}), onBrief}), next7 = await go("Собери ещё раз " + say("site_brief", {build: true}) + " #promptdump=p.txt", {site: "rosa", chat: talk.chat, brief: brief({build: "auto"}), onBrief});
    ok(/сессия новая/.test(talk.finish.text) && /сессия новая/.test(made7.finish.text) && !seen7.includes("секрет-разговора") && /Садовый переулок/.test(seen7), "a build begins a session of its own, by the brief and without the talk");
    ok(/сессия продолжена/.test(after.finish.text) && /сессия новая/.test(next7.finish.text), "the chat goes on with its own session, another build begins anew");
    // Every step asked for, then «и дальше не спрашивать»: the build goes on in the confirmed run and is told as made.
    install(rosa);
    const step = await go("Собери " + say("site_brief", {build: true}) + " " + edit(1, GOOD), {site: "rosa", auto: false, brief: brief({build: "each"}), onBrief});
    ok(step.finish.pending?.tool === "cms_tree_update" && !/Проверка сайта/.test(step.finish.text) && !step.briefs.some(b => b.made), "a step waits for its button, the site is not judged by halves");
    const second = await press(step, {message: "Дальше " + edit(2, '<div class="pg"><h1>О пекарне и людях</h1></div>'), brief: brief({state: "build", look: LOOK}), onBrief});
    ok(/сессия продолжена/.test(second.finish.text), "a confirmed step goes on in the session of its build");
    ok(second.acts.some(a => a.state === "done") && second.finish.pending?.tool === "cms_tree_update" && !/Проверка сайта/.test(second.finish.text) && !second.briefs?.some(b => b.made), "a step is done and the next one waits: neither judged nor told as made");
    const rest = await press(second, {auto: true, message: "Дальше " + edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6]}) + " #promptdump=p.txt", brief: brief({state: "build", look: LOOK}), onBrief});
    ok(rest.acts.filter(a => a.state === "done").length === 2 && rest.briefs.some(b => b.made) && /Проверка сайта: ошибок не найдено/.test(rest.finish.text) && /Сборка сайта уже идёт/.test(prompt(rest)), "the rest is done without questions, the whole site is checked at the end: " + rest.finish.text.slice(-260));
  }
  if (want("runs-4")) {
    install(rosa); install(mak);
    // No photos: the subject is asked for before the look, what may not be written is not, a poor drawing costs the one correction.
    const DRAWN = {...LOOK, hero: {code: "letters", shape: "none", say: "только буквы"}, drawing: {code: "line", floor: 8, say: "одна линия"}};
    const drawBrief = (b, data) => { const next = onBrief(b, data); return {...next, ...(data.build ? {look: DRAWN, pictures: "drawn"} : {})}; };
    const bike = {...FIELDS, "about.what": field("чиню велосипеды в мастерской")}, fields = [...brief({}).fieldsAll, "look.drawing", "pages.drawing", "pages.own", "photos"];
    // No generator on this machine: the program tells it to the service itself.
    const start4 = more => brief({pictures: "made", pictureLimit: 8, fields: bike, fieldsAll: fields, ...more}), subject = value => ({field: "pages.drawing", value, from: "chosen"});
    const page4 = (drawing, more = "") => '<div class="pg"><h1>Печём ночью, открываемся в семь</h1><div class="own">7:00–21:00</div><p>Садовый переулок, 4</p><a href="tel:+74951112233">+7 495 111-22-33</a>' + drawing + more + "</div>";
    const ride = svg.line.replace("<svg", '<svg style="display:block;width:100%;max-width:700px;height:auto"'), fine = edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6]});
    const build = [say("site_brief", {build: true}), say("site_brief", {build: true, set: [subject("замок на холме")]}).replace(/[а-я]/g, x => "\\u0" + x.charCodeAt(0).toString(16)), say("site_brief", {build: true, set: [subject("велосипед без цепи")]})].join(" ");
    const [good, poor] = await Promise.all([
      go("Собери " + build + " " + edit(1, page4(ride.replace("</svg>", "<script>1</script></svg>"))) + " " + edit(1, page4(ride)) + " " + fine, {site: "rosa", brief: start4({}), onBrief: drawBrief}),
      go("Собери " + say("site_brief", {build: true, set: [subject("велосипед")]}) + " " + edit(1, page4("")) + " " + fine, {site: "mak", brief: start4({}), onBrief: drawBrief}),
    ]);
    ok(good.briefs.filter(b => b.build).length === 1 && good.briefs.find(b => b.build).plain === true && good.briefs.find(b => b.build).pictures === 1 && /pages\.drawing — один предмет из слов человека/.test(good.finish.text) && /нет ничего из слов человека\. Нарисуй вещь/.test(good.finish.text), "nothing to draw, then something nobody has spoken of — sent back; a thing of his own is taken");
    ok(good.acts.filter(a => a.args.id === 1).length === 1 && /На сайт не записано: в рисунке.*<script>/.test(good.finish.text) && !JSON.stringify([...rosa.pages.values()]).includes("<script>"), "a drawing with a script is not written, the clean one is");
    ok(/Проверка сайта: ошибок не найдено/.test(good.finish.text) && !good.events.some(e => /Исправляю ошибки/.test(e)), "a good drawing costs no correction: " + good.finish.text.split("Проверка сайта: ").at(-1).slice(0, 200));
    const quiet = await go("Собери " + say("site_brief", {build: true, set: [subject("велосипед")]}) + " " + edit(1, page4(ride)) + " " + fine, {site: "rosa", brief: start4({}), onBrief: drawBrief});
    ok(/На главной — рисунок, а не фотография/.test(quiet.finish.text) && !/а не фотография/.test(poor.finish.text), "that it is a drawing is told, when there is one");
    ok(/на первом экране нет рисунка/.test(poor.finish.text.split("Проверка сайта: ").at(-1)) && poor.events.filter(e => /Исправляю ошибки/.test(e)).length === 1, "without it: one correction, not two, and an honest line");
    // By the photos, by the word of the person, by an older service.
    const [own, none, older] = await Promise.all([
      go("Собери пекарню " + say("site_brief", {build: true, set: [{field: "photos", value: "own", from: "said"}]}), {site: "mak", brief: start4({}), onBrief}),
      go("Собери пекарню без картинок " + say("site_brief", {build: true, set: [{field: "photos", value: "none", from: "said"}]}), {site: "rosa", brief: start4({}), onBrief}),
      go("Собери пекарню " + say("site_brief", {build: true}), {site: "mak", brief: brief({}), onBrief}),
    ]);
    ok([own, none, older].every(r => r.briefs?.some(b => b.build)), "his own photos, «без картинок», a service without drawings: nobody asks what to draw");
    // A page with a drawing is guarded in any later chat, a page without one is edited as before.
    const later4 = await go("Поправь " + edit(1, page4(ride.replace("</svg>", '<use href="https://chuzhoi.ru/a.svg#b"/></svg>'))) + " " + edit(1, page4('<svg viewBox="0 0 9 9"><a href="/x"><path d="M0 0H9"/></a></svg>')), {site: "mak", brief: brief({state: "made", look: LOOK}), onBrief});
    ok(later4.acts.length === 1 && /На сайт не записано/.test(later4.finish.text), "a later edit of the drawing is looked at too, other pages are written as before");
  }
  if (want("runs-5")) {
    install(rosa); install(mak);
    // The generator is a test double: a real picture with a subject on the right, three at a time.
    const PLAIN = {...LOOK, hero: {code: "letters", shape: "none", say: "только буквы"}, drawing: {code: "line", floor: 8, say: "одна линия"}}, MADE = {...LOOK, manner: MANNER};
    const onPictures = (b, data) => { const next = onBrief(b, data); return {...next, ...(data.plain === true ? {pictures: "drawn", look: PLAIN} : data.build ? {pictures: "made", look: MADE} : {})}; };
    const want5 = {...FIELDS, "about.what": field("пекарня, печём ржаной хлеб в старой печи")}, start5 = more => brief({pictures: "made", pictureLimit: 4, fields: want5, fieldsAll: [...brief({}).fieldsAll, "pages.drawing", "pages.own", "photos", "look.drawing"], ...more});
    const item = (place, subject, more) => ({place, subject, aspect: "3:2", alt: "Печь и " + place, ...more}), order5 = items => say("site_pictures", {items});
    const page5 = (img, more = "") => '<div class="pg"><h1>Печём ночью, открываемся в семь</h1>' + img + '<div class="own">7:00–21:00</div><p>Садовый переулок, 4</p><a href="tel:+74951112233">+7 495 111-22-33</a>' + more + "</div>";
    const hero = '<img src="picture:hero" alt="Огонь в старой печи" style="width:100%;height:400px;object-fit:cover;object-position:75% 50%">', below = '<div style="height:1200px"></div><img src="picture:muka" style="width:300px;height:auto;display:block">';
    const fine = edit(4, '<div class="pg"><h1>Как нас найти</h1><p>Садовый переулок, 4</p></div>') + " " + say("site_sections_off", {ids: [5, 6]}), build = say("site_brief", {build: true});
    const began = Date.now();
    const good = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в старой печи FAKE:scene=3", {empty: "left", scale: "scene"}), item("muka", "ржаная мука на столе FAKE:scene=3", {scale: "detail"}), item("kolos", "ржаной колос FAKE:scene=3"), item("team", "наша команда у печи")] ) + " " + order5([item("hero", "огонь в печи ещё раз"), item("dva", "хлеб на окне FAKE:scene"), item("tri", "печь зимой FAKE:scene")]) + " " + edit(1, page5(hero, "<p>Ржаной 250 г</p>" + below)) + " " + fine, {site: "rosa", brief: start5({}), onBrief: onPictures});
    const seconds = (Date.now() - began) / 1000, home = rosa.pages.get(1).description_full;
    ok(/Создаются: hero, muka, kolos/.test(good.finish.text) && /team: людей не создаём/.test(good.finish.text) && /hero: уже заказана/.test(good.finish.text) && /tri: больше 4 картинок/.test(good.finish.text), "ordered all at once, the answer does not wait; people, a second one for the place and what is above the guard are refused");
    ok(home.includes("<p>Ржаной 250&nbsp;г</p>") && home.includes("Садовый переулок, 4"), "a number and its unit do not part on the site, though the engine wrote a plain space");
    const lines = journal.filter(l => l.includes('"image.')).map(l => JSON.parse(l)), at = e => lines.filter(l => l.event === e).map(l => Date.parse(l.time));
    ok(at("image.started").slice(0, 3).every(t => t < Math.min(...at("image.generated"))), "three at a time: all of them began before the first was over");
    ok(!home.includes("picture:") && /src="\/uploads\/all\/\d+\/site-hero-[0-9a-f]{6}\.webp"/.test(home) && /alt="Печь и muka"/.test(home) && /loading="lazy"/.test(home), "the page has the addresses, the words and the loading: " + home.slice(0, 420));
    const files = [...rosa.files].filter(([path]) => /site-(hero|muka)/.test(path));
    ok(files.length === 2 && files.every(([, body]) => imageInfo(body)?.format === "webp" && body.length < 245 * 1024) && !rosa.uploads.some(u => /kolos|dva/.test(u.original_name)), "only those that stand on a page are sent, as WebP within the weight: " + files.map(([, b]) => b.length));
    ok(good.finish.usage.images === 4 && good.acts.filter(a => a.tool === "cms_storage_file_upload").length === 2, "every one made is counted: " + good.finish.usage.images);
    ok(/Проверка сайта: ошибок не найдено/.test(good.finish.text), "the check has nothing against them: " + good.finish.text.split("Проверка сайта: ").at(-1).slice(0, 300));
    ok(/Картинки на сайте созданы: «Печь и hero», «Печь и muka»\. Это не фото вашего дела, любую можно заменить своей\./.test(good.finish.text), "told by the program what is made and that it may be replaced");
    ok(!/No people|Gouache/.test(good.finish.text), "the engine is not given the line of the request");
    // The plan is of the scenes: told once, then it is made as it is ordered.
    const three = [["fa1", "Печь разожгли в 1912 году"], ["fb2", "Ржаной хлеб по вторникам"], ["fc3", "Мука со своей мельницы"]].map(([id, fact], i) => ({id, fact, scene: i ? "side" : "main"})), onPlan = (b, data) => ({...onPictures(b, data), scenes: three});
    install(mak);
    const plan = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в старой печи FAKE:scene", {scene: "fa1", scale: "scene"})]) + " " + order5([item("hero", "огонь в старой печи FAKE:scene", {scene: "fa1", scale: "scene"}), item("muka", "ржаная мука FAKE:scene", {scene: "fc3", scale: "detail"})]), {site: "mak", brief: start5({scenes: three}), onBrief: onPlan});
    ok(/Ничего ещё не создано, посмотри план\. Сцен 3, а картинок 1\. Без картинки: fb2 «Ржаной хлеб по вторникам»; fc3/.test(plan.finish.text) && /Создаются: hero, muka/.test(plan.finish.text), "too few for the scenes: told once with their names, then two are enough if the engine says so: " + plan.finish.text.split("посмотри план")[1]?.slice(0, 200));
    ok(/Extreme close view/.test(requestFor({subject: "мука", scale: "detail"}, {look: {manner: MANNER}})) && /Wide view/.test(requestFor({subject: "печь", scale: "scene"}, {look: {manner: MANNER}})), "the scale goes into the request");
    // The heading over the motley side: the one correction.
    const poor = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в печи FAKE:scene")]) + " " + edit(1, page5('<div style="position:relative;height:700px"><img src="picture:hero" alt="Огонь" style="position:absolute;width:100%;height:100%;object-fit:cover;left:0;top:0"><p style="position:absolute;left:66%;top:300px;font-size:30px">Хлеб из старой печи каждый день</p></div>')) + " " + fine, {site: "mak", brief: start5({}), onBrief: onPictures});
    ok(poor.events.filter(e => /Исправляю ошибки/.test(e)).length === 1 && /лежит на пёстром месте/.test(poor.finish.text.split("Проверка сайта: ").at(-1)), "text on the motley side: one correction, then an honest line: " + poor.finish.text.split("Проверка сайта: ").at(-1).slice(0, 300));
    const hole = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в печи FAKE:scene"), item("muka", "ржаная мука FAKE:crash")]) + " " + edit(2, page5('<img src="picture:muka" alt="Мука">')) + " " + edit(1, page5(hero)) + " " + fine, {site: "rosa", brief: start5({}), onBrief: onPictures});
    ok(/Не вышли картинки: muka\. Убери их места/.test(hole.finish.text) && rosa.pages.get(2).description_full.includes("О пекарне и людях") && journal.filter(l => l.includes('"image.started"') && l.includes('"run":' + hole.id + ",")).length === 3 && !hole.briefs.some(b => b.plain === true), "one below has failed, asked twice: its place is taken out, no page is written with a hole, the rest stays");
    // The first screen has no picture: the site is made all the same, drawn by code.
    install(mak);
    const lost = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в печи FAKE:limit"), item("muka", "ржаная мука FAKE:scene")]) + " " + edit(1, page5(hero)) + " " + edit(1, page5(svg.line.replace("<svg", '<svg style="display:block;width:100%;max-width:700px;height:auto"'))) + " " + fine, {site: "mak", brief: start5({}), onBrief: onPictures});
    ok(lost.briefs.some(b => b.plain === true) && /Созданных картинок не будет: .*лимит/.test(lost.finish.text) && /Рисунок кодом: один <svg class="drawing">/.test(lost.finish.text) && mak.pages.get(1).description_full.includes("<svg"), "the limit is spent: the look for a drawing by code, the build goes on");
    ok(!/Картинки на сайте созданы/.test(lost.finish.text) && !/исчерпан[^]*исчерпан[^]*исчерпан[^]*исчерпан/.test(lost.events.join("\n")), "nothing is said of pictures that are not there");
    // «Спрашивать разрешение»: files, each sent by a button of its own.
    const each = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в печи FAKE:scene")]) + " " + say("site_publish", {path: "images/hero.webp"}), {site: "mak", auto: false, brief: start5({build: "each"}), onBrief: onPictures});
    ok(/Готовы файлы: images\/hero\.webp 1536×1024/.test(each.finish.text) && each.finish.pending?.tool === "site_publish", "asked about every step: the file is ready and waits for its button");
    // Not signed in on the machine.
    rmSync(imageLogin, {recursive: true, force: true});
    const away = await go("Собери пекарню " + build + " " + order5([item("hero", "огонь в печи")]) + " " + edit(1, page5(hero)), {site: "mak", brief: start5({}), onBrief: onPictures});
    ok(away.briefs.some(b => b.plain === true) && /Созданных картинок не будет: создание картинок временно недоступно/.test(away.finish.text) && !/вход|Codex|ChatGPT/.test(away.finish.text.split("Созданных")[1]), "no sign-in on the machine: the same way out, without the kitchen of it");
  }
  console.log("OK: " + checks + " checks");
  await over();
} catch (error) { await over(error); }
