/**
 * Scripts of the pages of a site (README, «Скрипты страниц»): a file of the draft named in a page becomes a mark with its fingerprint, a refused one goes back to
 * the engine twice and then the page is written without it, pages with lists of the theme get none, the way back brings the former script, the check looks at the page as a
 * guest sees it with the script and without. The bench — approval-bench.mjs, the platform that wakes the marks is a double.
 *
 *   node tests/script-scenarios.mjs [--part=write|look] [--playwright=<module> --channel=chrome] [--rules=<address>]
 *
 * --rules — the real rules of skeeks/cms-hosting (tests/site-rules-http.php there) in place of the double. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {createHash} from "node:crypto";
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {answerActs, call, checks, draft, executor, flag, go, gone, ok, over, page, press, revert, rosa, sites, start, write} from "./approval-bench.mjs";
import {MARK, draftScripts, fingerprint, judgeScripts, liveScripts, withoutScripts} from "../src/executor/page-scripts.mjs";
import {normalizeCheck, siteCheck} from "../src/executor/site-check.mjs";
import {siteFetch} from "../src/executor/targets.mjs";
import {typeset} from "../src/executor/typeset.mjs";

const part = name => !flag("part") || flag("part") === name;
const CALC = 'const form = document.querySelector("[data-calc]");\nif (form) {\n  const sum = form.querySelector("[data-sum]");\n  form.addEventListener("input", () => { sum.textContent = String(Number(form.querySelector("[name=area]").value) * 900); });\n}\n';
const BAD = 'const a = 1;\nlocation.href = "/x";\n';
const BODY = '<h1>Кухни</h1><p>Делаем кухни из дуба 5 лет.</p><p><a href="tel:+74950000000">+7 495 000-00-00</a></p><div data-calc><input name="area" type="number"><output data-sum>от 900 ₽</output></div>';
const TAG = name => '<script src="script:' + name + '"></script>';

/** What the rules say of scripts: the double, or the real ones by HTTP. */
const judge = async data => {
  const page = /^cms_tree_(create|update)$/.test(data.tool), html = String(data.args.attributes?.description_full ?? "");
  if (flag("rules")) {
    if (!/\.js$/.test(data.file?.name ?? "") && !(page && /<script/.test(html))) return null;
    const now = data.now && {...data.now, published: true};
    const said = await (await fetch(flag("rules"), {method: "POST", body: JSON.stringify({action: {tool: data.tool, args: data.args, now, parent: data.parent, file: data.file, scripts: data.scripts ?? []}, context: {url: "https://rosa.example", address: sites.origin("rosa"), made: []}})})).json();
    return said.decision === "do" ? null : said;
  }
  if (/\.js$/.test(data.file?.name ?? "")) return /location/.test(data.file.text ?? "location") ? {decision: "ask", reason: "Скрипт, строка 2: «location» скрипту закрыто.", title: "Файл"} : null;
  const marks = [...html.matchAll(MARK)];
  if (page && /<script/.test(html) && !(marks.length && marks.every(([, src, print]) => (data.scripts ?? []).some(s => s.src === src && fingerprint(s.text) === print)))) return {decision: "ask", reason: "На странице есть скрипт, текст которого проверить не удалось.", title: "Раздел"};
  return null;
};
/** The first order of a chat makes its folder, the files are put there by hand: texts of a directive have no spaces. */
async function chatWith(files) {
  const first = await go("#sleep=0");
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(draft(first), name, ".."), {recursive: true}); writeFileSync(join(draft(first), name), text); }
  return first;
}
const said = json => JSON.stringify(json).replace(/ /g, "\\u0020");
const put = (id, html, more = {}) => "#mcp=site_call:" + said({name: "cms_tree_update", arguments: {id, attributes: {description_full: html, view_file: "html-content", ...more}}});
const run = (chat, text, more = {}) => go(text, {chat: chat.chat, scripts: true, judge, brief: undefined, ...more});
const now = id => rosa.pages.get(id).description_full;

/** The platform (cms-quick-sites, PageScripts) for a guest: marks wake when their fingerprints meet the files. */
const wake = html => { const good = [...html.matchAll(MARK)].every(([, src, print]) => rosa.files.has(src) && fingerprint(rosa.files.get(src)) === print); return good ? html.replace(MARK, '<script src="$1" integrity="$2" defer></script>') : html; };
const around = body => '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Кухни из дуба</title><meta name="description" content="Кухни на заказ"><style>body{margin:0;padding:16px;font:16px/1.5 sans-serif;color:#222;background:#fff}a,button{display:inline-block;padding:14px}input{padding:12px}</style></head><body>' + body + "</body></html>";

