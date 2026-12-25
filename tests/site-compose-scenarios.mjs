/**
 * site_compose through whole runs (src/executor/site-compose.mjs): a site is made of samples by one call, every change by itself in the
 * journal; the call is repeated, broken in the middle and goes on; what a person has corrected by hand stays; what is read from the site
 * is somebody's text. The samples here are small ones of the test's own; the real ones — compose-scenarios.mjs --kit.
 *
 *   node tests/site-compose-scenarios.mjs [--mode=none|linux]
 */
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {ok, checks, rosa, mak, secrets, runs, journal, executor, start, go, press, revert, draft, over, MODE} from "./approval-bench.mjs";
import {keep, kept, over as joined, readPage, readParts, unsaid} from "../src/executor/site-compose.mjs";

const SAMPLES = {
  "base.css": "/* основа */\n.pg{--x:1}\n",
  "characters/proba.css": '/* «Проба» — для проверки\nfonts: Prata|Onest:wght@400;600\nfamilies: Prata, Onest\nhero: hero/arc\nheader: over\nfooter: name */\n.pg{--bg:#ffffff;--ink:#111111;--muted:#555555;--soft:#eeeeee;--accent:#1d4a3c;--on-accent:#ffffff;--display:"Prata",serif}\n',
  "characters/temno.css": '/* «Темно» — для проверки\nfonts: Oranienbaum\nfamilies: Oranienbaum\nhero: hero/arc\nheader: line\nfooter: plain */\n.pg{--bg:#111111;--ink:#ffffff;--muted:#cccccc;--soft:#222222;--accent:#ffd400;--on-accent:#111111;--display:"Oranienbaum",serif}\n',
  "hero/arc.html": '<!-- Первый экран -->\n<style>\n.arc{color:red}\n</style>\n<section class="arc"><h1>{{title!40: обещание}}</h1><!--? action --><a href="{{action.href!@link: адрес}}">{{action.text!20: действие}}</a><!--/ action --></section>\n',
  "prices/menu.html": '<!-- Цены -->\n<style>\n.pm{color:blue}\n</style>\n<section class="pm"><h2>{{title!30: заголовок}}</h2><ul><!--* rows 1-4 --><li>{{name!30: позиция}} <b>{{price!14: цена}}</b></li><!--/ rows --></ul></section>\n',
  "reviews/wall.html": '<!-- Отзывы -->\n<style>\n.rw{color:blue}\n</style>\n<section class="rw"><!--* items 1-4 --><p>{{quote!200: отзыв}} {{name!30: имя}}, {{source!40: откуда}}</p><!--/ items --></section>\n',
  "header/line.html": '<!-- Шапка -->\n<style>\n.hl{color:red}\n</style>\n<header class="pg hl"><a class="name" href="/">{{name!30: имя}}</a><!--* links 1-5 --><a href="{{href!@link: адрес}}">{{text!18: раздел}}</a><!--/ links --></header>\n',
  "header/over.html": '<!-- Поверх -->\n<style>\n.ho{color:red}\n</style>\n<header class="pg ho"><a class="name" href="/">{{name!30: имя}}</a></header>\n',
  "footer/plain.html": '<!-- Подвал -->\n<style>\n.fp{color:red}\n</style>\n<footer class="pg fp"><p class="name">{{name!30: имя}}</p><!--? phone --><a href="tel:{{phone@tel: телефон}}">{{phone}}</a><!--/ phone --></footer>\n',
  "footer/name.html": '<!-- Имя -->\n<style>\n.fn{color:red}\n</style>\n<footer class="pg fn"><b>{{name!12: имя}}</b><!--? phone --><a href="tel:{{phone@tel: телефон}}">{{phone}}</a><!--/ phone --></footer>\n',
};
const KNOW = {knowledge: {skills: [{name: "site_build", description: "Сборка", body: "Порядок", files: Object.keys(SAMPLES)}]}, samples: SAMPLES};
/** A call whose words are hidden from the text of the message: what the person has said is only what stands beside it. */
const compose = args => "#mcpfull=site_compose:" + JSON.stringify(args).replace(/"(?:[^"\\]|\\.)*"/g, t => '"' + [...JSON.parse(t)].map(c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")).join("") + '"').replace(/[^{},:[\]"\\]+/g, m => m);
const run = (args, options = {}) => go((options.words ?? "") + " " + compose(args), {...KNOW, ...options});
const said = r => { const m = /mcp:site_compose=(\{[\s\S]*?\})(?:\n|$)/.exec(r.finish.text); return m ? JSON.parse(m[1]) : {}; };
const at = (site, path) => [...site.pages.values()].find(p => p.path === path);

