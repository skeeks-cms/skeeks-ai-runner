/**
 * Sets of skills for a site on the side of the executor (cms-ai-service, docs/site-sets.md): files of a skill laid into the draft, the plain name of a skill in
 * the chat, a look chosen by the skills — what the check still asks and what it does not. The service is a test double, the engine is the test one.
 *
 *   node tests/set-scenarios.mjs [--mode=none|linux]
 *
 * Writes "OK: N checks" last; exit 1 on a failure.
 */
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {checks, executor, ok, start, go, draft, call, over, prompt} from "./approval-bench.mjs";
import {expected} from "../src/executor/brief.mjs";
import {judgeDrawing} from "../src/executor/drawing.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";
import {forbidden, requestFor} from "../src/executor/site-pictures.mjs";
import {judgeBrief, judgeBriefSite} from "../src/executor/site-rules.mjs";

const field = (value, from = "said") => ({value, from});
const FIELDS = {"about.what": field("пекарня"), "about.name": field("Зерно"), "contact.phone": field("+7 495 111-22-33"), "contact.hours": field("7:00–21:00"), "pages.own": field("шкала печи"), "pages.heading": field("Печём ночью", "chosen")};
const brief = more => ({kind: "venue", words: "", fields: FIELDS, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: [], state: "talk", action: "позвонить", act: "call", blocks: "адрес, часы", tone: "просто", personal: false, look: null, lookBy: "skills", build: null, kinds: ["venue"], fieldsAll: Object.keys(FIELDS), personalKinds: [], ...more});
const own = {manner: {code: "own", photo: false, say: "своя", prompt: "No people."}};

