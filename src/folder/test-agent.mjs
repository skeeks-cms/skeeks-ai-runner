/**
 * The program of the test «engine in a folder». Runs INSIDE the launch environment like a real engine program:
 * the current folder is the chat's draft. No imports from the package.
 *
 * stdin: JSON {prompt, message, session, resumed}. Directives of `message`, executed in their order:
 *
 *   #fwrite=PATH:TEXT   write TEXT (no spaces) to PATH of the draft      #fappend=PATH:TEXT   append
 *   #fbig=PATH:KB       write KB kilobytes of zeros to PATH (place limits)
 *   #fdelete=PATH       delete PATH                                      #fread=PATH          show «PATH=<content>»
 *   #fproject=PATH      read PATH of the project folder                  #fprojectwrite=PATH:TEXT  try to write there
 *   #git                run `git status --short` and `git log --oneline -1` in the draft, show the result
 *   #mcp=TOOL:JSON      call a tool of the executor's MCP server (JSON without spaces; default {})
 *   #mcpfull=TOOL:JSON  the same, the answer is shown up to 5000 characters instead of 400
 *   #gateway=PROVIDER   call the key gateway: GET <gateway>/PROVIDER/ping with the launch token
 *   #envdump=PATH       write the names and values of the whole environment to PATH of the draft
 *   #sleep=S            wait S seconds                                   #hang     wait forever
 *   #steps=N            N tool events one after another
 *   #promptdump=PATH    write the whole prompt of the executor to PATH of the draft
 *   #promptdump=PATH    write the prompt the executor gave to PATH of the draft
 *   #compact            report that the session compacted its history (as Codex, Claude Code and OpenCode do)
 *   #prompthas=TEXT     show «промт:TEXT=да|нет»: whether the executor's prompt holds TEXT
 *   #remember=BASE64    keep the text in the engine's own folder, as a program keeps what it has read
 *   #seek=BASE64        show «метка=есть|нет»: whether the text is in anything the program can read — its folders, the prompt, the
 *                       environment
 *   #twice=TOOL:JSON    the same tool twice at the same moment
 *   #refuse             the provider refuses (exit 3)                    #silent   end without an answer
 *   #totals=N           report the session's totals (as Codex does): the executor saves the session pointer at once
 *   #usage=N            report a model call of N input tokens now (usage before a crash or a stop)
 *   #later=BASE64     directives for the turn after the check of the site (site-check.mjs, continuation)
 *   #pass=NAME:BASE64   directives for a launch of the pass NAME (plan, first, sections, polish), one after another
 *   #onfirst=, #onfull=, #onchoice=BASE64   directives for the sessions of other eyes; #choose=high|low|equal[:BASE64 of what is left]
 *   #keep=PATH          write what the tools have answered so far to PATH of the draft
 *   #crash              the program fails by itself: «bwrap: …» and the MCP token on stderr, a line on stdout, exit 1
 *
 * A session file in SKEEKS_AI_TEST_HOME keeps the session id, the number of turns and, per message, how many
 * directives are done: a run continued after a restart goes on from the directive it was stopped at.
 */
import {appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {dirname, join} from "node:path";

const out = event => process.stdout.write(JSON.stringify(event) + "\n");
const sleep = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw);
const message = String(input.message ?? "");
const home = process.env.SKEEKS_AI_TEST_HOME;
mkdirSync(home, {recursive: true});
const file = join(home, "session.json");
let state = {id: null, turns: 0, done: {}};
try { state = JSON.parse(readFileSync(file, "utf8")); } catch {}
const fresh = !state.id;
if (fresh) state.id = randomUUID();
const continued = !fresh && input.session === state.id;
state.turns++;
const key = createHash("sha256").update(message).digest("hex").slice(0, 16);
const save = () => writeFileSync(file, JSON.stringify(state));
save();
out({type: "session", id: state.id});

const inside = path => {
  if (!path || path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.split(/[\\/]/).includes("..")) throw new Error("путь вне папки " + path);
  return join(process.cwd(), ...path.split("/"));
};
let rpcId = 0, initialized = false;
async function mcp(method, params) {
  const response = await fetch(process.env.SKEEKS_AI_MCP_URL, {method: "POST", headers: {"content-type": "application/json", accept: "application/json, text/event-stream",
    authorization: "Bearer " + process.env.SKEEKS_AI_MCP_TOKEN}, body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params})});
  if (!response.ok) throw new Error("MCP HTTP " + response.status);
  const answer = await response.json();
  if (answer.error) throw new Error("MCP " + answer.error.message);
  return answer.result;
}

