/**
 * What the site says of the person and he has not (README, «Чего человек не говорил»): three real pages beside the very words they were made from (fixtures/claims.json, trials 20, 21, 22 of
 * 26.12.2026, all the data are made up), a sentence taken out of a page, then whole runs: once to the engine, a promise is an error, the line for the person, the button after the button.
 *
 *   node tests/claims-scenarios.mjs --playwright=<module> [--channel=chrome] [--mode=none|linux] [--part=rules|runs]
 *
 * Writes "OK: N checks" last; exit 1 on a failure.
 */
import {readFileSync} from "node:fs";
import {checks, ok, rosa, mak, start, go, press, over, flag, MODE} from "./approval-bench.mjs";
import {claimIn, claimsOf, groundOf, grounded, placeGuess} from "../src/executor/claims.mjs";
import {strike} from "../src/executor/strike.mjs";

const part = flag("part"), want = name => !part || part === name;
const real = JSON.parse(readFileSync(new URL("fixtures/claims.json", import.meta.url), "utf8"));
let failed = null;
try {
  if (want("rules")) {
    const got = Object.fromEntries(Object.entries(real).map(([n, {said, pages}]) => [n, claimsOf(pages, [said])])), find = (n, words) => got[n].findIndex(c => c.text.includes(words));
    ok(find(20, "металлическим лотком") >= 0 && find(20, "пахнет свежим помолом") >= 0 && find(21, "соблюдением профиля") >= 0 && find(22, "выходят на воду вместе с гостями") >= 0 && find(22, "попросить конкретную лодку") >= 0, "the five inventions seen by eye are all found");
    ok(got[22][find(22, "попросить конкретную")].kind === "promise" && find(22, "попросить конкретную") === 0 && find(20, "пахнет") > find(20, "металлическим") && got[20][find(20, "пахнет")].kind === "mood", "a promise is the first, smells are the last");
    ok(Object.values(got).every(list => list.map(c => ["promise", "fact", "mood"].indexOf(c.kind)).every((k, i, all) => !i || all[i - 1] <= k)), "promises, then what he does and has, then the mood");
    ok(Object.values(got).map(l => l.length).join() === "18,3,18" && Object.values(got).map(l => l.filter(c => c.kind === "promise").length).join() === "3,0,2", "how many of them, so that a change of the rule is seen: " + Object.values(got).map(l => l.length));
    ok(!got[21].some(c => /место для снимков/.test(c.text)), "a stub is told by its own rule, not twice");
    const river = groundOf([real[22].said]), kind = t => claimIn(t, river)?.kind ?? null;
    ok(["Мы с братом сами построили первые три байдарки, на них до сих пор можно пройти.", "Новичков учим грести на берегу минут пятнадцать.", "На финише забираем вас и лодку, назад грести не надо.", "Лодки двухместные, жилеты и гермомешок входят.", "Выезжаем каждый день с 9:00 до 19:00, с мая по сентябрь."].every(t => kind(t) === null), "his own words and their plain retelling are no claims");
    ok(["Позвоните и выберите удобное время старта.", "Можно позвонить и записаться.", "Назовите удобный день и маршрут."].every(t => kind(t) === null) && kind("Можно позвонить, если ищете парковку или хотите уточнить погоду.") !== "promise", "a word to the visitor claims nothing");
    ok(["Бесплатно переносим дату.", "Детям скидка на все маршруты.", "Гарантируем сухую погоду.", "Вернём деньги, если пойдёт дождь.", "Привезём лодку к вашему дому.", "Перезвоним за час."].every(t => kind(t) === "promise") && kind("Вернём вас и лодку к мельнице.") === null, "free, a discount, a guarantee, money back — a promise, however short");
    ok(claimIn("Доставка бесплатная", groundOf(["доставка бесплатная от трёх пачек"])) === null && claimIn("Даём скидку новичкам", groundOf(["новичкам даём скидку 10 %"])) === null && claimIn("Доставка по городу", groundOf(["Каталог, доставка и новости не нужны"]))?.kind === "promise", "said by him — no promise of ours");
    ok(["Идёте по течению", "К мельнице против течения грести не придётся.", "Здесь неглубоко, и глубина ровная", "Рядом есть парковка"].every(t => kind(t) === "fact") && ["Маршрут в течение дня", "Если течение сильное, держитесь берега", "Уточните, есть ли парковка", "Назад грести не надо"].every(t => placeGuess(t, river) === null), "what the place is like only he knows, however short it is said");
    ok(placeGuess("Идёте по течению", groundOf(["Сплавляемся по течению"])) === null && placeGuess("Идёте по течению", groundOf(["Открыты в течение дня"])) !== null, "his own word is no guess");
    ok(kind("Маршрут 25 км занимает 6 часов хода") === "fact" && kind("Маршрут 17 км занимает весь день") === null, "figures nobody has said count too");
    ok(claimsOf([{page: "/", name: "Г", lines: ["Утром река тёплая и зеркальная от тумана"]}], ["x"], ["Утром река тёплая и зеркальная от тумана"]).length === 0 && claimsOf([{page: "/", name: "Г", lines: ["Даём скидку каждому"]}], ["x"], ["Даём скидку каждому"]).length === 1, "the thought of the heading was asked of the engine; a promise in it was not");
    ok(claimsOf([{page: "/", name: "Г", lines: ["Лодки сделаны из кедровой рейки."]}, {page: "/a", name: "А", lines: ["Лодки сделаны из кедровой рейки"]}], [real[22].said]).length === 1, "one sentence on two pages is told once");
    const lift = got[22].find(c => c.text.startsWith("Спасательные жилеты")), said = [real[22].said];
    ok(grounded(lift, "жилеты и гермомешок входят", said) && !grounded(lift, "жилеты новые и сухие", said) && !grounded(lift, "Новичков учим грести", said) && !grounded({text: "Жилеты даём бесплатно"}, "жилеты и гермомешок входят", said), "a ground: his words to the letter and about the same thing; «бесплатно» has none but itself");

    // ---------- a sentence taken out ----------
    const S = "Окошко кассира с металлическим лотком осталось на месте.", cut = (html, o) => strike(html, S, o);
    ok(cut("<p>Мы открылись. " + S + " Приходите.</p>").text === "<p>Мы открылись. Приходите.</p>" && cut("<p>" + S + " Приходите.</p>").text === "<p>Приходите.</p>", "the sentence goes, its neighbours stay: " + cut("<p>Мы открылись. " + S + " Приходите.</p>").text);
    ok(cut("<ul><li>Да</li><li><span>" + S + "</span></li></ul><p class=\"a\">" + S + "</p>").text === "<ul><li>Да</li></ul>", "alone in a paragraph or an entry — the paragraph goes too");
    ok(cut("<p>Окошко&nbsp;кассира с металлическим\n  лотком осталось на&#160;месте.</p>").count === 1 && strike("<p>Лоток &mdash; &laquo;тот самый&raquo;, старый.</p>", "Лоток — «тот самый», старый.").count === 1, "hard spaces and signs written by names");
    ok(cut("<h2>" + S + "</h2>").count === 0 && cut("<h2>" + S + "</h2>").doubts[0] === "это заголовок раздела" && cut("<dl><dt>Где</dt><dd>" + S + "</dd></dl>").count === 0 && cut("<a href=\"#a\">" + S + "</a>").count === 0, "what would leave a hole stays and is named");
    ok(cut("<p>Окошко кассира с <b>металлическим</b> лотком осталось на месте.</p>").doubts[0] === "фраза разбита разметкой" && cut("<p title=\"" + S + "\">x</p><!-- " + S + " --><style>/* " + S + " */</style>").count === 0, "cut by markup — named; attributes, comments and styles are not text");
    ok(cut("Кофе. " + S, {plain: true}).text === "Кофе." && cut(S, {plain: true}).count === 0 && cut(S, {plain: true}).doubts.length === 1 && strike("<p>Да. Нет.</p>", "Да.").count === 0, "a description is never left empty, a word is no sentence");
  }

  if (want("runs")) {
    const CSS = "body{margin:0;font:18px/1.5 Manrope,sans-serif;color:#222}header{background:#234;padding:12px}header a{color:#fff;display:inline-block;padding:14px}h1,h2{font-family:Prata,serif}.pg{padding:16px}.pg a{display:inline-block;padding:12px 0}@media(prefers-reduced-motion:no-preference){.pg{animation:a 1s}}@keyframes a{from{opacity:0}}";
    const LOOK = {hero: {code: "band", shape: "below", say: "x"}, fonts: {heading: "Prata", text: "Manrope", css: "//fonts.googleapis.com/css2?family=Prata&family=Manrope:wght@400;700&display=swap"}, palette: {say: "x", dark: false}, order: "x", footer: "x", motion: "x"};
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const field = (value, from = "said") => ({value, from});
    const brief = more => ({kind: "company", words: "", fields: {"about.what": field("прокат байдарок"), "contact.phone": field("+7 495 111-22-33"), "pages.own": field("выбор лодки", "chosen"), "pages.heading": field("Вниз по реке", "chosen")}, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: ["motion", "own", "hero"], state: "talk", action: "позвонить", act: "call", blocks: "", tone: "", personal: false, look: null, build: "auto",
      kinds: ["company"], personalKinds: [], fieldsAll: [], ...more});
    const onBrief = (b, data) => ({...b, ...(data.build ? {state: "build", look: LOOK} : {}), ...(data.made ? {state: "made"} : {})});
    const install = site => {
      site.files.set("/uploads/river.png", PNG); site.pages.clear(); site.writes.length = 0;
      for (const [id, name, path, body] of [[1, "Главная", "/", "<h1>Мой сайт</h1>"], [2, "О нас", "/about", "<div class=\"pg\"><h1>О прокате</h1><p>Звоните</p></div>"], [5, "Каталог", "/catalog", "<h1>Каталог</h1>"]]) site.pages.set(id, {id, pid: id === 1 ? null : 1, name, path, url: path, active: "Y", published: true, is_index: 1, description_full: body});
      site.theme = {id: 1, is_active: 1, code: "unify", config: {}};
      site.page = path => { if (path.startsWith("/net-takoi-")) return 404; if (/^\/(uploads|assets)\//.test(path)) return null; const found = [...site.pages.values()].find(p => p.path === path); return found?.redirect_tree_id ? 301 : found ? "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + found.name + "</title><meta name=\"description\" content=\"Лодки\"><link rel=\"stylesheet\" href=\"https:" + LOOK.fonts.css.replace(/&/g, "&amp;") + "\"><style>" + CSS + "</style></head><body><header><nav><a href=\"/\">Главная</a><a href=\"/about\">О нас</a></nav></header><main>" + found.description_full + "</main></body></html>" : null; };
    };
    const coded = v => typeof v === "string" ? v.replace(/[^\x21\x23-\x5b\x5d-\x7e]/g, c => "§" + c.charCodeAt(0).toString(16).padStart(4, "0")) : Array.isArray(v) ? v.map(coded) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coded(x)])) : v;
    const say = (name, args) => "#mcp=" + name + ":" + JSON.stringify(coded(args)).replace(/§/g, "\\u"), later = text => "#later=" + Buffer.from(text).toString("base64");
    const edit = (id, html) => say("site_call", {name: "cms_tree_update", arguments: {id, attributes: {view_file: "html-content", description_full: html}}}), full = args => say("site_check", args).replace("#mcp=", "#mcpfull=");
    const TALK = "Прокат байдарок на реке. Лодки двухместные, жилеты и гермомешок входят. Телефон 84951112233. Собери сайт. ", BUILD = say("site_brief", {build: true}), OFF = say("site_sections_off", {ids: [5]});
    const OK_ = "<p>Лодки двухместные, жилеты и гермомешок входят.</p><a href=\"tel:+74951112233\">+7 495 111-22-33</a>", P = "Детям даём скидку на любой маршрут.", F = "Корпуса сделаны из кедровой рейки вручную.", M = "Над водой пахнет чабрецом и дымом.";
    const main = more => "<div class=\"pg\"><h1>Вниз по реке</h1>" + OK_ + more + "</div>", all = main("<p>" + F + "</p><p>" + M + " " + P + "</p>");
    install(rosa); install(mak);
    await start();
    // An edit of a site already made: only a guess about the place, and only what this run has added (proba-27).
    const written = "<p>Идёте по течению.</p><p>Привезём обед на финиш.</p><p>Возьмите кепку и запас воды для прогулки.</p>", site = main("<p>Здесь тенистый берег.</p>");
    rosa.pages.get(1).description_full = site;
    const edited = await go("Допиши, как проходит день " + edit(1, site.replace("</div>", written + "</div>")), {site: "rosa", brief: brief({state: "made", look: LOOK}), onBrief});
    ok(/этого не было в ваших сообщениях — «Идёте по течению\.» \(главная страница\)\./.test(edited.finish.text) && !/кепку/.test(edited.finish.text) && !/тенистый/.test(edited.finish.text), "guesses of an edit are told, what stood there before is not: " + edited.finish.text.slice(-400));
    install(rosa);
    const unfixed = r => r.events.filter(e => /Исправляю ошибки/.test(e)).length;
    // An entry of the brief is no ground: half of it may be the engine's own words.
    const said = brief({}); said.fields["content.facts"] = field([{title: F}]);
    const [plain, bad] = await Promise.all([
      go(TALK + BUILD + " " + edit(1, main("<p>" + F + "</p>")) + " " + full({}) + " " + full({}) + " " + OFF, {site: "mak", brief: said, onBrief}),
      go(TALK + BUILD + " " + edit(1, all) + " " + OFF + " " + later("#promptdump=p.txt"), {site: "rosa", brief: brief({}), onBrief}),
    ]);
    ok(plain.finish.text.split("Этого нет в словах человека").length === 2 && /"list":\[\{"page":"Главная","text":"Корпуса сделаны/.test(plain.finish.text) && !unfixed(plain) && !plain.events.some(e => /Убираю/.test(e)), "a fact nobody has said is given to the engine once, and holds nothing");
    ok(/Проверка сайта: ошибок не найдено/.test(plain.finish.text) && plain.finish.text.includes("Проверьте на сайте: этого не было в ваших сообщениях — «" + F + "» (главная страница)."), "what is left is told to the person word for word: " + plain.finish.text.slice(-330));
    const line = bad.finish.text.slice(bad.finish.text.indexOf("Проверка сайта"));
    ok(unfixed(bad) === 1 && /кроме названного ниже, ошибок не найдено/.test(line), "a promise is an error of the build, it is worth a turn: " + line.slice(0, 160));
    ok(line.indexOf(P) > 0 && line.indexOf(P) < line.indexOf(F) && line.indexOf(F) < line.indexOf(M) && line.split(P).length === 2, "the promise first, the smell last, each once");
    // ---------- the button behind the button ----------
    ok(bad.finish.pending?.tool === "site_sections_off" && bad.finish.pending.args.then?.remove.length === 3 && /Кнопка «Убрать с сайта» появится после снятия старых разделов/.test(line), "the old sections have their button first");
    const off = await press(bad, {brief: brief({state: "made", look: LOOK}), onBrief});
    ok(/Сняты с сайта/.test(off.finish.text) && off.finish.pending?.tool === "site_replace" && off.finish.pending.args.remove.length === 3 && off.finish.pending.args.places[0].name === "Главная" && off.finish.pending.messageId === bad.messageId && /кнопкой ниже/.test(off.finish.text) && !off.finish.usage, "then the button «Убрать», without the model: " + off.finish.text);
    ok(rosa.pages.get(1).description_full.includes(F) && !JSON.stringify(off.finish.pending.args).includes("<h1>"), "nothing is taken out before it");
    const done = await press(off, {brief: brief({state: "made", look: LOOK}), onBrief});
    ok(rosa.pages.get(1).description_full === main("") && /^Убрано с сайта то, чего вы не говорили\. Где: «Главная»/.test(done.finish.text) && !done.finish.usage && !done.briefs, "the sentences are gone with their empty paragraphs, the rest is as it was: " + done.finish.text);
    // Changed since; nothing to press where nothing can be taken out.
    install(rosa);
    const one = await go(TALK + BUILD + " " + edit(1, all), {site: "rosa", brief: brief({}), onBrief}), mine = main("<p>" + F + " Я сам дописал.</p>");
    ok(one.finish.pending?.tool === "site_replace" && /Убрать их можно кнопкой ниже/.test(one.finish.text), "no old sections — the button at once");
    rosa.pages.get(1).description_full = mine;
    const late = await press(one, {brief: brief({state: "made", look: LOOK}), onBrief});
    ok(rosa.pages.get(1).description_full === mine && late.finish.failed && /Не убрано: «Главная» — запись изменили/.test(late.finish.text), "a page changed since is not touched: " + late.finish.text);
    install(rosa);
    const head = await go(TALK + BUILD + " " + edit(1, main("<h2>" + F.replace(".", "") + "</h2>")), {site: "rosa", brief: brief({}), onBrief});
    ok(!head.finish.pending && /Проверьте на сайте/.test(head.finish.text) && !/кнопк/i.test(head.finish.text), "a heading is not taken out by the program: a line and no button");
    // ---------- grounds, a small edit ----------
    install(rosa); install(mak);
    const V = "Спасательные жилеты выдаём перед выходом на воду.";
    const [known, lie] = await Promise.all([
      go(TALK + BUILD + " " + edit(1, main("<p>" + V + "</p>")) + " " + full({}) + " " + full({grounds: [{text: V, quote: "жилеты и гермомешок входят"}]}), {site: "rosa", brief: brief({}), onBrief}),
      go(TALK + BUILD + " " + edit(1, main("<p>" + V + "</p>")) + " " + later(full({grounds: [{text: V, quote: "жилеты выдаём на берегу всем"}]})), {site: "mak", brief: brief({}), onBrief}),
    ]);
    ok(!unfixed(known) && /"result":"есть ошибки"[\s\S]*"result":"ошибок нет"/.test(known.finish.text) && known.finish.text.split("Проверьте на сайте")[1]?.includes(V), "its ground named, a promise is no error — but the person is told of it");
    ok(unfixed(lie) === 1 && /groundsNotTaken/.test(lie.finish.text), "words he has not said are no ground");
    install(rosa);
    const small = await go("Допиши " + edit(1, all) + " " + full({}), {site: "rosa", brief: brief({state: "made", build: null, look: LOOK}), onBrief});
    ok(!/Проверьте на сайте|обещание/.test(small.finish.text) && !small.finish.pending, "a small edit is his own order: nothing of it is judged");
  }
} catch (error) { failed = error; }
if (!failed) console.log("OK: " + checks + " checks (" + MODE + ")");
await over(failed);
