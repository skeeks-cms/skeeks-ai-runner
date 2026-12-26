/**
 * The check of the project's site by a program (README, «Проверка сайта»): a good page has no findings, every rule finds its own
 * breakage and nothing else, the limits of memory, time and number hold; then whole runs — a clean edit costs no turn of the model,
 * new errors give one more turn and only one, former errors never do.
 *
 *   node tests/check-scenarios.mjs --playwright=<module> [--channel=chrome] [--mode=none|linux] [--part=<part>]
 *
 * The parts do not depend on each other and may go at the same time: rules-1, rules-2, rules-3, site, runs-1, runs-2, runs-3; without
 * --part — all of them one after another (minutes).
 *
 * Without --playwright only what needs no browser is checked. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {createRequire} from "node:module";
import {fork} from "node:child_process";
import {checks, ok, sleep, waitFor, secrets, sites, rosa, mak, journal, executor, start, gone, order, deliver, ended, go, press, prompt, call, write, text, over, flag, EXEC, BRIDGE, closed, MODE} from "./approval-bench.mjs";
import {normalizeCheck, siteCheck, ownPath} from "../src/executor/site-check.mjs";
import {siteFetch} from "../src/executor/targets.mjs";
import {createLine, memoryOf, phoneAgent} from "../src/executor/browser-guard.mjs";
import {merge, verdict} from "../src/executor/site-rules.mjs";
import {referencesOf} from "../src/executor/site-compose.mjs";
import {composeBlock, parseSample} from "../src/executor/compose.mjs";
import {createHash} from "node:crypto";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const STYLE = "body{margin:0;font:16px/1.5 sans-serif;color:#222;background:#fff}header{background:#234;padding:12px}header a{color:#fff;display:inline-block;padding:12px}main{padding:16px;max-width:640px}main a.b{display:inline-block;padding:14px 20px;background:#234;color:#fff}footer{padding:16px;background:#eee}";
const HEADER = '<header><nav><a href="/">Главная</a><a href="/about">О нас</a><a href="/menu">Меню</a></nav></header>', FOOTER = '<footer>Пекарня «Зерно»</footer>';
const page = (body, {header = HEADER, footer = FOOTER, head = "", title = "Пекарня «Зерно»", about = "Хлеб на закваске каждый день"} = {}) => "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
  + (title ? "<title>" + title + "</title>" : "") + (about ? "<meta name=\"description\" content=\"" + about + "\">" : "") + "<style>" + STYLE + "</style>" + head + "</head><body>" + header + "<main>" + body + "</main>" + footer + "</body></html>";
const GOOD = '<h1>Хлеб на закваске</h1><p>Печём каждое утро с семи часов.</p><p><img src="/uploads/bread.png" width="80" height="80" alt="Буханка"></p><p><a class="b" href="/about">О пекарне</a></p>'
  + '<form action="/form2/backend/submit" method="post" data-form_code="callback"><label>Телефон <input name="phone"></label></form><p><a class="b" href="tel:+74950000000">+7 495 000-00-00</a></p>';
const REVEAL = "<style>@keyframes r{from{opacity:0}to{opacity:1}}.r{animation:r 1s both}";
rosa.phones.set(7, {id: 7, value: "+7 495 000-00-00"});

// A page made of the kit: only such pages are judged by their look.
const KIT = '<style>.pg{font-family:"Prata",serif}.pg h1{font-size:44px}.pg h2{font-size:30px}.pg .in{min-height:560px}.pg .low{margin-top:380px}summary{list-style:none;padding:12px 0}summary::-webkit-details-marker{display:none}</style>';
const KHEAD = '<header class="pg"><nav><a href="/" style="padding-left:4px">Зерно</a><a href="/about">О нас</a><a href="/menu">Меню</a></nav></header>';
const kit = (body, header = KHEAD) => page('<div class="pg"><div class="in">' + body + '<p class="low"><a class="b" href="/about">О пекарне</a></p></div></div>', {head: KIT, header});
const H1 = "<h1>Хлеб на закваске</h1><p>Печём каждое утро с семи часов.</p>", CARD = ["Хлеб", "Булки", "Торты"].map(t => '<div style="flex:1;border:1px solid #234;padding:12px"><h3>' + t + "</h3><p>Каждый день</p></div>").join("");
// A site of one front page and one more: the menu is made of anchors.
const ANCHORS = '<a href="/">Главная</a><a href="/#hleb">Хлеб</a><a href="/about">О нас</a>';
const FOLD = inside => '<header><style>header details{display:none}header summary{color:#fff;padding:14px;list-style:none}@media(max-width:700px){header>nav{display:none}header details{display:block}}</style><nav>' + ANCHORS + "</nav><details><summary>Меню</summary>" + inside + "</details></header>";

/** name → [the rule that must be found, the page]; `note:` — a remark, not an error. */
const BROKEN = {
  sideways: ["прокрутка вбок", page(GOOD + '<div class="wide" style="width:1700px">Широко</div>')],
  covered: ["заголовок закрыт", page("<div style=\"height:1px\"></div>" + GOOD, {header: HEADER.replace("<header>", '<header style="position:fixed;top:0;left:0;right:0;height:90px;z-index:9">')})],
  "no-h1": ["h1", page(GOOD.replace(/h1/g, "h2"))],
  "two-h1": ["h1", page(GOOD + "<h1>Второй</h1>")],
  title: ["название для поиска", page(GOOD, {title: ""})],
  about: ["описание для поиска", page(GOOD, {about: ""})],
  image: ["картинка не открывается", page(GOOD + '<img src="/uploads/net.png" width="50" height="50" alt="Нет">')],
  style: ["файл не открывается", page(GOOD, {head: "<style>main{background:url(/uploads/fon.webp)}</style>"})],
  link: ["ссылка", page(GOOD + '<p><a class="b" href="/net-takoi">Доставка</a></p>')],
  anchor: ["ссылка", page(GOOD + '<p><a class="b" href="#ceny">Цены</a></p>')],
  empty: ["ссылка", page(GOOD + '<p><a class="b" href="#">Подробнее</a></p>')],
  form: ["форма", page(GOOD + '<form action="/send" method="post"><label>Имя <input name="a"></label></form>')],
  "own-form": ["форма", page(GOOD + '<form><label>Имя <input name="a"></label><button style="padding:14px">Отправить</button></form>')],
  script: ["скрипт", page(GOOD + "<script>net.takogo()</script>")],
  lorem: ["временный текст", page(GOOD + "<p>Lorem ipsum dolor</p>")],
  mark: ["временный текст", page(GOOD + "<p>Цена {{цена}} рублей</p>")],
  phone: ["временный текст", page(GOOD.replace(/\+7 495 000-00-00/, "+7 (999) 123-45-67"))],
  shopname: ["временный текст", page(GOOD, {footer: "<footer>Мой магазин</footer>"})],
  logo: ["заводской логотип", page(GOOD, {header: HEADER.replace("<nav>", '<img src="/uploads/all/ac/7d/2e/ac7d2eb6c2a42c32c0ae693c2960822d.png" width="30" height="30" alt="Зерно"><nav>')})],
  cart: ["магазин не нужен", page(GOOD, {header: HEADER.replace("</nav>", '<a href="/~shop-cart">Корзина</a></nav>')})],
  burger: ["меню на телефоне", page(GOOD, {header: '<header><button style="padding:14px" aria-label="Меню">≡</button><nav hidden><a href="/about">О нас</a><a href="/menu">Меню</a></nav></header>'})],
  "no-menu": ["меню на телефоне", page(GOOD, {header: "<header><style>@media(max-width:700px){nav{display:none}}</style><nav><a href=\"/about\">О нас</a><a href=\"/menu\">Меню</a></nav></header>"})],
  hidden: ["текст не виден", page(GOOD + '<h2 style="opacity:0">Наши цены</h2>')],
  contrast: ["контраст", page(GOOD + '<p style="color:#bbb">Бледный текст на белом</p>')],
  photo: ["контраст", page(GOOD + '<div style="position:relative;height:90px"><div style="position:absolute;inset:0;background:linear-gradient(#fff,#eee)"></div><p style="position:relative;color:#fff;padding:20px">Белое поверх светлого фона</p></div>')],
  small: ["note:мелкие кнопки", page(GOOD + '<div><button style="padding:0;height:20px">Купить</button></div>')],
  kept: ["пустое место", page(GOOD + "<figure><b>Буфет</b><figcaption>2021 — место для снимков резьбы</figcaption></figure>")],
  dashed: ["пустое место", page(GOOD + '<div style="border:2px dashed #234;width:200px;height:140px"></div>')],
  frame: ["note:вид: пустая рамка", page(GOOD + '<div style="border:1px solid #234;width:200px;height:140px"></div>')],
  heavy: ["note:тяжёлая картинка", page(GOOD + '<img src="/uploads/heavy.png" width="60" height="60" alt="Тяжёлая">')],
  alt: ["note:нет подписи картинки", page(GOOD + '<img src="/uploads/bread.png" width="60" height="60">')],
  long: ["note:длинные строки", page(GOOD + '<p class="long" style="width:1200px">' + "Мы печём хлеб из муки грубого помола. ".repeat(12) + "</p>", {head: "<style>main{max-width:none}@media(max-width:1300px){.long{width:auto!important}}</style>"})],
  tel: ["note:телефон", page(GOOD.replace("tel:+74950000000", "tel:+74951112233"))],
  hours: ["note:часы работы", page(GOOD + "<div>Пн, Вт, Ср, Чт, Пт 09:00 - 18:00</div><div>Сб 09:00 - 16:00</div>")],
  "menu-anchors": ["меню на телефоне", page(GOOD, {header: FOLD('<nav style="display:none">' + ANCHORS + "</nav>")})],
  "menu-onepage": ["меню на телефоне", page(GOOD + '<h2 id="ceny">Цены</h2>', {header: '<header><style>@media(max-width:700px){nav{display:none}}</style><nav><a href="/#hleb">Хлеб</a><a href="/#ceny">Цены</a></nav></header>'})],
  "menu-many": ["меню на телефоне", page(GOOD, {header: '<header><style>@media(max-width:700px){.more{display:none}}</style><nav><a href="/">Главная</a><a href="/about">О нас</a><span class="more"><a href="/menu">Меню</a><a href="/#a1">Хлеб</a><a href="/#a2">Торты</a></span></nav></header>'})],
  "menu-half": ["меню на телефоне", page(GOOD, {header: FOLD('<nav><a href="/">Главная</a></nav>')})],
  "look-kicker": ["note:вид: надпись над заголовком", kit('<p style="font-size:14px">Пекарня на углу</p>' + H1)],
  "look-marker": ["note:вид: стандартный треугольник", kit(H1 + '<details><summary style="list-style:disclosure-closed">Есть ли парковка?</summary><p>Да</p></details>')],
  "look-font": ["note:системный шрифт", kit('<h1 style="font-family:Georgia,serif">Хлеб на закваске</h1><p>Печём каждое утро с семи часов.</p>')],
  "look-short": ["note:вид: пустой экран", page('<div class="pg" style="min-height:800px"><h1>Контакты</h1><p>Приходите за хлебом.</p></div>', {head: KIT, header: KHEAD})],
  "look-off": ["note:вид: шапка не по сетке", kit(H1, KHEAD.replace("padding-left:4px", "margin-left:60px"))],
  "look-cards": ["note:вид: одинаковые карточки", kit(H1 + '<div style="display:flex;gap:12px">' + CARD + "</div>")],
  foreign: ["note:чужая картинка", page(GOOD + '<img src="https://cdn.example.net/a.png" width="60" height="60" alt="Чужая">')],
};
/** What looks suspicious and is right. */
const FINE = {
  plain: page(GOOD),
  burger: page(GOOD, {header: '<header><label for="m" style="display:inline-block;padding:14px;color:#fff">Меню</label><input id="m" type="checkbox" hidden><nav><a href="/about">О нас</a><a href="/menu">Меню</a></nav><style>@media(max-width:700px){nav{display:none}#m:checked~nav{display:block}}</style></header>'}),
  reveal: page(GOOD + '<p class="r">Появляется при прокрутке, но при отключённом движении виден сразу, без ожидания.</p>', {head: REVEAL + "@media(prefers-reduced-motion:reduce){.r{animation:none}}</style>"}),
  scroller: page(GOOD + '<div style="overflow-x:auto"><div style="width:1700px">Таблица со своей прокруткой</div></div>'),
  dark: page(GOOD + '<div style="background:#111;color:#eee;padding:20px">Светлое на тёмном</div>'),
  lazy: page(GOOD + '<div style="height:3000px"></div><img src="/uploads/bread.png" loading="lazy" width="80" height="80" alt="Внизу">'),
  // A script of the page chooses by the name of the browser: on a phone it must see a phone.
  agent: page(GOOD + "<script>if(innerWidth<700&&!/Android.*Mobile/.test(navigator.userAgent))document.querySelector('main').style.cssText='width:1700px;max-width:none'</script>"),
  "menu-anchors": page(GOOD, {header: FOLD("<nav>" + ANCHORS + "</nav>")}),
  "menu-single": page(GOOD, {header: '<header><style>@media(max-width:700px){nav{display:none}}</style><b style="color:#fff">Зерно</b><nav><a href="/about">О нас</a></nav></header>'}),
  "factory-marker": page(GOOD + '<details><summary style="padding:14px 0">Есть ли парковка?</summary><p>Да</p></details>'),
  "menu-one": page(GOOD + '<h2 id="ceny">Цены</h2>', {header: '<header><a href="/">Зерно</a></header>'}),
  "menu-own": page(GOOD + '<h2 id="ceny">Цены</h2>', {header: '<header><a href="#ceny">Цены</a><a href="/">Зерно</a></header>'}),
  kit: kit(H1 + "<h2>Наши цены</h2><details><summary>Есть ли парковка?</summary><p>Да</p></details>"),
  // A label over one block of the page and pictures of different size are nobody's habit.
  "kit-label": kit(H1 + '<p style="font-size:14px">С 2012 года</p><h2>Печём сами</h2><div style="display:flex;gap:12px">' + CARD.replace("flex:1", "flex:2") + "</div>"),
  callback: page(GOOD + '<p><a class="b" href="#sx-callback" data-toggle="modal">Заказать звонок</a></p>'),
};

