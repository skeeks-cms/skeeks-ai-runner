import {readdir, readFile} from "node:fs/promises";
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

export function codexFolder({bin = "codex", binArgs = [], ownSandbox, defaultModel = null, env: extra = {}} = {}) {
  let lastModel = null;
  return {
    loginFiles: ["auth.json"],
    capabilities: {tools: "native", images: false, sessions: true, effort: true, usage: true, cost: false},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    launch({ctx, home, prompt, session, model, effort, mcp, gateway}) {
      lastModel = model ?? null;
      const mode = ownSandbox ?? (ctx.isolated ? "off" : "workspace-write");
      const config = ["# Written by the SkeekS AI executor before every launch; edits are lost.",
        'approval_policy = "never"', ...(mode === "off" ? [] : ["sandbox_mode = " + toml(mode)])];
      if (model) config.push("model = " + toml(model));
      if (effort) config.push("model_reasoning_effort = " + toml(effort));
      if (gateway) config.push('model_provider = "skeeks"');
      // Plugins and apps of the ChatGPT account are not for an engine of the executor: CRM and sites come through its
      // MCP server only. With them on, Codex keeps a cache of the account's plugins (plugins/cache, cache/remote_plugin_catalog,
      // cache/codex_apps_tools — about 45 MB) in CODEX_HOME, that is in every chat's engine folder.
      config.push("", "[features]", ...DISABLED_FEATURES.map(name => name + " = false"));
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
        command: bin, args, stdin: prompt,
        files: {"config.toml": config.join("\n") + "\n"},
        env: {...homeEnv(ctx, home), CODEX_HOME: home, SKEEKS_AI_MCP_TOKEN: mcp.token, ...(gateway ? {SKEEKS_AI_MODEL_TOKEN: gateway.token} : {}), ...extra},
      };
    },
    reader() {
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
              output: Number(u.output_tokens) || 0, model: lastModel ?? undefined}];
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
     * Usage of a launch stopped before turn.completed (a stop, the deadline, the memory limit, a crash): Codex writes
     * every model call into its session journal (CODEX_HOME/sessions/…/rollout-…-<session>.jsonl) as a token_count
     * event with the session's totals (checked on 0.145–0.179). The last totals and the calls after `since` are returned.
     */
    async recoverUsage({home, session, since}) {
      const file = await findRollout(join(home, "sessions"), session);
      if (!file) return null;
      let last = null, calls = 0, previous = since?.input ?? 0;
      for (const line of (await readFile(file, "utf8")).split("\n")) {
        if (!line.includes('"token_count"')) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        const t = event?.payload?.type === "token_count" ? event.payload.info?.total_token_usage : null;
        if (!t || typeof t !== "object") continue;
        const input = Number(t.input_tokens) || 0;
        if (input > previous) { calls++; previous = input; }
        last = {input, cached: Number(t.cached_input_tokens) || 0, output: Number(t.output_tokens) || 0};
      }
      if (!last || (since && last.input <= since.input && last.output <= since.output)) return null;
      return {sessionTotals: true, ...last, calls, model: lastModel ?? undefined};
    },
    failure(stderr) {
      if (/not logged in|login required|401 Unauthorized|refresh token/i.test(stderr)) return "Codex не вошёл в аккаунт на машине исполнения: нужен вход (codex login) в папке входа движка или ключ через шлюз.";
      return null;
    },
  };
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
