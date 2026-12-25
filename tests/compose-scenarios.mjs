/**
 * Pages made by the program (src/executor/compose.mjs): fields of a sample, wrong data, attempts to bring markup in with the data;
 * then, with the samples of the service, every block of every character with the shortest and the longest data on a phone and a computer.
 *
 *   node tests/compose-scenarios.mjs [--kit=<cms-ai-service>/knowledge/targets/quick_site/skills/site_build/files [--playwright=<module> --channel=chrome] [--shots=<folder>]]
 */
import {readFileSync, readdirSync, mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {createRequire} from "node:module";
import {parseSample, describeFields, renderSample, composePage, parseCharacter, palette, siteStyles, contrast, readable, typeset, words, address, picture, escape} from "../src/executor/compose.mjs";

const flag = name => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3);
let count = 0;
const ok = (yes, label) => { if (!yes) { console.error("FAILED: " + label); process.exit(1); } console.log("ok " + ++count + " — " + label); };

const SAMPLE = `<!-- Образец. Кому: всем -->
<style>
.x{color:red}
</style>
<section class="x"><h2>{{title!20: заголовок}}</h2><!--? note --><p>{{note 30: пояснение}}</p><!--/ note --><img src="{{photo.src!@photo: фото}}" alt="{{photo.alt!40: что на фото}}">
<ul><!--* rows 1-3 --><li id="r{{#1}}"{{#open}}><a href="{{href@link: куда}}">{{name!12: имя}}</a><!--? action --><a class="b" href="{{action.href!@link: адрес}}">{{action.text!10: действие}}</a><!--/ action --></li><!--/ rows --></ul><a href="tel:{{phone@tel: телефон}}">{{phone}}</a><i style="--n:{{title#length}}"></i><ol><!--* ways 0-2 --><li>{{text!20: дорога}}</li><!--/ ways --></ol></section>`;
const s = parseSample(SAMPLE), photo = {src: "/uploads/a.webp", alt: "Хлеб"}, base = {title: "Хлеб", photo, rows: [{name: "Ржаной"}]};
const said = data => renderSample(s, data).problems.map(p => p.field + ": " + p.what);
const html = data => { const r = renderSample(s, data); if (r.problems.length) throw new Error(JSON.stringify(r.problems)); return r.html; };

ok(JSON.stringify(describeFields(s.fields)) === JSON.stringify({title: "!≤20: заголовок", note: "≤30: пояснение", photo: {src: "!фото /uploads/…: фото", alt: "!≤40: что на фото"}, rows: ["1–3", {href: "адрес: куда", name: "!≤12: имя", action: {href: "адрес", text: "≤10: действие"}}], phone: "номер: телефон", ways: ["0–2", {text: "!≤20: дорога"}]}), "a sample tells its fields by itself");
ok(html(base) === '<section class="x"><h2>Хлеб</h2><img src="/uploads/a.webp" alt="Хлеб">\n<ul><li id="r1" open><a>Ржаной</a></li></ul><a></a><i style="--n:4"></i><ol></ol></section>', "an empty part goes away, an attribute of an empty address too: " + html(base));
const full = html({...base, note: "Каждый день", rows: [{name: "А", href: "/hleb"}, {name: "Б", action: {href: "#ceny", text: "Взять"}}], phone: "8 (495) 000-00-00", ways: ["Под арку", {text: "Налево"}]});
ok(full.includes("<p>Каждый день</p>") && full.includes('<li id="r1" open><a href="/hleb">А</a></li><li id="r2"><a>Б</a><a class="b" href="#ceny">Взять</a></li>') && full.includes('href="tel:+74950000000">8\u00a0(495)\u00a0000-00-00</a>') && full.includes("<li>Под\u00a0арку</li><li>Налево</li>".replace("Под\u00a0", "Под ")), "rows, addresses, a phone, a list of words: " + full);
ok(said({}).length >= 3 && said({}).some(t => t === "title: не заполнено: заголовок") && said({}).some(t => /^rows: нужен список, строк 1–3/.test(t)), "what is missing is named");
ok(said({...base, title: "Х".repeat(21)}).join() === "title: 21 знаков при пределе 20: сократи" && said({...base, rows: [1, 2, 3, 4].map(n => ({name: "n" + n}))}).join() === "rows: строк 4, а помещается от 1 до 3" && said({...base, rows: []}).length === 1, "too long and too many are refused, nothing is cut in silence");
ok(said({...base, subtitle: "x"}).join() === "subtitle: такого поля у блока нет" && said({...base, photo: {...photo, title: "x"}}).join() === "photo.title: такого поля у блока нет" && said({...base, rows: [{name: "a", price: "1"}]}).join() === "rows[1].price: такого поля у блока нет", "what has no place is named, at any depth");
ok(said({...base, rows: [{name: "a", action: {text: "Взять"}}]}).join() === "rows[1].action.href: не заполнено: адрес", "a part begun has to be finished");
ok(renderSample(s, {...base, title: ""}).html === "" && said([]).length && said(null).length && said("x").length && said({...base, title: {a: 1}}).length === 1 && said({...base, rows: ["x"]}).length === 1 && said({...base, rows: {length: 1}}).length === 1, "no half of a block; a wrong kind of value is a word, not a crash");
ok(said({...base, title: "Цена {{цена}}"}).join() === "title: осталась метка образца", "a mark left in the data");

