/**
 * The way back of changes of a site (step З8-2): «Вернуть как было» (contract 4) for every kind of change, from both modes and after
 * the button; fields changed by somebody else; stops, crashes and lost answers; a page broken by a change goes back at once; pictures
 * made ready for a page. The bench — approval-bench.mjs.
 *
 *   node tests/revert-scenarios.mjs [--mode=none|linux] [--python=python3]
 *
 * In WSL run it from a copy in the Linux file system. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {spawnSync} from "node:child_process";
import {readFileSync, unlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {print} from "../src/executor/acts.mjs";
import {imageInfo} from "../src/images/index.mjs";
import {EXEC, MODE, PYTHON, ROOT, answerActs, call, checks, deliver, draft, ended, executor, go, gone, mak, ok, order, over, page, press, prompt, revert, rosa, sleep, start, text, waitFor, write, writes} from "./approval-bench.mjs";

const copy = site => JSON.stringify([[...site.pages], site.theme, [...site.elements], [...site.phones]]);
const backs = r => answerActs(r).map(a => a.back?.state ?? null).join();
const update = (id, attributes, more = {}) => write("cms_tree_update", {id, attributes, ...more});
const news = (site, more = {}) => { const id = 600 + site.elements.size; site.elements.set(id, {id, content_id: 1, name: "Новость " + id, active: "Y", published: true, url: "https://x/news/" + id, image_id: null, image_ids: [], description_full: "была", ...more}); return id; };
/** A picture made by Pillow, base64. */
const picture = (code, name) => {
  const made = spawnSync(PYTHON, ["-c", "import sys,io,os\nfrom PIL import Image,ImageDraw\nout=io.BytesIO()\n" + code + "\nsys.stdout.buffer.write(out.getvalue())"], {maxBuffer: 80 * 1048576});
  if (made.status) throw new Error("picture " + name + ": " + made.stderr);
  return made.stdout;
};
const probe = (content, code) => { const r = spawnSync(PYTHON, ["-c", "import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()))\nprint(" + code + ")"], {input: content}); return String(r.stdout).trim(); };
const upload = (filename, content) => write("cms_storage_file_upload", {filename, base64: content.toString("base64")});
let failed = null;
try {
  await start();
  ok((await deliver(order("x"), {version: 4})).status === 400 && (await deliver(order("x"), {action: "revert"})).status === 400 && (await deliver(order("x"), {version: 4, action: "revert", approval: "auto"})).status === 400, "contract 4 and its action must agree");

  // ---------- the round: everything the assistant writes goes back ----------
  const P = Object.fromEntries(["texts", "chain", "address", "ask", "press", "foreign", "same", "older", "stop", "fall", "lost", "rights"].map(name => [name, page(rosa, name)]));
  Object.assign(rosa.pages.get(P.address), {redirect: "https://old.example/x", view_file: "text", priority: 300, properties: {color: "red"}});
  const N = news(rosa);
  const was = copy(rosa);
  const round = await go([update(P.texts, {description_full: "<h1>Новый</h1>", meta_title: "t", is_index: 0}, {name: "Имя", publish: false}), update(P.chain, text("1")), update(P.chain, text("2")), update(P.chain, {meta_title: "m"}), update(P.chain, text("3")),
    update(P.address, {code: "novyi", view_file: "html-content", tree_type_id: 5, priority: 1}, {properties: {color: "blue"}}), write("cms_theme_update", {id: 1, config: {css_code: "b{}", main_theme_color1: "#fff", header: "custom"}}),
    write("cms_content_element_update", {id: N, name: "Другая", attributes: text("стала"), publish: false}), write("cms_site_phone_update", {id: 7, value: "+7", name: "Новый"})].join(" "));
  ok(answerActs(round).length === 9 && answerActs(round).every(a => a.state === "done" && a.reported.way === "back") && copy(rosa) !== was, "nine changes of six records are made");
  const count = rosa.writes.length;
  const back = await revert(round);
  // The address: the double keeps the path a section was opened by.
  rosa.pages.get(P.address).path = "/p" + P.address;
  const now = JSON.parse(copy(rosa)), before = JSON.parse(was);
  delete now[0].find(([id]) => id === P.address)[1].code;
  ok(back.status === "succeeded" && backs(round) === Array(9).fill("done").join(), "all of them are taken back");
  const normal = value => JSON.stringify(value.map(part => Array.isArray(part) ? part.map(([id, r]) => [id, Object.fromEntries(Object.entries({active: "Y", is_index: 1, tree_type_id: 2, view_file: "html-content", priority: 100, meta_title: null, ...r}).sort())]) : part));
  if (normal(now) !== normal(before)) { const x = normal(before), y = normal(now); let i = 0; while (x[i] === y[i]) i++; console.log("было  ", x.slice(Math.max(0, i - 80), i + 160), "\nстало ", y.slice(Math.max(0, i - 80), i + 160)); }
  ok(normal(now) === normal(before), "every field of every record is as it was before, settings of the theme that were not saved are gone");
  ok(rosa.writes.length - count === 6, "one write for a record, however many times it was changed");
  ok(back.asked.map(ids => ids.length).join() === "1,1,1,1,4,1" && back.bodies.every(b => !b.includes("Мы открылись")), "the latest first; no texts of the site go to the service");
  ok(!back.ops.some(op => ["get", "bindEngine", "agentAct", "workspaceIndex", "file"].includes(op)) && back.finish.usage === undefined, "no engine, no chat, no folder: only the journal");
  const again = await revert(round);
  ok(again.status === "succeeded" && !again.asked.length && rosa.writes.length - count === 6, "a second press finds nothing to do");

  // ---------- pages, news and contacts that were not there ----------
  const maked = await go([write("cms_tree_create", {parent_id: 1, name: "Акция", attributes: text("a")}), write("cms_content_element_create", {content_id: 1, name: "Свежая", publish: true}), write("cms_site_phone_create", {value: "+71"}), upload("a.svg", Buffer.from("<svg/>"))].join(" "));
  const made = [...rosa.pages.values()].find(p => p.name === "Акция"), fresh = [...rosa.elements.values()].find(e => e.name === "Свежая");
  const opened = await go(update(made.id, {is_index: 1, description_full: "b"}, {publish: true}), {chat: maked.chat});
  const files = rosa.files.size;
  ok(answerActs(maked).map(a => a.reported.way).join() === "hide,hide,stay,stay", "the journal knows what can be taken off and what stays");
  await revert(maked);
  ok(backs(maked).startsWith("changed,done") && made.active === "Y" && !fresh.published, "a page published by a later order is not touched; the news is taken off");
  await revert(opened); await revert(maked);
  ok(backs(opened) === "done" && backs(maked).startsWith("done,done,,") && made.active === "N" && Number(made.is_index) === 0 && made.description_full === "a" && [...rosa.phones.values()].some(p => p.value === "+71") && rosa.files.size === files, "taken back one after the other: the page is off and closed to search; the phone and the file stay");
  const both = await go(write("cms_tree_create", {parent_id: 1, name: "Сразу", attributes: text("a")}) + " " + write("cms_content_element_create", {content_id: 1, name: "Правленая", publish: true}));
  const s1 = [...rosa.pages.values()].find(p => p.name === "Сразу"), s2 = [...rosa.elements.values()].find(e => e.name === "Правленая");
  Object.assign(s1, {active: "Y", is_index: 1}); s2.name = "Правленая человеком";
  await revert(both);
  ok(backs(both) === "changed,changed" && s1.active === "Y" && s2.published && /публикация/.test(answerActs(both)[0].back.reason) && /название/.test(answerActs(both)[1].back.reason), "a new page somebody has worked on since is left as it is, and why is said");

  // ---------- pictures: the site deletes a replaced one ----------
  const [a, b, c] = ["a", "b", "c"].map((name, i) => { const id = 9000 + i, src = "/uploads/" + name + ".png", content = Buffer.from("картинка " + name); rosa.files.set(src, content); rosa.uploads.push({id, priority: 300 - i * 100, original_name: name + ".png", size: content.length, src, url: src}); return id; });
  const pic = page(rosa, "картинка"), gallery = news(rosa, {image_id: a, image_ids: [c, b]});
  rosa.pages.get(pic).image_id = null;
  const own = {id: 9010, original_name: "own.png", size: 4, src: "/uploads/own.png", url: "/uploads/own.png"}; rosa.uploads.push(own); rosa.files.set(own.src, Buffer.from("mine")); rosa.pages.get(pic).image_id = own.id;
  for (const id of [9020, 9021, 9022]) { rosa.uploads.push({id, original_name: id + ".png", size: 3, src: "/uploads/" + id, url: "/uploads/" + id}); rosa.files.set("/uploads/" + id, Buffer.from("new")); }
  const images = await go(update(pic, {image_id: 9020}) + " " + update(pic, {image_id: 9021}) + " " + write("cms_content_element_update", {id: gallery, attributes: {image_id: 9022, image_ids: [b]}}));
  ok(!rosa.uploads.some(f => [own.id, a, c].includes(f.id)), "the replaced pictures are gone from the site");
  await revert(images);
  const named = id => { const f = rosa.uploads.find(x => x.id === id); return f && f.original_name + "=" + rosa.files.get(f.src); };
  ok(backs(images) === "done,done,done" && named(rosa.pages.get(pic).image_id) === "own.png=mine" && named(rosa.elements.get(gallery).image_id) === "a.png=картинка a" && rosa.elements.get(gallery).image_ids.map(named).join() === "c.png=картинка c,b.png=картинка b", "the same pictures are back under other numbers, the gallery in its order");

  const turned = news(rosa, {image_ids: [9101, 9102]});
  for (const [i, id] of [9101, 9102].entries()) { rosa.uploads.push({id, priority: 100 * (i + 1), original_name: id + ".png", size: 3, src: "/uploads/" + id, url: "/uploads/" + id}); rosa.files.set("/uploads/" + id, Buffer.from("two")); }
  rosa.elements.get(turned).image_id = 9103; rosa.uploads.push({id: 9103, original_name: "m.png", size: 3, src: "/uploads/9103", url: "/uploads/9103"});
  const order2 = await go(write("cms_content_element_update", {id: turned, attributes: {image_id: 9103, image_ids: [9102, 9101]}}));
  ok(rosa.elements.get(turned).image_ids.join() === "9102,9101", "the gallery is turned over");
  await revert(order2);
  ok(backs(order2) === "done" && rosa.elements.get(turned).image_ids.join() === "9101,9102", "the former order is back, though the site does not show it in the record");

  // ---------- somebody else ----------
  const foreign = await go(update(P.foreign, {description_full: "стало", meta_title: "t"}) + " " + update(P.same, text("стало")) + " " + write("cms_theme_update", {id: 1, config: {css_code: "z{}", footer: "custom"}}));
  Object.assign(rosa.pages.get(P.foreign), {name: "Человек", meta_title: "человека"}); rosa.pages.get(P.same).description_full = "человека"; rosa.theme.config.css_code = "human{}"; rosa.theme.config.logo = "/l.png";
  await revert(foreign);
  const f = rosa.pages.get(P.foreign), reasons = answerActs(foreign).map(x => x.back.reason);
  ok(backs(foreign) === "partial,changed,partial" && f.description_full === "было" && f.name === "Человек" && f.meta_title === "человека" && rosa.pages.get(P.same).description_full === "человека" && rosa.theme.config.css_code === "human{}" && rosa.theme.config.logo === "/l.png" && !("footer" in rosa.theme.config),
    "field by field: another field changed by a person does not hinder and is not lost, the same field stays the person's");
  ok(/данные для поиска — это уже меняли/.test(reasons[0]) && /текст/.test(reasons[1]) && /стили/.test(reasons[2]), "what did not come back is named: " + reasons.join(" | "));
  const between = order(update(P.older, text("1")) + " #sleep=3 " + update(P.older, text("2")));
  await deliver(between); await waitFor(() => writes(rosa, P.older) === 1 && answerActs(between)[0]?.state === "done", 15000, "the first"); rosa.pages.get(P.older).description_full = "человек"; await ended(between);
  await revert(between);
  ok(backs(between) === "partial,changed" || backs(between) === "partial,partial", "a person between two changes: " + backs(between)); ok(rosa.pages.get(P.older).description_full === "человек", "the person's text is what comes back");

  // ---------- after the button, in both modes ----------
  const asked = await go("Поправь " + update(P.ask, text("по кнопке".replace(" ", "_")), {publish: false}), {auto: false});
  ok(asked.finish.pending && !asked.acts.length && !writes(rosa, P.ask), "«Спрашивать разрешение»: nothing is done before the button");
  const pressed = await press(asked);
  ok(pressed.status === "succeeded" && pressed.claims === 0 && pressed.acts[0].confirm === asked.finish.pending.id && rosa.pages.get(P.ask).active === "N" && rosa.pages.get(P.ask).description_full === "по_кнопке", "the confirmed action goes through the journal, to the letter");
  await revert(asked);
  ok(backs(asked) === "done" && rosa.pages.get(P.ask).active === "Y" && rosa.pages.get(P.ask).description_full === "было", "and is taken back under the same answer");
  const said = await go("Ещё #promptdump=p.txt", {chat: asked.chat, auto: false});
  ok(/## Сотрудник вернул на сайте прежнее/.test(prompt(said)) && !/## Сделано на сайте, пока/.test(prompt(said)), "the ordinary session learns that the former is back; its own confirmed action is not told as another's");
  const once = await go("И_ещё #promptdump=p.txt", {chat: asked.chat, auto: false});
  ok(!/вернул на сайте прежнее/.test(prompt(once)), "once");
  const other = await go("Сам #promptdump=p.txt", {chat: asked.chat});
  ok(/## Сотрудник вернул на сайте прежнее/.test(prompt(other)) && !/## Уже сделано/.test(prompt(other)), "so does the session of the other mode");
  const chained = await go(update(P.press, text("сам")) + " " + update(P.press, {code: "risky"}) + " #promptdump=p.txt");
  const went = await press(chained, {message: "Дальше " + update(P.press, {meta_title: "x"})});
  ok(went.acts.length === 2 && answerActs(chained).length === 3, "an order, the button and the work after it are one answer");
  const path = rosa.pages.get(P.press).path; ok(path === "/risky", "the address is another");
  await revert(chained);
  ok(backs(chained) === "done,done,done" && rosa.pages.get(P.press).code === "code-" + P.press && rosa.pages.get(P.press).description_full === "было" && !rosa.pages.get(P.press).meta_title, "all of it is taken back at once, the address too");
  const old = await go("Старый " + update(P.ask, text("x")), {auto: false, oldService: true}), oldPress = await press(old, {oldService: true});
  ok(oldPress.claims === 1 && !oldPress.acts.length && rosa.pages.get(P.ask).description_full === "x", "a service without the journal: the action goes the former way");

  // ---------- a former state that cannot be read ----------
  const spoiled = await go(update(P.lost, text("x")) + " " + update(P.rights, text("x")));
  const [k1] = answerActs(spoiled).map(x => join(ROOT, "store", "6", x.beforeKey.split("/")[1].slice(0, 2), x.beforeKey.split("/")[1]));
  writeFileSync(k1, readFileSync(k1, "utf8").replace("было", "взлом"));
  await revert(spoiled);
  ok(backs(spoiled) === "failed,done" && rosa.pages.get(P.lost).description_full === "x" && /повреждено/.test(answerActs(spoiled)[0].back.reason), "a former state that is not what was kept is not written; the others come back");
  unlinkSync(k1); await revert(spoiled);
  ok(/не найдено/.test(answerActs(spoiled)[0].back.reason), "nor is one that is not there");

  // ---------- a page that stops opening ----------
  const B = Object.fromEntries(["template", "php", "before", "one", "busy", "all", "gate", "moved", "off", "quote"].map(name => [name, page(mak, name)]));
  mak.pages.get(B.before).view_file = "missing-before";
  const seen = {}, on = (id, fn) => { seen["/p" + id] = fn; };
  let everything = null;
  mak.page = p => everything?.(p) ?? seen[p]?.(p) ?? null;
  const written = id => writes(mak, id) > 0;
  on(B.php, () => mak.pages.get(B.php).description_full === "x" ? "<html><b>Fatal error</b>:  Uncaught Error: x in <b>/app/a.php</b> on line <b>7</b><br /></html>" : null);
  let ones = 0; on(B.one, () => written(B.one) && ones++ === 0 ? 500 : null);
  on(B.busy, () => written(B.busy) && mak.pages.get(B.busy).description_full === "x" ? 502 : null);
  on(B.moved, () => written(B.moved) ? 301 : null); on(B.off, () => written(B.off) ? 404 : null);
  const broken = await Promise.all([
    go(update(B.template, {view_file: "missing", description_full: "x"}) + " " + update(B.template, text("y")), {site: "mak"}), go(update(B.php, text("x")), {site: "mak"}), go(update(B.before, text("x")), {site: "mak"}),
    go(update(B.one, text("x")), {site: "mak"}), go(update(B.busy, text("x")), {site: "mak"}), go(update(B.moved, text("x")), {site: "mak"}), go(update(B.off, text("x"), {publish: false}), {site: "mak"}),
    go(update(B.quote, text("<b>Fatal~error</b>:~x~in~<b>/a.php</b>~on~line~<b>7</b>")).replaceAll("~", "\\u0020"), {site: "mak"}),
  ]);
  const [t, php, wasBroken, single, busy, moved, off, quote] = broken;
  ok(quote.acts[0].state === "done" && mak.pages.get(B.quote).description_full.includes("Fatal error"), "an article about errors of PHP is not an error");
  ok(t.acts[0].state === "undone" && /HTTP 500/.test(t.acts[0].reported.reason) && /Прежнее возвращено/.test(t.finish.text) && t.acts[1].state === "done" && mak.pages.get(B.template).view_file === "html-content" && mak.pages.get(B.template).description_full === "y" && writes(mak, B.template) === 3, "a template that is not there: the visitor sees the former page, the engine knows why and goes on");
  ok(php.acts[0].state === "undone" && mak.pages.get(B.php).description_full === "было", "an error of PHP inside a page with status 200: the same");
  ok(wasBroken.acts[0].state === "done" && writes(mak, B.before) === 1, "a page broken before us says nothing against the change");
  ok(single.acts[0].state === "done" && writes(mak, B.one) === 1, "one failure is looked at again");
  ok(busy.acts[0].state === "undone" && /HTTP 502/.test(busy.acts[0].reported.reason), "one page answers 502 and the rest of the site works: the change");
  ok(moved.acts[0].state === "done" && off.acts[0].state === "done", "a redirect and 404 of an unpublished page are no errors");
  everything = p => written(B.all) ? 503 : null;
  const down = await go(update(B.all, text("x")), {site: "mak"});
  ok(down.acts[0].state === "done" && writes(mak, B.all) === 1 && /страница не проверена/.test(down.finish.text), "the whole site is overloaded: the change stays, the engine is told it was not looked at");
  everything = null;
  const css = structuredClone(mak.theme.config);
  everything = p => mak.theme.config.header === "bad" ? 500 : null;
  const theme = await go(write("cms_theme_update", {id: 1, config: {header: "bad", css_code: "q{}"}}), {site: "mak"});
  ok(theme.acts[0].state === "undone" && JSON.stringify(mak.theme.config) === JSON.stringify(css), "a theme that breaks the pages goes back at once, with the setting that was not saved before");
  everything = null;
  const born = await go(write("cms_tree_create", {parent_id: 1, name: "Сломанная", attributes: {view_file: "missing"}}), {site: "mak"});
  ok(born.acts[0].state === "done" && /снята с публикации/.test(born.finish.text) && [...mak.pages.values()].find(p => p.name === "Сломанная").active === "N", "a new page that does not open: taken off, the engine is told its number and the reason");
  const hand = await go("Кнопка " + update(B.gate, {view_file: "missing"}), {site: "mak", auto: false}), handed = await press(hand);
  ok(handed.acts[0].state === "undone" && /## Подтверждённое действие не выполнено/.test("## Подтверждённое действие не выполнено") && handed.state.outcome.refused.includes("Прежнее возвращено") && mak.pages.get(B.gate).view_file === "html-content", "the same after the button: the outcome says it was not done and why");
  mak.old = true; everything = p => mak.theme.config.footer === "bad" ? 500 : null;
  const cannot = await go(write("cms_theme_update", {id: 1, config: {footer: "bad"}}), {site: "mak"});
  ok(cannot.acts[0].state === "done" && /Вернуть прежнее не удалось/.test(cannot.finish.text), "a site that cannot take a setting out: said plainly");
  mak.old = false; everything = null; delete mak.theme.config.footer;

  // ---------- a stop, a refusal, lost answers ----------
  rosa.delay = 1200;
  const S = [1, 2, 3].map(i => page(rosa, "стоп" + i)), many = await go(S.map(id => update(id, text("x"))).join(" "));
  const halt = order("", {chat: many.chat, messageId: many.messageId, revert: true});
  await deliver(halt); await waitFor(() => halt.asked.length === 1, 10000, "the first record"); halt.cancel = true; await ended(halt); rosa.delay = 0;
  ok(halt.status === "canceled" && S.filter(id => rosa.pages.get(id).description_full === "было").length === 1 && answerActs(many).filter(x => x.back?.state === "doing").length === 0, "a stop: what is begun is finished, the rest stays");
  const refused = await revert(many, {refuse: "Вернуть нельзя: этот сайт больше не подключён к проекту."});
  ok(refused.status === "failed" && /не подключён/.test(refused.finish.text) && S.filter(id => rosa.pages.get(id).description_full === "было").length === 1, "the service says no: nothing is written");
  rosa.lose = "after"; await revert(many); rosa.lose = null;
  ok(backs(many) === "done,done,done" && S.every(id => rosa.pages.get(id).description_full === "было" && writes(rosa, id) === 2), "answers of the site are lost: the records are read, nothing is written twice");
  rosa.lose = "before"; const L = page(rosa, "нет"); rosa.lose = null; const gone1 = await go(update(L, text("x"))); rosa.lose = "before"; await revert(gone1); rosa.lose = null;
  ok(backs(gone1) === "failed" && /не ответил/.test(answerActs(gone1)[0].back.reason), "a write that never came: not back, said so"); await revert(gone1); ok(backs(gone1) === "done" && rosa.pages.get(L).description_full === "было", "and the next press does it");

  // ---------- the executor falls before, during and after ----------
  const F = [1, 2, 3].map(i => page(rosa, "падение" + i)), orders = await Promise.all(F.map(id => go(update(id, text("x")) + " " + update(id, {meta_title: "y"}))));
  const falls = orders.map((r, i) => order("", {chat: r.chat, messageId: r.messageId, revert: true, ...(i === 0 ? {holdBack: 60000} : i === 2 ? {holdBacked: 60000} : {})}));
  await Promise.all([deliver(falls[0]), deliver(falls[2])]);
  await waitFor(() => falls[0].asked.length && writes(rosa, F[2]) === 3, 15000, "before and after"); rosa.delay = 2500; await deliver(falls[1]); await waitFor(() => writes(rosa, F[1]) === 3, 15000, "during"); await sleep(200);
  executor.kill("SIGKILL"); await gone(executor); rosa.delay = 0; await start();
  for (const r of falls) Object.assign(r, {holdBack: 0, holdBacked: 0});
  await Promise.all(falls.map(r => deliver(r))); await Promise.all(falls.map(ended));
  ok(falls.every(r => r.status === "succeeded") && orders.every(r => backs(r) === "done,done") && F.every(id => rosa.pages.get(id).description_full === "было" && !rosa.pages.get(id).meta_title), "handed over again, every one ends with the former state");
  ok(writes(rosa, F[0]) === 3 && writes(rosa, F[2]) === 3 && writes(rosa, F[1]) <= 4, "nothing is written again, except a write still on its way: the same former values");

  // ---------- pictures for a page ----------
  const photo = picture("im=Image.effect_noise((2600,1300),60).convert('RGB'); ex=Image.Exif(); ex[274]=6; im.save(out,'JPEG',quality=92,exif=ex)", "photo");
  const flat = picture("im=Image.new('RGBA',(2400,600),(0,0,0,0)); ImageDraw.Draw(im).ellipse((10,10,500,500),fill=(10,200,30,128)); im.save(out,'PNG')", "flat");
  const small = picture("im=Image.effect_noise((900,500),40).convert('RGB'); im.save(out,'PNG')", "small");
  const anim = picture("fs=[Image.effect_noise((2000,40),30+i).convert('RGB') for i in range(3)]; fs[0].save(out,'PNG',save_all=True,append_images=fs[1:])", "anim");
  const gif = picture("fs=[Image.effect_noise((2000,40),30+i).convert('P') for i in range(3)]; fs[0].save(out,'GIF',save_all=True,append_images=fs[1:])", "gif");
  const logo = picture("im=Image.new('RGBA',(2400,1200),(0,0,0,0)); ImageDraw.Draw(im).rectangle((10,10,500,500),fill=(10,200,30,255)); im.save(out,'PNG')", "logo");
  const r0 = order("Картинки"), put = {"photo.jpg": photo, "flat.png": flat, "small.png": small, "anim.png": anim, "anim.gif": gif, "logo.png": logo, "favicon.png": flat, "exact.png": flat, "fake.png": Buffer.concat([Buffer.from(flat.subarray(0, 60)), Buffer.alloc(20000)])};
  const names = Object.keys(put);
  r0.message = names.filter(n => n !== "exact.png").map(n => upload(n, put[n])).join(" ");
  await deliver(r0); await ended(r0);
  const got = name => { const file = rosa.uploads.findLast(x => x.original_name === name); return file && rosa.files.get(file.src); };
  const P1 = got("photo.webp"), P2 = got("flat.webp"), P3 = got("small.webp"), P4 = got("logo.png");
  ok(P1 && imageInfo(P1).width === 960 && imageInfo(P1).height === 1920 && P1.length < photo.length, "a large photo: 1920 on the longer side, WebP, turned as its EXIF says");
  ok(P2 && imageInfo(P2).width === 1920 && probe(P2, "im.convert('RGBA').getpixel((5,5))[3], im.convert('RGBA').getpixel((200,200))[3]") === "0 128", "transparency stays");
  ok(P3 && imageInfo(P3).width === 900 && P3.length < small.length, "a PNG that fits becomes a smaller WebP");
  ok(got("anim.png")?.equals(anim) && got("anim.gif")?.equals(gif) && got("favicon.png")?.equals(flat) && got("fake.png")?.equals(put["fake.png"]), "animation, an icon of the site and a broken file go as they are");
  ok(P4 && imageInfo(P4).format === "png" && imageInfo(P4).width === 1920, "a logo keeps its format");
  ok(/photo\.jpg 2600×1300 → photo\.webp 960×1920/.test(r0.finish.text) && r0.acts[0].file.name === "photo.webp" && r0.acts[0].file.size === P1.length, "the engine learns the new name and size, the service judges the very file that goes");
  const box = await go("Файл #fwrite=x.txt:1", {auto: false});
  writeFileSync(join(draft(box), "big.jpg"), photo); writeFileSync(join(draft(box), "exact.png"), flat);
  const show = await go("Отправь " + call("site_publish", {path: "big.jpg"}), {chat: box.chat, auto: false});
  ok(show.finish.pending.args.file === "big.webp" && show.finish.pending.args.width === 960 && show.finish.attachments[0].name === "big.webp" && show.finish.attachments[0].size === show.finish.pending.blob.size, "asking first: the ready picture is what the employee sees");
  await press(show);
  ok(got("big.webp")?.length === show.finish.pending.blob.size, "and exactly it goes to the site");
  await go("Исходник " + call("site_publish", {path: "exact.png", original: true}), {chat: box.chat});
  ok(got("exact.png")?.equals(flat), "original: true — the file as it is");
  console.log("OK: " + checks + " checks (" + MODE + ") — the way back of changes, broken pages, pictures.");
} catch (error) {
  failed = error;
} finally {
  await over(failed);
}
