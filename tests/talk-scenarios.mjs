/**
 * Scenarios of POST /talk (src/executor/talk.mjs): retelling of the person's words in both directions, a fake provider of the model, the queue,
 * refusals, the journal without words. No real provider is called.
 *
 *   node tests/talk-scenarios.mjs
 */
import http from "node:http";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {check, createTalk, normalizeTalk} from "../src/executor/talk.mjs";
import {createExecutor} from "../src/executor/executor.mjs";
import {createLog} from "../src/executor/log.mjs";

let checks = 0;
const ok = (condition, label, detail = "") => { if (!condition) throw new Error("FAILED: " + label + (detail ? "\n" + detail : "")); checks++; console.log("ok " + checks + " — " + label); };
const dir = mkdtempSync(join(tmpdir(), "talk-")), servers = [];
try {
  // ---------- the same said in another way is taken, what was not said is not ----------
  const good = [
    ["contact.hours", "8:00–20:00", "с восьми до восьми"], ["contact.hours", "8:00–20:00", "8–20"], ["contact.hours", "Ежедневно 08:00-20:00", "каждый день с 8 утра до 8 вечера"], ["contact.hours", "8:30–17:00", "с полдевятого до пяти"],
    ["contact.hours", "8:30–21:00", "с половины девятого до девяти вечера"], ["contact.hours", "8:45–18:00", "без четверти девять до шести"], ["contact.hours", "9:15–18:00", "с четверти десятого до шести"], ["contact.hours", "9:30–18:00", "с девяти тридцати до шести"],
    ["contact.hours", "круглосуточно", "24 часа в сутки"], ["contact.hours", "12:00–24:00", "с полудня до полуночи"], ["contact.hours", "Пн–Пт 9:00–18:00, Сб 10:00–16:00", "по будням 9-18, суббота 10-16"], ["contact.hours", "по средам в 19:00", "по средам в семь вечера"],
    ["content.services", [{title: "Кровля", price: "от 1500 ₽"}], "кровлю делаем от полутора тысяч"], ["content.services", [{title: "Стрижка", price: "1500 ₽"}], "стрижка полторы тысячи"], ["content.goods", [{title: "Кружка", price: "1 800 ₽"}, {title: "Ваза", price: "2 500 ₽"}], "кружки по 1800, вазы по две с половиной тысячи"],
    ["content.goods", [{title: "Кружка", price: "1500 ₽"}], "кружка 1,5к"], ["content.goods", [{title: "Кружка", price: "1,5 тыс. ₽"}], "кружка 1500"], ["content.goods", [{title: "Капучино", price: "250 ₽"}], "капучино двести пятьдесят"], ["content.goods", [{title: "Тарелки", price: "2200"}], "тарелки 2 200 рублей"],
    ["content.goods", [{title: "Шапка", price: "900 ₽"}], "шапки по 900"], ["content.services", [{title: "Пицца"}], "печём пиццу"], ["content.date", "12.06.2027", "12 июня 2027"], ["content.date", "12.06", "двенадцатого июня"], ["content.date", "12 июня 2027", "12.06.27"], ["content.date", "12 июня 2027 года, 15:30", "12 июня 2027, сбор в половине четвертого"],
    ["content.program", [{title: "Церемония", time: "16:00"}, {title: "Ужин", time: "17:00"}], "в четыре церемония, ужин в пять"], ["content.experience", [{title: "Бюро «Пример-А»", year: "2021–2026"}], "с 2021 по 2026 работала в бюро Пример-А"],
    ["about.what", "Ремонтируем крыши с 2012 года, более 300 домов", "крыши чиним с 2012, домов триста сделали"], ["about.different", "Один из первых мастеров, скидка 10 %", "скидка десять процентов, мы одни из первых"], ["content.facts", ["Витрина до 30 товаров"], "тридцать товаров"],
    ["contact.address", "ул. Тестовая, 5", "на Тестовой улице, 5"], ["contact.address", "Тестовая, д. 5, офис 12", "тестовая пять, офис двенадцать"], ["about.what", "Кофейня", "кофейню открываем"], ["contact.phone", "[телефон 1]", "звоните [телефон 1]"],
  ];
  for (const [field, value, words] of good) ok("value" in check(field, value, words), "принято: «" + words + "» → " + JSON.stringify(value), JSON.stringify(check(field, value, words)));
  const wrong = [
    ["contact.hours", "9:00–18:00", "кофейня в центре"], ["contact.hours", "8:00–21:00", "с восьми до восьми"], ["contact.hours", "8:15–20:00", "с восьми до восьми"], ["content.services", [{title: "Кровля", price: "от 900 ₽"}], "чиним крыши"], ["content.goods", [{title: "Кружка", price: "1600 ₽"}], "кружка полторы тысячи"],
    ["content.goods", [{title: "Кружка", price: "150 ₽"}], "кружка 1500"], ["content.date", "13 июня", "12 июня"], ["content.date", "12.07", "12 июня"], ["about.what", "Работаем 15 лет", "крыши чиним с 2012"], ["about.different", "Более пятисот клиентов", "клиентов много"], ["content.facts", ["Гарантия 5 лет"], "делаем на совесть"],
    ["content.goods", [{title: "Ваза"}], "делаем кружки"], ["content.goods", [{title: "Сумка", price: "900 ₽"}], "шапки по 900"], ["contact.address", "Тестовая, 7", "Тестовая, 5"], ["contact.address", "Садовая, 5", "Тестовая, 5"], ["contact.phone", "+7 900 000-00-09", "звоните [телефон 1]"], ["contact.email", "oleg@example.org", "почта есть"], ["about.name", "Кофейня 24", "кофейня, звоните [телефон 24]"],
  ];
  for (const [field, value, words] of wrong) ok(!("value" in check(field, value, words)), "не принято: «" + words + "» → " + JSON.stringify(value));
  ok(check("content.date", "12 июня 2027", "свадьба 12 июня").value === "12 июня", "год, которого человек не называл, убран, дата осталась");

  // ---------- settings ----------
  const problems = raw => { const list = []; const value = normalizeTalk(raw, {deepseek: {baseUrl: "https://api.example.com/anthropic", keyFile: "k"}}, list); return {list, value}; };
  const base = {provider: "deepseek", url: "https://api.example.com/chat/completions", model: "m"};
  ok(problems(undefined).value === null && problems({...base, enabled: false}).value === null && !problems(base).list.length, "настройки: без раздела и с enabled: false разговора нет, с тремя полями есть");
  ok(problems({...base, url: "https://evil.example/chat"}).list.length === 1 && problems({...base, url: "http://api.example.com/chat"}).list.length === 1, "настройки: ключ не уходит на другой узел и без шифрования");
  ok(problems({...base, provider: "x"}).list.length && problems({...base, params: {tools: []}}).list.length && problems({...base, timeoutSeconds: 60}).list.length, "настройки: чужой поставщик, инструменты и слишком долгий срок — отказ");

  ok(problems({...base, headers: ["X-Data-Retention: none", "x-region:eu"]}).value.headers["x-data-retention"] === "none" && !problems({...base, headers: ["X-A: 1"]}).list.length, "заголовки поставщика приняты");
  for (const headers of ["X-A: 1", {a: 1}, ["Authorization: Bearer x"], ["X-Api-Key: x"], ["X-Auth-Token: x"], ["Host: evil"], ["Content-Length: 1"], ["Cookie: a=b"], ["X-A: 1\r\nX-B: 2"], ["без двоеточия"], ["X-A: 1", "x-a: 2"], [1]]) ok(problems({...base, headers}).list.length && !problems({...base, headers}).list.join().includes("Bearer"), "заголовок не принят: " + JSON.stringify(headers));

  // ---------- the provider ----------
  let reply = null, seen = [], hold = null, now = 0, most = 0;
  const say = (content, more = {}, choice = {}) => ({choices: [{finish_reason: "stop", message: {content: typeof content === "string" ? content : JSON.stringify(content), ...more}, ...choice}], usage: {prompt_tokens: 1000, prompt_cache_hit_tokens: 800, completion_tokens: 50}});
  const provider = http.createServer(async (req, res) => {
    let text = ""; for await (const part of req) text += part;
    seen.push({auth: req.headers.authorization, retention: req.headers["x-data-retention"], body: JSON.parse(text)});
    now++; most = Math.max(most, now);
    if (hold) await hold;
    now--;
    const [status, data] = reply();
    res.writeHead(status, {"content-type": "application/json"}); res.end(typeof data === "string" ? data : JSON.stringify(data));
  }).listen(0, "127.0.0.1");
  await new Promise(r => provider.once("listening", r)); servers.push(provider);
  const origin = "http://127.0.0.1:" + provider.address().port;
  writeFileSync(join(dir, "key"), "secret-key-value\n", {mode: 0o600});
  const lines = [], log = createLog("debug", line => lines.push(line));
  const talkConfig = more => normalizeTalk({provider: "p", url: origin + "/chat/completions", model: "flash", params: {thinking: {type: "disabled"}}, headers: ["X-Data-Retention: none"], ...more}, {p: {baseUrl: origin + "/anthropic", keyFile: join(dir, "key")}}, []);
  const SECRET = "Тайное слово гостя", ask = (more = {}) => ({version: 1, system: "Правила", messages: [{role: "user", text: SECRET}], heard: [SECRET + ", с восьми до восьми"], ...more});
  const {talk} = createTalk({config: talkConfig(), log});
  const refused = async (t = talk, body = ask()) => { try { await t(body); return null; } catch (e) { return e; } };

  reply = () => [200, say({kind: "venue", set: {"contact.hours": "8:00–20:00", "contact.address": "Садовая, 9", "about.name": ""}, reply: "Ясно"})];
  const first = await talk(ask());
  ok(first.answer.set["contact.hours"] === "8:00–20:00" && !("contact.address" in first.answer.set) && first.unheard["contact.address"] && !("about.name" in first.answer.set) && first.spoke, "ответ: сказанное оставлено, выдуманный адрес вынут и назван, пустое убрано", JSON.stringify(first));
  ok(first.usage.input === 200 && first.usage.cached === 800 && first.usage.output === 50, "расход: вход без кеша, кеш и выход отдельно");
  const sent = seen.at(-1);
  ok(sent.auth === "Bearer secret-key-value" && sent.retention === "none" && sent.body.model === "flash" && sent.body.response_format.type === "json_object" && sent.body.thinking.type === "disabled" && !("tools" in sent.body) && sent.body.stream === false && sent.body.messages[0].role === "system", "обращение: ключ из файла поставщика, модель и поля из настроек, инструментов нет");

  for (const [name, answer, reason] of [["вызов инструмента", () => [200, say({reply: "x"}, {tool_calls: [{id: "1"}]})], "answer"], ["обрыв по длине", () => [200, say({reply: "x"}, {}, {finish_reason: "length"})], "answer"], ["не JSON", () => [200, say("Привет! " + SECRET)], "answer"], ["список вместо объекта", () => [200, say("[1]")], "answer"],
    ["пустой ответ", () => [200, "{}"], "answer"], ["кончились деньги", () => [402, SECRET], "balance"], ["ключ не принят", () => [401, SECRET], "key"], ["предел поставщика", () => [429, SECRET], "limit"], ["ошибка поставщика", () => [500, SECRET], "engine"]]) {
    reply = answer; const e = await refused();
    ok(e?.reason === reason && !e.message.includes(SECRET), "отказ: " + name + " → " + reason + ", слов гостя в ошибке нет", e?.message);
  }
  reply = () => [200, say("нет")];
  ok((await refused()).usage.output === 50, "негодный ответ: расход всё равно назван");
  for (const body of [ask({version: 2}), ask({messages: []}), ask({messages: [{role: "system", text: "x"}]}), ask({heard: [1]}), ask({system: ""})]) ok((await refused(talk, body))?.reason === "request", "негодный запрос — отказ до обращения к модели");

  // ---------- facts and what is forgotten ----------
  const told = "Обжариваем зерно сами. Окошко кассира сохранили и выдаём через него кофе", factsOf = async (set, more = {}) => { reply = () => [200, say({set, reply: "x"})]; return talk(ask({heard: [told], known: "", ...more})); };
  let f = await factsOf({"content.facts": ["Обжариваем зерно сами", "Гарантия 25 лет", "Лучшие бариста города"]});
  ok(JSON.stringify(f.answer.set["content.facts"]) === '["Обжариваем зерно сами"]' && f.unheard["content.facts"]?.includes("25"), "факты: выдуманные убраны, названный рядом остался", JSON.stringify(f));
  ok(f.untold.length === 1 && f.untold[0].startsWith("Окошко кассира"), "рассказанное и не записанное названо", JSON.stringify(f.untold));
  ok(!(await factsOf({"content.facts": ["Обжариваем зерно сами"]}, {known: '["Окошко кассира сохранили, выдаём через него кофе"]'})).untold.length, "записанное раньше не напоминается");
  ok(!("content.facts" in (await factsOf({"content.facts": ["Гарантия 25 лет"]})).answer.set), "одни выдуманные факты — поля нет");
  ok(!(await factsOf({}, {heard: ["Хочу красивый сайт в тёплых тонах, покажите варианты"]})).untold.length && !(await factsOf({"contact.hours": "8:00–22:00"}, {heard: ["Открыты каждый день, с восьми утра до десяти вечера"]})).untold.length, "просьба о виде и записанные часы — не пропущенный факт");
  ok((await factsOf({}, {known: undefined})).untold.length === 0 && (await refused(talk, ask({known: [1]})))?.reason === "request", "без known напоминаний нет, негодное — отказ");

  // ---------- ideas ----------
  reply = () => [200, say({reply: "x", ideas: ["Показать первым готовое окно", "Обещать гарантию 25 лет"]})];
  f = await talk(ask({heard: ["Чиним окна"]}));
  ok(JSON.stringify(f.answer.ideas) === '["Показать первым готовое окно"]' && f.unheard["pages.ideas"]?.includes("25"), "идея с числом, которого человек не называл, убрана и названа", JSON.stringify(f));
  ok(normalizeTalk({provider: "p", url: origin + "/c", model: "m", timeoutSeconds: 20, maxTokens: 16000}, {p: {baseUrl: origin, keyFile: "k"}}, []).timeoutSeconds === 20, "срок и длина ответа — с запасом на размышление");

  // ---------- figures of the reply ----------
  const strangeOf = async (text, more = {}) => { reply = () => [200, say({reply: text})]; return (await talk(ask({heard: ["Разводка плат до 16 слоёв, работаем двадцать лет"], known: "", told: "19 990 ₽ в год, первые 7 дней бесплатно", ...more}))).strange; };
  for (const good of ["До шестнадцати слоёв — это стоит показать.", "20 лет — это много.", "Сайт стоит 19 990 ₽ в год, семь дней бесплатно.", "Сделаем подбор в три шага, спросим 2–3 вещи.", "Один экран, пять разделов."])
    ok((await strangeOf(good)).length === 0, "число ответа сказано или обычная речь: " + good);
  const odd = await strangeOf("Хорошо. Сорок восемь слоёв — нет, до шестнадцати. Что дальше?");
  ok(odd.length === 1 && odd[0].said.startsWith("Сорок восемь") && odd[0].figures.join() === "48", "выдуманное число словами: названо предложение", JSON.stringify(odd));
  ok((await strangeOf("Гарантия 5 лет — хорошо."))[0]?.figures.join() === "5" && (await strangeOf("Скидка 15 % — это много.")).length === 1, "небольшое число с мерой — тоже обещание");
  ok((await strangeOf("Навес от 95 000 ₽.", {messages: [{role: "user", text: '{"files":[{"text":"Навес — 95000"}]}'}]})).length === 0 && (await strangeOf("Навес от 95 000 ₽.", {messages: [{role: "assistant", text: '{"reply":"от 95 000"}'}, {role: "user", text: "да"}]})).length === 1, "из документа — можно, из прежней реплики помощника — нет");
  ok((await strangeOf("Это 45 дней.", {messages: [{role: "user", text: '{"program":"Числа, которых никто не называл: 45"}'}]})).length === 1, "замечание программы числа не разрешает");
  reply = () => [200, say({reply: "48 слоёв"})];
  ok((await talk(ask())).strange.length === 0 && (await refused(() => talk(ask({told: 1})))) !== null, "прежняя служба без told: реплика не сверяется");

  // ---------- places and time ----------
  let open; hold = new Promise(r => { open = r; }); most = 0;
  const small = createTalk({config: talkConfig({maxConcurrent: 2, maxWaiting: 1, waitSeconds: 1}), log});
  reply = () => [200, say({reply: "x"})];
  const many = [1, 2, 3, 4].map(() => refused(small.talk));
  await new Promise(r => setTimeout(r, 100));
  ok((await many[3])?.reason === "busy" && small.state().busy === 2 && small.state().waiting === 1, "места: двое говорят, один ждёт, четвёртому отказ сразу");
  open(); hold = null;
  ok((await Promise.all(many.slice(0, 3))).every(e => e === null) && most === 2 && small.state().busy === 0, "места: ждавший получил ответ, больше двух сразу не было, все места свободны");
  hold = new Promise(() => {});
  const slow = createTalk({config: talkConfig({maxConcurrent: 1, waitSeconds: 0, timeoutSeconds: 1}), log});
  ok((await refused(slow.talk))?.reason === "timeout" && slow.state().busy === 0 && !slow.state().ok, "срок: молчание модели — отказ, место свободно");
  hold = null;

  // ---------- the service over HTTP ----------
  const service = {id: "main", main: true, url: "http://crm", origin: "http://crm", bridgeKey: "bridge", allowedTargets: [], maxConcurrent: 1, root: null};
  const config = {services: [service], service, engines: {}, listen: {allowFrom: []}, runs: {maxConcurrent: 1, drainSeconds: 0}, attachments: {}, browser: {enabled: false}, sandbox: {}, workspaces: null};
  const up = async talkSettings => { const executor = createExecutor({config: {...config, talk: talkSettings}, log, engines: new Map()}); const s = http.createServer(executor.handler).listen(0, "127.0.0.1"); await new Promise(r => s.once("listening", r)); servers.push(s);
    return {executor, post: async (body, key = "bridge") => { const r = await fetch("http://127.0.0.1:" + s.address().port + "/talk", {method: "POST", headers: {"x-skeeks-ai-bridge": key}, body: typeof body === "string" ? body : JSON.stringify(body)}); return [r.status, await r.json()]; }}; };
  const on = await up(talkConfig()), off = await up(null);
  reply = () => [200, say({reply: "Здравствуйте"})];
  ok((await on.post(ask()))[1].answer.reply === "Здравствуйте" && on.executor.runs.size === 0, "HTTP: ответ есть, место поручения не занято");
  // Every place of runs is taken: a talk goes on.
  on.executor.runs.set("main:1", {service, id: 1});
  ok((await on.post(ask()))[0] === 200, "HTTP: все места поручений заняты — разговор отвечает");
  on.executor.runs.clear();
  ok((await on.post(ask(), "wrong"))[0] === 403 && (await on.post("{", "bridge"))[0] === 400, "HTTP: чужой ключ моста и не JSON — отказ");
  ok((await off.post(ask()))[0] === 404 && on.executor.readiness().talk.model === "flash" && off.executor.readiness().talk === undefined, "HTTP: без раздела talk — 404, как у прежнего исполнителя");
  on.executor.drain();
  ok((await on.post(ask()))[1].reason === "draining", "HTTP: перед перезапуском новые разговоры не берутся");

  const journal = lines.join("\n");
  ok(!journal.includes(SECRET) && !journal.includes("secret-key-value") && !journal.includes("Садовая") && lines.some(l => l.includes('"talk.end"')), "журнал: слов гостя, ответа и ключа нет, итог обращения есть");
  console.log("OK: " + checks + " checks");
} catch (error) {
  console.error(error.stack); process.exitCode = 1;
} finally {
  for (const s of servers) { s.closeAllConnections?.(); s.close(); }
  rmSync(dir, {recursive: true, force: true});
  setTimeout(() => process.exit(), 100);
}