let failed = null;
try {
  // --- what is kept on a page ---
  const about = {data: {title: "a --> b <!-- [sx]w=form[/sx] */ {{x}} & \"q\"", list: ["[", "]"]}}, text = keep(about);
  ok(!/-->|<!--|\*\/|\[sx\]|\{\{|[<>&]/.test(text) && JSON.stringify(kept(text)) === JSON.stringify(about), "data in a comment cannot end it, open another or mean something to the site");
  ok([null, 5, "x", "[1]", "{", "null", '{"a":' + '"x"'.padEnd(40000, " ") + "}"].every(t => kept(t) === null) && JSON.stringify(kept('{"__proto__":{"a":1},"b":{"constructor":1,"c":2}}')) === '{"b":{"c":2}}' && ({}).a === undefined, "only a small plain object is taken from the site");
  ok(JSON.stringify(joined({a: 1, b: {c: 1, d: 2}, e: [1, 2]}, {b: {c: 3, d: null}, e: [9]})) === '{"a":1,"b":{"c":3},"e":[9]}', "new data over the former: objects are joined, lists replaced, null takes away");
  ok(readPage("<p>x</p>") === null && readPage('<div class="pg"><p>x</p></div>') === null && readParts("x") === null, "a page made elsewhere is not taken for ours");
  ok(JSON.stringify(unsaid({a: "от 9 000 ₽", b: [{quote: "Очень вкусно!", name: "Ира"}], phone: "+7 (495) 111-22-33", c: "скидка 15%", d: "3 дня"}, ["хлеб по 9000 рублей", "Ира пишет: очень вкусно"])) === JSON.stringify(["телефон +7 (495) 111-22-33", "цена скидка 15%"]), "a price, a phone and a review nobody has said are told: " + JSON.stringify(unsaid({b: [{quote: "Очень вкусно!", name: "Ира"}]}, ["x"])));

  await start();
  rosa.pages.get(1).description_full = "";
  // --- what fields there are ---
  const ask = await run({describe: ["hero/arc", "prices/menu", "net/takogo"], character: "proba"}), d = said(ask);
  ok(d.blocks["hero/arc"].title === "!≤40: обещание" && d.blocks["prices/menu"].rows[0] === "1–4" && /net\/takogo/.test(d.unknown) && d.site.name && d.character.colors.bg === "#ffffff" && !ask.acts.length, "describe: the fields of the chosen blocks, of the header and the footer, the character");
  const none = await go("#mcplist", {knowledge: {skills: [{name: "site_build", description: "x", body: "x", files: ["base.css"]}]}});
  ok(/site_compose/.test((await go("#mcplist", KNOW)).finish.text) && !/site_compose/.test(none.finish.text), "a service without characters has no such tool");

  // --- a whole site by one call ---
  const HOME = {path: "/", title: "Зерно — пекарня", description: "Хлеб на закваске", blocks: [{use: "hero/arc", data: {title: "Хлеб на закваске", action: {text: "Цены", href: "/ceny"}}}, {use: "prices/menu", id: "polka", data: {title: "На полке", rows: [{name: "Пшеничный", price: "240 ₽"}, {name: "Ржаной", price: "777 ₽"}]}}]};
  const PRICES = {path: "/ceny", name: "Цены", title: "Цены", description: "Сколько стоит хлеб", blocks: [{use: "hero/arc", data: {title: "Цены"}}, {use: "reviews/wall", data: {items: [{quote: "Лучший хлеб", name: "Ира", source: "Карты"}]}}]};
  const SITE = {character: "proba", site: {name: "Зерно", phone: "+7 495 000-00-00", links: [{text: "Полка", href: "/#polka"}, {text: "Доставка", href: "/dostavka"}]}, pages: [HOME, PRICES]};
  const dry = await run(SITE, {words: "Пшеничный 240"}), dryText = said(dry);
  ok(/на сайт не записано/.test(dryText.made) && !dry.acts.length && at(rosa, "/ceny") === undefined && existsSync(join(draft(dry), "site", "glavnaya.html")) && /<h1/.test(readFileSync(join(draft(dry), "site", "preview", "ceny.html"), "utf8")), "without publish: files in the draft, nothing on the site");
  const made = await run({...SITE, publish: true}, {words: "Пшеничный 240"}), out = said(made), home = rosa.pages.get(1), prices = at(rosa, "/ceny"), css = rosa.theme.config.css_code;
  ok(out.made === "Записано на сайт." && made.acts.map(a => a.tool).join() === "cms_tree_create,cms_tree_update,cms_theme_update,cms_tree_update" && made.acts.every(a => a.state === "done"), "a call makes a page, the main page, the look and opens the page: each change by itself in the journal: " + JSON.stringify([out.made, made.acts.map(a => a.tool + " " + a.state)]));
  ok(home.meta_title === "Зерно — пекарня" && prices.active === "Y" && prices.name === "Цены" && prices.view_file === "html-content" && home.description_full.startsWith('<div class="pg">\n<!-- sx:hero/arc ') && home.description_full.includes('<section id="polka" class="pm">'), "the pages are as they have to be: " + JSON.stringify([home, prices]).slice(0, 1500));
  ok(css.startsWith("body{margin:0}\n/* sx:site ") && css.includes('--display:"Prata"') && rosa.theme.config.font_css === "//fonts.googleapis.com/css2?family=Prata&family=Onest:wght@400;600&display=swap" && rosa.theme.config.header === "custom" && rosa.theme.config.header_custom_html.includes("sx:header/line") && rosa.theme.config.footer_custom_html.includes("sx:footer/name"), "the former styles stay, the fonts are taken in, the header over a picture is not taken where there is no picture");
  ok(/\/dostavka/.test(out.deadLinks) && !/polka/.test(out.deadLinks) && /777/.test(out.notSaid) && /Лучший хлеб/.test(out.notSaid) && !/240|495/.test(out.notSaid), "a link to nowhere, a price and a review nobody has said are told: " + JSON.stringify([out.deadLinks, out.notSaid]));
  ok(/Проверьте на сайте: этого не было в ваших сообщениях — .*777.*Лучший хлеб/.test(made.finish.text) && !/Проверьте на сайте/.test(dry.finish.text), "the person is told of it by the program");
  const data = [...(home.description_full + prices.description_full).matchAll(/<!-- sx:\S+ \S+ (\{.*?\}) -->/g)].map(m => m[1]).join("");
  ok(!/notSaid|character|colors|deadLinks/.test(data) && data.includes("777"), "on a page is kept only what a visitor reads");

  // --- once more, a change, a hand ---
  const writes = rosa.writes.length, again = await run({...SITE, publish: true}, {words: "Пшеничный 240"});
  ok(rosa.writes.length === writes && /записывать нечего/.test(said(again).made), "the same call again writes nothing");
  const was = readPage(home.description_full), edit = await run({pages: [{path: "/", change: [{use: "prices/menu", data: {title: "Сегодня на полке"}}]}], publish: true}), after = readPage(home.description_full);
  ok(edit.acts.length === 1 && after[0].whole === was[0].whole && after[1].html.includes("Сегодня на\u00a0полке".replace("\u00a0", after[1].html.includes("\u00a0") ? "\u00a0" : " ")) && after[1].html.includes("Ржаной") && after[1].id === "polka", "only what is given changes: the rest of the block and the other blocks stay to a letter");
  home.description_full = home.description_full.replace("Ржаной <b>", "Ржаной подовый <b>").replace("<!-- /sx:hero/arc -->", "<!-- /sx:hero/arc -->\n<p class=\"mine\">Моя вставка</p>");
  const hand = await run({pages: [{path: "/", blocks: [{use: "hero/arc", data: {title: "Новый хлеб"}}, {use: "prices/menu", data: {title: "Другое"}}]}], publish: true}), h = home.description_full;
  ok(h.includes("Новый хлеб") && h.includes("Ржаной подовый") && !h.includes("Другое") && h.includes("Моя вставка") && /prices\/menu/.test(said(hand).notReplaced) && /Моя|hero\/arc/.test(said(hand).ownParts) && h.indexOf("Моя вставка") < h.indexOf("sx:prices/menu"), "a block corrected by hand and somebody's own markup stay in their places, and it is said");
  await run({pages: [{path: "/", change: [{use: "prices/menu", data: {title: "Другое", rows: [{name: "Булка", price: "100 ₽"}]}}]}], replace: ["prices/menu"], publish: true});
  ok(home.description_full.includes("Другое") && !home.description_full.includes("подовый") && home.description_full.includes("Моя вставка"), "named in replace, it is replaced");
  const less = await run({pages: [{path: "/", blocks: [{use: "hero/arc"}]}], publish: true});
  ok(/prices\/menu/.test(said(less).removed) && !home.description_full.includes("prices/menu") && home.description_full.includes("Новый хлеб"), "a block out of the list goes away, and it is said; a block without data stays as it was");

  // --- somebody else's page, header, styles ---
  const foreign = await run({pages: [{path: "/about", blocks: [{use: "hero/arc", data: {title: "О нас"}}]}], publish: true});
  ok(/собрано не здесь/.test(foreign.finish.text) && !foreign.acts.length && rosa.pages.get(2).description_full.includes("2012"), "a page made elsewhere is not replaced without a word");
  await run({pages: [{path: "/about", blocks: [{use: "hero/arc", data: {title: "О нас"}}]}], replace: ["/about"], publish: true});
  ok(rosa.pages.get(2).description_full.includes("sx:hero/arc"), "named, it is");
  rosa.theme.config.header_custom_html = rosa.theme.config.header_custom_html.replace(">Полка<", ">Моя полка<"); rosa.theme.config.css_code = rosa.theme.config.css_code.replace("--x:1", "--x:2") + "\n.mine{color:red}";
  const look = await run({character: "temno", site: {name: "Зерно и соль"}, publish: true});
  ok(/общие стили \(styles\); шапка \(header\)/.test(said(look).notReplaced) && rosa.theme.config.css_code.includes("--x:2") && rosa.theme.config.header_custom_html.includes("Моя полка") && rosa.theme.config.footer_custom_html.includes("Зерно и") && rosa.theme.config.footer_custom_html.includes("495"), "styles and a header corrected by hand stay; the footer knows its former phone: " + JSON.stringify(said(look)));
  await run({character: "temno", colors: {accent: "#00ff88"}, replace: ["styles", "header"], site: {name: "Зерно и соль", links: [{text: "Цены", href: "/ceny"}]}, publish: true});
  ok(rosa.theme.config.css_code.includes("Oranienbaum") && rosa.theme.config.css_code.includes("--accent:#00ff88") && rosa.theme.config.css_code.endsWith(".mine{color:red}") && !rosa.theme.config.css_code.includes("--x:2") && rosa.theme.config.header_custom_html.includes("Зерно и"), "named, they are replaced; what stands beside them stays: " + rosa.theme.config.css_code.slice(-600) + rosa.theme.config.header_custom_html);

  // --- wrong data: nothing is written ---
  const bad = await run({character: "proba", colors: {ink: "#cccccc"}, site: {name: "Зерно", fax: "1"}, pages: [{path: "/", blocks: [{use: "hero/arc", data: {title: "Х".repeat(60)}}, {use: "hero/net", data: {}}]}, {path: "/Новая страница", blocks: []}, {path: "/novaya", blocks: [{use: "hero/arc", data: {title: "a"}}]}, {path: "/a", name: "А", blocks: [{use: "prices/menu", data: {title: "x", rows: [{name: "a", price: "1"}], extra: 1}}]}], publish: true});
  ok(!bad.acts.length && ["60 знаков", "такого блока нет", "контраст", "site.fax", "path — путь", "нужно name", "extra"].every(t => bad.finish.text.includes(t)), "everything wrong is named at once, nothing is written: " + bad.finish.text.slice(0, 900));
  const evil = await run({pages: [{path: "/ceny", change: [{use: "hero/arc", data: {title: "<script>alert(1)</script>", action: {text: "x", href: "javascript:alert(1)"}}}]}], publish: true});
  ok(!evil.acts.length && /годится страница сайта/.test(evil.finish.text), "an address with a script is refused");
  await run({pages: [{path: "/ceny", change: [{use: "hero/arc", data: {title: "<script>alert(1)</script>"}}]}], publish: true});
  ok(!/<script/i.test(at(rosa, "/ceny").description_full) && at(rosa, "/ceny").description_full.includes("&#60;script"), "a tag in the words is letters");

  // --- the site's text is not trusted ---
  const marks = at(rosa, "/ceny"), whole = marks.description_full;
  marks.description_full = whole.replace(/(<!-- sx:hero\/arc [0-9a-f]{16} )\{.*?\}( -->)/, '$1{"data":{"title":{"a":1}},"__proto__":{"x":1}}$2');
  const odd = await run({pages: [{path: "/ceny", change: [{use: "hero/arc", data: {action: {text: "Да", href: "/"}}}]}], publish: true});
  ok(!odd.acts.length && /title/.test(odd.finish.text) && !/TypeError|сбой/.test(odd.finish.text), "spoiled data on the page: what is wrong is named, no crash");
  marks.description_full = whole.replace(/(<!-- sx:hero\/arc [0-9a-f]{16} )\{.*?\}( -->)/, "$1{не json}$2");
  const broken = await run({pages: [{path: "/ceny", change: [{use: "hero/arc", data: {title: "Б"}}]}], publish: true});
  ok(!broken.acts.length && /hero\/arc/.test(said(broken).notReplaced), "unreadable data — corrected by hand, not an error");
  marks.description_full = whole;

  // --- broken in the middle, a question, an ordinary run ---
  const PAIR = {character: "proba", site: {name: "Мак", links: [{text: "Меню", href: "/menyu"}]}, pages: [{path: "/", title: "Мак", blocks: [{use: "hero/arc", data: {title: "Кофе"}}]}, {path: "/menyu", name: "Меню", blocks: [{use: "hero/arc", data: {title: "Меню"}}]}], replace: ["/"], publish: true};
  const stop = await run({...PAIR, pages: [{...PAIR.pages[0], description: "risky"}, PAIR.pages[1]]}, {site: "mak"}), s1 = said(stop) ;
  ok(/страница \/menyu/.test(stop.finish.text) && /"notWritten":\["страница \/","оформление/.test(stop.finish.text) && stop.finish.pending?.tool === "cms_tree_update" && mak.pages.get(1).description_full.includes("Старый"), "a question in the middle: what is written and what is not: " + stop.finish.text.slice(0, 700));
  const next = await run(PAIR, {site: "mak"});
  ok(next.acts.map(a => a.tool).join() === "cms_tree_update,cms_theme_update,cms_tree_update" && [...mak.pages.values()].filter(p => p.path === "/menyu").length === 1 && at(mak, "/menyu").active === "Y" && mak.pages.get(1).description_full.includes("Кофе"), "the same call goes on from there: no second page: " + next.acts.map(a => a.tool));
  at(mak, "/menyu").active = "N"; at(mak, "/menyu").is_index = 1;
  await run({pages: [{path: "/menyu", change: [{use: "hero/arc", data: {title: "Меню дня"}}]}], publish: true}, {site: "mak"});
  ok(at(mak, "/menyu").active === "N" && at(mak, "/menyu").description_full.includes("Меню дня"), "a page the person has taken off is not opened by an edit");
  const back = await revert(next, KNOW);
  ok(back.status === "succeeded" && mak.pages.get(1).description_full.includes("Старый") && !String(mak.theme.config.css_code).includes("sx:site"), "«Вернуть как было» takes all of the call back");
  const plainRun = await run(PAIR, {site: "mak", auto: false});
  ok(plainRun.finish.pending && !plainRun.acts.length && /ждёт подтверждения/.test(plainRun.finish.text), "an ordinary run proposes the first change and waits");
  ok(!journal.some(l => /"level":"error"/.test(l)) && ![...secrets].some(x => journal.join("\n").includes(x)), "no errors and no keys in the journal");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks (" + MODE + ") — a site made by one call: the journal, a repeat, corrections by hand, somebody else's pages.");
} catch (error) {
  failed = error;
} finally {
  await over(failed);
}