let failed = null;
try {
  if (part("write")) {
    // ---------- words only ----------
    const mark = '<script type="text/sx-page" src="/uploads/a.js" integrity="' + fingerprint("x") + '"></script>';
    ok(typeset("<p>5 лет</p>" + mark).endsWith(mark) && fingerprint(CALC) === "sha384-" + createHash("sha384").update(CALC).digest("base64"), "a mark passes the typography of the program letter for letter");
    const live = wake(mark.replace("/uploads/a.js", "/uploads/none.js"));
    ok(live.includes("text/sx-page") && liveScripts('<script src="/uploads/a.js" integrity="' + fingerprint("x") + '" defer></script><script src="/uploads/b.js"></script>').size === 1 && withoutScripts('<p>a</p><script src="/uploads/a.js" defer></script>') === "<p>a</p>", "a script of the page is told from any other by its notation");
    ok(draftScripts(TAG("js/calc.js"), "/p/") === '<script src="/p/js/calc.js" defer></script>', "a page of the draft is shown with the file beside it");
    await start();

    // ---------- the road of a script ----------
    const id = page(rosa, "kuhni"), chat = await chatWith({"calc.js": CALC, "bad.js": BAD, "bad2.js": BAD + "//2", "bad3.js": BAD + "//3", "two.js": "const b = 2;\n", "big.js": "//" + "x".repeat(31000), "page.html": BODY + TAG("calc.js"), "code.html": BODY + "<script>let a=1</script>"});
    const before = now(id), made = await run(chat, put(id, BODY + TAG("calc.js")));
    const [, src, print] = [...now(id).matchAll(MARK)][0] ?? [];
    ok(src && print === fingerprint(CALC) && rosa.files.get(src)?.toString("utf8") === CALC && !now(id).includes("script:"), "the file is on the site, the page has the mark with its own fingerprint");
    ok(answerActs(made).map(a => a.tool).join() === "cms_storage_file_upload,cms_tree_update" && !made.finish.pending && made.intents[0].file.text === CALC && made.intents[0].check === true && made.intents[1].scripts?.[0]?.text === CALC, "the rules get the text of the file and of the page's script; nobody is asked");
    const edited = await run(chat, put(id, now(id).replace("дуба", "бука")));
    ok(now(id).includes("бука") && now(id).includes(src) && edited.intents.length === 1 && edited.intents[0].scripts[0].text === CALC, "a page with a script is edited: its text is read from the site, the script stays");
    const uploads = rosa.uploads.length, twice = await run(chat, put(id, BODY + TAG("two.js") + TAG("two.js") + TAG("calc.js")));
    ok([...now(id).matchAll(MARK)].length === 2 && rosa.uploads.length === uploads + 2 && twice.status === "succeeded", "two scripts, one of them named twice — one mark each");

    // ---------- the way back ----------
    await revert(twice);
    ok(now(id).includes(src) && [...now(id).matchAll(MARK)].length === 1 && rosa.files.has(src), "«Вернуть как было» brings the former script back, its file is still there");
    await revert(edited); await revert(made);
    ok(now(id) === before, "taken back to the end: the page had no script");
    await run(chat, "#mcp=site_publish:" + said({path: "page.html", tree_id: id}));
    ok([...now(id).matchAll(MARK)].length === 1, "the same by a page of the draft (site_publish)");

    // ---------- refusals go to the engine ----------
    rosa.pages.get(id).description_full = "было";
    const once = await run(chat, put(id, BODY + TAG("bad.js")));
    ok(now(id) === "было" && !once.finish.pending && !answerActs(once).length && /строка 2: .*location.*две попытки/.test(once.finish.text), "a script that did not pass: the page is not written, the engine is told the line, the person is not asked");
    const three = await run(chat, [put(id, BODY + TAG("bad.js")), put(id, BODY + TAG("bad2.js")), put(id, BODY + TAG("bad3.js")), put(id, BODY + "<p>ещё</p>" + TAG("calc.js"))].join(" "));
    ok(/две попытки/.test(three.finish.text) && /последняя попытка/.test(three.finish.text) && /в третий раз/.test(three.finish.text) && now(id) === BODY.replace(/5 лет/, "5&nbsp;лет").replace("900 ₽", "900&nbsp;₽") + "<p>ещё</p>" && !three.finish.pending, "corrected twice, the third time the page is written without it, and no more scripts in this order: " + now(id).slice(-60));
    const mended = await run(chat, [put(id, BODY + TAG("bad.js")), put(id, BODY + TAG("calc.js"))].join(" "));
    ok([...now(id).matchAll(MARK)].length === 1 && mended.status === "succeeded", "corrected at once: the page has its script");

    // ---------- where it is not put ----------
    const was = now(id), no = async (text, more) => { const r = await run(chat, text, more); return !answerActs(r).length && !r.finish.pending && now(id) === was ? r.finish.text : "записано: " + r.finish.text; };
    ok(/перестанет догружаться/.test(await no(put(id, BODY + "[sx]w=products&limit=8[/sx]" + TAG("calc.js")))) && /html-content/.test(await no(put(id, BODY + TAG("calc.js"), {view_file: "text"}))), "a page with a list of the theme, or a page the theme makes itself, gets no script");
    rosa.pages.get(id).view_file = "home"; const home = await no("#mcp=site_publish:" + said({path: "page.html", tree_id: id})); rosa.pages.get(id).view_file = "html-content";
    ok(/html-content/.test(home), "how the page is shown now is asked of the site");
    await run(chat, put(id, BODY + "[sx]w=form&form_code=callback[/sx]" + TAG("calc.js")));
    ok([...now(id).matchAll(MARK)].length === 1 && now(id).includes("w=form"), "the site's own form is no hindrance");
    rosa.pages.get(id).description_full = was;
    ok(/не в шапку/.test(await no("#mcp=site_call:" + said({name: "cms_theme_update", arguments: {id: 1, config: {header_custom_html: "<header></header>" + TAG("calc.js")}}}))), "not in the header");
    ok(/вынеси его в файл/.test(await no("#mcp=site_publish:" + said({path: "code.html", tree_id: id}))) && /отдельно не отправляй/.test(await no("#mcp=site_publish:" + said({path: "calc.js"}))), "its own code in the markup and a file by itself: told how to do it");
    ok(/больше 30 КБ/.test(await no(put(id, BODY + TAG("big.js")))) && /нет в рабочей папке/.test(await no(put(id, BODY + TAG("none.js")))) && /не путь/.test(await no(put(id, BODY + TAG("../../x.js")))) && /нужен файл \.js/.test(await no(put(id, BODY + '<script src="script:page.html"></script><i>script:a.js</i>'))), "a large file, a missing one, a way out of the folder, another kind of file");
    const counter = await run(chat, put(id, BODY + '<script src="https://mc.yandex.ru/metrika/tag.js"></script>'));
    ok(counter.finish.pending?.tool === "cms_tree_update" && now(id) === was, "a counter from elsewhere is asked of the person as before");

    // ---------- with those who know nothing of it ----------
    const old = await run(chat, put(id, BODY + TAG("calc.js")), {scripts: false});
    ok(/Скриптов у этого сайта нет/.test(old.finish.text) && now(id) === was, "a service that offers no scripts: the word never reaches the site");
    const kept = await run(chat, put(id, was.replace("кухни", "шкафы")), {scripts: false});
    ok(kept.intents.at(-1).scripts?.length === 1 && now(id).includes("шкафы"), "a page made with a script earlier is still edited there");
    const asks = await go(put(id, BODY + TAG("calc.js")), {auto: false, scripts: true, judge});
    ok(/только в режиме/.test(asks.finish.text) && !asks.finish.pending, "in the mode of asking it is said before anything is proposed");
    const risky = await run(chat, put(id, BODY + "<p>risky</p>" + TAG("calc.js"))), waiting = risky.finish.pending;
    ok(waiting?.tool === "cms_tree_update" && JSON.stringify(waiting.args).includes("text/sx-page") && !JSON.stringify(waiting.args).includes("script:"), "a page the person is asked about for another reason is proposed with the mark itself");
    await press(risky);
    ok(now(id).includes("risky") && [...now(id).matchAll(MARK)].length === 1, "and is written so after the button");
  }

  if (part("look")) {
    // ---------- judged by facts ----------
    const link = (raw, shown = true) => ({raw, shown}), F = (links, text = "а".repeat(100), h1 = ["К"]) => ({links, text, h1, forms: []}), at = {page: "/", view: "phone"}, rules = (a, b) => judgeScripts(a, b, at).map(f => f.what);
    ok(!rules(F([link("tel:+7")]), F([link("tel:+7")])).length && !rules(F([link("/contacts")]), F([link("/contacts")])).length, "whole without its script: nothing to say");
    ok(/не видно связи/.test(rules(F([link("tel:+7")]), F([link("tel:+7", false)]))) && /прячет связь/.test(rules(F([]), F([link("mailto:a@b.ru")]))) && /нет связи/.test(rules(F([]), F([]))) && /% текста/.test(rules(F([link("tel:1")]), F([link("tel:1")], "а".repeat(50)))) && /нет заголовка/.test(rules(F([link("tel:1")]), F([link("tel:1")], undefined, []))), "each trouble by its own words");

    if (!flag("playwright")) console.log("SKIP — pages in a browser: no --playwright");
    else {
      const files = {calc: CALC, hide: 'document.querySelector("a").hidden = true;\n', text: 'const box = document.querySelector("[data-text]");\nbox.textContent = "Кухни из дуба с доставкой и сборкой по городу. ".repeat(8);\n', fall: 'const el = document.querySelector("#none");\nel.textContent = "x";\n', show: 'document.querySelector("[data-tel]").hidden = false;\n'};
      const of = name => { const src = "/uploads/" + name + ".js"; rosa.files.set(src, Buffer.from(files[name])); return '<script type="text/sx-page" src="' + src + '" integrity="' + fingerprint(files[name]) + '"></script>'; };
      const pages = {"/good": BODY + of("calc"), "/hide": BODY + of("hide"), "/text": BODY + "<p data-text></p>" + of("text"), "/fall": BODY + of("fall"), "/show": BODY.replace("<a ", "<a hidden data-tel ").replace("<a hidden", '<a style="" hidden') + "<style>[hidden]{display:none!important}</style>" + of("show"),
        "/asleep": BODY + of("calc").replace(/sha384-..../, "sha384-AAAA"), "/none": BODY.replace("tel:+74950000000", "/price") + of("calc")};
      pages["/hide"] += "<style>[hidden]{display:none!important}</style>";
      const asked = [];
      rosa.page = path => { asked.push(path); return pages[path] ? around(wake(pages[path])) : null; };
      const origin = sites.origin("rosa"), key = sites.issue("rosa", "bare", 3600).key;
      const s = {site: {url: "https://rosa.example"}, options: {browser: {playwright: flag("playwright"), channel: flag("channel") ?? "", check: normalizeCheck({}, [])}}, run: {id: 1, deadlineAt: Date.now() + 3600000, checkStop() {}, service: {sites: {stand: true}}, targets: {site: {origin}}, log: {info() {}, warn() {}},
        call: async (target, path, args) => (await (await siteFetch(origin + "/cms/rest-api" + path, {method: "POST", headers: {authorization: "Bearer " + key}, body: JSON.stringify(args), stand: true})).json())}};
      const got = JSON.parse((await siteCheck(s, {pages: Object.keys(pages)})).text), found = path => got.errors.filter(e => e.where.includes(path) && /скрипт/.test(e.rule)).map(e => e.what).join(" | "), notes = got.remarks.filter(e => e.rule === "скрипт");
      ok(!got.notChecked?.length && !found("/good") && asked.includes("/uploads/calc.js"), "a good page: the script is loaded as a guest loads it, nothing is found: " + found("/good"));
      ok(/скрипт прячет связь/.test(found("/hide")), "the script hides the phone");
      ok(/видно только \d+ % текста/.test(found("/text")), "the text is brought by the script");
      ok(/ошибка скрипта/.test(found("/fall")), "the script falls");
      ok(/без скрипта не видно связи/.test(found("/show")), "the phone is seen only with the script");
      ok(/нет связи/.test(found("/none")), "no way to get in touch without the script");
      ok(!found("/asleep") && notes.length === 1 && notes[0].where.includes("/asleep") && /не включил/.test(notes[0].what), "a mark the site has left asleep is a remark");
      rosa.page = null;
    }
  }
} catch (error) { failed = error; }
if (executor) { executor.kill(); await gone(executor); }
if (!failed) console.log("OK: " + checks + " checks");
await over(failed);