// --- markup through the data ---
const EVIL = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' onmouseover='alert(1)", "</style><script>", "[sx]w=form[/sx]", "&lt;b&gt;", "<!--? x -->", "`{x}`"];
const long = parseSample('<style>\n.y{}\n</style><p title="{{title!200: т}}">{{title}}</p>');
ok(EVIL.every(t => { const out = renderSample(long, {title: t}).html; return out && !/[<>"'`[\]{}]/.test(out.replace(/^<p title="|">(?=[^>]*<\/p>$)|<\/p>$/g, "")) && !out.includes("&lt;b"); }), "text stays text: tags, quotes, signs of the site, comments of a sample");
const NO = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:x", "data:text/html,x", "https://evil.example/", "//evil.example", "/\\evil.example", "/a\" onclick=\"x", "/a b", "/~sxx/", "/cms/rest-api", "/../a", "/a?logout=1", "/%2f%2fevil.example", "tel:abc", "mailto:a@b", "mailto:a@b.ru?bcc=x@y.ru", "vbscript:x", "\u0000/a", "ftp://x", "http://t.me/zerno", "https://t.me/zerno?start=x", "https://t.me.evil.example/zerno", "https://evil.example/t.me/zerno", "https://x@t.me/zerno", "https://t.me:81/zerno", "https://wa.me/abc", "https://wa.me/79990000000?text=x", "https://vk.com/a..b", "https://t.me/", "https://t.me/a/../b", "https://vk.com/away.php?to=x", "https://max.ru/a#b"];
ok(NO.every(a => address(a) === null) && ["/", "/ceny", "/#ceny", "#ceny", "/наши-цены/", "tel:+74950000000", "mailto:a@b.ru", "https://wa.me/79990000000", "https://t.me/zerno_msk", "https://max.ru/u/abc", "https://vk.com/zerno.msk", "https://vk.me/zerno"].every(a => address(a) !== null), "addresses: only the site's pages, a phone, a letter, the named messengers: " + NO.filter(a => address(a) !== null) + ["/", "/ceny", "/#ceny", "#ceny", "/наши-цены/", "tel:+74950000000", "mailto:a@b.ru", "https://wa.me/79990000000", "https://t.me/zerno_msk", "https://max.ru/u/abc", "https://vk.com/zerno.msk", "https://vk.me/zerno"].filter(a => address(a) === null));
ok(["https://cdn.example/a.webp", "/uploads/../x.png", "/uploads/a.svg", "/photo/a.webp", "uploads/a.webp", "/uploads/a.webp?x", "/uploads//a.webp", "/uploads/a.webp\" onload=\"x"].every(a => picture(a) === null) && picture("/uploads/all/ab/c1.webp"), "pictures: only from the site's own store");
ok(said({...base, photo: {src: "x.png", alt: "a"}, rows: [{name: "a", href: "https://evil.example/x"}], phone: "нет"}).length === 3 && said({...base, phone: "1<b>2345"}).length === 1, "a wrong picture, address and phone are named");
ok(said({...base, __proto__: {title: "x"}}).length === 0 && renderSample(s, JSON.parse('{"__proto__":{"title":"x"}}')).problems.some(p => p.field === "title") && said({...base, constructor: "x"}).join() === "constructor: такого поля у блока нет", "what an object inherits is not data");
ok(words("а\u202eб\u200b в\n\tг\u0000") === "а б в г" && escape("[a]") === "&#91;a&#93;", "signs an eye does not see are not text");
ok(typeset("Из бетона в дом за 90 дней — без пыли") === "Из\u00a0бетона в\u00a0дом за\u00a090\u00a0дней\u00a0— без пыли" && typeset("от 9 000 ₽") === "от\u00a09\u00a0000\u00a0₽" && typeset("с электрооборудованием").includes("с "), "short words, dashes and units hold together, a long word is not made longer: " + JSON.stringify([typeset("Из бетона в дом за 90 дней — без пыли"), typeset("от 9 000 ₽")]));
ok(["{{title!20: a}}<!--* rows 1-2 -->x", "x<!--/ rows -->", "{{Title}}", "<!--? a --><!--* b 1-2 --><!--/ a -->"].every(t => { try { parseSample(t); return false; } catch { return true; } }), "a sample written wrong is refused");

// --- a page and colours ---
const kit = new Map([["hero/a", s], ["services/b", long], ["header/c", long]]), use = (name, data) => ({use: name, data});
const page = composePage([use("hero/a", {...base, title: "Электрооборудование"}), use("services/b", {title: "x"})], kit);
ok(!page.problems.length && page.html.startsWith('<div class="pg">\n<style>\n.x{color:red}') && page.html.includes('<h2 style="--long:19">'), "blocks in their order, each with its styles; a long word is told to the styles");
ok(composePage([use("services/b", {title: "x"}), use("hero/a", base)], kit).problems[0].what.includes("первым") && composePage([use("services/b", {title: "x"}), use("services/b", {title: "x"})], kit).problems[0].what.includes("уже есть") && composePage([use("header/c", {title: "x"})], kit).problems.length === 1 && composePage([null, 5, {}], kit).problems.length === 3 && composePage([], kit).problems.length === 1 && composePage([use("../x", {})], kit).problems.length === 1, "a wrong order, a repeat, a header among the blocks, rubbish: words, no page");
const character = parseCharacter('/* «Проба» — для проверки. Кому: всем\nfonts: Prata|Onest:wght@400;600\nfamilies: Prata, Onest\nhero: arc\nheader: line\nfooter: plain */\n.pg{--bg:#ffffff;--ink:#111111;--muted:#555555;--soft:#eeeeee;--accent:#1d4a3c;--on-accent:#ffffff;--display:"Prata"}\n');
ok(character.families.join() === "Prata,Onest" && !palette(character).problems.length && palette(character).colors.mark === "#1d4a3c", "a character is read");
const own = palette(character, {accent: "#ffd400"});
ok(!own.problems.length && own.colors["on-accent"] === "#111111" && contrast(own.colors.mark, "#ffffff") >= 4.5 && siteStyles("/* a */\n.pg{}", character, own.colors).includes("--accent:#ffd400"), "one colour of the person's is enough: what stands on it follows");
const pale = palette(character, {ink: "#bbbbbb"});
ok(pale.problems.length && /подойдёт ink #[0-9a-f]{6}/.test(pale.problems[0].what) && palette(character, {accent: "red"}).problems.length === 1 && palette(character, {accent: "#fff;}</style>"}).problems.length === 1 && palette(character, {x: "#ffffff"}).problems.length === 1 && contrast(readable("#bbbbbb", "#ffffff"), "#ffffff") >= 4.5, "pale letters are refused with a colour that will do; a colour is only a colour");

// --- the samples of the service ---
if (!flag("kit")) console.log("SKIP — samples of the service: no --kit");
else {
  const K = flag("kit"), dirs = readdirSync(K).filter(d => !/\.|^(motion|characters)$/.test(d)), read = f => readFileSync(join(K, f), "utf8");
  const samples = new Map(dirs.flatMap(d => readdirSync(join(K, d)).map(f => [d + "/" + f.replace(".html", ""), parseSample(read(d + "/" + f))])));
  const characters = readdirSync(join(K, "characters")).map(f => [f.replace(".css", ""), parseCharacter(read("characters/" + f))]);
  // Long words of real orders; a text of the very length the sample allows.
  const LONG = "Электрооборудование водоснабжение восстановительного перепланировка многоквартирного консультирование ";
  const text = (max, full) => { if (!full) return "Да"; let t = LONG.repeat(Math.ceil((max ?? 40) / LONG.length)).slice(0, max ?? 40); return max <= 22 ? "Электрооборудование".slice(0, max) : t.trim(); };
  const fill = (fields, full, need = name => true) => {
    const out = {}, put = (name, v) => { const path = name.split("."), key = path.pop(); let o = out; for (const p of path) o = o[p] ??= {}; o[key] = v; };
    for (const [name, f] of fields) {
      if (f.fields) { const n = full ? f.limit : f.min; if (n) put(name, Array.from({length: n}, () => fill(f.fields, full))); continue; }
      if (!full && !(f.required && (f.under ?? [[]]).some(u => !u.length))) continue;
      put(name, f.kind === "photo" ? "/uploads/photo/room.webp" : f.kind === "link" ? "/ceny" : f.kind === "tel" ? (full ? "+7 (495) 000-00-00" : "+74950000000") : f.kind === "email" ? "masterskaya.vosstanovleniya@example.ru" : /price/.test(name) ? (full ? "от 14 000 ₽".slice(0, f.max) : "0 ₽") : text(f.max, full));
    }
    return out;
  };
  const wrong = [...samples].flatMap(([name, x]) => [false, true].flatMap(full => renderSample(x, fill(x.fields, full)).problems.map(p => name + (full ? " max " : " min ") + p.field + " " + p.what)));
  ok(samples.size >= 28 && !wrong.length, samples.size + " samples are filled with the least and the most: " + wrong);
  ok([...samples].every(([, x]) => !/\{\{|<!--/.test(renderSample(x, fill(x.fields, true)).html + renderSample(x, fill(x.fields, false)).html)), "no marks of a sample are left on a page");
  ok(characters.length === 8 && characters.every(([, c]) => !palette(c).problems.length && c.fonts && c.families.length && samples.has("header/" + c.header) && samples.has("footer/" + c.footer) && c.hero.every(h => samples.has("hero/" + h)) && c.blocks.every(b => samples.has(b))), "eight characters: letters are read on every ground, what they advise exists: " + JSON.stringify(characters.flatMap(([n, c]) => palette(c).problems.map(p => n + " " + p.what))));
  if (!flag("playwright")) console.log("SKIP — pages in a browser: no --playwright");
  else {
    const browser = await createRequire(import.meta.url)(flag("playwright")).chromium.launch({channel: flag("channel") ?? undefined}), found = [];
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    if (flag("shots")) mkdirSync(flag("shots"), {recursive: true});
    try {
      await Promise.all(characters.map(async ([name, c]) => {
        for (const full of [false, true]) {
          const one = x => { const r = renderSample(x, fill(x.fields, full)); return "<style>" + r.css + "</style>" + composePage([{use: "a/b", data: fill(x.fields, full)}], new Map([["a/b", x]])).html.replace(/^<div class="pg">|<\/div>\s*$/g, ""); };
          const shell = [...samples].filter(([n]) => /^(header|footer)\//.test(n)).map(([, x]) => one(x)).join(""), blocks = [...samples].filter(([n]) => !/^(header|footer)\//.test(n)).map(([n, x]) => '<div data-block="' + n + '">' + one(x) + "</div>").join("");
          const doc = '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?' + c.fonts.split("|").map(f => "family=" + f).join("&") + '"><style>body{margin:0}' + siteStyles(read("base.css"), c, palette(c).colors) + "</style>" + shell + '<div class="pg">' + blocks + "</div>";
          if (flag("shots")) writeFileSync(join(flag("shots"), name + (full ? "-max" : "-min") + ".html"), doc.replaceAll("/uploads/photo/", "/photo/"));
          for (const [view, width] of [["phone", 360], ["pc", 1366]]) {
            const p = await (await browser.newContext({viewport: {width, height: 800}, reducedMotion: "reduce"})).newPage();
            await p.route("**/uploads/**", r => r.fulfill({body: png, contentType: "image/png"}));
            await p.route("http://site.test/", r => r.fulfill({body: doc, contentType: "text/html; charset=utf-8"}));
            await p.goto("http://site.test/", {waitUntil: "load"}); await p.evaluate(() => document.fonts.ready);
            const bad = await p.evaluate(families => {
              const out = []; scrollTo(60, 0); if (scrollX > 1) out.push("sideways " + [...document.querySelectorAll(".pg *")].filter(e => e.getBoundingClientRect().right + scrollX > innerWidth + 2).slice(0, 2).map(e => e.className || e.localName)); scrollTo(0, 0);
              const at = e => e.closest("[data-block]")?.dataset.block ?? e.closest("header,footer")?.className;
              for (const h of document.querySelectorAll(".pg :is(h1,h2,h3,legend)")) {
                const walk = document.createTreeWalker(h, 4);
                for (let t; (t = walk.nextNode());) for (const m of t.data.matchAll(/[^\s\u00a0-]{2,}/g)) { const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length); if (new Set([...r.getClientRects()].map(c => Math.round(c.top))).size > 1) out.push(at(h) + ": broken " + m[0]); }
              }
              for (const e of document.querySelectorAll(".pg :is(h1,h2,h3,p,dt,dd,li,b,i,span,a,summary,blockquote,label)")) { if (e.closest("ul[tabindex],.film ul,.hc nav") || !e.checkVisibility() || !e.textContent.trim() || e.matches(".giant,.link")) continue; const b = e.getBoundingClientRect(); if (b.width && (b.right > innerWidth + 1 || b.left < -1)) out.push(at(e) + ": out of the screen " + e.localName + "." + e.className + " " + e.textContent.trim().slice(0, 20)); }
              for (const e of document.querySelectorAll(".pg *")) if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && !e.matches(".rub") && e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 16) out.push(at(e) + ": small letters " + getComputedStyle(e).fontSize + " " + e.textContent.trim().slice(0, 20));
              if (!document.fonts.check("20px '" + families[0] + "'", "Жы")) out.push("no font " + families[0]);
              return [...new Set(out)].slice(0, 12);
            }, c.families);
            found.push(...bad.map(b => name + (full ? " max " : " min ") + view + " " + b));
            const tall = await p.evaluate(() => document.documentElement.scrollHeight);
            if (flag("shots")) for (let y = 0, n = 1; y < tall; y += 9000, n++) await p.screenshot({path: join(flag("shots"), name + (full ? "-max-" : "-min-") + view + "-" + n + ".jpg"), type: "jpeg", quality: 60, fullPage: true, clip: {x: 0, y, width, height: Math.min(9000, tall - y)}});
            await p.context().close();
          }
        }
      }));
    } finally { await browser.close(); }
    if (found.length) console.error(found.join("\n"));
    ok(!found.length, "every block in every character, the least and the most of data, phone and computer: nothing broken, nothing out of the screen");
  }
}
console.log("OK: " + count + " checks");
