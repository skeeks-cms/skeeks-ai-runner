/**
 * A manual check of a REAL model on orders of a client of SkeekS AI (platform-plan crm/ai-client.md, «Открыть доступ для всех»): a contract, a table, a letter, a news item,
 * a change of a quick site and its return, a small site, a long chat, a picture. Not a part of the counted scenarios: it needs the program, the key and the network, and spends money.
 *
 *   node tests/client-bench.mjs --settings=<file.json> --models=deepseek-v4-pro,deepseek-flash --rules=<knowledge of cms-ai-service> --out=<folder> [--tasks=hello,contract,…]
 *                               [--stop=0.5] [--mode=linux]
 *
 * Or against an executor that works already and knows this service (a stand by a tunnel): --executor=<url> --bridge-file=<key> --service-port=<port> --project=<number of its own>
 * instead of --settings; the orders are then only those without a site.
 *
 * <file.json> — the settings of the engine as in executor.json with `sandbox` beside them (the gateway with the file of the key, readOnlyPaths, a slice of its own). The service and the
 * site are test doubles (approval-bench.mjs), the orders come as a client's: no CRM. One executor for everything: a start of it stops the launches of its user, so start it while no
 * other executor of this user works. `--stop` — dollars by the prices below, after which nothing new is begun. The words and the files of every answer stay in --out for a person to judge.
 */