function install(site) {
  for (const [name, body] of [["bread", PNG], ["heavy", Buffer.concat([PNG, Buffer.alloc(500 * 1024)])]]) site.files.set("/uploads/" + name + ".png", body);
  site.files.set("/uploads/all/ac/7d/2e/ac7d2eb6c2a42c32c0ae693c2960822d.png", PNG);
  site.pages.set(3, {id: 3, pid: 1, name: "Меню", path: "/menu", active: "Y", is_index: 1, description_full: GOOD});
  site.page = path => {
    if (path === "/net-takoi" || path.startsWith("/net-takoi-")) return 404;
    if (path.startsWith("/uploads/") || path.startsWith("/assets/") || path === "/moved") return null;
    const [, kind, name] = /^\/(b|f)-(.+)$/.exec(path) ?? [];
    if (kind) return kind === "b" ? BROKEN[name]?.[1] ?? 404 : FINE[name] ?? 404;
    const found = [...site.pages.values()].find(p => p.path === path);
    return found ? page(found.description_full, {title: found.name, header: site.header ?? HEADER, head: "<style>" + site.theme.config.css_code + "</style>"}) : null;
  };
}
/** A run without the executor around it: the check alone. */
const bare = (check = {}, code = "rosa") => {
  const origin = sites.origin(code), key = sites.issue(code, "bare-" + Math.random(), 3600).key;
  return {site: {url: "https://" + code + ".example"}, options: {browser: {playwright: flag("playwright"), channel: flag("channel") ?? "", check: normalizeCheck(check, [])}},
    run: {id: 1, deadlineAt: Date.now() + 3600000, checkStop() {}, service: {sites: {stand: true}}, targets: {site: {origin}}, log: {info() {}, warn() {}},
      call: async (target, path, args) => (await (await siteFetch(origin + "/cms/rest-api" + path, {method: "POST", headers: {authorization: "Bearer " + key}, body: JSON.stringify(args), stand: true})).json())}};
};
const checked = async (pages, options, code) => { const s = bare(options, code), got = await siteCheck(s, {pages}); return got.refused ? got : {...JSON.parse(got.text), s}; };

