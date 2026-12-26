import {lstatSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {brief, homeEnv, jsonLines, pathsOf} from "./index.mjs";
import {antigravityUsage, troubleEvent, troubleOf} from "./limits.mjs";

/**
 * Antigravity CLI (`agy`, Google) in the folder mode: one turn of `--input-format stream-json --output-format stream-json` in the
 * chat's draft; settings, conversations and the sign-in file live in the chat's engine folder (HOME/.gemini).
 *
 * Written by the publisher's documentation, then run against the real program 1.6.4 without a sign-in, with a double of the model behind
 * GOOGLE_GEMINI_BASE_URL (2026-12-25, docs/google-engine.md). Not seen yet: a real sign-in, the real models and their refusals.
 *
 * settings: bin, binArgs, defaultModel, env, ownerUserIds (exactly one: config.mjs) and
 * auth: {type: "subscription", dir} — dir is the HOME in which the owner ran `agy login --no-browser`. There is no gateway: the terms
 * of a personal plan allow its sign-in to the unmodified program only, never to a proxy in front of the model.
 */
const DATA = ".gemini/antigravity-cli/";
/** The sign-in of a host without a D-Bus session is a file; both names are in the program 1.6.4. */
export const LOGIN_FILES = [DATA + "antigravity-oauth-token", DATA + "antigravity-oauth-token-unified"];
/**
 * The sign-in lies in the engine's folder, where the program needs it, and every command of the model runs as the same user: a shell
 * reads it (checked in the closed environment 2026-12-25). So the model has no shell here, nothing it writes may become a command
 * (hooks, MCP servers, plugins of the workspace), and its file tools do not reach the sign-in. It is the program that keeps these rules.
 * Commands go through the executor instead (shell_run, src/executor/shell.mjs), where the sign-in does not exist.
 * The web is the executor's mediator's; pictures are image_generate's; a subagent's tokens are not in the documented output.
 */
const DENIED_TOOLS = ["run_command", "manage_task", "search_web", "generate_image", "invoke_subagent", "define_subagent", "manage_subagents", "swarm", "run_workflow", "schedule"];
/**
 * The skills the program brings of its own (1.6.4: the names of all it has inside, six of them reach the model): guides to the program itself,
 * its workflows and swarms. They argue with the skills and the tools of the executor, as those of Codex do (codex.mjs). There is no one switch,
 * only names; a name a newer version adds is found by tests/antigravity-scenarios.mjs --agy=<program>.
 */
const OWN_SKILLS = ["agy-customizations", "antigravity_guide", "automation", "conversations", "document_deliverables", "generative_ui", "mcp-app-development", "memory", "migrate-agent-settings",
  "migrate-workflows", "permissioned-github", "plugin", "run-workflow", "swarm", "swarm_monitor", "swarm_narrator", "swarm_pane", "theme", "ui-plugin-navigation"];
const DENY = '{"decision":"deny","reason":"This tool is switched off by the executor. Use the tools of the skeeks MCP server."}';
/** What no rule allows is refused to the model: without this the program would ask, a headless run cannot, and the turn ends with no word. */
const ONLY_GRANTED = '{"decision":"deny_unless_prior_grant","reason":"Not allowed in this work. Work in the current folder and with the tools of the skeeks MCP server."}';
/**
 * What the program runs or loads from the project itself, trusted or not (seen in 1.6.4: hooks, MCP servers and plugins of these three
 * folders were started at once): a draft with any of it is refused, and the model may not write there.
 */
export const WORKSPACE_DIRS = [".agents", ".agent", "_agents", ".gemini"];
export const WORKSPACE_CODE = [".gemini", ...WORKSPACE_DIRS.slice(0, 3).flatMap(dir => ["hooks.json", "mcp_config.json", "plugins", "plugins.json", "agents", "agents.json", "workflows"].map(name => dir + "/" + name))];
/** Something is there: an empty folder is not code (a mount point a broken command may leave, shell.mjs); a link is not looked through. */
const present = path => {
  try { return !lstatSync(path).isDirectory() || readdirSync(path).length > 0; } catch { return false; }
};
const EFFORT = /-(?:low|medium|high|xhigh)$/;

/** «gemini-4-neon» + «high» → the program's own name «gemini-4-neon-high»; any other model keeps its name and gets --effort. */
export function modelArgs(model, effort) {
  if (!model) return effort ? ["--effort", effort] : [];
  if (!/^gemini-/.test(model) || model.includes("orchestrator")) return ["--model", model, ...(effort && !model.includes("orchestrator") ? ["--effort", effort] : [])];
  // The defaults the publisher names: Neon and Helium — high, the others — medium.
  return ["--model", EFFORT.test(model) ? model : model + "-" + (effort || (/neon|helium/.test(model) ? "high" : "medium"))];
}

export function antigravityFolder({bin = "agy", binArgs = [], defaultModel = "gemini-4-neon", env: extra = {}} = {}) {
  return {
    personal: true,
    // No shell of its own: commands are the executor's tool shell_run, each in an environment without this folder (shell.mjs).
    commands: "apart",
    loginFiles: LOGIN_FILES,
    capabilities: {tools: "native", images: false, sessions: true, effort: true, usage: true, cost: false},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    versionProblem(line) {
      const [, major, minor] = /(\d+)\.(\d+)/.exec(String(line)) ?? [];
      if (major === undefined) return null;
      return Number(major) < 1 || (Number(major) === 1 && Number(minor) < 5) ? "программа Antigravity CLI версии " + brief(line, 40) + ", адаптер рассчитан на 1.5 и новее" : null;
    },
    launch({ctx, prompt, home, draftReal, session, model, effort, mcp, context = null}) {
      const found = draftReal ? [...WORKSPACE_CODE.filter(name => present(join(draftReal, ...name.split("/")))), ...WORKSPACE_DIRS.filter(name => { try { return lstatSync(join(draftReal, name)).isSymbolicLink(); } catch { return false; } })][0] : null;
      if (found) throw Object.assign(new Error("В папке проекта есть «" + found + "»: программа этого движка выполнила бы его сама. Уберите его из проекта или выберите другой движок."), {engineFailure: true});
      const p = pathsOf(ctx), own = name => p.join(home, ...name.split("/"));
      const settings = {
        // Pinned: without a mode a headless run takes «auto», which needs the program's own sandbox (it cannot nest in the environment).
        agentMode: "accept-edits", toolPermission: "request-review", enableTerminalSandbox: false, artifactReviewPolicy: "always-proceed",
        // Never on: beyond the plan's quota the program would spend the owner's bought credits.
        useG1Credits: false,
        showFeedbackSurvey: false, notifications: false, trustedWorkspaces: [],
        permissions: {
          // Anything not named is the program's own question, which a headless run refuses. `brain` — what the program itself puts
          // aside for the model: large answers of tools, a page's picture among them.
          allow: ["read_file(" + ctx.workDir + ")", "write_file(" + ctx.workDir + ")", ...(ctx.projectDir ? ["read_file(" + ctx.projectDir + ")"] : []),
            "read_file(" + own(DATA + "brain") + ")", "mcp(skeeks/*)"],
          deny: ["command(*)", "unsandboxed(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "write_file(" + home + ")",
            ...[...LOGIN_FILES, ".gemini/config"].map(name => "read_file(" + own(name) + ")"), ...WORKSPACE_DIRS.map(name => "write_file(" + p.join(ctx.workDir, name) + ")")],
        },
      };
      // No permission rule covers these tools, a hook does. A hook that fails lets the tool through, so it is one echo of the shell.
      const echo = decision => ({type: "command", command: !ctx.isolated && process.platform === "win32" ? "echo " + decision : "echo '" + decision + "'", timeout: 10});
      const hooks = {"skeeks-executor": {PreToolUse: [{matcher: DENIED_TOOLS.join("|"), hooks: [echo(DENY)]}, {matcher: "*", hooks: [echo(ONLY_GRANTED)]}]}};
      const args = [...binArgs, "--input-format", "stream-json", "--output-format", "stream-json", "--mode", "accept-edits", "--disable-slash-commands",
        ...modelArgs(model, effort)];
      if (session) args.push("--conversation", session);
      return {
        // `model` is the name of the price list, without the effort.
        command: bin, args, model: model ? model.replace(EFFORT, "") : null,
        stdin: JSON.stringify({event: "user", message: {content: prompt}}) + "\n",
        files: {
          [DATA + "settings.json"]: JSON.stringify(settings, null, 2) + "\n",
          ".gemini/config/hooks.json": JSON.stringify(hooks, null, 2) + "\n",
          ".gemini/config/skills.json": JSON.stringify({exclude: OWN_SKILLS}, null, 2) + "\n",
          // image_generate may wait in line and then generate for minutes (images.mjs).
          ".gemini/config/mcp_config.json": JSON.stringify({mcpServers: {skeeks: {serverUrl: mcp.url, headers: {Authorization: "Bearer " + mcp.token}, timeoutSeconds: 900,
            // Told to the model at once, as the other engines do: by default it would look for a tool's parameters in a file first.
            tools: Object.fromEntries((mcp.tools ?? []).map(name => [name, {eager: true}]))}}}, null, 2) + "\n",
        },
        // Where the history is folded up (1.5.15 and newer, the publisher's list of changes); by itself the program does it at about a half of the window.
        env: {...homeEnv(ctx, home), AGY_CLI_DISABLE_AUTO_UPDATE: "true", ...(context ? {AGY_CLI_AUTO_COMPACT_OVERRIDE: String(context.compactAt)} : {}), ...extra},
      };
    },
    /**
     * What is left of the plan without a run (src/executor/limits-check.mjs): `agy usage --json`, the publisher's command for scripts
     * (1.5.22 and newer), which runs no model. The unmodified program with the owner's sign-in, as in a run.
     */
    usageCheck: {
      launch: ({ctx, home}) => ({
        command: bin, args: [...binArgs, "usage", "--json"], env: {...homeEnv(ctx, home), AGY_CLI_DISABLE_AUTO_UPDATE: "true", ...extra},
        files: {[DATA + "settings.json"]: JSON.stringify({useG1Credits: false, showFeedbackSurvey: false, notifications: false}) + "\n"},
      }),
      read({stdout, stderr, at}) {
        const found = antigravityUsage(stdout, at);
        if (found) return found;
        const said = stderr + "\n" + stdout;
        return {reason: NOT_SIGNED_IN.test(said) || /unauthenticated/i.test(said) ? "login" : /unexpected argument|unknown (?:sub)?command/i.test(said) ? "program" : stdout.trim() ? "answer" : "network"};
      },
    },
    reader({model = null, resumed = false} = {}) {
      // Usage comes with the steps; one step may come several times (ACTIVE, DONE) and is counted once, by its largest numbers.
      const steps = new Map(), texts = new Map(), told = new Set(), shown = {input: 0, cached: 0, output: 0};
      let session = null, lastCall = null;
      // input_tokens is what came past the cache (1.6.4: a call of 1000 tokens, 600 of them cached, is told as 400 and 600).
      const tokens = u => ({input: (Number(u?.input_tokens) || 0) + (Number(u?.cache_read_tokens) || 0), cached: Number(u?.cache_read_tokens) || 0,
        // The thinking tokens are a part of output_tokens already.
        output: Number(u?.output_tokens) || 0});
      const stepUsage = (key, step) => {
        const now = tokens(step.usage), before = steps.get(key) ?? {input: 0, cached: 0, output: 0};
        const delta = Object.fromEntries(Object.keys(now).map(k => [k, Math.max(0, now[k] - before[k])]));
        if (!delta.input && !delta.cached && !delta.output) return [];
        const first = !steps.has(key);
        steps.set(key, Object.fromEntries(Object.keys(now).map(k => [k, Math.max(now[k], before[k])])));
        for (const k of Object.keys(shown)) shown[k] += delta[k];
        // The context is the size of the model's own answer call, not of the program's small service calls (checkpoint).
        if (step.step_type === "agent_response" || !lastCall) lastCall = {input: now.input, cached: now.cached};
        return [{type: "usage", ...delta, calls: first ? 1 : 0, model: model ?? undefined, context: lastCall, call: {id: key, ...steps.get(key)}}];
      };
      return jsonLines(event => {
        const out = [], body = event.step_update ?? event.result ?? {}, id = event.conversation_id ?? body.conversation_id;
        if (typeof id === "string" && id && session === null) { session = id; out.push({type: "session", id}); }
        if (event.event === "step_update") {
          const key = (body.conversation_id ?? "") + ":" + body.step_index;
          if (body.usage) out.push(...stepUsage(key, body));
          if (body.step_type === "agent_response") {
            if (typeof body.text_delta === "string") texts.set(key, (texts.get(key) ?? "") + body.text_delta);
            if (body.state === "DONE") { const text = texts.get(key); texts.delete(key); if (text?.trim()) out.push({type: "message", text}); }
          } else if (body.step_type === "tool" && !told.has(key) && (body.tool_info || body.state === "DONE")) {
            // Told when the tool starts, if the program says so then: a long command must not look like silence.
            told.add(key);
            const label = toolLabel(String(body.tool_name ?? body.tool_info?.name ?? ""), body.tool_info?.parameters ?? {});
            if (label) out.push({type: "tool", label});
          }
          return out;
        }
        if (event.event === "result") {
          // The result has the session's totals: what the steps did not show is added. In a continued conversation the totals hold the
          // earlier runs too (1.6.4), so there only the steps count — never the chat's past a second time.
          const total = tokens(body.usage), rest = Object.fromEntries(Object.keys(total).map(k => [k, Math.max(0, total[k] - shown[k])]));
          if (!resumed && (rest.input || rest.cached || rest.output)) {
            for (const k of Object.keys(shown)) shown[k] += rest[k];
            out.push({type: "usage", rest: true, ...rest, calls: steps.size ? 0 : 1, model: model ?? undefined});
          }
          if (body.status === "SUCCESS") { if (typeof body.response === "string" && body.response.trim()) out.push({type: "result", text: body.response, last: true}); }
          else out.push(antigravityError(body.error, body.status));
          return out;
        }
        return out;
      });
    },
    failure(stderr) {
      return NOT_SIGNED_IN.test(stderr) ? SIGN_IN : null;
    },
  };
}

const NOT_SIGNED_IN = /authentication (?:required|failed)|not (?:logged|signed) in|please (?:log|sign) in|invalid_grant|\bagy login\b/i;
const SIGN_IN = "Antigravity не вошёл в аккаунт на машине исполнения: владельцу подписки нужно выполнить вход (agy login) в папке входа движка.";

/** «Resets in 2h15m3s» → unix seconds, or null: the time is taken only as the program named it. */
export function quotaReset(text, now = Date.now()) {
  const found = /\breset(?:s)?\s+(?:in|after)\s+((?:\d+\s*[dhms]\s*)+)/i.exec(String(text ?? ""));
  if (!found) return null;
  const unit = {d: 86400, h: 3600, m: 60, s: 1};
  const seconds = [...found[1].matchAll(/(\d+)\s*([dhms])/gi)].reduce((sum, [, n, u]) => sum + Number(n) * unit[u.toLowerCase()], 0);
  return seconds > 0 && seconds < 366 * 86400 ? Math.ceil(now / 1000 + seconds) : null;
}

export function antigravityError(error, status = "ERROR") {
  const text = typeof error === "string" ? error : JSON.stringify(error ?? "");
  // Gemini and the partner models spend separate quotas: one that is over does not close the whole connection.
  if (/individual quota|exhausted your (?:quota|capacity)|quota[^.\n]{0,40}\breset/i.test(text)) return troubleEvent("limit", text, quotaReset(text), "model");
  if (/(?:AI |prepaid )credits?\b[^.\n]{0,40}(?:exhausted|empty|insufficient)|prepaid balance/i.test(text)) return troubleEvent("balance", text);
  if (NOT_SIGNED_IN.test(text) || /\b401\b|unauthenticated|permission_denied/i.test(text)) return {type: "error", kind: "login", detail: text.slice(0, 600), message: SIGN_IN};
  if (/location is not supported|not available in your (?:country|region|location)/i.test(text)) {
    return {type: "error", kind: "login", detail: text.slice(0, 600), message: "Поставщик не обслуживает страну, из которой работает машина исполнения или аккаунт."};
  }
  const trouble = troubleEvent(/capacity_exhausted/i.test(text) ? "busy" : /resource_exhausted/i.test(text) ? "rate" : troubleOf(text), text);
  if (trouble) return trouble;
  if (status === "WAITING") return {type: "error", detail: text.slice(0, 600), message: "Antigravity остановился: программа ждала ответа, который в поручении дать некому."};
  if (/invalid model selection/i.test(text)) return {type: "error", detail: text.slice(0, 600), message: "Antigravity не знает выбранную модель или её глубину рассуждений. Сообщите администратору."};
  return {type: "error", detail: text.slice(0, 600), message: "Antigravity завершил работу с ошибкой движка или поставщика."};
}

function toolLabel(tool, input) {
  const file = String(input.Path ?? input.path ?? "").split(/[\\/]/).slice(-2).join("/");
  if (!tool || tool === "call_mcp_tool" || tool.startsWith("mcp_") || ["manage_task", "ask_permission", ...DENIED_TOOLS].includes(tool)) return null;
  if (tool === "run_command") return "Выполняю команду: " + brief(input.CommandLine);
  if (tool === "read_file") return "Читаю файл " + brief(file, 100);
  if (["write_file", "edit_file", "write_to_file", "replace_file_content"].includes(tool)) return "Правлю файл " + brief(file, 100);
  return "Использую инструмент " + brief(tool, 60);
}
