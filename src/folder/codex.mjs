import {createReadStream, readFileSync} from "node:fs";
import {readdir} from "node:fs/promises";
import {createInterface} from "node:readline";
import {join} from "node:path";
import {brief, homeEnv, jsonLines, pathsOf} from "./index.mjs";

/**
 * Codex CLI in the folder mode: `codex exec --json` in the chat's draft, sessions and settings in the chat's
 * engine folder (CODEX_HOME), the executor's MCP server from config.toml written before every launch.
 *
 * settings: bin (the codex program), ownSandbox ("off" | "workspace-write" | "read-only": Codex's own sandbox;
 * default — off inside the closed environment, where it cannot nest, and workspace-write without isolation),
 * auth: {type: "subscription", dir} — auth.json of `codex login` is copied into the chat's engine folder;
 *       {type: "gateway", provider} — requests go to the key gateway of the executor with the launch token.
 */
const toml = value => JSON.stringify(String(value));
/** Codex features switched off in every launch (`codex features list` names them; checked on 0.145 and 0.179). */
export const DISABLED_FEATURES = ["plugins", "remote_plugin", "apps"];

/**
 * The constant start of every request of a launch (README, «Начало поручения Codex»; measured on 0.169 and 0.180 against a
 * provider that records the request): the program's own instructions, its tools and its developer messages come before
 * the task text. `trim` (on by default) leaves out what an executor's engine never uses — the helper agents and their
 * instructions, goals, sleep, questions to a person nobody watches, plugin suggestions, the program's own pictures and
 * browser, its skills search and skills list, the collaboration-mode text. Tools the work needs stay: commands, file
 * edits, view_image, the MCP server. Every key is accepted by both versions; a feature a version does not know is ignored
 * by it in config.toml (unlike `-c`, which refuses it).
 */
export const TRIM_FEATURES = ["goals", "sleep_tool", "image_generation", "tool_suggest", "browser_use", "in_app_browser", "computer_use", "skill_search"];
export const TRIM_CONFIG = ["include_collaboration_mode_instructions = false", "include_apps_instructions = false"];
export const TRIM_TABLES = ["", "[agents]", "enabled = false", "", "[skills]", "include_instructions = false", "", "[tools.experimental_request_user_input]", "enabled = false"];
/** The executor's own short instructions in place of the program's (`instructions: "skeeks"`); off by default. */
export const INSTRUCTIONS_FILE = "skeeks-instructions.md";
const OWN_INSTRUCTIONS = readFileSync(new URL("./codex-instructions.md", import.meta.url), "utf8");

