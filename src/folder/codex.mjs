import {createReadStream} from "node:fs";
import {readdir} from "node:fs/promises";
import {createInterface} from "node:readline";
import {join} from "node:path";
import {brief, homeEnv, jsonLines, pathsOf} from "./index.mjs";
import {codexLimits, codexRateLimits, keepLimits, renewedAt, troubleEvent, troubleOf} from "./limits.mjs";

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
  return {
    loginFiles: ["auth.json"],
    capabilities: {tools: "native", images: false, sessions: true, effort: true, usage: true, cost: false},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    launch({ctx, home, prompt, session, model, effort, mcp, gateway, context = null}) {
      const mode = ownSandbox ?? (ctx.isolated ? "off" : "workspace-write");
      const config = ["# Written by the SkeekS AI executor before every launch; edits are lost.",
        'approval_policy = "never"', ...(mode === "off" ? [] : ["sandbox_mode = " + toml(mode)])];
      if (model) config.push("model = " + toml(model));
      if (effort) config.push("model_reasoning_effort = " + toml(effort));
      // Codex cuts both down to what the model may have (context.mjs; checked on 0.180 with a double of the model, 2026-12-26).
      if (context) config.push("model_context_window = " + context.window, "model_auto_compact_token_limit = " + context.compactAt);
      if (gateway) config.push('model_provider = "skeeks"');
      if (gateway?.catalog) config.push("model_catalog_json = " + toml(home + "/models.json"));
      // Plugins and apps of the ChatGPT account are not for an engine of the executor: CRM and sites come through its
      // MCP server only. With them on, Codex keeps a cache of the account's plugins (plugins/cache, cache/remote_plugin_catalog,
      // cache/codex_apps_tools — about 45 MB) in CODEX_HOME, that is in every chat's engine folder.
      // Its own generator of pictures and its built-in skills (imagegen and others) argue with the tools and the skills of the executor: one shared generator, one way to make a site.
      config.push("", "[features]", ...DISABLED_FEATURES.map(name => name + " = false"), "image_generation = false", "", "[skills.bundled]", "enabled = false");
      config.push("", "[mcp_servers.skeeks]", "url = " + toml(mcp.url), 'bearer_token_env_var = "SKEEKS_AI_MCP_TOKEN"', "startup_timeout_sec = 20", "tool_timeout_sec = 900",
        // The executor's tools are never held for Codex's own approval: what they may do is decided by the service
        // (a write becomes a confirmation of the employee). The turn waits for the server instead of starting without it.
        // 900 s: image_generate may wait in the machine's line and then generate (images.mjs: queueWaitSeconds + timeoutSeconds).
        'default_tools_approval_mode = "approve"', "required = true");
      if (gateway) config.push("", "[model_providers.skeeks]", 'name = "SkeekS AI"', "base_url = " + toml(gateway.url), 'env_key = "SKEEKS_AI_MODEL_TOKEN"', 'wire_api = "responses"');
      if (gateway?.catalog) config.push("supports_websockets = false", "request_max_retries = 0", "stream_max_retries = 0");
      if (mode === "workspace-write") config.push("", "[sandbox_workspace_write]", "network_access = true");
      const args = [...binArgs, "exec", "--json", "--skip-git-repo-check", "-C", ctx.workDir];
      if (mode === "off") args.push("--dangerously-bypass-approvals-and-sandbox"); else args.push("-s", mode);
      // Since 0.178 a resumed session keeps its former model and depth whatever config.toml says, unless a model is named here (then the depth of config.toml
      // is taken too): without this the chat would go on with the model the employee has just left (tests/codex-window-real.mjs).
      if (model) args.push("--model", model);
      if (session) args.push("resume", session);
      args.push("-");
      return {
        command: bin, args, stdin: prompt, model: model ?? null,
        files: {"config.toml": config.join("\n") + "\n", ...(gateway?.catalog ? {"models.json":JSON.stringify(gateway.catalog)} : {})},
        env: {...homeEnv(ctx, home), CODEX_HOME: home, SKEEKS_AI_MCP_TOKEN: mcp.token, ...(gateway ? {SKEEKS_AI_MODEL_TOKEN: gateway.token} : {}), ...extra},
      };
    },
    /**
     * What is left of the subscription without a run (src/executor/limits-check.mjs): `codex app-server` and its documented method
     * account/rateLimits/read, which asks no model. Tried on 0.180 without a sign-in (2026-12-26). Its input stays open until the answer.
     */
    usageCheck: {
      launch: ({ctx, home}) => ({
        command: bin, args: [...binArgs, "app-server"], env: {...homeEnv(ctx, home), CODEX_HOME: home, ...extra},
        files: {"config.toml": "[features]\n" + DISABLED_FEATURES.map(name => name + " = false\n").join("")},
        input: [{id: 1, method: "initialize", params: {clientInfo: {name: "skeeks_ai_runner", title: "SkeekS AI", version: "1"}}}, {method: "initialized"}, {id: 2, method: "account/rateLimits/read"}].map(m => JSON.stringify(m)),
      }),
      answered: line => rpcAnswer(line) !== null,
      read({stdout, at}) {
        const answer = stdout.split("\n").map(rpcAnswer).find(Boolean);
        if (!answer) return {reason: "program"};
        // An older program does not know the method (-32601, or «unknown variant» as an invalid request).
        if (answer.error) return {reason: /authentication|not logged in|log ?in|\b401\b/i.test(String(answer.error.message)) ? "login" : answer.error.code === -32601 || /unknown variant|method not found/i.test(String(answer.error.message)) ? "program" : "network"};
        return codexRateLimits(answer.result, at) ?? {reason: "answer"};
      },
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
            return [refusal(event.error?.message)];
          case "error":
            return [refusal(event.message)];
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
     *  - the subscription's limits (`limits`: the windows of `token_count.rate_limits` this launch received, limits.mjs). Codex
     *    records them with every answer and with a refusal because of a spent limit too, before it ends (0.169,
     *    core/src/session/turn.rs). `limitUntil` — when the limit of the last record is renewed, if that one is spent;
     *    `limitScope: "model"` — that record is a spent limit of one model.
     */
    async journal({home, session, since, launchSince = since, model: asked = null, startedAt = 0}) {
      const file = await findRollout(join(home, "sessions"), session);
      if (!file) return null;
      let last = null, calls = 0, previous = since?.input ?? 0, model = null, context = null, window = 0;
      let launchCalls = 0, launchPrevious = launchSince?.input ?? 0, compacted = 0;
      // Every call of the launch by itself: its size decides the price (context.mjs, longCalls).
      const each = [];
      const limits = new Map();
      let latest = null;
      const lines = createInterface({input: createReadStream(file, {encoding: "utf8"}), crlfDelay: Infinity});
      for await (const line of lines) {
        if (!/"(token_usage_record|token_count|turn_context|compacted)"/.test(line)) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        const payload = event?.payload ?? {};
        // The thread's history compacted during this launch (a «compacted» item of the journal): the next run tells everything again.
        if (event?.type === "compacted" && (!startedAt || Date.parse(event.timestamp) >= startedAt - 1000)) { compacted++; continue; }
        let t = null, call = null;
        if (event.type === "token_usage_record") {
          // A record of another thread (a review or a helper of the session) is not this session's call.
          if (payload.thread_id && payload.thread_id !== session) continue;
          t = payload.thread_token_usage;
          call = payload.usage;
          if (typeof payload.model === "string" && payload.model) model = payload.model;
          // The last model call itself (the panel «Контекст»), not the thread's totals.
          if (Number(payload.usage?.input_tokens) > 0) context = {input: Number(payload.usage.input_tokens), cached: Number(payload.usage.cached_input_tokens) || 0};
        } else if (event.type === "turn_context") {
          if (typeof payload.model === "string" && payload.model) model = payload.model;
        } else if (payload.type === "token_count") {
          if (!startedAt || Date.parse(event.timestamp) >= startedAt - 1000) latest = takeLimits(event, limits) ?? latest;
          t = payload.info?.total_token_usage;
          const one = call = payload.info?.last_token_usage;
          if (Number(one?.input_tokens) > 0) context = {input: Number(one.input_tokens), cached: Number(one.cached_input_tokens) || 0};
          if (Number(payload.info?.model_context_window) > 0) window = Number(payload.info.model_context_window);
        }
        if (!t || typeof t !== "object") continue;
        const input = Number(t.input_tokens) || 0;
        if (input > previous) { calls++; previous = input; }
        if (input > launchPrevious) {
          launchCalls++; launchPrevious = input;
          if (Number(call?.input_tokens) > 0) each.push({input: Number(call.input_tokens), cached: Number(call.cached_input_tokens) || 0, output: Number(call.output_tokens) || 0});
        }
        last = {input, cached: Number(t.cached_input_tokens) || 0, output: Number(t.output_tokens) || 0};
      }
      const usage = !last || (since && last.input <= since.input && last.output <= since.output) ? null
        : {sessionTotals: true, ...last, calls, model: asked ?? model ?? undefined};
      return {usage, compacted, each, limits: [...limits.values()], ...spentOf(latest), calls: launchCalls, model: (model ?? "").slice(0, 100) || null, context: context ? {...context, window: window || undefined} : (window ? {window} : null)};
    },
    failure(stderr) {
      if (/not logged in|login required|401 Unauthorized|refresh token/i.test(stderr)) return "Codex не вошёл в аккаунт на машине исполнения: нужен вход (codex login) в папке входа движка или ключ через шлюз.";
      return null;
    },
  };
}

