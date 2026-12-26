/**
 * The window of the model and the folding up of the history (src/folder/context.mjs): what every program is told, what the service hears, calls of another
 * price, «Сжать», a chat begun with the ordinary window, a model the program does not know. Whole runs — with the double of Codex, whose window behaves as that
 * of the real 0.180 (docs/context-window.md); no model is called.
 *
 *   node tests/context-scenarios.mjs
 */
import http from "node:http";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {normalize} from "../src/executor/config.mjs";
import {createExecutor, createServiceWorkspaces, loadEngines} from "../src/executor/executor.mjs";
import {createLog} from "../src/executor/log.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {contextFacts, contextPlan, longCalls, normalizeContext} from "../src/folder/context.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
const ok = (condition, label, detail) => { if (!condition) throw new Error("FAILED: " + label + (detail === undefined ? "" : "\n" + JSON.stringify(detail))); checks++; console.log("ok " + checks + " — " + label); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dir = mkdtempSync(join(tmpdir(), "skai-context-"));
const servers = [];
try {
  // ---------- what a program is told ----------
  ok(same(contextPlan("codex", "gpt-6.3-astra"), {window: 1050000, compactAt: 829800, source: "docs"}) && same(contextPlan("codex", null), contextPlan("codex", "что угодно")), "Codex: окно API для любой модели, лишнее обрежет сама программа");
  ok(contextPlan("claude", "deepseek-flash").window === 1048576 && contextPlan("claude", "deepseek-flash[1m]").compactAt === 786432 && contextPlan("claude", "deepseek-v4-pro").window === 1048576, "DeepSeek: миллион и порог из документации поставщика, с пометкой [1m] и без неё");
  ok(contextPlan("claude", "k3.1-pro").window === 262144 && contextPlan("claude", "k3.2-flash").window === 1048576, "Kimi: k3.1-pro — 256 тыс., которые есть у любой подписки; k3.2-flash — миллион");
  ok(same(contextPlan("antigravity", "gemini-4-neon-high"), {window: 1048576, compactAt: 786432, source: "docs"}) && contextPlan("antigravity", "gemini-helium").window === 1048576, "Gemini: миллион, сжатие на 75 % — больше программа не берёт");
  ok(contextPlan("claude", "qwen-9") === null && contextPlan("claude", "claude-opus-5-5") === null && contextPlan("antigravity", "gemini-9") === null && contextPlan("opencode", "x") === null, "модель, окно которой не опубликовано: программе ничего не говорится");
  const own = {window: 500000, models: {"k3.1-pro": {window: 1048576}, "gpt-6-luna": false, small: {window: 200000, compactAt: 150000}}};
  ok(contextPlan("claude", "k3.1-pro", own).window === 1048576 && contextPlan("claude", "k3.1-pro", own).compactAt === 1048576 && contextPlan("codex", "gpt-6-luna", own) === null && same(contextPlan("codex", "small", own), {window: 200000, compactAt: 150000, source: "settings"}) && same(contextPlan("codex", "x", own), {window: 500000, compactAt: 450000, source: "settings"}) && contextPlan("codex", "x", false) === null,
    "настройки: модель важнее движка, false — как у самой программы");
  for (const bad of [5, "x", [], {window: "1"}, {window: 5}, {window: 200000, compactAt: 300000}, {models: []}, {models: {a: 5}}, {compactAt: 1e9}]) { const p = []; normalizeContext(bad, "engines.codex.context", p); if (p.length !== 1) throw new Error("FAILED: настройка принята: " + JSON.stringify(bad) + JSON.stringify(p)); }
  ok(same(normalizeContext(undefined, "x", []), {}) && normalizeContext(false, "x", []) === false, "настройки: негодные значения называются при запуске службы, без раздела — наибольшее окно");

  // ---------- what the service hears ----------
  ok(same(contextFacts("codex", contextPlan("codex", "m"), 828400), {window: 828400, compactAt: 784800, source: "engine"}) && same(contextFacts("codex", contextPlan("codex", "m"), 258400), {window: 258400, compactAt: 244800, source: "engine"}) && contextFacts("codex", null, 258400).compactAt === 244800, "Codex: окно называет программа, сжатие — 90 % её полного окна (272 тыс. → 244,8; 872 → 784,8)");
  ok(same(contextFacts("claude", contextPlan("claude", "deepseek-flash"), 1048576), {window: 1048576, compactAt: 753432, source: "engine"}) && contextFacts("claude", null, 200000).compactAt === 167000, "Claude Code: сжатие немного раньше заданного порога");
  ok(same(contextFacts("antigravity", contextPlan("antigravity", "gemini-4-neon"), 0), {window: 1048576, compactAt: 786432, source: "docs"}) && contextFacts("antigravity", null, 0) === null, "Gemini: программа окна не называет — число из описания поставщика, так и сказано");

  // ---------- the files and variables of the programs ----------
  const ctx = {isolated: true, workDir: "/work", engineDir: "/engine", tmpDir: "/tmp"}, mcp = {url: "http://x/mcp", token: "t", tools: []};
  const launch = async (kind, context) => (await createFolderEngine(kind, {auth: {type: "none"}})).launch({ctx, home: "/engine/x", prompt: "", mcp, context});
  const codex = await launch("codex", contextPlan("codex", "m")), toml = codex.files["config.toml"];
  ok(toml.includes("model_context_window = 1050000\nmodel_auto_compact_token_limit = 829800\n") && toml.indexOf("model_context_window") < toml.indexOf("[features]") && !(await launch("codex", null)).files["config.toml"].includes("context_window"), "Codex: обе настройки в начале config.toml, без плана их нет");
  const claude = (await launch("claude", contextPlan("claude", "deepseek-flash"))).env, plain = (await launch("claude", null)).env;
  ok(claude.CLAUDE_CODE_MAX_CONTEXT_TOKENS === "1048576" && claude.CLAUDE_CODE_AUTO_COMPACT_WINDOW === "786432" && !("CLAUDE_CODE_MAX_CONTEXT_TOKENS" in plain), "Claude Code: окно и порог переменными, модель Claude остаётся как есть");
  ok((await launch("antigravity", contextPlan("antigravity", "gemini-4-neon"))).env.AGY_CLI_AUTO_COMPACT_OVERRIDE === "786432" && !("AGY_CLI_AUTO_COMPACT_OVERRIDE" in (await launch("antigravity", null)).env), "Antigravity: порог сжатия переменной программы");

  // ---------- calls of another price ----------
  const long = longCalls(272000, {calls: 1, input: 300000, cached: 0, output: 5});
  long.add("a", {input: 272000, cached: 1, output: 9}); long.add("b", {input: 272001, cached: 200000, output: 3}); long.add("b", {input: 272001, cached: 200000, output: 7}); long.add("c", {});
  ok(same(long.total(), {from: 272000, calls: 2, input: 572001, cached: 200000, output: 12}), "большие обращения: строго больше порога, повтор одного обращения не задваивается, счёт до перезапуска сохранён", long.total());
  const read = async (kind, events) => { const r = (await createFolderEngine(kind, {})).reader({}), l = longCalls(1000); for (const e of events) for (const x of r.push(JSON.stringify(e))) if (x.call) l.add(x.call.id, x.call); return l.total(); };
  const said = (id, input, output) => ({type: "assistant", message: {id, usage: {input_tokens: 10, cache_read_input_tokens: input - 10, output_tokens: output}, content: []}});
  ok(same(await read("claude", [said("1", 900, 5), said("2", 1200, 1), said("2", 1200, 40)]), {from: 1000, calls: 1, input: 1200, cached: 1190, output: 40}), "Claude Code: размер каждого обращения отдельно, сообщение в нескольких частях — одно");
  const step = (i, state, input, output) => ({event: "step_update", step_update: {step_index: i, step_type: "agent_response", state, usage: {input_tokens: 100, cache_read_tokens: input - 100, output_tokens: output}}});
  ok(same(await read("antigravity", [step(1, "ACTIVE", 1500, 3), step(1, "DONE", 1500, 30), step(2, "DONE", 800, 9)]), {from: 1000, calls: 1, input: 1500, cached: 1400, output: 30}), "Antigravity: то же по шагам");

  // ---------- whole runs ----------
  const KEY = "bridge-key-of-the-test", TOKEN = "run-token-of-the-context-test", runs = new Map(), lines = [];
  const crm = http.createServer(async (q, res) => {
    let t = ""; for await (const p of q) t += p;
    const send = data => { res.writeHead(200, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
    if (!q.url.startsWith("/ai-chat-store")) return send({success: true, tools: [], data: {id: 1}});
    const d = JSON.parse(t), r = runs.get(d.run);
    if (d.op === "agentStart") return send({message: r.message, messageId: d.run, confirmed: null, state: r.state ?? {}, cancel: false, model: r.model ?? null, effort: null, knowledge: {globalRules: "", skills: [], projectRules: ""}, ...(r.context ? {context: r.context} : {})});
    if (d.op === "get") return send({id: r.chat, site_id: 6, ai_project_id: 6, owner_id: 1, engine: r.engine, engine_sessions: {}, catalog_revs: {}, history: [{id: 1, role: "user", text: r.message}], files: []});
    if (d.op === "agentFinish") { r.finish = d; return send({done: true}); }
    send({ok: true, saved: true, cancel: false, notes: []});
  }).listen(0, "127.0.0.1");
  await new Promise(r => crm.once("listening", r)); servers.push(crm);
  const url = "http://127.0.0.1:" + crm.address().port, login = join(dir, "login");
  mkdirSync(login); writeFileSync(join(login, "auth.json"), "{}", {mode: 0o600}); writeFileSync(join(dir, "key"), KEY, {mode: 0o600});
  const fake = process.platform === "win32" ? {bin: process.execPath, binArgs: [join(PACKAGE, "tests", "fake-codex.mjs")]} : {bin: "/bin/sh", binArgs: [join(PACKAGE, "tests", "fake-node"), join(PACKAGE, "tests", "fake-codex.mjs")]};
  const engine = {enabled: true, mode: "folder", ...fake, network: false, auth: {type: "subscription", dir: login}};
  const config = normalize({service: {url, bridgeKeyFile: join(dir, "key")}, workspaces: {root: join(dir, "ws")}, browser: {enabled: false}, runs: {maxConcurrent: 2}, engines: {codex: engine, "codex-old": {...engine, context: false}}}, dir);
  const log = createLog("debug", line => lines.push(line)), {loaded, problems} = await loadEngines(config, log);
  const executor = createExecutor({config, log, engines: loaded, problems, workspaces: await createServiceWorkspaces(config, log), sandbox: createSandbox(config.sandbox, {log})});
  let number = 0;
  const go = async (message, more = {}) => {
    // The journal of a session is read with a second to spare (codex.mjs): the folding up of the run before must not be taken for this one's.
    await new Promise(x => setTimeout(x, 1100));
    const run = ++number, r = {message, chat: 7001, engine: "codex", ...more}; runs.set(run, r);
    executor.accept({run, chat: r.chat, lease: "l".repeat(40), project: {kind: "project", id: 6}, workspace: {project: 6, chat: r.chat, mode: "project"}, targets: [{kind: "crm", origin: url, token: TOKEN}], timeLimitSeconds: 120}, TOKEN);
    for (let i = 0; i < 300 && !r.finish; i++) await new Promise(x => setTimeout(x, 100));
    if (!r.finish) throw new Error("FAILED: поручение не закончилось\n" + lines.slice(-6).join("\n"));
    return r.finish;
  };
  const LONG = {longFrom: 272000};
  let f = await go("Коротко", {context: LONG});
  ok(!f.failed && f.usage.context.window === 828400 && f.usage.context.compactAt === 784800 && f.usage.context.source === "engine" && f.usage.long.calls === 0 && f.usage.input === 1000, "короткое поручение: расход прежний, окно 828 тыс., больших обращений нет", f.usage ?? f);
  f = await go("Большое FAKE:size=300000", {context: LONG});
  ok(f.usage.context.lastInput === 300000 && same(f.usage.long, {from: 272000, calls: 1, input: 300000, cached: 150000, output: 100}), "обращение в 300 тыс. названо отдельно", f.usage);
  f = await go("Дальше FAKE:size=780000");
  ok(!lines.some(l => l.includes('"engine.compacted"')) && !("long" in f.usage) && f.usage.context.lastInput === 780000, "до порога истории никто не сжимает; прежний сервис порога цены не называет — поля нет");
  f = await go("Ещё FAKE:size=790000"); f = await go("И ещё");
  ok(lines.filter(l => l.includes('"engine.compacted"')).length === 1 && f.usage.context.lastInput === 1000, "за порогом программа сжимает сама, чат продолжается", f.usage.context);

  f = await go("Большой чат FAKE:size=400000", {chat: 7002}); let before = lines.filter(l => l.includes('"engine.compacted"')).length;
  f = await go("Сожми и ответь", {chat: 7002, context: {...LONG, compact: true}});
  ok(lines.filter(l => l.includes('"engine.compacted"')).length === before + 1 && f.usage.context.lastInput === 1000 && f.usage.context.compactAt === 784800, "«Сжать»: история сжата до ответа, дальше порог обычный", f.usage.context);
  f = await go("Ещё работа FAKE:size=400000", {chat: 7002}); f = await go("Ещё", {chat: 7002});
  ok(lines.filter(l => l.includes('"engine.compacted"')).length === before + 1 && f.usage.context.lastInput === 400000, "«Сжать» действует на одно поручение");
  f = await go("Новый чат", {chat: 7003, context: {compact: true}});
  ok(!f.failed && f.usage.context.window === 828400, "«Сжать» в чате без истории ничего не меняет");

  f = await go("Начат в обычном окне FAKE:size=200000", {chat: 7004, engine: "codex-old"});
  ok(f.usage.context.window === 258400 && f.usage.context.compactAt === 244800, "context: false — окно самой программы");
  // The setting is changed, the chat goes on with the same session.
  const session = id => { const at = join(dir, "ws", "projects", "6", "chats", String(id), "engine", "codex", "skeeks-session.json"); return existsSync(at) ? JSON.parse(readFileSync(at, "utf8")).session : null; };
  const former = session(7004); loaded.get("codex-old").engine.context = {}; before = lines.filter(l => l.includes('"engine.compacted"')).length;
  f = await go("Продолжи FAKE:size=300000", {chat: 7004, engine: "codex-old"});
  ok(former && session(7004) === former && f.usage.context.window === 828400 && f.usage.context.lastInput === 300000 && lines.filter(l => l.includes('"engine.compacted"')).length === before, "чат, начатый в прежнем окне, продолжается той же сессией в новом, без сжатия", [former, session(7004), f.usage.context]);

  f = await go("Неизвестная", {chat: 7005, model: "unknown-9"});
  const small = lines.map(l => JSON.parse(l)).filter(l => l.event === "engine.context.small");
  ok(!f.failed && f.usage.context.window === 258400 && f.usage.context.compactAt === 244800 && small.length === 1 && small[0].asked === 1050000 && small[0].window === 258400, "модель, которой программа не знает: поручение выполнено в обычном окне, в журнале запись", small);
  console.log("OK: " + checks + " checks");
} catch (error) {
  console.error(error.stack); process.exitCode = 1;
} finally {
  for (const s of servers) { s.closeAllConnections?.(); s.close(); }
  rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  setTimeout(() => process.exit(), 200);
}