export function codexFolder({bin = "codex", binArgs = [], ownSandbox, defaultModel = null, env: extra = {}, trim = true, webSearch = true, instructions = "codex"} = {}) {
  return {
    loginFiles: ["auth.json"],
    capabilities: {tools: "native", images: false, sessions: true, effort: true, usage: true, cost: false},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    launch({ctx, home, prompt, session, start = null, model, effort, mcp, gateway}) {
      const mode = ownSandbox ?? (ctx.isolated ? "off" : "workspace-write");
      // A new session takes the settings; a resumed one the start it was made with ("" — before the start was recorded).
      const form = session && typeof start === "string" ? startForm(start) : {trim, webSearch, instructions};
      const config = ["# Written by the SkeekS AI executor before every launch; edits are lost.",
        'approval_policy = "never"', ...(mode === "off" ? [] : ["sandbox_mode = " + toml(mode)])];
      const own = form.instructions === "skeeks";
      if (own) config.push("model_instructions_file = " + toml(pathsOf(ctx).join(home, INSTRUCTIONS_FILE)));
      if (!form.webSearch) config.push('web_search = "disabled"');
      if (form.trim) config.push(...TRIM_CONFIG);
      if (model) config.push("model = " + toml(model));
      if (effort) config.push("model_reasoning_effort = " + toml(effort));
      if (gateway) config.push('model_provider = "skeeks"');
      // Plugins and apps of the ChatGPT account are not for an engine of the executor: CRM and sites come through its
      // MCP server only. With them on, Codex keeps a cache of the account's plugins (plugins/cache, cache/remote_plugin_catalog,
      // cache/codex_apps_tools — about 45 MB) in CODEX_HOME, that is in every chat's engine folder.
      config.push("", "[features]", ...[...DISABLED_FEATURES, ...(form.trim ? TRIM_FEATURES : [])].map(name => name + " = false"));
      if (form.trim) config.push(...TRIM_TABLES);
      config.push("", "[mcp_servers.skeeks]", "url = " + toml(mcp.url), 'bearer_token_env_var = "SKEEKS_AI_MCP_TOKEN"', "startup_timeout_sec = 20", "tool_timeout_sec = 900",
        // The executor's tools are never held for Codex's own approval: what they may do is decided by the service
        // (a write becomes a confirmation of the employee). The turn waits for the server instead of starting without it.
        // 900 s: image_generate may wait in the machine's line and then generate (images.mjs: queueWaitSeconds + timeoutSeconds).
        'default_tools_approval_mode = "approve"', "required = true");
      if (gateway) config.push("", "[model_providers.skeeks]", 'name = "SkeekS AI"', "base_url = " + toml(gateway.url), 'env_key = "SKEEKS_AI_MODEL_TOKEN"', 'wire_api = "responses"');
      if (mode === "workspace-write") config.push("", "[sandbox_workspace_write]", "network_access = true");
      const args = [...binArgs, "exec", "--json", "--skip-git-repo-check", "-C", ctx.workDir];
      if (mode === "off") args.push("--dangerously-bypass-approvals-and-sandbox"); else args.push("-s", mode);
      if (session) args.push("resume", session);
      args.push("-");
      return {
        command: bin, args, stdin: prompt, model: model ?? null, start: startKey(form),
        files: {"config.toml": config.join("\n") + "\n", ...(own ? {[INSTRUCTIONS_FILE]: OWN_INSTRUCTIONS} : {})},
        env: {...homeEnv(ctx, home), CODEX_HOME: home, SKEEKS_AI_MCP_TOKEN: mcp.token, ...(gateway ? {SKEEKS_AI_MODEL_TOKEN: gateway.token} : {}), ...extra},
      };
    },
    reader({model = null} = {}) {
      return jsonLines(event => {
        const item = event.item ?? {};
        switch (event.type) {
          case "thread.started":
            return typeof event.thread_id === "string" ? [{type: "session", id: event.thread_id}] : [];
          case "item.started":
            if (item.type === "command_execution") return [{type: "tool", label: "Выполняю команду: " + brief(item.command)}];
            // Newer versions report their own tools as tool_call items (exec, apply_patch, …).
            if (item.type === "tool_call" && typeof item.tool === "string" && !item.tool.startsWith("mcp")) {
              return [{type: "tool", label: item.tool === "exec" ? "Выполняю команду" + (item.command ? ": " + brief(item.command) : "") : item.tool === "apply_patch" ? "Правлю файлы" : "Использую инструмент " + brief(item.tool, 60)}];
            }
            if (item.type === "web_search") return [{type: "tool", label: "Ищу в интернете" + (item.query ? ": " + brief(item.query, 100) : "")}];
            return [];
          case "item.completed":
            if (item.type === "agent_message" && typeof item.text === "string") return [{type: "message", text: item.text}];
            if (item.type === "file_change") {
              const paths = (item.changes ?? []).map(change => String(change.path ?? "").split(/[\\/]/).slice(-2).join("/")).filter(Boolean);
              return [{type: "tool", label: "Правлю файлы: " + brief(paths.join(", ") || "изменения")}];
            }
            if (item.type === "error" && typeof item.message === "string") return [{type: "note", text: item.message}];
            return [];
          case "turn.completed": {
            const u = event.usage ?? {};
            // Codex reports the totals of the whole session: the executor counts the run's part (folder.mjs). Its
            // output_tokens already hold the reasoning (total_tokens = input + output in the session journal).
            return [{type: "usage", sessionTotals: true, input: Number(u.input_tokens) || 0, cached: Number(u.cached_input_tokens) || 0,
              output: Number(u.output_tokens) || 0, model: model ?? undefined, last: true}];
          }
          case "turn.failed":
            return [{type: "error", message: refusal(event.error?.message)}];
          case "error":
            return [{type: "error", message: refusal(event.message)}];
          default:
            return [];
        }
      });
    },
    /**
     * What the session journal (CODEX_HOME/sessions/…/rollout-…-<session>.jsonl) knows after a launch, read after every
     * launch (folder.mjs):
     *  - usage of a launch broken before turn.completed (a stop, the deadline, the memory limit, a crash). A model call is
     *    recorded twice: `token_usage_record` (the thread's totals and the model) as soon as the answer came, and
     *    `token_count` (the same totals) only after the tools the call started — a launch stopped during a long command or
     *    tool has the first only (checked on 0.179). The last totals and the calls after `since` are returned;
     *  - the model: Codex by a subscription names it neither on its command line nor in its output, the journal does
     *    (`token_usage_record.model`, `turn_context.model`);
     *  - the number of model calls of the launch (`calls`, counted after `launchSince`, the session's totals when the launch
     *    started): `turn.completed` gives the totals of a whole turn — one or many calls (one per round of tools) — so the
     *    output alone counts a turn as one call. A call is a growth of the thread's input totals (both records of one call
     *    carry the same totals).
     */
    async journal({home, session, since, launchSince = since, model: asked = null}) {
      const file = await findRollout(join(home, "sessions"), session);
      if (!file) return null;
      let last = null, calls = 0, previous = since?.input ?? 0, model = null, context = null, window = 0;
      let launchCalls = 0, launchPrevious = launchSince?.input ?? 0;
      const lines = createInterface({input: createReadStream(file, {encoding: "utf8"}), crlfDelay: Infinity});
      for await (const line of lines) {
        if (!/"(token_usage_record|token_count|turn_context)"/.test(line)) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        const payload = event?.payload ?? {};
        let t = null;
        if (event.type === "token_usage_record") {
          // A record of another thread (a review or a helper of the session) is not this session's call.
          if (payload.thread_id && payload.thread_id !== session) continue;
          t = payload.thread_token_usage;
          if (typeof payload.model === "string" && payload.model) model = payload.model;
          // The last model call itself (the panel «Контекст»), not the thread's totals.
          if (Number(payload.usage?.input_tokens) > 0) context = {input: Number(payload.usage.input_tokens), cached: Number(payload.usage.cached_input_tokens) || 0};
        } else if (event.type === "turn_context") {
          if (typeof payload.model === "string" && payload.model) model = payload.model;
        } else if (payload.type === "token_count") {
          t = payload.info?.total_token_usage;
          const one = payload.info?.last_token_usage;
          if (Number(one?.input_tokens) > 0) context = {input: Number(one.input_tokens), cached: Number(one.cached_input_tokens) || 0};
          if (Number(payload.info?.model_context_window) > 0) window = Number(payload.info.model_context_window);
        }
        if (!t || typeof t !== "object") continue;
        const input = Number(t.input_tokens) || 0;
        if (input > previous) { calls++; previous = input; }
        if (input > launchPrevious) { launchCalls++; launchPrevious = input; }
        last = {input, cached: Number(t.cached_input_tokens) || 0, output: Number(t.output_tokens) || 0};
      }
      const usage = !last || (since && last.input <= since.input && last.output <= since.output) ? null
        : {sessionTotals: true, ...last, calls, model: asked ?? model ?? undefined};
      return {usage, calls: launchCalls, model: (model ?? "").slice(0, 100) || null, context: context ? {...context, window: window || undefined} : (window ? {window} : null)};
    },
    failure(stderr) {
      if (/not logged in|login required|401 Unauthorized|refresh token/i.test(stderr)) return "Codex не вошёл в аккаунт на машине исполнения: нужен вход (codex login) в папке входа движка или ключ через шлюз.";
      return null;
    },
  };
}