/** The answer to the question 2 of `usageCheck` in a line of the app-server, or null. */
function rpcAnswer(line) {
  try { const m = JSON.parse(line); return m?.id === 2 && (m.result || m.error) ? m : null; } catch { return null; }
}

function refusal(message) {
  const text = String(message ?? "");
  const trouble = troubleEvent(troubleOf(text), text);
  if (trouble) return trouble;
  if (/401|unauthorized|not logged in|login/i.test(text)) return {type: "error", kind: "login", detail: text, message: "Codex не вошёл в аккаунт на машине исполнения. " + brief(text, 200)};
  return {type: "error", message: "Codex завершил работу с ошибкой: " + brief(text, 300)};
}

/** Limits recorded by the only session of a CODEX_HOME (a generation of a picture): {limits, limitUntil, limitScope} or null. */
export async function freshLimits(home) {
  const file = await findRollout(join(home, "sessions"), null);
  if (!file) return null;
  const limits = new Map();
  let latest = null;
  for await (const line of createInterface({input: createReadStream(file, {encoding: "utf8"}), crlfDelay: Infinity})) {
    if (!line.includes('"token_count"')) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.payload?.type === "token_count") latest = takeLimits(event, limits) ?? latest;
  }
  return {limits: [...limits.values()], ...spentOf(latest)};
}

/** Adds the subscription's windows of one `token_count` record to `limits`; returns the record's own limits (null — it has none). */
function takeLimits(event, limits) {
  const found = codexLimits(event.payload.rate_limits, Date.parse(event.timestamp) / 1000);
  if (found && !found.other) keepLimits(limits, found.windows);
  return found;
}

const spentOf = latest => ({limitUntil: renewedAt(latest?.windows), limitScope: latest?.model && latest.windows.some(w => w.usedPercent >= 100) ? "model" : null});

/** The session journal of one Codex session (null — any): sessions/<year>/<month>/<day>/rollout-<time>-<session>.jsonl. */
async function findRollout(dir, session, depth = 0) {
  let entries;
  try { entries = await readdir(dir, {withFileTypes: true}); } catch { return null; }
  for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
    if (entry.isFile() && entry.name.startsWith("rollout-") && (session ? entry.name.endsWith("-" + session + ".jsonl") : entry.name.endsWith(".jsonl"))) return join(dir, entry.name);
    if (entry.isDirectory() && depth < 3) { const found = await findRollout(join(dir, entry.name), session, depth + 1); if (found) return found; }
  }
  return null;
}
