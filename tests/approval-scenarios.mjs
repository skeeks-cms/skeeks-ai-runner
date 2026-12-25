/**
 * The mode «Подтверждать за меня» (contract 3; step З8-1): a run without the CRM, changes of the project's site made inside it —
 * the former state in the store, the intention, the service's decision, the change, the result — lost answers, crashes before,
 * during and after a change, a stop, the engine folder and the session of this mode apart from the ordinary ones. The service, its
 * CRM and the site are test doubles in this process, the executor is a child process with the test engine in the folder mode.
 *
 *   node tests/approval-scenarios.mjs [--mode=none|linux]
 *
 * In WSL run it from a copy in the Linux file system. Writes "OK: N checks" last; exit 1 on a failure.
 */
import {existsSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {fieldOf, fieldsOf, print} from "../src/executor/acts.mjs";
import {checks, ok, sleep, waitFor, secret, secrets, sites, rosa, mak, runs, crm, SERVICE, EXEC, BRIDGE, MARK, CODED, MODE, closed, ROOT, journal, executor, start, gone, order, deliver, ended, go, draft, prompt, call, write, stored, page, writes, text, over, service, number} from "./approval-bench.mjs";

let failed = null;
try {
  // --- values ---
  ok(print(1) === print("1") && print(true) === print(1) && print(null) === print("") && print(false) === print(0) && print("a\r\nb ") === print("a\nb") && print("a") !== print("b") && print([1]) === print([1]), "fingerprints: the same for what a site keeps in another form");
  ok(JSON.stringify(fieldsOf("cms_tree_update", {id: 1, name: "a", publish: true, attributes: {code: "x", active: "N"}, properties: {p: 1}})) === '{"name":"a","code":"x","published":true,"properties.p":1}'
    && JSON.stringify(fieldsOf("cms_theme_update", {id: 1, config: {css_code: "x"}})) === '{"config.css_code":"x"}' && fieldOf({config: {a: 1}, effective_config: {a: 2, b: 3}}, "config.b") === 3 && fieldOf({properties: {p: 5}}, "properties.p") === 5, "the fields of a change and their values in a record");

  await start();
  ok((await (await fetch(EXEC + "/health/ready")).json()).contract.join() === "1,2,3,4", "the executor names the contract");
  {
    const r = order("x"), v = async extra => (await deliver(r, extra)).status, site = {kind: "site", url: sites.origin("rosa"), key: r.siteKey}, other = {kind: "crm", url: SERVICE, key: secret()};
    ok(await v({approval: undefined}) === 400 && await v({approval: "ask"}) === 400 && await v({version: 2}) === 400 && await v({targets: [other, site]}) === 400 && await v({targets: [other]}) === 400 && await v({targets: []}) === 400 && r.status === "queued",
      "the version, the mode and the only target must agree: a key of the CRM in this mode is refused, so is an ordinary run that asks to write");
  }

  // --- a site is built without a button ---
  const theme = structuredClone(rosa.theme);
  const build = await go("Собери сайт #mcplist #promptdump=p.txt #envdump=e.json " + write("cms_tree_get", {id: 2}) + " " + write("cms_tree_update", {id: 2, name: "О_пекарне", attributes: text("<h1>Новый</h1>")}) + " "
    + write("cms_tree_create", {parent_id: 1, name: "Доставка", publish: true, attributes: text("<p>Привезём</p>")}) + " " + write("cms_theme_update", {id: 1, config: {css_code: "body{margin:1px}", main_theme_color1: "#a6de58"}}) + " "
    + "#fwrite=img/a.png:КАРТИНКА " + call("site_publish", {path: "img/a.png"}) + " #fwrite=b.html:<h1>Из_файла</h1> " + call("site_publish", {path: "b.html", tree_id: 1}) + " " + write("page_css_update", {id: 1, css: "h1{color:red}"}) + " "
    + write("cms_content_element_create", {content_id: 1, name: "Новость", publish: true}) + " " + write("cms_storage_file_upload", {filename: "c.svg", base64: Buffer.from("<svg/>").toString("base64")}));
  ok(build.status === "succeeded" && !build.finish.pending && build.acts.length === 8 && build.acts.every(a => a.state === "done") && rosa.writes.length === 8 && build.claims === 0, "eight changes of the site in one run, none waits for a button");
  ok(!/crm_/.test(build.finish.text.split("инструменты=")[1].split(" ")[0]) && !crm.requests, "no tools of the CRM, not one request to it");
  const told = prompt(build);
  ok(/Подтверждать за меня/.test(told) && /CRM в этом режиме закрыта/.test(told) && /Цветочный магазин/.test(told) && !told.includes(MARK) && !/Сотрудник: |crm_call/.test(told) && !told.includes("ставится на подтверждение: за одно"), "the engine knows the mode and the project; no linked records, no record of the chat, no employee, even when the service sends them");
  const [about, delivery, look] = build.acts;
  ok(JSON.parse(stored(about.beforeKey)).record.description_full.includes("Мы открылись в 2012") && JSON.parse(stored(about.beforeKey)).record.name === "О нас" && about.now.name === "О нас" && about.now.published === true, "the whole former section is in the store before the change, the service gets a short one to judge by");
  ok(about.reported.object === 2 && about.reported.path === "/about" && about.reported.result.description_full === print("<h1>Новый</h1>") && about.reported.result.name === print("О_пекарне") && about.wanted.name === about.reported.result.name, "the result: the number, the path, fingerprints of what was changed");
  const made = [...rosa.pages.values()].find(p => p.name === "Доставка");
  ok(made.active === "N" && made.is_index === 0 && delivery.reported.object === made.id && /неопубликованным/.test(build.finish.text), "a new page is made as the service put it: a draft closed to search; the engine is told");
  ok(JSON.stringify(JSON.parse(stored(look.beforeKey)).record.config) === JSON.stringify(theme.config) && !("main_theme_color1" in JSON.parse(stored(look.beforeKey)).record.config) && look.reported.result["config.main_theme_color1"] === print("#a6de58"),
    "of the look the settings that were really there are kept: a key that was not there is known");
  ok([...rosa.files].some(([path, c]) => path.endsWith("/a.png") && c.toString() === "КАРТИНКА") && build.acts[3].file.size === Buffer.from("КАРТИНКА").length && !JSON.stringify(build.acts[3]).includes(Buffer.from("КАРТИНКА").toString("base64")) && build.finish.attachments.length === 0,
    "a file goes to the site, to the service only its name and size; it is not attached to the answer");
  ok(rosa.pages.get(1).description_full === "<style data-skeeks-ai-page>h1{color:red}</style>\n<h1>Из_файла</h1>" && build.acts[4].tool === "cms_tree_update" && build.acts[4].args.attributes.description_full === "<h1>Из_файла</h1>" && build.acts[5].args.attributes.description_full.startsWith("<style"),
    "a page from a file and styles of a page are judged by the very text that is written");
  ok(build.acts[6].parent.name === "Новости" && build.acts[7].file.text === "<svg/>" && build.acts[7].args.base64 === undefined, "the kind of publications and the text of an SVG go to the service with the intention");
  ok(![...secrets].some(s => told.includes(s) || readFileSync(join(draft(build), "e.json"), "utf8").includes(s)), "no key in the prompt or the environment");

  // --- files of a skill (skeeks-ai «site_build») ---
  {
    const sample = "<!-- образец --><section>{{метка}}</section>", read = args => call("skill_read", args), skill = {name: "site_build", description: "Собрать сайт", body: "Порядок"};
    const [kit, plain] = await Promise.all([
      go("#mcplist " + read({name: "site_build"}) + " " + read({name: "site_build", file: "hero/a.html"}) + " " + read({name: "site_build", file: "hero/a.html", save_to: "blocks/a.html"}) + " #fread=blocks/a.html " + read({name: "site_build", file: "../secret"}) + " "
        + read({name: "site_build", file: "hero/a.html", save_to: "../out.html"}) + " " + read({name: "site_build", file: "gone.html"}), {knowledge: {skills: [{...skill, files: ["hero/a.html", "gone.html"]}]}, samples: {"hero/a.html": sample}}),
      go(read({name: "site_build"}) + " " + read({name: "site_build", file: "hero/a.html"}), {knowledge: {skills: [skill]}}),
    ]);
    ok(kit.finish.text.includes("mcp:skill_read=Порядок") && kit.finish.text.includes("mcp:skill_read=" + sample) && kit.finish.text.includes("blocks/a.html=" + sample) && /лежит в рабочей папке: blocks\/a\.html \(\d+ знаков, меток \{\{…\}\} к замене — 1\)/.test(kit.finish.text), "a sample of a skill is read or put into the draft without being read");
    ok(/Такого файла у навыка нет\. Файлы: hero\/a\.html, gone\.html/.test(kit.finish.text) && /Путь не может выходить/.test(kit.finish.text) && /Файл навыка сейчас недоступен/.test(kit.finish.text) && kit.skillFiles.join() === "hero/a.html,hero/a.html,gone.html", "only a name from the list goes to the service; nothing is written outside the draft");
    const many = await go("#mcplist " + read({name: "site_build", files: ["hero/a.html", "b.css"], save_to: "home.html"}) + " #fread=home.html " + read({name: "site_build", files: ["hero/a.html", "../x"], save_to: "h.html"}) + " " + read({name: "site_build", files: ["b.css"]}) + " "
      + read({name: "site_build", files: ["b.css", "gone.html"], save_to: "half.html"}) + " #fread=half.html", {knowledge: {skills: [{...skill, files: ["b.css", "gone.html", "hero/a.html"]}]}, samples: {"hero/a.html": sample, "b.css": ".pg{--bg:#fff}"}});
    ok(many.finish.text.includes("home.html=" + sample + "\n.pg{--bg:#fff}") && /Файлы «hero\/a\.html, b\.css» собраны по порядку в один файл, он лежит в рабочей папке: home\.html/.test(many.finish.text), "several samples go into one file in the order asked: a page to start from");
    ok(/Такого файла у навыка нет/.test(many.finish.text) && /files — список файлов вместе с save_to/.test(many.finish.text) && /Файл навыка сейчас недоступен/.test(many.finish.text) && !many.finish.text.includes("half.html=.pg") && many.skillFiles.join() === "hero/a.html,b.css,b.css,gone.html", "a list with a stranger, without a place or with a missing file makes nothing");
    ok(/mcp:skill_read=Порядок/.test(plain.finish.text) && /У этого навыка нет файлов/.test(plain.finish.text) && !plain.skillFiles, "a service without files of skills: the text as before");
  }

  // Runs on their own pages go at the same time.
  const P = Object.fromEntries(["ask", "never", "twice", "gone"].map(name => [name, page(rosa, name)]));
  const [asks, publishes, never, twice, noRecord, steps] = await Promise.all([
    go(write("cms_tree_update", {id: P.ask, attributes: text("один")}) + " " + write("cms_tree_update", {id: P.ask, attributes: {code: "risky"}}) + " " + write("cms_tree_update", {id: P.ask, attributes: text("два")}) + " " + call("site_publish", {path: "x"})),
    go("#fwrite=n.html:<p>risky</p> " + call("site_publish", {path: "n.html", parent_id: 1, name: "Акция", publish: true})),
    go(write("cms_tree_update", {id: P.never, attributes: text("never")})),
    go("#twice=site_call:" + JSON.stringify({name: "cms_tree_update", arguments: {id: P.twice, attributes: text("раз")}})),
    go(write("cms_tree_update", {id: 9999, attributes: text("x")})),
    go("Пошагово", {engine: "test-steps"}).catch(error => error),
  ]);
  ok(asks.finish.pending?.tool === "cms_tree_update" && asks.finish.pending.args.attributes.code === "risky" && asks.finish.pending.reason === "Меняется адрес страницы." && asks.finish.pending.target === "site" && writes(rosa, P.ask) === 1 && /Причина вопроса: Меняется адрес/.test(asks.finish.text) && /уже ждёт действие/.test(asks.finish.text),
    "a risky change becomes the ordinary confirmation with its reason; what was done before stays, nothing more is written after");
  ok(publishes.finish.pending.tool === "site_publish" && publishes.finish.pending.args.publish === false && publishes.finish.pending.blob.size > 0 && publishes.finish.attachments.length === 1 && ![...rosa.pages.values()].some(p => p.name === "Акция"), "a page from a file that asks: the file is shown with the answer, it will be a draft");
  ok(/Так не делают/.test(never.finish.text) && !never.finish.pending && !writes(rosa, P.never), "a refusal goes to the engine");
  ok(/дважды=да,да/.test(twice.finish.text) && writes(rosa, P.twice) === 2 && !twice.overlap && JSON.parse(stored(twice.acts[1].beforeKey)).record.description_full === "раз", "two calls at once go one after another: the second keeps the state after the first");
  ok(/Прежнее состояние прочитать не удалось, ничего не изменено/.test(noRecord.finish.text) && !noRecord.intents.length, "no such record: nothing is even asked");
  void steps;

  // --- the button, then on in the same mode ---
  const confirmed = (r, code = "rosa") => ({...r.finish.pending, target: {kind: "site", record: "quick_site:1", url: sites.origin(code), name: "Сайт"}});
  const [pressed, sent, foreign] = await Promise.all([
    go("Дальше #promptdump=p.txt " + write("cms_tree_update", {id: P.ask, attributes: text("три")}), {chat: asks.chat, confirmed: confirmed(asks)}),
    go("Дальше", {chat: publishes.chat, confirmed: confirmed(publishes)}),
    go("Дальше", {site: "mak", confirmed: confirmed(asks)}),
  ]);
  ok(rosa.pages.get(P.ask).code === "risky" && pressed.acts[0].confirm === asks.finish.pending.id && pressed.acts[0].beforeKey && pressed.claims === 0 && rosa.pages.get(P.ask).description_full === "три" && /выполнено на сайте проекта/.test(prompt(pressed)) && pressed.finish.record.path, "the confirmed change goes the same road, with its former state, and the work goes on");
  const promo = [...rosa.pages.values()].find(p => p.name === "Акция");
  ok(promo?.description_full === "<p>risky</p>" && promo.active === "N" && promo.is_index === 0, "the confirmed page: exactly the shown bytes, a draft");
  ok(foreign.status === "failed" && /нет доступа к сайту, для которого оно подтверждено/.test(foreign.finish.text) && !mak.writes.length, "a confirmation for another site does nothing");

  // --- the session of this mode is another one ---
  const chat = 8100, inChat = (words, options = {}) => go(words, {chat, ...options});
  const usual = await inChat("Кто_клиент? " + call("crm_call", {name: "cms_company_get", arguments: {id: 5}}) + " #remember=" + CODED, {auto: false});
  ok(usual.finish.text.includes(MARK), "an ordinary run reads the CRM; the mark is in its answer and in its session");
  const first = await inChat("Собери_главную #promptdump=p.txt #seek=" + CODED + " " + write("cms_tree_update", {id: P.gone, attributes: text("в_режиме")}));
  ok(/сессия новая/.test(first.finish.text) && first.finish.text.includes("метка=нет"), "the mode is on: a new session, the mark is not in anything the engine can read (" + MODE + ")");
  ok(/## Прежняя переписка этого чата/.test(prompt(first)) && prompt(first).includes("Кто_клиент?") && !prompt(first).includes("Тестовый ответ"), "the new session gets the words of the employee, not the answers of the ordinary mode");
  const second = await inChat("Ещё #promptdump=p.txt #seek=" + CODED);
  ok(/сессия продолжена/.test(second.finish.text) && second.finish.text.includes("метка=нет") && !/## Прежняя переписка/.test(prompt(second)), "the next run of the mode goes on with it, nothing is told twice");
  const back = await inChat("Вернулись #promptdump=p.txt #seek=" + CODED, {auto: false});
  ok(/сессия продолжена, ход 2/.test(back.finish.text) && /memory\.txt/.test(back.finish.text), "back to asking: the former session goes on");
  ok(/## Сделано на сайте, пока действовал режим/.test(prompt(back)) && /cms_tree_update «gone»/.test(prompt(back)) && /Собери_главную/.test(prompt(back)) && /## Переписка, пока действовал режим/.test(prompt(back)), "and is told what was done on the site and said meanwhile");
  const again = await inChat("И_ещё #promptdump=p.txt", {auto: false});
  ok(!/пока действовал режим «Подтверждать/.test(prompt(again).replace(/Сотрудник включил режим.*/g, "")), "once only");
  const third = await inChat("Снова_сам #promptdump=p.txt #seek=" + CODED);
  ok(/сессия продолжена, ход 3/.test(third.finish.text) && third.finish.text.includes("метка=нет") && prompt(third).includes("Вернулись") && prompt(third).includes("И_ещё") && !prompt(third).includes("Тестовый ответ"), "the mode is on again: its own session, the employee's words of the time between");
  ok(readdirSync(join(ROOT, "projects", "6", "chats", String(chat))).sort().join().includes("engine,engine-site"), "two engine folders of the chat");

  // --- answers of the site get lost ---
  const L = Object.fromEntries(["after", "before", "late"].map(name => [name, page(mak, name)]));
  mak.lose = "after";
  const after = await go(write("cms_tree_update", {id: L.after, attributes: text("стало")}) + " " + write("cms_tree_create", {parent_id: 1, name: "Сирота"}) + " " + write("cms_storage_file_upload", {filename: "z.png", base64: "eno="}), {site: "mak"});
  ok(writes(mak, L.after) === 1 && [...mak.pages.values()].filter(p => p.name === "Сирота").length === 1 && mak.uploads.length === 1 && after.acts.length === 3 && after.acts.every(a => a.state === "done") && after.acts[1].reported.object === [...mak.pages.values()].find(p => p.name === "Сирота").id,
    "a change whose answer was lost is found on the site, a made page by its name and number; nothing is repeated");
  mak.lose = "before";
  const lostBefore = await go(write("cms_tree_update", {id: L.before, attributes: text("стало")}) + " " + write("cms_tree_create", {parent_id: 1, name: "Сирота"}), {site: "mak"});
  ok(lostBefore.acts.every(a => a.state === "missed") && !writes(mak, L.before) && /изменения на нём нет/.test(lostBefore.finish.text) && [...mak.pages.values()].filter(p => p.name === "Сирота").length === 1, "not done: known only after a while, the namesake made earlier is not taken for the new one");
  mak.lose = "late";
  const late = await go(write("cms_tree_update", {id: L.late, attributes: text("стало")}), {site: "mak"});
  ok(late.acts[0].state === "done" && writes(mak, L.late) === 1, "a change that lands after its connection was lost is waited for");
  mak.lose = null;

  // --- the service does not answer ---
  const S = Object.fromEntries(["act", "acted", "stop", "queue"].map(name => [name, page(rosa, name)]));
  const [actFails, actedFails] = await Promise.all([
    go(write("cms_tree_update", {id: S.act, attributes: text("x")}) + " " + write("cms_tree_update", {id: S.act, attributes: text("y")}), {fail: {agentAct: 1}}),
    go(write("cms_tree_update", {id: S.acted, attributes: text("x")}), {fail: {agentActed: 2}}),
  ]);
  ok(/Сервис SkeekS AI не ответил, ничего не изменено/.test(actFails.finish.text) && writes(rosa, S.act) === 1 && rosa.pages.get(S.act).description_full === "y", "no decision — no change; the next one goes");
  ok(actedFails.acts[0].state === "done" && actedFails.openAtFinish === 0 && writes(rosa, S.acted) === 1, "a result not taken at once is told again before the answer");

  // --- a stop ---
  rosa.delay = 1500;
  const stopped = order(write("cms_tree_update", {id: S.stop, attributes: text("первое")}) + " " + write("cms_tree_update", {id: S.stop, attributes: text("второе")}) + " #hang");
  await deliver(stopped);
  await waitFor(() => writes(rosa, S.stop) === 1, 15000, "the first change is going");
  stopped.cancel = true;
  await ended(stopped);
  ok(stopped.status === "canceled" && writes(rosa, S.stop) === 1 && stopped.acts[0].state === "done" && stopped.openAtFinish === 0, "a stop in the middle of a change: it is finished and reported, the next one does not begin");
  rosa.delay = 0;

  // --- the executor falls: before a change, during it, before its result ---
  const C = Object.fromEntries(["before", "during", "after", "button"].map(name => [name, page(rosa, "падение_" + name)]));
  const change = (id, value) => write("cms_tree_update", {id, attributes: text(value)});
  const falls = {
    before: order(change(C.before, "x") + " #hang", {holdAct: 60000}),
    after: order(change(C.after, "x") + " #hang", {holdActed: 60000}),
    create: order(write("cms_tree_create", {parent_id: 1, name: "Созданная_до_сбоя"}) + " #hang", {holdActed: 60000}),
    createBefore: order(write("cms_tree_create", {parent_id: 1, name: "Не_созданная"}) + " #hang", {holdAct: 60000}),
    button: order("Кнопка", {confirmed: {id: "press-1", tool: "cms_tree_update", args: {id: C.button, attributes: text("по_кнопке")}, target: {kind: "site", url: sites.origin("rosa")}}, holdActed: 60000}),
  };
  await Promise.all(Object.values(falls).map(r => deliver(r)));
  await waitFor(() => falls.before.acts.length && falls.createBefore.acts.length && writes(rosa, C.after) && writes(rosa, C.button) && [...rosa.pages.values()].some(p => p.name === "Созданная_до_сбоя"), 20000, "every change is in its place");
  rosa.delay = 2500;
  falls.during = order(change(C.during, "x") + " #hang");
  await deliver(falls.during);
  await waitFor(() => writes(rosa, C.during) === 1, 15000, "a change is going");
  await sleep(200);
  executor.kill("SIGKILL"); await gone(executor);
  rosa.delay = 0;
  await start();
  for (const r of Object.values(falls)) Object.assign(r, {redelivered: true, holdAct: 0, holdActed: 0, message: "Продолжи #promptdump=p.txt"});
  await Promise.all(Object.values(falls).map(r => deliver(r)));
  await Promise.all(Object.values(falls).map(ended));
  const count = name => [...rosa.pages.values()].filter(p => p.name === name).length;
  ok(falls.before.acts[0].state === "missed" && !writes(rosa, C.before) && /не выполнено; сделай, если это ещё нужно/.test(prompt(falls.before)), "fell before the change: the site is read, the engine is told it was not made");
  ok(falls.during.acts[0].state === "done" && writes(rosa, C.during) === 1 && /выполнено, не повторяй/.test(prompt(falls.during)), "fell while the site was making it: found made, not repeated");
  ok(falls.after.acts[0].state === "done" && writes(rosa, C.after) === 1 && falls.after.acts[0].reported.result.description_full === print("x"), "fell before the result was told: found made");
  ok(falls.create.acts[0].state === "done" && count("Созданная_до_сбоя") === 1 && falls.create.acts[0].reported.object > 0 && falls.createBefore.acts[0].state === "missed" && count("Не_созданная") === 0 && /прежде чем создавать, поищи/.test(prompt(falls.createBefore)), "a creation: found by its name, or the engine is told to look for it before making it");
  ok(falls.button.status === "succeeded" && writes(rosa, C.button) === 1 && falls.button.state.outcome.site === true && /Сотрудник подтвердил действие/.test(prompt(falls.button)), "a confirmed change: once, the work goes on");
  ok(Object.values(falls).every(r => r.acts.length === 1), "not one of them was given out a second time");

  // --- a graceful restart ---
  const D = page(rosa, "перезапуск");
  rosa.delay = 1800;
  const drained = order(change(D, "x") + " #hang");
  await deliver(drained);
  await waitFor(() => writes(rosa, D) === 1, 15000, "a change before a restart");
  await fetch(EXEC + "/control/drain", {method: "POST", headers: {"x-skeeks-ai-bridge": BRIDGE}});
  await gone(executor);
  rosa.delay = 0;
  ok(drained.released && drained.openAtRelease === 0 && drained.acts[0].state === "done", "a graceful restart waits for the change and its result");
  await start();
  drained.message = "Продолжи #promptdump=p.txt";
  await deliver(drained);
  await ended(drained);
  ok(writes(rosa, D) === 1 && /## Уже сделано на сайте этим поручением, не повторяй/.test(prompt(drained)), "the run goes on and knows what it has done");

  // --- keys are nowhere ---
  const bodies = [...runs.values()].flatMap(r => r.bodies).join("\n");
  ok(![...secrets].some(s => bodies.includes(s)), "no key in anything the service gets");
  ok(journal.length > 50 && ![...secrets].some(s => journal.some(l => l.includes(s))) && journal.some(l => /"approval":"auto"/.test(l)), "no key in the journal");
  const files = [];
  const walk = path => { for (const e of readdirSync(path, {withFileTypes: true})) { const p = join(path, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } };
  walk(ROOT);
  ok(files.length > 50 && !files.some(f => { const c = readFileSync(f).toString("latin1"); return [...secrets].some(s => c.includes(s)); }), "no key on the disk, the kept former states included (" + files.length + " files)");
  const automatic = [...runs.values()].filter(r => r.auto).flatMap(r => r.bodies).join("\n");
  ok(!automatic.includes(MARK), "the mark of the CRM comes back from no run of this mode");

  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks (" + MODE + ") — changes of a site inside a run: former states, decisions, lost answers, crashes, a stop, a session of its own without the CRM.");
} catch (error) {
  failed = error;
} finally {
  await over(failed);
}
