/**
 * An executor whose key is one to the studio's gateway of models (src/executor/sandbox/gateway.mjs, `gateway: true`): the pass of the run, the number of a request, a spare
 * gateway. The gateways here are fake; the real one has its own checks (skeeks-ai-gateway), the way through both — tests/shared-gateway-real.mjs.
 *
 *   node tests/shared-gateway-scenarios.mjs
 */
import http from "node:http";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createGateway} from "../src/executor/sandbox/gateway.mjs";
import {normalizeSandbox} from "../src/executor/sandbox/config.mjs";
import {createLimitsCheck} from "../src/executor/limits-check.mjs";
import {validateDelivery} from "../src/executor/executor.mjs";
import {claudeFolder as claudeFolder} from "../src/folder/claude.mjs";
import {troubleOf, troubleText} from "../src/folder/limits.mjs";

const dir = mkdtempSync(join(tmpdir(), "skeeks-ai-shared-gateway-")), keyFile = join(dir, "gw.key");
process.on("exit", () => rmSync(dir, {recursive: true, force: true}));
writeFileSync(keyFile, "key-of-this-machine", {mode: 0o600});
let checks = 0;
const ok = (condition, what, detail) => { if (!condition) throw new Error("FAILED: " + what + " " + JSON.stringify(detail)); console.log("ok " + ++checks + " — " + what); };
const PASS = "p".repeat(60) + "." + "s".repeat(90);
async function fake(answer) {
  const g = {seen: [], answer};
  g.server = http.createServer(async (req, res) => { let text = ""; for await (const part of req) text += part; g.seen.push({url: req.url, headers: req.headers, body: text}); g.answer(req, res); });
  await new Promise(r => g.server.listen(0, "127.0.0.1", r));
  g.url = "http://127.0.0.1:" + g.server.address().port + "/v1/executor/deepseek";
  return g;
}
const good = (req, res) => { res.writeHead(200, {"content-type": "application/json"}); res.end('{"ok":true}'); };
const refuse = (status, failover) => (req, res) => { res.writeHead(status, failover ? {"x-skeeks-ai-failover": "1"} : {}); res.end(JSON.stringify({code: "x"})); };
const settings = (value, problems = []) => ({config: normalizeSandbox({mode: "none", gateway: {providers: {deepseek: {keyFile, ...value}}}}, dir, problems), problems});
const journal = [], log = Object.fromEntries(["debug", "info", "warn", "error"].map(l => [l, (event, fields) => journal.push(JSON.stringify({event, ...fields, error: undefined}))]));

