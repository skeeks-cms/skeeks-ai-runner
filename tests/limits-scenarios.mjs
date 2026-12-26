/**
 * Scenarios of POST /limits (src/executor/limits-check.mjs): what is left of the connections asked without a run — a fake address of a
 * balance, doubles of the programs (tests/fake-limits.mjs), silence, rubbish, no sign-in, another service, the journal without amounts.
 *
 *   node tests/limits-scenarios.mjs            # on Linux with SKAI_SANDBOX=linux — the programs in the closed environment
 */
import http from "node:http";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {homedir, tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createLimitsCheck, readBalance} from "../src/executor/limits-check.mjs";
import {createExecutor} from "../src/executor/executor.mjs";
import {createLog} from "../src/executor/log.mjs";
import {createSandbox, normalizeSandbox} from "../src/executor/sandbox/index.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
const ok = (condition, label, detail = "") => { if (!condition) throw new Error("FAILED: " + label + (detail ? "\n" + JSON.stringify(detail) : "")); checks++; console.log("ok " + checks + " — " + label); };
const closed = process.env.SKAI_SANDBOX === "linux";
const dir = mkdtempSync(join(closed ? homedir() : tmpdir(), "skai-limits-")), servers = [];
process.env.SKEEKS_FAKE_SECRET = "of-the-executor";
try {
  const problemsOf = provider => { const list = []; const value = normalizeSandbox({gateway: {providers: {p: provider}}}, dir, list).gateway.providers.p; return {list, value}; };
  ok(problemsOf({baseUrl: "https://api.deepseek.com/anthropic", keyFile: "k"}).value.balanceUrl === "https://api.deepseek.com/user/balance", "настройки: адрес баланса DeepSeek известен сам");
  ok(!("balanceUrl" in problemsOf({baseUrl: "https://api.kimi.example/coding", keyFile: "k"}).value) && !("balanceUrl" in problemsOf({baseUrl: "https://api.deepseek.com.evil.example/", keyFile: "k"}).value), "настройки: у другого поставщика и у похожего узла адреса нет");
  ok(!("balanceUrl" in problemsOf({baseUrl: "https://api.deepseek.com/anthropic", keyFile: "k", balanceUrl: false}).value), "настройки: false — баланс не спрашивать");
  ok(["https://other.example/b", "http://api.deepseek.com/user/balance", "x", 5].every(balanceUrl => problemsOf({baseUrl: "https://api.deepseek.com/anthropic", keyFile: "k", balanceUrl}).list.length === 1), "настройки: ключ не уходит на другой узел и без шифрования");

  // ---------- the balance ----------
  let reply = () => [200, "{}"], seen = [];
  const supplier = http.createServer((req, res) => { seen.push({url: req.url, method: req.method, auth: req.headers.authorization, agent: req.headers["user-agent"]}); const r = reply(); if (!r) return; res.writeHead(r[0], {"content-type": "application/json", ...(r[2] ?? {})}); res.end(typeof r[1] === "string" ? r[1] : JSON.stringify(r[1])); }).listen(0, "127.0.0.1");
  await new Promise(r => supplier.once("listening", r)); servers.push(supplier);
  const origin = "http://127.0.0.1:" + supplier.address().port;
  writeFileSync(join(dir, "key"), "sk-secret-key-value\n", {mode: 0o600});
  const money = (total, currency = "USD", available = true) => ({is_available: available, balance_infos: [{currency, total_balance: total, granted_balance: "0.00", topped_up_balance: total}]});
  const lines = [], log = createLog("debug", line => lines.push(line));
  const providers = {deepseek: {baseUrl: origin + "/anthropic", keyFile: join(dir, "key"), balanceUrl: origin + "/user/balance"}, kimi: {baseUrl: origin + "/kimi", keyFile: join(dir, "key")}};
  const gateway = async (id, provider) => [id, {engine: await createFolderEngine("claude", {id, auth: {type: "gateway", provider}}), options: {}}];
  const paid = new Map([await gateway("claude-deepseek", "deepseek"), await gateway("claude-kimi", "kimi")]);
  let clock = Date.now();
  const checker = more => createLimitsCheck({engines: paid, providers, talk: "deepseek", log, httpSeconds: 1, now: () => clock, root: dir, ...more});
  const once = async (more, id = "claude-deepseek") => (await checker(more).check("main")).connections[id];

  reply = () => [200, money("12.34")];
  let r = await once();
  ok(r.status === "ok" && r.balance.available && JSON.stringify(r.balance.amounts) === '[{"currency":"USD","total":"12.34"}]' && r.talk === true && r.at === Math.floor(clock / 1000), "баланс: сумма текстом, как у поставщика, разговоры гостей идут тем же ключом", r);
  ok(seen.length === 1 && seen[0].url === "/user/balance" && seen[0].method === "GET" && seen[0].auth === "Bearer sk-secret-key-value" && seen[0].agent === "skeeks-ai-runner", "баланс: одно чтение своим именем, без обращения к модели");
  r = await once({}, "claude-kimi");
  ok(r.status === "unsupported" && !("talk" in r) && seen.every(s => s.url === "/user/balance"), "Kimi: остаток не сообщается, ни одного запроса поставщику", r);
  reply = () => [200, {is_available: false, balance_infos: [{currency: "CNY", total_balance: "0.00"}, {currency: "USD", total_balance: "-0.12"}]}];
  r = await once();
  ok(!r.balance.available && r.balance.amounts.length === 2 && r.balance.amounts[1].total === "-0.12", "баланс: две валюты, долг и «денег не хватает»");
  for (const [name, answer, reason] of [["не JSON", [200, "<html>SECRET</html>"], "answer"], ["пустой объект", [200, "{}"], "answer"], ["нет сумм", [200, {is_available: true, balance_infos: []}], "answer"], ["сумма числом", [200, {is_available: true, balance_infos: [{currency: "USD", total_balance: 5}]}], "answer"],
    ["сумма словом", [200, money("SECRET")], "answer"], ["валюта словом", [200, money("1", "dollars")], "answer"], ["ответ в мегабайт", [200, "x".repeat(1048576)], "answer"], ["ключ не принят", [401, "SECRET"], "key"], ["частые запросы", [429, "SECRET"], "rate"], ["ошибка сервера", [500, "SECRET"], "network"], ["пересылка", [302, "", {location: "https://other.example/"}], "network"], ["молчание", null, "timeout"]]) {
    reply = () => answer; r = await once();
    ok(r.status === "failed" && r.reason === reason && Object.keys(r).sort().join() === "at,reason,status,talk", "баланс, сбой: " + name + " → " + reason, r);
  }
  r = await once({providers: {...providers, deepseek: {...providers.deepseek, keyFile: join(dir, "none")}}});
  ok(r.reason === "key", "баланс: файла ключа нет — сбой проверки");
  r = await once({providers: {...providers, deepseek: {...providers.deepseek, balanceUrl: "http://127.0.0.1:1/"}}});
  ok(r.reason === "network", "баланс: поставщик не отвечает — сбой проверки");
  ok(readBalance("null") === null && readBalance('{"is_available":"yes","balance_infos":[{"currency":"USD","total_balance":"1"}]}') === null, "баланс: негодная форма не принимается");

  // ---------- not too often ----------
  reply = () => [200, money("5.00")]; seen = [];
  const kept = checker();
  await Promise.all([kept.check("main"), kept.check("main", true), kept.check("main")]);
  ok(seen.length === 1, "частота: трое спросили сразу — проверка одна", seen.length);
  clock += 59000; await kept.check("main", true); ok(seen.length === 1, "частота: кнопка чаще раза в минуту новой проверки не делает");
  clock += 2000; await kept.check("main"); ok(seen.length === 1, "частота: по расписанию свежий ответ не переспрашивается");
  await kept.check("main", true); ok(seen.length === 2, "частота: через минуту кнопка спрашивает снова");
  reply = () => [500, ""]; clock += 601000; r = (await kept.check("main")).connections["claude-deepseek"]; reply = () => [200, money("4.00")]; clock += 61000;
  ok(r.status === "failed" && (await kept.check("main")).connections["claude-deepseek"].balance.amounts[0].total === "4.00", "частота: сбой долго не держится, следующая проверка его поправляет");

  // ---------- the programs ----------
  const fake = process.platform === "win32" ? {bin: process.execPath, binArgs: [join(PACKAGE, "tests", "fake-limits.mjs")]} : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "fake-limits.mjs")]};
  const problems = [], sandbox = createSandbox(normalizeSandbox({mode: closed ? "linux" : "none", linux: {readOnlyPaths: [PACKAGE]}}, dir, problems), {log});
  if (problems.length) throw new Error(problems.join("\n"));
  const FILE = {codex: "auth.json", antigravity: ".gemini/antigravity-cli/antigravity-oauth-token"}, root = join(dir, "root");
  mkdirSync(root);
  const journal = join(dir, "launches");
  const program = async (kind, what, more = {}) => {
    const login = join(dir, "login-" + kind + "-" + what), file = join(login, ...FILE[kind].split("/"));
    mkdirSync(dirname(file), {recursive: true});
    if (what !== "nofile") writeFileSync(file, JSON.stringify({do: what, ...(closed ? {} : {log: journal}), ...more}), {mode: 0o600});
    const engine = await createFolderEngine(kind, {id: kind, ...fake, network: false, auth: {type: "subscription", dir: login}});
    const result = (await createLimitsCheck({engines: new Map([[kind, {engine, options: {}}]]), sandbox, root, log, seconds: what === "silent" ? 1 : 15}).check("main")).connections[kind];
    return {result, file};
  };
  const cases = [];
  for (const kind of ["codex", "antigravity"]) for (const [what, reason] of [["ok"], ["signedout", "login"], ["old", "program"], ["junk", "answer"], ["silent", "timeout"], ["nofile", "login"], ["crash", kind === "codex" ? "program" : "network"]]) cases.push([kind, what, reason]);
  for (const [kind, what, reason] of cases) {
    const {result} = await program(kind, what);
    if (reason) ok(result.status === "failed" && result.reason === reason && !("windows" in result), kind + ", сбой: " + what + " → " + reason, result);
    else {
      const [five, week] = result.windows ?? [], now = Date.now() / 1000;
      ok(result.status === "ok" && result.windows.length === 2 && five.window === 300 && five.usedPercent === (kind === "codex" ? 7 : 37.6) && Math.abs(five.resetsAt - now - (kind === "codex" ? 3600 : 3000)) < 60 && Math.abs(five.at - now) < 60 && week.window === 10080
        && (kind === "codex" ? week.usedPercent === 41 : week.usedPercent === 0 && week.resetsAt === null), kind + ": два периода, доля и время; чужие группы и непонятные периоды не взяты", result);
    }
    ok(!existsSync(join(root, "limits", kind)), kind + ", " + what + ": копии входа после проверки нет");
  }
  r = (await program("codex", "other")).result;
  ok(r.windows.length === 1 && r.windows[0].usedPercent === 100, "codex: берётся общий лимит подписки, а не лимит отдельной модели", r);
  const renewed = await program("codex", "renew");
  ok(renewed.result.status === "ok" && JSON.parse(readFileSync(renewed.file, "utf8")).renewed === true, "codex: обновлённый программой вход возвращён в папку входа");
  if (!closed) ok(readFileSync(journal, "utf8").trim().split("\n").every(l => / ok$/.test(l)), "программам не дано лишнего: пустая папка, свои параметры, нет переменных исполнителя", readFileSync(journal, "utf8"));

  // ---------- the service over HTTP ----------
  const service = {id: "main", main: true, url: "http://crm", origin: "http://crm", bridgeKey: "bridge", allowedTargets: [], maxConcurrent: 1, root: null}, stand = {...service, id: "stand", main: false, bridgeKey: "bridge-2"};
  const owned = new Map([...paid, ["antigravity", {engine: await createFolderEngine("antigravity", {id: "antigravity", auth: {type: "subscription", dir: join(dir, "nowhere")}}), options: {ownerUserIds: [1], ownerService: "main"}}]]);
  const executor = createExecutor({config: {services: [service, stand], service, engines: {}, listen: {allowFrom: []}, runs: {maxConcurrent: 1, drainSeconds: 0}, attachments: {}, browser: {enabled: false}, sandbox: {gateway: {providers}}, workspaces: null, talk: null}, log, engines: owned, problems: {broken: "нет программы"}, sandbox});
  const server = http.createServer(executor.handler).listen(0, "127.0.0.1");
  await new Promise(done => server.once("listening", done)); servers.push(server);
  const post = async (key, body = {version: 1}) => { const a = await fetch("http://127.0.0.1:" + server.address().port + "/limits", {method: "POST", headers: {"x-skeeks-ai-bridge": key}, body: JSON.stringify(body)}); return [a.status, await a.json()]; };
  executor.runs.set("main:1", {service, id: 1});
  const [status, main] = await post("bridge");
  ok(status === 200 && main.version === 1 && Object.keys(main.connections).sort().join() === "antigravity,broken,claude-deepseek,claude-kimi" && main.connections.broken.reason === "program" && main.connections.antigravity.reason === "login", "HTTP: все подключения сервиса, занятые места поручений не мешают", main);
  ok(!("antigravity" in (await post("bridge-2"))[1].connections), "HTTP: личное подключение другой CRM не названо");
  ok((await post("wrong"))[0] === 403 && (await post("bridge", {}))[0] === 400 && (await post("bridge", null))[0] === 400, "HTTP: чужой ключ и негодный запрос — отказ");
  ok(!JSON.stringify(executor.readiness()).includes("amounts"), "HTTP: состояние службы без ключа об остатках не говорит");
  executor.runs.clear(); executor.drain();
  ok((await post("bridge"))[1].reason === "draining", "HTTP: перед перезапуском проверок нет");

  const text = lines.join("\n");
  ok(!/SECRET|sk-secret|12\.34|0\.12|eyJ|example\.org|amounts/.test(text) && lines.some(l => l.includes('"limits.checked"')), "журнал: ключа, сумм и слов поставщика нет, итог проверки есть", lines.filter(l => /SECRET|sk-secret|12\.34|eyJ/.test(l)).slice(0, 2));
  console.log("OK: " + checks + " checks");
} catch (error) {
  console.error(error.stack); process.exitCode = 1;
} finally {
  for (const s of servers) { s.closeAllConnections?.(); s.close(); }
  rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  setTimeout(() => process.exit(), 100);
}
