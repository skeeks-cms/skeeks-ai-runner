/**
 * The brief of a site on the side of the executor (brief.mjs, brief-turn.mjs, judgeBrief): what counts as said by the person, by sense and not by letters;
 * every first screen is told from the others; a site beside its brief — fonts, motion, the heading, contacts of all pages, factory blocks; then
 * whole runs: nothing before the brief is ready, one correction and an honest line, the old sections by one button without the model.
 *
 *   node tests/brief-scenarios.mjs --playwright=<module> [--channel=chrome] [--mode=none|linux] [--part=said|page|runs-1|runs-2|runs-3]
 *
 * The parts do not depend on each other and may go at the same time. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {createRequire} from "node:module";
import {checks, ok, sites, rosa, mak, start, order, deliver, ended, go, press, prompt, call, write, over, flag, revert} from "./approval-bench.mjs";
import {commonIdea, expected, heardAs, privateOf, wishes, withoutFiles} from "../src/executor/brief.mjs";
import {judge, judgeBrief, judgeBriefSite} from "../src/executor/site-rules.mjs";
import * as probe from "../src/executor/page-probe.mjs";

const part = flag("part"), want = name => !part || part === name;
const LOOK = {hero: {code: "band", shape: "below", say: "заголовок во всю ширину, под ним полоса фото"}, fonts: {heading: "Prata", text: "Manrope", css: "//fonts.googleapis.com/css2?family=Prata&family=Manrope:wght@400;700&display=swap"},
  palette: {say: "ягода", dark: false}, order: "поля", footer: "строка", motion: "шторка"};
const field = (value, from = "said") => ({value, from});
const FIELDS = {"about.what": field("пекарня"), "about.name": field("Зерно"), "contact.phone": field("+7 495 111-22-33"), "contact.address": field("Садовый переулок, 4"), "contact.hours": field("7:00–21:00"), "pages.own": field("окно пекарни, в котором к утру разгорается печь", "chosen"), "pages.heading": field("Печём ночью", "chosen")};
const brief = more => ({kind: "venue", words: "", fields: FIELDS, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: [], state: "talk", action: "прийти", blocks: "", tone: "", personal: false, look: null, build: null, kinds: ["venue", "resume", "other"], fieldsAll: [...Object.keys(FIELDS), "contact.email", "content.goods", "look.tone"], ...more});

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

  // ---------- whole runs ----------
  const HEAD = '<header><nav><a href="/">Зерно</a><a href="/about">О нас</a><a href="/contacts">Контакты</a></nav></header>';
  const CSS = "body{margin:0;font:18px/1.5 Manrope,sans-serif;color:#222}header{background:#234;padding:12px}header a{color:#fff;display:inline-block;padding:14px}h1,h2{font-family:Prata,serif}.pg{padding:16px}.pg a{display:inline-block;padding:12px 0}@media(prefers-reduced-motion:no-preference){h1{animation:a 1s}}@keyframes a{from{opacity:0}}";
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
  if (want("runs-1") || want("runs-2") || want("runs-3")) await start();
  if (want("runs-1")) {
    install(rosa); install(mak);
    let r = await go("Телефон 84951112233, садовый переулок дом 4 " + say("site_brief", {set: [{field: "contact.phone", value: "+7 495 111-22-33", from: "said"}, {field: "contact.email", value: "a@b.ru", from: "said"}, {field: "contact.hours", value: "9:00–18:00", from: "said", quote: "садовый переулок"}, {field: "look.tone", value: "dark", from: "seen"}]}) + " " + call("mcplist") + " #mcplist", {brief: brief({kind: null, fields: {}, ready: false, missing: [{fields: ["kind"], why: "x"}]}), onBrief});
    const sent = r.briefs[0].set;
    ok(sent.length === 3 && sent.map(x => x.field).join() === "contact.phone,contact.hours,look.tone" && sent[1].note.startsWith("понято со слов") && !JSON.stringify(sent).includes("quote"), "what the person has not said is not sent; his own passage lets it in with a note; a sample needs no words");
    ok(/contact\.email: такой почты в словах человека/.test(r.finish.text) && /site_brief/.test(r.finish.text) && /site_sections_off/.test(r.finish.text), "the engine is told why, and has both tools");
    ok(r.bodies[0].includes('"brief":1'), "the executor says that it knows of the brief");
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
  console.log("OK: " + checks + " checks");
  await over();
} catch (error) { await over(error); }