try {
  const one = await fake(good), two = await fake(good), set = settings({baseUrl: one.url, gateway: true, spare: [two.url]});
  ok(!set.problems.length && set.config.gateway.providers.deepseek.balanceUrl === one.url + "/balance", "settings: a gateway with a spare one; what is left is asked at the gateway");
  ok(settings({baseUrl: "http://gw.example/v1/executor/deepseek", gateway: true}).problems.some(p => /https/.test(p)) && settings({baseUrl: one.url, spare: [two.url]}).problems.length === 1 && settings({baseUrl: one.url, gateway: true, spare: ["x"]}).problems.length === 1, "settings: https between machines; a spare one only for a gateway");
  const opened = [];
  const launch = async (pass, providers = set.config.gateway.providers) => { const g = createGateway({providers, log, run: "7", pass}), at = await g.listen({host: "127.0.0.1", port: 0}); opened.push(g); return {g, ask: (words = "Привет", signal) => fetch("http://127.0.0.1:" + at.port + "/deepseek/v1/messages?beta=true", {method: "POST", signal, headers: {authorization: "Bearer " + g.token, "content-type": "application/json", "anthropic-version": "1", "x-skeeks-ai-pass": "чужая".length + "x"}, body: JSON.stringify({words})})}; };
  const {g, ask} = await launch(PASS);
  ok((await ask()).status === 200, "a request goes through");
  const seen = one.seen[0];
  ok(seen.url === "/v1/executor/deepseek/v1/messages?beta=true" && seen.headers.authorization === "Bearer key-of-this-machine" && seen.headers["x-skeeks-ai-pass"] === PASS && /^[0-9a-f]{32}$/.test(seen.headers["x-skeeks-ai-request"]) && !JSON.stringify(seen).includes(g.token) && JSON.parse(seen.body).words === "Привет", "with the key of the machine, the pass of the run — not one the engine names — and a number");
  await ask();
  ok(one.seen[1].headers["x-skeeks-ai-request"] !== seen.headers["x-skeeks-ai-request"], "every request has a number of its own");
  const none = await launch(null), said = await none.ask();
  ok(said.status === 403 && /нет метки поручения/.test(await said.text()) && one.seen.length === 2, "without a pass nothing is sent");

  one.answer = refuse(503, true);
  ok((await ask("дважды")).status === 200 && one.seen.at(-1).headers["x-skeeks-ai-request"] === two.seen.at(-1).headers["x-skeeks-ai-request"] && one.seen.at(-1).body === two.seen.at(-1).body, "the first one does not take it: the same request, with the same number, goes to the spare one");
  const asked = one.seen.length;
  await ask();
  ok(one.seen.length === asked && two.seen.length === 2, "for a while the first one is not asked at all");
  const other = await launch(PASS);
  await other.ask();
  ok(one.seen.length === asked, "other runs of the machine know it too");

  const third = await fake(refuse(403, false)), fourth = await fake(good), both = settings({baseUrl: third.url, gateway: true, spare: [fourth.url]}).config.gateway.providers;
  const l = await launch(PASS, both);
  ok((await l.ask()).status === 403 && !fourth.seen.length, "a refusal — a bound of the day, a wrong pass — is an answer: the spare one is not asked round it");
  third.answer = (req, res) => { res.writeHead(200, {"content-type": "text/event-stream"}); res.write("data: 1\n\n"); setTimeout(() => res.destroy(), 100); };
  ok(await (await l.ask()).text().then(() => false, () => true) && !fourth.seen.length, "an answer that has begun and broke is broken: it is not asked anew by itself");
  third.answer = (req, res) => res.destroy();
  ok((await l.ask()).status === 502 && !fourth.seen.length, "taken and dropped without an answer: it may have been done, the spare one is not asked");
  third.server.closeAllConnections();
  await new Promise(r => third.server.close(r));
  const l2 = await launch(PASS, both);
  // The first one is remembered as away and stands last: the spare one answers at once.
  ok((await l2.ask()).status === 200 && fourth.seen.length === 1, "a machine that is gone: the spare one answers");
  fourth.server.closeAllConnections();
  await new Promise(r => fourth.server.close(r));
  const dead = await l2.ask();
  ok(dead.status === 503 && /шлюз моделей не отвечает/.test(await dead.text()), "nobody answers: told in words");
  const slow = await fake(() => {}), stop = new AbortController(), l3 = await launch(PASS, settings({baseUrl: slow.url, gateway: true}).config.gateway.providers), hanging = l3.ask("x", stop.signal).catch(() => "stopped");
  let closed = false;
  await new Promise(r => setTimeout(r, 300));
  slow.server.getConnections((e, n) => { closed = n; });
  stop.abort();
  ok(await hanging === "stopped" && await new Promise(r => setTimeout(() => slow.server.getConnections((e, n) => r(n === 0)), 500)), "a stopped engine stops the request at the gateway");

  one.answer = (req, res) => { res.writeHead(200, {"content-type": "application/json"}); res.end(JSON.stringify({is_available: true, balance_infos: [{currency: "USD", total_balance: "5.00"}]})); };
  const limits = createLimitsCheck({engines: new Map([["claude-deepseek", {engine: {id: "claude-deepseek", auth: {type: "gateway", provider: "deepseek"}}, options: {}}]]), providers: set.config.gateway.providers, log});
  const left = (await limits.check("main")).connections["claude-deepseek"];
  ok(left.status === "ok" && left.balance.amounts[0].total === "5.00" && one.seen.at(-1).url.endsWith("/balance") && !one.seen.at(-1).headers["x-skeeks-ai-pass"], "what is left at the supplier comes through the gateway, the CRM asks as before");

  const words = "API Error: 403 {\"error\":{\"message\":\"skeeks-ai gateway: day limit of the service is spent\"}}";
  ok(troubleOf(words, 403) === "spend" && /завтра/.test(troubleText("spend")) && troubleOf("You've hit your usage limit") === "limit", "a bound of the day of ours is told in words and closes no connection");
  const ends = result => { const reader = claudeFolder({profile: "x"}).reader({}); return reader.push(JSON.stringify({type: "result", session_id: "s", num_turns: 1, usage: {input_tokens: 0, output_tokens: 0}, ...result})).find(e => e.type === "usage"); };
  ok(ends({subtype: "success", is_error: true, api_error_status: 403, result: words}).calls === 0 && ends({subtype: "success", result: "Готово", usage: {input_tokens: 5, output_tokens: 1}}).calls === 1
    && !claudeFolder({profile: "x"}).reader({}).push(JSON.stringify({type: "assistant", message: {id: "m", model: "<synthetic>", content: [{type: "text", text: words}], usage: {input_tokens: 0, output_tokens: 0}}})).some(e => e.type === "usage"), "refused at the first request: no call of the model, so nothing to pay");
  const delivery = {version: 2, run: 1, chat: 2, lease: "l".repeat(40), project: {kind: "project", id: 3}, workspace: {project: 3, chat: 2, mode: "project"}, targets: [], timeLimitSeconds: 60}, service = {allowedTargets: [], sites: null};
  let refused = false;
  try { validateDelivery({...delivery, pass: "x y"}, service, "t"); } catch { refused = true; }
  ok(refused && validateDelivery({...delivery, pass: PASS}, service, "t").pass === PASS && validateDelivery(delivery, service, "t").pass === undefined, "the pass comes with the run; a CRM without a gateway sends none");
  ok(!journal.some(line => line.includes(PASS) || line.includes("key-of-this-machine")), "neither the pass nor the key is in the journal");
  console.log("OK: " + checks + " checks — the studio's gateway of models.");
  process.exit(0);
} catch (error) { console.log(String(error.stack ?? error), journal.slice(-4)); process.exit(1); }