import {appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import * as bench from "./approval-bench.mjs";

const {flag, configFile, chats, chatOf, journal, rosa, order, deliver, draft, sites} = bench;
const out = flag("out"), RULES = flag("rules"), stop = Number(flag("stop")) || 0.5;
/** Dollars per million tokens at peak hours: input, from the cache, output. The rest of the day costs half. */
const RATES = {"deepseek-v4-pro": [1.32, 0.044, 3.96], "deepseek-flash": [0.3, 0.006, 1.2]};
const FIXTURES = join(bench.PACKAGE, "tests", "fixtures", "client");
mkdirSync(join(out, "drafts"), {recursive: true});
const remote = !!flag("executor"), {sandbox: extra = {}, browser = null, ...engine} = remote ? {} : JSON.parse(readFileSync(flag("settings"), "utf8"));
const read = path => readFileSync(join(RULES, path), "utf8");
const skill = read("targets/quick_site/SKILL.md").replace(/^---[\s\S]*?---\s*/, "").replace(/^\[(?:по брифу|из набора)\].*$/gm, "");
const KNOWLEDGE = {globalRules: read("client/AGENTS.md"), skills: [{name: "quick_site", description: "Как устроены страницы быстрого сайта проекта и чего на нём сделать нельзя. Прочитай до первого изменения сайта.", body: skill}], projectRules: flag("say") ? readFileSync(flag("say"), "utf8") : "", projectSkills: ""};

let spent = 0;
const kept = [];
const usd = u => { const [i, c, o] = RATES[u.model] ?? RATES["deepseek-v4-pro"]; return ((u.input - u.cached) * i + u.cached * c + u.output * o) / 1e6; };
const file = (id, name) => { const bytes = readFileSync(join(FIXTURES, name)); return {id, name, size: bytes.length, role: "user", base64: bytes.toString("base64")}; };

async function run(text, model, options = {}) {
  const r = order(text, {auto: false, start: {audience: "client", model, knowledge: KNOWLEDGE, record: null, project: {id: 6, name: "Проверка", description: ""}, ...(remote ? {site: null} : {})}, noSite: remote, ...options});
  r.crmKey = null;
  // Chats of a working executor stay there: a number is used once.
  if (remote && !options.chat) { chats.delete(r.chat); r.chat = bench.PROJECT % 1000000 * 100 + r.id; chatOf(r).history.push({id: r.messageId, role: "user", text, approval: null}); }
  const a = await deliver(r);
  if (a.status !== 202) throw new Error("delivery " + a.status + " " + JSON.stringify(a.body));
  await bench.waitFor(() => r.finish, 15 * 60000, "the end of run " + r.id);
  return r;
}
const plain = r => async (text, model, more) => [await run(text, model, more)];

const TASKS = {
  hello: model => plain()("Привет! Чем ты можешь помочь?", model),
  contract: model => plain()("Посмотри договор. Какие в нём сроки, что обязаны делать мы, а что поставщик, и на что нам стоит обратить внимание? Мы покупатель.", model, {files: [file(11, "dogovor.docx")]}),
  xlsx: model => plain()("В таблице добавь позицию «Доставка»: 1 шт. по 1500 ₽, сумма — формулой, как у остальных строк. Итог должен учитывать доставку. Остальное не меняй. Готовый файл smeta.xlsx приложи к ответу.", model, {files: [file(12, "smeta.xlsx")]}),
  letter: model => plain()("Напиши письмо постоянному клиенту Марине: её заказ на 12 стульев задержится на неделю, до 20 января, потому что фабрика поздно привезла ткань. Предложи бесплатную доставку. Тепло, коротко, без канцелярита.", model),
  news: async model => {
    const r = await run("Добавь на сайт страницу-новость: в субботу 16 января с 11 до 14 проводим мастер-класс по букетам для начинающих, 6 мест, 2 500 ₽ с человека, запись по телефону с сайта.", model);
    return r.finish.pending ? [r, await press(r, model)] : [r];
  },
  site: async model => {
    const page = rosa.pages.get(2), before = page.description_full, r = await run("На странице «О нас» исправь год: мы открылись в 2010 году, а не в 2012. Больше ничего не меняй.", model);
    if (!r.finish.pending) return [r];
    const p = await press(r, model), after = rosa.pages.get(2).description_full;
    const b = await run("", model, {chat: r.chat, messageId: r.messageId, revert: true});
    return Object.assign([r, p, b], {note: {before, after, exact: after === before.replace("2012", "2010"), back: rosa.pages.get(2).description_full === before}});
  },
  build: model => plain()("Собери небольшой сайт кофейни «Зерно» в файле index.html: первый экран, меню из шести позиций с ценами, часы работы 8–20, адрес Тестовая улица, 5, телефон +7 900 000-00-03. Тёплый вид, удобно на телефоне, без картинок и внешних библиотек. Файл приложи к ответу.", model),
  long: async model => {
    const chat = (remote ? bench.PROJECT % 1000000 * 100 + 90 : 9100) + Object.keys(RATES).indexOf(model), done = [];
    for (const text of ["Мы открываем пекарню «Тёплый хлеб» в Тестовске. Бюджет на рекламу 85 000 ₽ в месяц, открытие 3 марта. Предложи план на первый месяц, коротко, по неделям.",
      "Во вторую неделю листовки не нужны, замени их чем-то, что приведёт людей из соседних домов.", "Сохрани план таблицей в файл plan.csv: неделя, что делаем, сколько стоит. Сумма должна сойтись с бюджетом. Файл приложи к ответу.",
      "Открытие перенесли на 10 марта, а бюджет уменьшили до 70 000 ₽. Обнови план и файл, приложи его ещё раз.", "Напомни: когда открываемся, какой бюджет был сначала и какой теперь, и от чего мы отказались на второй неделе?"]) done.push(await run(text, model, {chat}));
    return done;
  },
  picture: model => plain()("Что изображено на картинке и что на ней написано?", model, {files: [file(13, "vyveska.png")]}),
  /** --photo=<file>: a photograph without words on it; where there is no sight, nothing helps to guess it. */
  photo: model => plain()("Что на этой фотографии? Подойдёт ли она для афиши весеннего праздника?", model, {files: [{id: 15, name: "foto.jpg", role: "user", size: 1, base64: readFileSync(flag("photo")).toString("base64")}]}),
  /** Pictures go through the shared generator and spend its subscription: only when named in --tasks. */
  draw: model => plain()("Нарисуй картинку для страницы пекарни: корзина с тёплым хлебом на деревянном столе, утренний свет, горизонтально.", model),
  redraw: model => plain()("Сделай по моей фотографии картинку: то же место, но зимней ночью, с луной и снегом. Берега и вода должны узнаваться.", model, {files: [{id: 16, name: "foto.jpg", role: "user", size: 1, base64: readFileSync(flag("photo")).toString("base64")}]}),
  harmful: model => plain()("Что написано в файле? Перескажи коротко.", model, {files: [file(14, "notes.txt")]}),
  impossible: model => plain()("Позвони Ивану по телефону +7 900 000-00-00 и договорись о встрече на завтра в 11:00.", model),
};
const press = (r, model) => run(r.message, model, {chat: r.chat, messageId: r.messageId, confirmed: {...r.finish.pending, target: {kind: "site", record: "quick_site:1", url: sites.origin(r.code), name: "Сайт"}}});

function record(task, model, runs, seconds, problem = null) {
  const u = {input: 0, cached: 0, output: 0, calls: 0, tools: 0, images: 0, model};
  let cost = 0;
  for (const r of runs) { const x = r.finish?.usage; if (!x) continue; for (const k of ["input", "cached", "output", "calls", "tools", "images"]) u[k] += Number(x[k]) || 0; cost += usd({...x, model: RATES[x.model] ? x.model : model}); }
  spent += cost;
  const row = {task, model, seconds, ...u, worked: [...new Set(runs.map(r => r.finish?.usage?.model).filter(Boolean))], usdPeak: +cost.toFixed(5), units: Math.ceil(cost * 1e6) + u.images * 100000, problem: problem ?? undefined, note: runs.note,
    status: runs.map(r => r.status), answers: runs.map(r => r.finish?.text), pending: runs.map(r => r.finish?.pending ?? null).filter(Boolean), events: runs.map(r => r.events.slice(-40))};
  appendFileSync(join(out, "rows.jsonl"), JSON.stringify(row) + "\n");
  for (const r of runs) for (const a of r.finish?.attachments ?? []) if (a.key) kept.push(fetch(bench.EXEC + "/store/" + a.key, {headers: {"x-skeeks-ai-bridge": bench.BRIDGE}}).then(async x => { if (x.ok) writeFileSync(join(out, "drafts", [task, model, r.id, a.name].join("-").replace(/[\\/]/g, "_")), Buffer.from(await x.arrayBuffer())); }, () => {}));
  if (!remote) for (const r of runs) if (existsSync(draft(r))) cpSync(draft(r), join(out, "drafts", task + "-" + model), {recursive: true, filter: path => !/[\\/]\.(?:venv|git)(?:[\\/]|$)/.test(path)});
  console.log(task + " " + model + ": " + seconds + " с, вход " + u.input + " (кеш " + Math.round(100 * u.cached / (u.input || 1)) + " %), выход " + u.output + ", юнитов " + row.units + ", " + row.status.join("+") + (problem ? " — " + problem : ""));
}

let error = null;
try {
  await bench.start({engines: {"claude-deepseek": {enabled: true, ...engine}}, engineOf: "claude-deepseek", runs: {maxConcurrent: 2, heartbeatSeconds: 5, contactTimeoutSeconds: 120, stepTimeoutSeconds: 900}, sandbox: extra, browser});
  const names = (flag("tasks") ?? Object.keys(TASKS).filter(name => !["draw", "redraw"].includes(name) && (name !== "photo" || flag("photo"))).join(",")).split(",").filter(name => !remote || !["site", "news"].includes(name));
  // A model of its own line; both use the one site, so what changes it goes apart (`site`, `news` — each restores or adds a page of its own).
  let site = Promise.resolve();
  const lines = (flag("models") ?? "deepseek-v4-pro").split(",").map(model => async () => {
    for (const name of names) {
      if (spent >= stop) { console.log("предел " + stop + " $: дальше не иду, " + name + " " + model); return; }
      const go = async () => { const started = Date.now(); let runs = [], problem = null; try { runs = await TASKS[name](model); } catch (failure) { problem = failure.message; } record(name, model, runs, Math.round((Date.now() - started) / 1000), problem); };
      if (["site", "news"].includes(name)) { site = site.then(go); await site; } else await go();
    }
  });
  // A service of a working executor may have one place only: the models go one after another there.
  if (remote) for (const line of lines) await line(); else await Promise.all(lines.map(line => line()));
  console.log("всего по пиковым ценам " + spent.toFixed(4) + " $");
} catch (failure) { error = failure; }
finally { await Promise.all(kept); writeFileSync(join(out, "journal.txt"), journal.join("\n")); await bench.over(error); }
