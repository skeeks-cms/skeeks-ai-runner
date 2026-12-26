/**
 * The real Codex program against a double of the model (docs/context-window.md): which window it takes from the executor's settings, how old and long chats go
 * on, when it folds the history up and whether it does so when asked. No sign-in, no subscription, no network: the double answers and names the sizes itself.
 *
 *   node tests/codex-window-real.mjs --codex=/opt/skeeks-ai/engines/codex [--model=gpt-6.3-astra]
 *
 * Its own temporary folder; the executor and its launches are not touched. A model the program does not know keeps the ordinary window: it is said, not failed.
 */
import http from "node:http"; import {spawn} from "node:child_process"; import {mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync} from "node:fs"; import {join} from "node:path"; import {homedir} from "node:os";
import {COMPACT_NOW, contextPlan} from "../src/folder/context.mjs";
const flag = (name, other) => process.argv.find(a => a.startsWith("--" + name + "="))?.slice(name.length + 3) ?? other;
const bin = flag("codex", "codex"), MODEL = flag("model", "gpt-6.3-astra"), root = mkdtempSync(join(homedir(), "skai-window-")), work = join(root, "work"); mkdirSync(work);
let size = 1000, seen = [];
const server = http.createServer(async (q, r) => { let t = ""; for await (const p of q) t += p; if (q.method !== "POST") { r.writeHead(404); return r.end("{}"); }
  let b = {}; try { b = JSON.parse(t); } catch {}
  const text = JSON.stringify(b.input ?? ""), compact = /compact/.test(q.url) || /CONTEXT CHECKPOINT|handoff summary/i.test(text.slice(-3000)); seen.push({url: q.url, model: b.model, effort: b.reasoning?.effort ?? null, compact, chars: t.length});
  const input = compact ? size : seen.at(-2)?.compact ? 5000 : size, id = "r" + seen.length, item = {type: "message", id: "m" + id, role: "assistant", status: "completed", content: [{type: "output_text", text: compact ? "Кратко" : "Готово", annotations: []}]};
  r.writeHead(200, {"content-type": "text/event-stream"}); const e = o => r.write("event: " + o.type + "\ndata: " + JSON.stringify(o) + "\n\n");
  e({type: "response.created", response: {id}}); e({type: "response.output_item.done", output_index: 0, item});
  e({type: "response.completed", response: {id, output: [item], usage: {input_tokens: input, input_tokens_details: {cached_tokens: 0}, output_tokens: 10, output_tokens_details: {reasoning_tokens: 0}, total_tokens: input + 10}}}); r.end(); }).listen(0, "127.0.0.1");