const part = name => !flag("part") || flag("part") === name;
let failed = null;
try {
  // --- without a browser ---
  if (part("rules-1")) {
    const problems = [], c = normalizeCheck({pages: 0, memoryMb: "x", looks: 5, auto: false}, problems);
    ok(problems.length === 2 && c.pages === 12 && c.memoryMb === 700 && c.looks === 5 && c.auto === false && normalizeCheck(undefined, problems).auto === true && problems.length === 2, "settings: numbers in their ranges, the check at the end is on unless switched off");
    const own = ownPath({run: {targets: {site: {origin: "https://rosa.sites.example"}}}, site: {url: "https://www.rosa.example"}});
    ok(own("https://rosa.example/a?b=1") === "/a?b=1" && own("/c") === "/c" && own("https://rosa.sites.example/") === "/" && own("https://evil.example/a") === null && own("//evil.example/a") === null && own("javascript:alert(1)") === null && own("data:x") === null,
      "the site's own addresses: the technical one and the one for people, nothing else");
    const line = createLine(), seen = [];
    const slow = n => line.take(async () => { seen.push("+" + n); await sleep(30); seen.push("-" + n); return n; }, 1);
    ok((await Promise.all([slow(1), slow(2), slow(3)])).join() === "1,2," && seen.join() === "+1,-1,+2,-2", "the line: one at a time, the third is refused");
    const finding = (id, page, view, level = "error") => ({id, level, rule: "r", page, view, what: "w" + id, fix: "f"});
    const joined = merge([finding("n", "/", "phone", "note"), finding("a", "/", "phone"), finding("a", "/", "desktop"), finding("a", "/x", "phone")]);
    ok(joined.length === 2 && joined[0].where === "/, /x (телефон)" && joined[1].level === "note", "one trouble on two pages and in two windows is told once, errors first");
    ok(verdict({pages: 2}) === "Проверка сайта: ошибок не найдено (2 страницы, телефон и компьютер)." && /^Проверка сайта: осталась 1 ошибка: wa \(\/, \/x \(телефон\)\)\.$/.test(verdict({fresh: joined.slice(0, 1), pages: 2}))
      && /новых ошибок нет \(1 страница.*Кроме того, была и раньше 1 ошибка: wa/.test(verdict({old: joined.slice(0, 1), pages: 1})) && /не проверено: \/z/.test(verdict({pages: 1, missed: ["/z"]})) && verdict({failed: "x"}) === "Проверка сайта не выполнена: x.", "the line for the person: nothing better than it is");
  }
  if (!part("rules-1")) {} else if (process.platform === "linux") {
    const child = fork("-e", [], {execArgv: ["-e", "const b=[];for(let i=0;i<30;i++)b.push(Buffer.alloc(4*1048576,1));setInterval(()=>b.length,1000)", "--", "--skai-check=probe-of-memory"], stdio: "ignore"});
    await sleep(1500);
    const mb = memoryOf("--skai-check=probe-of-memory");
    child.kill("SIGKILL");
    ok(mb >= 120 && mb < 400 && memoryOf("--skai-check=no-such") === null, "memory of a process tree is measured (" + mb + " MB)");
  } else console.log("SKIP — memory of processes: not Linux");

  if (!flag("playwright")) console.log("SKIP — pages in a browser: no --playwright");
  else {
    install(rosa); install(mak);
    // --- every rule finds its own ---
    const names = Object.keys(BROKEN);
    if (part("rules-1")) {
    const fine = await checked(Object.keys(FINE).map(n => "/f-" + n), {pages: 30});
    ok(fine.result === "ошибок нет" && fine.pages.length === Object.keys(FINE).length && !fine.errors.length && !fine.remarks.length, "right pages have neither errors nor remarks: " + JSON.stringify([fine.errors, fine.remarks]));
    }
    for (let i = 0; i < names.length; i += 8) {
      if (!part("rules-" + (i ? i < 17 ? 2 : 3 : 1))) continue;
      const group = names.slice(i, i + 8), got = await checked(group.map(n => "/b-" + n), {pages: 30, maxHeightPx: 3000});
      for (const name of group) {
        const found = [...got.errors.map(e => e.rule), ...got.remarks.map(e => "note:" + e.rule)].filter((_, n) => [...got.errors, ...got.remarks][n].where.split(", ").some(w => w.replace(/ \(.*/, "") === "/b-" + name));
        ok(found.length && found.every(rule => rule === BROKEN[name][0]), "breakage «" + name + "» → " + BROKEN[name][0] + (found.length ? "" : " (nothing found: " + JSON.stringify(got.errors) + ")") + (found.some(r => r !== BROKEN[name][0]) ? " found " + found.join() : ""));
      }
    }
    if (part("site")) {
    const phoneOnly = await checked(["/b-burger", "/f-burger"], {});
    ok(phoneOnly.errors.length === 1 && /нажата button/.test(phoneOnly.errors[0].what) && /\(телефон\)/.test(phoneOnly.errors[0].where), "the menu is tried on a phone, the button is really pressed");
    // --- the whole site ---
    rosa.pages.set(9, {id: 9, pid: 1, name: "Каталог", path: "/catalog", code: "catalog", active: "Y", description_full: GOOD});
    const shop = await checked(["/b-cart"], {});
    rosa.pages.delete(9);
    ok(!shop.errors.length, "a site with a catalog may show its cart");
    const inner = mak.page; mak.page = path => path.startsWith("/net-takoi-stranitsy") ? page(GOOD) : inner(path);
    const all = await checked(undefined, {}, "mak");
    mak.page = inner;
    ok(all.pages.join() === "/,/about,/menu" && all.remarks.some(e => e.rule === "страница 404" && /кодом 200/.test(e.what)), "without parameters — the pages of the menu; a wrong address that answers 200 is a remark: the engine cannot correct it");
    const stuck = bare(), again = []; for (let i = 0; i < 3; i++) again.push(JSON.parse((await siteCheck(stuck, {pages: ["/b-cart", ...(i === 2 ? ["/b-no-h1"] : [])]})).text));
    ok(again[0].errors.length === 1 && again[1].errors.length === 1 && again[2].errors.every(e => e.rule === "h1") && again[2].remarks.some(e => e.rule === "магазин не нужен" && /называлось уже дважды/.test(e.fix)), "what is common for the site and is not corrected in two checks becomes a remark; the page's own error stays an error");
    const own = mak.page, front = async html => { mak.page = path => path === "/" ? html : own(path); try { return (await checked(["/"], {}, "mak")).remarks.map(e => e.rule); } finally { mak.page = own; } };
    const MOVE = extra => "<style>@media(prefers-reduced-motion:no-preference){.pg h1{animation:up 1s both" + extra + "}@keyframes up{from{transform:translateY(40px)}}}</style>";
    const [still, scrolled, moving, below] = [await front(kit(H1)), await front(kit(MOVE(";animation-timeline:view()") + H1)), await front(kit(MOVE("") + H1)), await front(kit(MOVE("").replace(".pg h1{", ".pg .deep{") + H1 + '<p class="deep" style="margin-top:1500px">Внизу</p>'))];
    ok([still, scrolled, below].every(r => r.join() === "вид: первый экран стоит на месте") && !moving.length, "the front page of the kit must show its motion by itself at the first sight: " + JSON.stringify([still, scrolled, moving, below]));
    // --- a block of the kit changed by hand beside its sample ---
    const SAMPLE = '<!-- Поле -->\n<style>\n.big{background:#a33;color:#fff;padding:40px;animation:in 1s both}@keyframes in{from{transform:translateY(20px)}}.big h1{font-size:80px;font-family:"Prata",serif}.big img{width:100%;height:300px}\n</style>\n<section class="big"><h1>{{title!40: обещание}}</h1><img src="{{photo.src!@photo: фото}}" alt="{{photo.alt!40: что}}"></section>\n';
    const given = {title: "Хлеб на закваске", photo: {src: "/uploads/bread.png", alt: "Буханка"}}, blockHtml = composeBlock(parseSample(SAMPLE), given).html, sign = createHash("sha256").update(blockHtml).digest("hex").slice(0, 16);
    const shown = body => page('<div class="pg"><!-- sx:hero/pole ' + sign + " " + JSON.stringify({data: given}) + " -->\n" + body + '\n<!-- /sx:hero/pole --><p style="font-family:Prata">Печём каждое утро с семи часов.</p></div>', {header: KHEAD, head: "<style>main{max-width:none;padding:0}</style>"});
    const kitCode = {code: "site_build", files: ["base.css", "hero/pole.html"]};
    const beside = async (body, more = {}) => { const s = bare({}, "mak"), was = mak.page; s.run.bridge = async (op, {file}) => ({text: file === "hero/pole.html" ? SAMPLE : null}); Object.assign(s, more); mak.page = path => path === "/" ? shown(body) : was(path); try { return JSON.parse((await siteCheck(s, {pages: ["/"], compare: (html, path) => referencesOf(s, kitCode, html, path)})).text); } finally { mak.page = was; } };
    const losses = r => r.remarks.filter(e => e.rule === "вид: потеряно от образца").map(e => e.what).join();
    const pale = await beside(blockHtml.replace("background:#a33;color:#fff", "background:#fff;color:#222"));
    const [same, smooth, small, gone] = [await beside(blockHtml), await beside(blockHtml.replace("background:#a33;color:#fff", "color:#222").replace("animation:in 1s both", "")), await beside(blockHtml.replace("font-size:80px", "font-size:40px").replace('"Prata"', "Georgia").replace("width:100%;height:300px", "width:300px")), await beside(blockHtml, {composed: new Map([["/", ["hero/pole", "prices/menu"]]])})];
    ok(!losses(same) && /цвет поля был rgb\(170, 51, 51\), стал rgb\(255, 255, 255\)/.test(losses(pale)) && /^hero\/pole: цветное поле было \d+ % блока, стало 0 %; пропало движение$/.test(losses(smooth)), "a block as it was is not blamed; the field and the motion that are gone are named: " + losses(smooth));
    ok(/фото было \d+ % ширины экрана, стало \d+ %; заголовок был 80 px, стал 40; шрифт заголовка был Prata, стал Georgia/.test(losses(small)) && small.errors.some(e => e.rule === "системный шрифт" && /Georgia/.test(e.what)) && /prices\/menu: блока/.test(losses(gone)), "a smaller picture and heading, another font, a block that is gone; the system font on such a page is an error: " + losses(small));
    const before = rosa.requests.length, some = await checked(["/b-link", "/moved", "/logo.png", "/zzz"], {}), asked = rosa.requests.slice(before);
    ok(some.notChecked.length === 2 && some.notChecked.some(t => /\/moved — страница ведёт на другой адрес/.test(t)) && some.errors.some(e => /ошибка 404/.test(e.what) && e.where.includes("/zzz")), "a redirect and a file are «not checked», a page asked for that is not there is an error");
    ok(asked.every(q => q.path.startsWith("/tools/") || (q.method === "GET" && !q.headers.authorization)) && asked.some(q => q.headers["user-agent"] === phoneAgent("")), "only GET, no key to the pages, a phone is a phone for the site");
    const cut = await checked(["/", "/about", "/menu"], {pages: 2});
    ok(cut.notChecked.length === 1 && /больше 2 страниц/.test(cut.notChecked[0]), "more pages than allowed: named as not checked");
    // --- limits ---
    const s = bare({perRun: 1});
    await siteCheck(s, {pages: ["/"]});
    ok(/не больше 1 раз/.test((await siteCheck(s, {pages: ["/"]})).refused), "the number of checks of a run");
    const hungry = bare(); let asks = 0; hungry.options.browser.measure = () => ++asks > 1 ? 5000 : 100;
    const fat = JSON.parse((await siteCheck(hungry, {pages: ["/", "/about"]})).text);
    ok(fat.notChecked.length === 2 && fat.notChecked.every(t => /предел/.test(t)) && !fat.pages.length, "a browser over its memory is closed, the page is named, the check ends by itself");
    const late = bare(); late.run.deadlineAt = Date.now() + 6000;
    ok(JSON.parse((await siteCheck(late, {pages: ["/"]})).text).notChecked.some(t => /не хватило времени/.test(t)), "no time left: said so");
    }

    // --- whole runs ---
    if (!flag("part") || flag("part").startsWith("runs")) await start();
    const lineOf = r => r.finish.text.split("\n\n").at(-1), turns = r => Number(/ход (\d+)/.exec(r.finish.text)?.[1]);
    const looks = r => journal.filter(l => l.includes('"site.check"') && l.includes('"run":' + r.id + ","));
    // The directives of the test engine have no spaces: the page is taken from the site itself.
    const change = (id, body, later) => "#mcp=site_call:" + JSON.stringify({name: "cms_tree_update", arguments: {id, attributes: {description_full: body}}}).replace(/ /g, "\\u0020") + (later ? " #later=" + Buffer.from(later).toString("base64") : "");
    for (const p of [rosa, mak]) for (const id of [1, 2, 3]) p.pages.get(id).description_full = GOOD;

    const wide = GOOD + '<div class="wide" style="width:1700px">Широко</div>';
    if (part("runs-1")) {
    const clean = await go(change(2, GOOD.replace("с семи часов", "с шести часов")) + " #promptdump=p.txt");
    ok(turns(clean) === 1 && clean.finish.usage.calls === 1 && lineOf(clean) === "Проверка сайта: ошибок не найдено (1 страница, телефон и компьютер)." && looks(clean).length === 1, "a clean edit: one call of the model, one look, the line under the answer");
    ok(/## Проверка сайта/.test(prompt(clean)) && /site_check/.test(prompt(clean)) && clean.events.some(e => /Проверяю изменённые страницы/.test(e)), "the engine is told of the check, the person sees it in the progress");

    rosa.pages.get(2).description_full = GOOD + '<h1>Второй</h1><p style="color:#bbb">Бледно</p>';
    const older = await go(change(2, GOOD.replace("семи", "восьми") + '<h1>Второй</h1><p style="color:#bbb">Бледнее</p>'));
    ok(turns(older) === 1 && older.finish.usage.calls === 1 && /новых ошибок нет.*Кроме того, были и раньше 2 ошибки: .*h1/.test(lineOf(older)), "a text edited on a page with former errors costs nothing more; they are named as former: " + lineOf(older));

    rosa.pages.get(2).description_full = GOOD;
    const fixed = await go(change(2, wide, change(2, GOOD + "<p>Исправлено</p>")));
    ok(turns(fixed) === 2 && lineOf(fixed) === "Проверка сайта: ошибок не найдено (1 страница, телефон и компьютер)." && /Исправлено/.test(rosa.pages.get(2).description_full) && looks(fixed).length === 2 && fixed.events.some(e => /Исправляю ошибки, которые нашла проверка/.test(e)),
      "a new error: one more turn by itself, the engine corrects it, the page is checked again");
    rosa.pages.get(2).description_full = GOOD;
    const left = await go(change(2, wide));
    ok(turns(left) === 2 && /^Проверка сайта: осталась 1 ошибка: страница шире экрана[^;]*\(«Хлеб на закваске»\)\.$/.test(lineOf(left)) && /страница шире экрана/.test(lineOf(left)) && left.status === "succeeded", "not corrected: no third turn, the line says what is left: " + lineOf(left));
    }
    if (part("runs-2")) {
    const remark = await go(change(3, GOOD + '<div><button style="padding:0;height:20px">Купить</button></div>'));
    ok(turns(remark) === 1 && /ошибок не найдено/.test(lineOf(remark)), "a remark alone gives no turn");

    rosa.header = HEADER.replace("</nav>", '<a href="/~shop-cart">Корзина</a></nav>');
    const made = await go(write("cms_tree_create", {parent_id: 1, name: "Акции"}) + " " + change(3, GOOD));
    ok(turns(made) === 2 && /^Проверка сайта: осталась 1 ошибка: нет заголовка h1 .*Кроме того, была и раньше 1 ошибка: видны ссылки магазина/.test(lineOf(made)), "a new page: its own errors are new, those of the site's header are former: " + lineOf(made));
    rosa.header = null;
    for (const [id, p] of rosa.pages) if (p.name === "Акции") rosa.pages.delete(id);

    const css = await go("#mcp=site_call:" + JSON.stringify({name: "cms_theme_update", arguments: {id: 1, config: {css_code: "main{width:1700px;max-width:none}"}}}));
    ok(turns(css) === 2 && /страница шире экрана/.test(lineOf(css)) && /«Хлеб на закваске»/.test(lineOf(css)), "styles of the whole site: the main and an ordinary page are looked at: " + lineOf(css));
    rosa.theme.config.css_code = "body{margin:0}";

    }
    if (part("runs-3")) {
    const twice = await go(change(3, GOOD.replace("семи", "пяти")) + " " + call("site_check", {pages: ["/menu"]}));
    ok(looks(twice).length === 1 && /"result":"ошибок нет"/.test(twice.finish.text) && /ошибок не найдено/.test(lineOf(twice)), "checked by the engine after its last change: not looked at again");
    const idle = await go("Просто вопрос");
    ok(!/Проверка сайта/.test(idle.finish.text) && !looks(idle).length, "a run that has changed nothing is not checked");
    const many = await go(Array.from({length: 6}, (_, i) => call("browser_check", {viewport: i % 2 ? "phone" : "desktop", site_path: ["/", "/about", "/menu"][i >> 1], ...(i === 0 ? {full_page: true} : {})})).join(" ") + " " + call("browser_check", {viewport: "phone", site_path: "/", attach: false}));
    ok(many.finish.attachments.filter(a => a.kind === "screenshot").length === 4 && (many.finish.text.match(/browser_check=\{/g) ?? []).length === 7 && /не приложен: к одному ответу/.test(many.finish.text) && !/browser_check=ошибка/.test(many.finish.text), "seven looks: every one is shown to the engine, four go with the answer");
    ok(rosa.requests.some(q => q.path === "/" && /Mobile/.test(q.headers["user-agent"] ?? "")), "browser_check asks for the phone's page as a phone");

    // --- the other mode, a client, an older service ---
    rosa.pages.get(2).description_full = GOOD;
    const asks2 = await go(change(2, wide), {auto: false}), pressed = await press(asks2);
    ok(!/Проверка сайта:/.test(asks2.finish.text) && turns(pressed) >= 2 && /страница шире экрана/.test(lineOf(pressed)), "an action confirmed with the button is checked too");
    rosa.pages.get(2).description_full = GOOD;
    const oldWay = await go(change(2, GOOD), {auto: false}), oldDone = await press(oldWay, {oldService: true});
    ok(oldDone.status === "succeeded" && !/Проверка сайта/.test(oldDone.finish.text), "a service without the journal: as before, no check");

    // --- a stop and a restart in the middle ---
    const stop = order(change(3, GOOD) + "");
    await deliver(stop);
    await waitFor(() => stop.events.some(e => /Проверяю изменённые/.test(e)), 20000, "the check has begun");
    stop.cancel = true;
    await ended(stop);
    ok(stop.status === "canceled" && /Поручение остановлено/.test(stop.finish.text), "a stop during the check ends the run");
    const drained = order(change(3, wide) + " #sleep=20");
    await deliver(drained);
    await waitFor(() => drained.acts.some(a => a.state === "done"), 20000, "the change before a restart");
    await fetch(EXEC + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": BRIDGE}});
    await gone(executor);
    await start();
    drained.message = "Продолжи";
    await deliver(drained);
    await ended(drained);
    ok(drained.state.checkpoint.site.changed[0][0] === "/menu" && turns(drained) === 2 && /страница шире экрана/.test(lineOf(drained)) && looks(drained).length === 1, "after a restart the changed page is still checked; how it was is not known, so no turn of the model is spent: " + lineOf(drained));
    }
    ok(!journal.some(l => /"level":"error"/.test(l)) && ![...secrets].some(x => journal.some(l => l.includes(x))), "no errors and no keys in the journal");
  }
  console.log("OK: " + checks + " checks (" + MODE + ")");
} catch (error) { failed = error; }
if (executor && !failed) executor.kill("SIGKILL");
await over(failed);