/** The start of a session as kept in its pointer: "trim,web,codex"-like; "" — the program's full start (sessions made before). */
export const startKey = form => [form.trim ? "trim" : "full", form.webSearch ? "web" : "noweb", form.instructions === "skeeks" ? "skeeks" : "codex"].join(",");
export function startForm(key) {
  const parts = String(key ?? "").split(",");
  return {trim: parts.includes("trim"), webSearch: !parts.includes("noweb"), instructions: parts.includes("skeeks") ? "skeeks" : "codex"};
}

function refusal(message) {
  const text = String(message ?? "");
  if (/usage limit|rate limit|quota|429/i.test(text)) return "Codex: лимит аккаунта или частоты запросов исчерпан. " + brief(text, 200);
  if (/401|unauthorized|not logged in|login/i.test(text)) return "Codex не вошёл в аккаунт на машине исполнения. " + brief(text, 200);
  return "Codex завершил работу с ошибкой: " + brief(text, 300);
}

/** The session journal of one Codex session: sessions/<year>/<month>/<day>/rollout-<time>-<session>.jsonl. */
async function findRollout(dir, session, depth = 0) {
  let entries;
  try { entries = await readdir(dir, {withFileTypes: true}); } catch { return null; }
  for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
    if (entry.isFile() && entry.name.startsWith("rollout-") && entry.name.endsWith("-" + session + ".jsonl")) return join(dir, entry.name);
    if (entry.isDirectory() && depth < 3) { const found = await findRollout(join(dir, entry.name), session, depth + 1); if (found) return found; }
  }
  return null;
}