try {
  // --- the check beside a look of the skills ---
  for (const look of [own, [], {}]) {
    const want = expected({brief: brief({state: "build", look}), building: true});
    const seen = {heading: "Печём ночью", headFont: "Lobster", textFont: "Lora", unlinked: [], running: [], moves: false, own: true, callback: false, trifle: false, empty: [], shape: "row", made: true};
    const facts = (text, tel = "+74951112233") => ({text, links: [{raw: "tel:" + tel}]}), rules = (s, f) => judgeBrief(want, f, {...seen, ...s}, {page: "/", view: "desktop"}).map(x => x.rule).join();
    ok(want && rules({}, facts("7:00–21:00")) === "", "fonts, the first screen and motion are its own choice: nothing is asked of them");
    ok(rules({running: ["строка"]}, facts("7:00–21:00")) === "бриф: движение" && rules({own: false}, facts("7:00–21:00")) === "бриф: свой приём" && rules({heading: "Зерно"}, facts("7:00–21:00")) === "бриф: заголовок", "motion that cannot be stopped, no idea of its own, a bare name: errors as with any set");
    ok(/телефон/.test(rules({}, facts("7:00–21:00", "+74959998877"))) && /часы/.test(rules({}, facts("9:00–18:00"))) && judgeBriefSite(want, ["Пекарня"]).length === 2, "somebody else's phone or hours, and contacts that are nowhere, are errors");
  }

  const drawn = expected({brief: brief({state: "build", look: {drawing: {code: null, floor: 8, say: "любой"}}, pictures: "drawn"}), building: true}), told = [];
  judgeDrawing(drawn, {count: 1, first: true, covers: [], pushed: [], lost: [], texts: [], cells: 5, shapes: 3, bytes: 900, html: [], words: ["1890 год"], label: "1890 год", filled: 1, stroked: 1, uses: 0, wide: 10}, "desktop", (level, key) => told.push(level + key));
  ok(told.join().includes("errorcells") && told.includes("errorfacts") && !told.some(t => /way/.test(t)), "a drawing by code: its size and numbers are checked, its way is not");
  const asked = requestFor({subject: "Гравюра, свет слева: печь", empty: "left"}, brief({look: own}));
  ok(/^Colour mode[^\n]+FULL COLOUR[^\n]+\nГравюра, свет слева: печь\nNothing moves by itself: [^\n]+no wake, splash or trail\.\nManner: No people\.\nComposition/.test(asked) && !/Colours of the site|undefined/.test(asked), "a picture: the manner is in the subject, what it never has is from the program");

  const four = brief({look: own, fields: {...FIELDS, "content.goods": field([{title: "Ржаной хлеб"}])}}), refused = subject => forbidden("Гравюра, свет слева: " + subject, four);
  ok(["пекарь у печи", "интерьер пекарни", "диплом на стене", "ржаной хлеб на доске"].every(refused) && !refused("мука и колосья на столе"), "people, a room, a paper, his goods are refused with a manner of its own as well");

  // --- the scenes are of the brief: asked of a look by the skills as of any other ---
  const SCENES = [{id: "f1", fact: "Закваске двенадцать лет", scene: "main"}, {id: "f2", fact: "Печь сложил дед Матвей", scene: "side"}, {id: "f3", fact: "Мука с мельницы Заречья", scene: "side"}];
  for (const lookBy of ["skills", undefined]) {
    const want = expected({brief: brief({state: "build", look: lookBy ? own : {...own, hero: null, fonts: null, motion: null}, lookBy, scenes: SCENES}), building: true});
    const site = text => judgeBriefSite(want, ["+7 495 111-22-33 7:00–21:00 " + text], []).filter(f => /сцены/.test(f.rule));
    ok(site("Закваске двенадцать лет. Мука с мельницы Заречья").some(f => f.level === "error" && /дед Матвей/.test(f.what)) && !site("Закваске двенадцать лет. Печь сложил дед Матвей. Мука с мельницы Заречья").some(f => f.level === "error"), "a fact that is nowhere is an error, one without a section of its own is not: " + (lookBy ?? "program"));
    ok(judgeBrief(want, {text: "7:00–21:00", links: [{raw: "tel:+74951112233"}]}, {heading: "Зерно и мука", headFont: "", textFont: "", unlinked: [], running: [], moves: true, own: true, empty: [], shape: "row", made: true, firstText: "Зерно и мука"}, {page: "/", view: "desktop"}).some(f => /мысль/.test(f.rule)), "the thought of the brief is on the first screen: " + (lookBy ?? "program"));
  }
  // Codex without its own skills: those of a set are lines of the prompt and a tool of the executor, neither lies in its folder of skills.
  const codex = (await createFolderEngine("codex", {})).launch({ctx: {isolated: true, workDir: "/work", engineDir: "/engine"}, home: "/engine/codex", prompt: "- taste-skill — вид", mcp: {url: "http://127.0.0.1:3130/mcp", token: "t"}});
  ok(/\[skills\.bundled\]\nenabled = false/.test(codex.files["config.toml"]) && !/enabled_tools|disabled_tools|\[\[?skills\.config/.test(codex.files["config.toml"]) && codex.stdin.includes("taste-skill"), "Codex: only its built-in skills are off, the tools of the executor are all there");

  await start();
  // --- a run ---
  const samples = {"scripts/search.py": "print('x')", "data/a.csv": "A,B\n1,2\n", "references/r.md": "Текст"};
  const skill = {name: "ui-ux-pro-max", label: "оформление сайта", description: "Поиск", body: "Порядок", files: Object.keys(samples)}, read = args => call("skill_read", args);
  const onBrief = (b, data) => data.build ? {...b, state: "build", look: own} : b;
  const r = await go("Собери пекарню #promptdump=p.txt " + call("site_brief", {build: true}) + " " + read({name: "ui-ux-pro-max"}) + " " + read({name: "ui-ux-pro-max", save_to: ".cache/look/"}) + " #fread=.cache/look/data/a.csv " + read({name: "ui-ux-pro-max", file: "references/r.md"}) + " "
    + read({name: "ui-ux-pro-max", save_to: ".attachments/"}) + " " + read({name: "ui-ux-pro-max", save_to: "../x/"}) + " " + read({name: "bare", save_to: "y/"}), {brief: brief({}), onBrief, knowledge: {skills: [skill, {name: "bare", description: "x", body: "Голый"}]}, samples});
  ok(r.status === "succeeded" && r.bodies[0].includes('"skillFiles":1'), "the executor says that it lays files of a skill");
  ok(Object.entries(samples).every(([file, text]) => readFileSync(join(draft(r), ".cache/look", file), "utf8") === text) && /Файлы навыка лежат в папке \.cache\/look/.test(r.finish.text), "one call lays every file under its own name");
  ok(/В папку \.attachments файлы не положить/.test(r.finish.text) && /Путь не может выходить/.test(r.finish.text) && !existsSync(join(draft(r), "..", "x")) && /У этого навыка нет файлов/.test(r.finish.text), "nowhere else: the folder of the person's files, a way out, a skill without files");
  ok(r.events.some(e => e === "Применяю навык «оформление сайта»") && !r.events.some(e => /ui-ux|references|search\.py/.test(e)), "the chat names neither the skill nor its files: " + r.events.filter(e => /навык/.test(e)).join("; "));
  ok(/Вид выбираешь ты по своим навыкам/.test(r.finish.text) && !/look выбран программой/.test(r.finish.text), "the engine is told that the look is its own");
  ok(/ui-ux-pro-max — Поиск/.test(prompt(r)) && /bare — x/.test(prompt(r)), "the prompt of the build names the skills of the set");
  const facts = await go("Собери пекарню " + call("site_brief", {build: true}), {brief: brief({scenes: SCENES, fields: {"pages.own": FIELDS["pages.own"], "pages.heading": FIELDS["pages.heading"]}}), onBrief});
  ok(/"scenes":\[\{"id":"f1"/.test(facts.finish.text) && /Вид выбираешь ты по своим навыкам/.test(facts.finish.text), "a look by the skills is given with the scenes of the brief");
  const by = await go("Собери пекарню " + call("site_brief", {build: true}) + " " + read({name: "bare"}), {brief: brief({lookBy: undefined}), onBrief, knowledge: {skills: [{name: "bare", description: "x", body: "Голый"}]}});
  ok(/look выбран программой и обязателен/.test(by.finish.text) && by.events.includes("Применяю навык «bare»"), "with the ordinary set all is as before");
  ok(!JSON.stringify({...r.finish, text: ""}).includes(".cache"), "the files are not a part of the work: they are not counted as changes");
  // The generator cannot work: the look has no first screen of the program to speak of, the work goes on.
  const off = await go("Собери пекарню " + call("site_brief", {build: true}) + " " + call("site_pictures", {items: [{place: "hero", subject: "печь_пекарни", aspect: "16:9", alt: "Печь"}]}), {brief: brief({pictures: "made", pictureLimit: 8, fields: {...FIELDS, "pages.drawing": field("печь")}}), onBrief: (b, data) => data.plain && !data.build ? {...b, state: "build", pictures: "drawn", look: {drawing: {code: null, floor: 8, say: "любой"}}} : onBrief(b, data)});
  ok(off.status === "succeeded" && !/undefined|Cannot read|null/.test(off.finish.text.split("site_pictures=")[1]) && /Запиши pages\.drawing.*Рисунок кодом: один <svg/.test(off.finish.text) && !/Вид изменён/.test(off.finish.text), "no generator: the rules of a drawing by code, no look of the program");
  executor.kill("SIGKILL");
  console.log("OK: " + checks + " checks");
  await over();
} catch (error) { await over(error); }
