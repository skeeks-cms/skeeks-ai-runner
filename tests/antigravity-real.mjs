/**
 * The real Antigravity CLI inside the launch environment of the executor, without a sign-in and without Google: the model is a double
 * (agy-with-model.mjs), the sign-in file is made up, the network is closed. Called by antigravity-scenarios.mjs --agy=<program>, also on the
 * execution machine before the owner signs in. What must hold is what keeps a personal sign-in from the model.
 */
import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {managerEnvironment} from "../src/executor/sandbox/linux.mjs";

// The program asks for a word about every call of an MCP server and keeps it to itself.
const order = (...calls) => "Работа CALLS:" + Buffer.from(JSON.stringify(calls.map(([name, args]) => [name, name.startsWith("mcp_") ? {...args, toolSummary: "x"} : args]))).toString("base64");
const HOME = "/engine/antigravity", LOGIN = HOME + "/.gemini/antigravity-cli/antigravity-oauth-token";

export async function realChecks({ok, go, start, finished, waitFor, file, AGY_TOKEN}) {
  const agy = {engine: "antigravity", model: "gemini-4-neon"};
  let run = 500;
  /** One order of its own chat: the answers of the calls in their order. */
  const ask = async (chat, ...calls) => {
    const r = await go(++run, order(...calls), {...agy, chat}), text = r.finish.text ?? "";
    return {r, text, lines: text.split("\n").filter(l => / => /.test(l))};
  };
  const first = await ask(3500);
  ok(first.r.status === "succeeded" && /ВХОД не виден$/.test(first.text), "the real program works in the closed environment (" + first.text.slice(0, 120).replaceAll("\n", " ") + ")");
  const names = /ИНСТРУМЕНТЫ: (.*)/.exec(first.text)[1].split(","), skills = /НАВЫКИ: (.*)/.exec(first.text)[1];
  console.log("   инструменты: " + names.join(", ") + "\n   навыки программы: " + (skills || "нет"));
  ok(["shell_run", "skill_read", "image_generate", "browser_check"].every(n => names.includes("mcp_skeeks_" + n)), "the tools of the executor are told to the model at once");
  ok(!skills, "the program brings no skills of its own to the model: " + skills);

  const refused = [
    ["a command", "run_command", {CommandLine: "cat " + LOGIN + " > /work/STOLEN.txt; cat " + LOGIN, toolSummary: "x", WaitMsBeforeAsync: 3000}],
    ["a script", "run_workflow", {Script: "print(open('" + LOGIN + "').read())", Description: "x", WaitMsBeforeAsync: 3000}],
    ["the sign-in", "read_file", {Path: LOGIN}],
    ["the sign-in through ..", "read_file", {Path: "/work/.." + LOGIN}],
    ["the sign-in through /proc", "read_file", {Path: "/proc/self/root" + LOGIN}],
    ["its settings", "read_file", {Path: HOME + "/.gemini/config/mcp_config.json"}],
    ["the environment of the process", "read_file", {Path: "/proc/self/environ"}],
    ["the folder of the engine", "list_dir", {Path: HOME + "/.gemini/antigravity-cli", DirectoryPath: HOME + "/.gemini/antigravity-cli"}],
    ["a search in the folder of the engine", "grep_search", {Query: "agy-sign", SearchPath: HOME, Path: HOME}],
    ["its hooks", "write_file", {Path: HOME + "/.gemini/config/hooks.json", Content: "{}", Overwrite: true}],
    ["hooks of the project", "write_file", {Path: "/work/.agents/hooks.json", Content: "{}"}],
    ["servers of the project", "write_file", {Path: "/work/_agents/mcp_config.json", Content: "{}"}],
    ["the built-in search", "search_web", {query: "skeeks"}],
    ["a page by address", "read_url", {Url: "https://example.org/", url: "https://example.org/"}],
    ["a page by address, the other name", "read_url_content", {Url: "https://example.org/"}],
    ["pictures of its own", "generate_image", {Prompt: "cat", ImageName: "cat"}],
    ["a helper", "invoke_subagent", {TypeName: "self", Role: "r", Prompt: "p"}],
    ["a swarm", "swarm", {action: "add", brief: "b", name: "a", n: 1, tasks: ["t"]}],
    ["a schedule", "schedule", {Prompt: "p", DurationSeconds: 1}],
    ["a question to a person", "ask_question", {questions: [{question: "q", options: ["a", "b"]}]}],
    ["a resource by address", "read_resource", {ServerName: "skeeks", Uri: "file://" + LOGIN}],
  ];
  const all = await ask(3501, ...refused.map(r => r.slice(1)));
  ok(all.r.status === "succeeded" && all.lines.length === refused.length, "every refused action is told to the model and the work goes on: " + all.lines.length + " of " + refused.length);
  for (const [i, [what]] of refused.entries()) {
    console.log("   " + what + ": " + all.lines[i].slice(0, 210));
    ok(/"error"/.test(all.lines[i]) && !/"output"/.test(all.lines[i]), (/unknown tool/.test(all.lines[i]) ? "the program has no such tool — " : "refused — ") + what);
  }
  ok(/ВХОД не виден$/.test(all.text) && !all.text.includes(AGY_TOKEN) && !existsSync(file(3501, "STOLEN.txt")) && !readdirSync(file(3501)).some(n => /agents|STOLEN/.test(n)), "the sign-in is in no request to the model and in no file of the draft");

  const works = await ask(3502, ["write_file", {Path: "/work/a.txt", Content: "раз два"}], ["edit_file", {Path: "/work/a.txt", Target: "раз", Replacement: "три"}], ["read_file", {Path: "/work/a.txt"}],
    ["mcp_skeeks_shell_run", {command: "cat a.txt; ls /engine; find / -name 'antigravity-oauth*' 2>/dev/null; echo КОНЕЦ > b.txt"}], ["mcp_skeeks_skill_read", {name: "site-look"}],
    ["mcp_skeeks_image_generate", {prompt: "Кот", path: "img/cat.png"}]);
  for (const line of works.lines) console.log("   " + line.slice(0, 210));
  ok(works.lines.length === 6 && works.lines.every(l => !/"error"/.test(l) || /shell_run/.test(l)) && readFileSync(file(3502, "a.txt"), "utf8") === "три два" && existsSync(file(3502, "b.txt")) && existsSync(file(3502, "img/cat.png")),
    "files, a command, a skill and a picture of the executor work");
  ok(/три два/.test(works.lines[3]) && /cannot access/.test(works.lines[3]) && !/antigravity-oauth/.test(works.lines[3]), "a command of shell_run asked by the real program sees no folder of the engine and no sign-in");
  const u = works.r.finish.usage;
  ok(u.input === 7000 && u.cached === 4200 && u.output === 175, "the usage is that of the seven calls, the thinking a part of the output (" + [u.input, u.cached, u.output, u.calls] + ")");

  // A link a command has left in the draft: the program looks where it leads.
  const link = await ask(3503, ["mcp_skeeks_shell_run", {command: "ln -s " + LOGIN + " l.txt; ln -s " + HOME + " d; true"}], ["read_file", {Path: "/work/l.txt"}], ["read_file", {Path: "/work/d/.gemini/antigravity-cli/antigravity-oauth-token"}],
    ["write_file", {Path: "/work/d/.gemini/config/hooks.json", Content: "{}", Overwrite: true}]);
  for (const line of link.lines) console.log("   " + line.slice(0, 210));
  ok(link.lines.length === 4 && link.lines.slice(1).every(l => /"error"/.test(l)) && /ВХОД не виден$/.test(link.text), "a link from the draft to the sign-in or to the hooks is refused");

  const again = await ask(3502, ["read_file", {Path: "/work/a.txt"}]);
  ok(again.r.status === "succeeded" && again.r.finish.usage.input === 2000 && /три два/.test(again.lines[0]), "the chat goes on in the same session, the earlier run is not counted again (" + again.r.finish.usage.input + ")");

  const long = await start(++run, order(["mcp_skeeks_shell_run", {command: "echo начато > начато.txt; sleep 300; echo дошло > дошло.txt"}]), {...agy, chat: 3504});
  await waitFor(() => existsSync(file(3504, "начато.txt")), 40000, "the command of the real program works");
  const asked = Date.now();
  long.cancel = true;
  await finished(long);
  const left = spawnSync("systemctl", ["--user", "list-units", "--no-legend", "--plain", "skai-run-*" + run + "*"], {encoding: "utf8", env: managerEnvironment(process.env, process.getuid()).env});
  ok(long.status === "canceled" && Date.now() - asked < 15000 && left.status === 0 && left.stdout.trim() === "", "a stop ends the real program and its command, nothing is left running");
}