const shown = [];
// A site made in passes (src/executor/passes.mjs): each launch does what was ordered for it beforehand; other eyes find their orders in the person's words.
const HEADS = {"разбор и план": "plan", "стиль картинок": "style", "первый экран": "first", "разделы и страницы": "sections", "доводка": "polish"};
const passName = HEADS[/## Заход: ([^\n]+)/.exec(message)?.[1]], eyes = /^## Взгляд на сайт/.test(message) ? (/первый экран сайта, который/.test(message) ? "onfirst" : "onfull") : /^## Выбор из двух/.test(message) ? "onchoice" : /^## Выбор стиля/.test(message) ? "onstyle" : null;
const nextOf = name => { const one = (state.passes?.[name] ?? []).shift(); save(); return one ?? ""; };
const decoded = text => Buffer.from(text ?? "", "base64").toString("utf8");
const orders = eyes ? decoded(new RegExp("#" + eyes + "=([A-Za-z0-9+/=]+)").exec(message)?.[1]) : passName ? nextOf(passName)
  : /Проверка сайта после твоей работы/.test(message) ? state.later ?? "" : message;
const directives = [...orders.matchAll(/#([a-z]+)(?:=(\S+))?/g)].map(match => ({op: match[1], arg: match[2] ?? ""}));
const start = input.resumed ? Number(state.done[key]) || 0 : 0;
if (start) shown.push("продолжено с указания " + (start + 1));
for (let index = start; index < directives.length; index++) {
  const {op, arg} = directives[index];
  const colon = arg.indexOf(":");
  const head = colon < 0 ? arg : arg.slice(0, colon), tail = colon < 0 ? "" : arg.slice(colon + 1);
  switch (op) {
    case "fwrite": case "fappend": {
      const abs = inside(head);
      mkdirSync(dirname(abs), {recursive: true});
      (op === "fwrite" ? writeFileSync : appendFileSync)(abs, tail);
      out({type: "tool", label: "Правлю файл " + head});
      break;
    }
    case "fbig": {
      const abs = inside(head);
      mkdirSync(dirname(abs), {recursive: true});
      writeFileSync(abs, Buffer.alloc(Math.max(1, Number(tail) || 1) * 1024));
      out({type: "tool", label: "Записываю большой файл " + head});
      break;
    }
    case "fdelete": rmSync(inside(arg), {recursive: true, force: true}); out({type: "tool", label: "Удаляю файл " + arg}); break;
    case "fread": {
      let content; try { content = readFileSync(inside(arg), "utf8"); } catch { content = "<нет>"; }
      shown.push(arg + "=" + content);
      break;
    }
    case "fproject": {
      let content; try { content = readFileSync(join(process.env.SKEEKS_AI_PROJECT, ...arg.split("/")), "utf8"); } catch { content = "<нет>"; }
      shown.push("проект:" + arg + "=" + content);
      break;
    }
    case "fprojectwrite":
      try { writeFileSync(join(process.env.SKEEKS_AI_PROJECT, ...head.split("/")), tail); shown.push("проект:записано"); }
      catch (error) { shown.push("проект:отказ:" + error.code); }
      break;
    case "git": {
      out({type: "tool", label: "Выполняю команду: git status --short"});
      const status = spawnSync("git", ["status", "--short"], {encoding: "utf8"});
      const log = spawnSync("git", ["log", "--oneline", "-1"], {encoding: "utf8"});
      const commit = spawnSync("git", ["commit", "--allow-empty", "-m", "agent"], {encoding: "utf8"});
      shown.push("git:status=" + (status.status === 0 ? JSON.stringify(status.stdout.trim()) : "ошибка") + ";log=" + (log.status === 0 ? "есть" : "нет") +
        ";commit=" + (commit.status === 0 ? "выполнен" : "отказ"));
      break;
    }
    case "mcp": case "mcpfull": {
      if (!initialized) { await mcp("initialize", {protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {name: "test-agent", version: "1"}}); initialized = true; }
      let text;
      try {
        const result = await mcp("tools/call", {name: head, arguments: tail ? JSON.parse(tail) : {}});
        text = (result.isError ? "ошибка:" : "") + String(result.content?.[0]?.text ?? "").slice(0, op === "mcp" ? 400 : 5000);
      } catch (error) { text = "сбой:" + error.message; }
      shown.push("mcp:" + head + "=" + text);
      break;
    }
    case "promptdump": writeFileSync(inside(arg), String(input.prompt ?? "")); shown.push("промт записан"); break;
    case "promptdump": writeFileSync(inside(arg), String(input.prompt ?? "")); break;
    case "compact": out({type: "compacted"}); break;
    case "prompthas": shown.push("промт:" + arg + "=" + (String(input.prompt ?? "").includes(arg) ? "да" : "нет")); break;
    case "remember": writeFileSync(join(home, "memory.txt"), Buffer.from(arg, "base64")); break;
    case "seek": {
      const found = [], wanted = Buffer.from(arg, "base64").toString("utf8");
      const walk = (dir, depth = 0) => {
        let entries; try { entries = readdirSync(dir, {withFileTypes: true}); } catch { return; }
        for (const entry of entries) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) { if (depth < 12) walk(path, depth + 1); continue; }
          if (!entry.isFile()) continue;
          try { if (readFileSync(path).toString("latin1").includes(Buffer.from(wanted).toString("latin1"))) found.push(path); } catch {}
        }
      };
      // In the closed environment everything of the chat lies in these; without it — the folders the program is given.
      for (const dir of process.platform === "linux" && process.cwd() === "/work" ? ["/work", "/project", "/engine", "/tmp", "/run", "/home", "/root", "/srv", "/opt", "/var/tmp"]
        : [process.cwd(), process.env.SKEEKS_AI_PROJECT, dirname(home)]) if (dir) walk(dir);
      if (raw.includes(wanted)) found.push("prompt");
      if (JSON.stringify(process.env).includes(wanted)) found.push("env");
      shown.push("метка=" + (found.length ? "есть:" + found.map(path => path.split(/[\\/]/).slice(-3).join("/")).join("+") : "нет"));
      break;
    }
    case "twice": {
      if (!initialized) { await mcp("initialize", {protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {name: "test-agent", version: "1"}}); initialized = true; }
      const both = await Promise.all([1, 2].map(() => mcp("tools/call", {name: head, arguments: tail ? JSON.parse(tail) : {}})));
      shown.push("дважды=" + both.map(result => result.isError ? "ошибка" : "да").join(","));
      break;
    }
    case "mcplist": {
      if (!initialized) { await mcp("initialize", {protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {name: "test-agent", version: "1"}}); initialized = true; }
      shown.push("инструменты=" + (await mcp("tools/list", {})).tools.map(tool => tool.name).join(","));
      break;
    }
    case "gateway": {
      try {
        const response = await fetch(process.env.SKEEKS_AI_GATEWAY_URL.replace(/\/[^/]*$/, "/" + arg) + "/ping", {headers: {authorization: "Bearer " + process.env.SKEEKS_AI_MODEL_TOKEN}});
        shown.push("шлюз:" + response.status + ":" + (await response.text()).slice(0, 100));
      } catch (error) { shown.push("шлюз:сбой:" + error.message); }
      break;
    }
    case "envdump": writeFileSync(inside(arg), JSON.stringify(process.env)); break;
    case "pass": ((state.passes ??= {})[head] ??= []).push(decoded(tail)); break;
    case "onfirst": case "onfull": case "onchoice": break;
    case "choose": {
      // The two sites are told apart by their height: `high`, `low` or `equal`, then what is left in the chosen one (BASE64 of JSON).
      const screens = letter => Number(new RegExp("- " + letter + "-1-pc — .*лист из (\\d+)").exec(message)?.[1]) || 0, order = ["А", "Б"].sort((a, b) => screens(b) - screens(a));
      const better = head === "equal" ? "равны" : head === "high" ? order[0] : order[1], from = head === "equal" ? order[0] : better;
      if (!initialized) { await mcp("initialize", {protocolVersion: "2025-06-18", capabilities: {}, clientInfo: {name: "test-agent", version: "1"}}); initialized = true; }
      await mcp("tools/call", {name: "choice", arguments: {better, why: "Доказательства со снимков: выше или ниже, больше ничего не видно.", left: tail ? JSON.parse(decoded(tail)).map(f => ({...f, shot: from + "-1-pc-1"})) : []}});
      break;
    }
    case "later": state.later = Buffer.from(arg, "base64").toString("utf8"); break;
    case "keep": writeFileSync(inside(arg), shown.join("\n")); break;
    case "sleep": await sleep(Number(arg) || 0); break;
    case "hang": await sleep(24 * 3600); break;
    case "steps":
      for (let i = 1; i <= (Number(arg) || 0); i++) { out({type: "tool", label: "Шаг " + i}); await sleep(0.05); }
      break;
    case "refuse": process.stderr.write("TEST-REFUSAL\n"); process.exit(3); break;
    case "silent": process.exit(0); break;
    case "totals": out({type: "usage", sessionTotals: true, input: Number(arg) || 0, cached: 0, output: 1, model: "test"}); break;
    case "usage": out({type: "usage", input: Number(arg) || 0, cached: Math.floor((Number(arg) || 0) / 2), output: 7, model: "test", costUsd: 0}); break;
    case "crash":
      // What Codex printed when its own sandbox could not start inside ours: the executor must not read it as «not started».
      process.stdout.write("panic: image too large to view\n");
      process.stderr.write("bwrap: No permissions to create a new namespace\nTEST-CRASH token=" + process.env.SKEEKS_AI_MCP_TOKEN + "\n");
      process.exit(1);
      break;
    default: break;
  }
  state.done[key] = index + 1;
  save();
}
out({type: "usage", input: String(input.prompt ?? "").length, cached: 0, output: 10, model: "test", costUsd: 0});
out({type: "result", text: "Тестовый ответ в папке: сессия " + (continued ? "продолжена" : "новая") + ", ход " + state.turns + "." +
  (/Сотрудник подтвердил действие/.test(String(input.prompt)) ? " Действие выполнено." : "") + (shown.length ? " " + shown.join(" ") : "")});