await new Promise(r => server.once("listening", r));
const lines = f => readFileSync(f, "utf8").trim().split("\n").map(l => { try { return JSON.parse(l); } catch { return {}; } });
const find = d => readdirSync(d, {withFileTypes: true}).flatMap(e => e.isDirectory() ? find(join(d, e.name)) : e.name.startsWith("rollout") ? [join(d, e.name)] : []);
async function turn(home, {model = MODEL, effort = null, named = true, more = [], session = null, input = 1000}) {
  size = input; seen = []; mkdirSync(home, {recursive: true});
  writeFileSync(join(home, "config.toml"), ['approval_policy = "never"', `model = "${model}"`, ...(effort ? [`model_reasoning_effort = "${effort}"`] : []), 'model_provider = "x"', ...more, "[features]", "plugins = false", "remote_plugin = false", "apps = false", "[model_providers.x]", 'name = "x"', `base_url = "http://127.0.0.1:${server.address().port}/v1"`, 'env_key = "XK"', 'wire_api = "responses"'].join("\n"));
  const c = spawn(bin, ["exec", "--json", "--skip-git-repo-check", "-C", work, "--dangerously-bypass-approvals-and-sandbox", ...(named ? ["--model", model] : []), ...(session ? ["resume", session] : []), "-"], {env: {...process.env, CODEX_HOME: home, XK: "k"}, windowsHide: true}); let out = "", err = ""; c.stdout.on("data", d => out += d); c.stderr.on("data", d => err += d); c.stdin.end("Привет");
  const timer = setTimeout(() => c.kill(), 40000), code = await new Promise(r => c.on("close", r)); clearTimeout(timer);
  const id = /"thread_id":"([^"]+)"/.exec(out)?.[1], j = lines(find(join(home, "sessions"))[0]);
  return {code, id, window: j.filter(e => e.payload?.type === "token_count").at(-1)?.payload.info?.model_context_window, compacted: j.filter(e => e.type === "compacted").length, calls: seen.map(s => s.compact ? "compact" : "turn").join(","), model: seen.at(-1)?.model, effort: seen.at(-1)?.effort, err: code ? (out + err).slice(-400) : undefined};
}
const plan = contextPlan("codex", MODEL), told = at => ["model_context_window = " + plan.window, "model_auto_compact_token_limit = " + at], BIG = told(plan.compactAt);
let checks = 0, r, s;
const ok = (condition, label, detail) => { if (!condition) throw new Error("FAILED: " + label + "\n" + JSON.stringify(detail)); checks++; console.log("ok " + checks + " — " + label); };
try {
  const usual = await turn(join(root, "a"), {}), h = join(root, "b");
  r = await turn(h, {more: BIG, input: 300000});
  ok(!usual.code && !r.code && r.window >= usual.window, "окно: обычное " + usual.window + ", с настройкой исполнителя " + r.window, [usual, r]);
  if (r.window === usual.window) console.log("ВНИМАНИЕ: программа не поднимает окно модели " + MODEL + " — без входа она знает только встроенный список (codex debug models --bundled)");
  else {
    const at = Math.min(plan.compactAt, Math.floor(r.window / 0.95 * 0.9));
    s = await turn(h, {more: BIG, session: r.id, input: at - 5000});
    ok(!s.code && !s.compacted, "длинный чат: 300 тыс. → " + (at - 5000) + ", истории никто не сжимает", s);
    s = await turn(h, {more: BIG, session: r.id, input: at + 5000}); s = await turn(h, {more: BIG, session: r.id, input: 9000});
    ok(!s.code && s.compacted === 1 && s.calls === "compact,turn", "за порогом " + at + " программа сжимает историю и отвечает", s);
    const old = join(root, "c"); r = await turn(old, {input: 200000}); s = await turn(old, {more: BIG, session: r.id, input: 300000});
    ok(!s.code && s.id === r.id && !s.compacted && s.window > r.window, "чат, начатый в обычном окне, продолжается в большом без сжатия", s);
    const fold = join(root, "d"); r = await turn(fold, {more: BIG, input: 400000}); s = await turn(fold, {more: told(COMPACT_NOW), session: r.id, input: 400000});
    ok(!s.code && s.compacted === 1 && s.calls === "compact,turn", "«Сжать»: низкий порог одного запуска сжимает историю до ответа", s);
    const back = join(root, "e"); r = await turn(back, {more: BIG, input: 500000}); s = await turn(back, {session: r.id, input: 9000});
    ok(!s.code && s.calls === "compact,turn", "возврат к обычному окну: большой чат сжимается и продолжается", s);
  }
  const other = flag("other", "gpt-6-luna"), change = join(root, "g");
  r = await turn(change, {more: BIG, effort: "low"}); s = await turn(change, {more: BIG, model: other, effort: "high", session: r.id}); const same = await turn(change, {more: BIG, model: other, effort: "low", session: r.id});
  ok(r.model === MODEL && s.model === other && s.effort === "high" && same.model === other && same.effort === "low", "смена модели и глубины рассуждений в начатом чате действует", [r, s, same]);
  s = await turn(join(root, "f"), {model: "gpt-9-unknown", more: BIG});
  ok(!s.code && s.window === 258400, "модель, которой программа не знает: запуск не ломается, окно обычное", s);
  console.log("OK: " + checks + " checks");
} catch (error) { console.error(error.message); process.exitCode = 1; }
server.close(); server.closeAllConnections(); rmSync(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 300});
