import {brief, homeEnv, jsonLines} from "./index.mjs";
import {limitScope, limitWindow, troubleEvent, troubleOf} from "./limits.mjs";

/**
 * Claude Code CLI (the program of the Claude Agent SDK) in the folder mode: `claude -p --output-format stream-json`
 * in the chat's draft; sessions and settings in the chat's engine folder (CLAUDE_CONFIG_DIR).
 *
 * A profile is one more engine of this kind (`engines["claude-<profile>"]`): another sign-in, or a provider with
 * an Anthropic-compatible API reached through the key gateway (Kimi: sandbox.gateway.providers.<name> holds the
 * address and the key file, the engine names the provider in auth and the model in defaultModel / env).
 *
 * settings: bin, binArgs, tools (the built-in tools allowed), defaultModel, env (extra variables without secrets),
 * auth: {type: "subscription", dir} — .credentials.json of the sign-in is copied into the chat's engine folder;
 *       {type: "gateway", provider} — ANTHROPIC_BASE_URL is the gateway, the token is the launch token.
 */
/** Periods of a subscription in `rate_limit_event` (minutes); limits of single models and extra usage are not the subscription's. */
const PERIODS = {five_hour: 300, seven_day: 10080};
/** Limits of single models: a refusal by one leaves the rest of the subscription working. */
const MODEL_PERIODS = ["seven_day_opus", "seven_day_sonnet", "seven_day_overage_included"];
const TOOLS = ["Read", "Edit", "Write", "Glob", "Grep", "Bash", "NotebookEdit", "TodoWrite"];

export function claudeFolder({bin = "claude", binArgs = [], tools = TOOLS, defaultModel = null, env: extra = {}} = {}) {
  return {
    loginFiles: [".credentials.json"],
    capabilities: {tools: "native", images: false, sessions: true, effort: true, usage: true, cost: true},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    launch({ctx, home, prompt, session, model, effort, mcp, gateway, context = null}) {
      const mcpConfig = {mcpServers: {skeeks: {type: "http", url: mcp.url, headers: {Authorization: "Bearer ${SKEEKS_AI_MCP_TOKEN}"}}}};
      const args = [...binArgs, "-p", "--output-format", "stream-json", "--verbose", "--input-format", "text",
        "--mcp-config", pathIn(ctx, home, "skeeks-mcp.json"), "--strict-mcp-config",
        // Settings of the draft itself (project, local) are not loaded: a hook in a project file must not run by itself.
        "--setting-sources", "user",
        // Only these built-in tools exist for the model; the executor's MCP tools are allowed as a whole server.
        "--tools", tools.join(","), "--permission-mode", "dontAsk", "--allowedTools", ...tools, "mcp__skeeks",
        // The network of the environment is the executor's mediator; the built-in web tools would bypass the run's rules.
        "--disallowedTools", "WebFetch", "WebSearch"];
      if (model) args.push("--model", model);
      if (effort) args.push("--effort", effort);
      if (session) args.push("--resume", session);
      return {
        command: bin, args, stdin: prompt,
        files: {"skeeks-mcp.json": JSON.stringify(mcpConfig, null, 2) + "\n"},
        env: {...homeEnv(ctx, home), CLAUDE_CONFIG_DIR: home, SKEEKS_AI_MCP_TOKEN: mcp.token,
          // The executor's tools are few: they are listed to the model directly, which every compatible provider understands.
          ENABLE_TOOL_SEARCH: "false", DISABLE_AUTOUPDATER: "1",
          // image_generate may wait in line and then generate for minutes (images.mjs).
          MCP_TOOL_TIMEOUT: "900000", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1",
          // A model of another supplier is 200 thousand for Claude Code until it is told otherwise (context.mjs).
          ...(context ? {CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(context.window), CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(context.compactAt)} : {}),
          ...(gateway ? {ANTHROPIC_BASE_URL: gateway.url, ANTHROPIC_AUTH_TOKEN: gateway.token} : {}), ...extra},
      };
    },
    reader() {
      // Usage is counted per model call as it comes (an assistant message carries its call's usage; one call may come
      // as several messages with the same id), so a launch stopped by the limit of memory, the deadline or a stop
      // still reports what the model did. The final result only adds what the calls did not show.
      const calls = new Map(), shown = {input: 0, cached: 0, output: 0, calls: 0};
      const callUsage = message => {
        const u = message?.usage;
        if (!u || typeof u !== "object") return [];
        const id = typeof message.id === "string" ? message.id : "call-" + calls.size;
        const now = {input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0};
        // The program's own message about a refusal («API Error: …») has the shape of an answer and no tokens: no call of the model.
        if (!now.input && !now.output) return [];
        const before = calls.get(id);
        const delta = {input: Math.max(0, now.input - (before?.input ?? 0)), cached: Math.max(0, now.cached - (before?.cached ?? 0)), output: Math.max(0, now.output - (before?.output ?? 0))};
        calls.set(id, {input: Math.max(now.input, before?.input ?? 0), cached: Math.max(now.cached, before?.cached ?? 0), output: Math.max(now.output, before?.output ?? 0)});
        if (!before) shown.calls++;
        for (const key of ["input", "cached", "output"]) shown[key] += delta[key];
        if (before && !delta.input && !delta.cached && !delta.output) return [];
        // context: the whole call (its size for the panel «Контекст»), whatever part of it this message adds.
        const call = calls.get(id);
        return [{type: "usage", ...delta, calls: before ? 0 : 1, model: typeof message.model === "string" && message.model ? message.model : undefined, partial: true,
          context: {input: call.input, cached: call.cached}, call: {id, ...call}}];
      };
      let rejected = null;
      return jsonLines(event => {
        // The subscription's limits as Claude Code reads them from its supplier's headers (`rate_limit_event`): only a sign-in by
        // a subscription has them, never a key or another provider through the gateway (Kimi). `utilization` is a share of 1.
        if (event.type === "rate_limit_event") {
          const info = event.rate_limit_info ?? {};
          rejected = info.status === "rejected" ? {resetsAt: Number.isInteger(info.resetsAt) && info.resetsAt > Date.now() / 1000 ? info.resetsAt : null, scope: MODEL_PERIODS.includes(info.rateLimitType) ? "model" : null} : null;
          const window = limitWindow({window: PERIODS[info.rateLimitType], usedPercent: typeof info.utilization === "number" ? info.utilization * 100 : null, resetsAt: info.resetsAt, at: Date.now() / 1000});
          return window ? [{type: "limits", windows: [window]}] : [];
        }
        if (event.type === "system" && event.subtype === "init" && typeof event.session_id === "string") return [{type: "session", id: event.session_id}];
        // Claude Code compacted the conversation (stream-json «system/compact_boundary»): the next run gets the whole prompt.
        if (event.type === "system" && event.subtype === "compact_boundary") return [{type: "compacted"}];
        if (event.type === "assistant") {
          const out = callUsage(event.message);
          for (const block of event.message?.content ?? []) {
            if (block.type === "text" && typeof block.text === "string" && block.text.trim()) out.push({type: "message", text: block.text});
            else if (block.type === "tool_use") { const label = toolLabel(block.name, block.input ?? {}); if (label) out.push({type: "tool", label}); }
          }
          return out;
        }
        if (event.type === "result") {
          const out = [];
          if (typeof event.session_id === "string") out.push({type: "session", id: event.session_id});
          const u = event.usage ?? {};
          const total = {input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
            cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0, calls: Number(event.num_turns) || 1};
          // Refused by the supplier at the first request: a turn for the program, no call for the model — nothing was read or written, so nothing is to be paid.
          if ((event.is_error || event.subtype !== "success") && !total.input && !total.output && !shown.calls) total.calls = 0;
          // The result holds the totals of this launch: what the calls already reported is not counted twice.
          // The window of the model as Claude Code knows it (modelUsage.<model>.contextWindow; through another provider's
          // gateway — Claude Code's own figure for that model name).
          const models = Object.entries(event.modelUsage ?? {});
          const window = Math.max(0, ...models.map(([, m]) => Number(m?.contextWindow) || 0));
          out.push({type: "usage", rest: true, input: Math.max(0, total.input - shown.input), cached: Math.max(0, total.cached - shown.cached),
            output: Math.max(0, total.output - shown.output), calls: Math.max(0, total.calls - shown.calls), model: models[0]?.[0] || undefined,
            contextWindow: window || undefined,
            // The CLI reports the cost of the whole session, earlier runs of a resumed session included.
            sessionCostUsd: typeof event.total_cost_usd === "number" ? event.total_cost_usd : undefined});
          if (event.subtype !== "success" || event.is_error) out.push(refusal(JSON.stringify([event.subtype, event.errors, event.result]), Number(event.api_error_status) || 0, rejected));
          else if (typeof event.result === "string") out.push({type: "result", text: event.result, last: true});
          return out;
        }
        return [];
      });
    },
    failure(stderr) {
      if (/not logged in|\/login|invalid api key|authentication/i.test(stderr)) return "Claude не вошёл в аккаунт на машине исполнения: нужен вход в папке входа движка или ключ через шлюз.";
      return null;
    },
  };
}

const pathIn = (ctx, home, name) => home + (ctx.isolated || !home.includes("\\") ? "/" : "\\") + name;

function toolLabel(name, input) {
  const file = String(input.file_path ?? input.path ?? input.notebook_path ?? "").split(/[\\/]/).slice(-2).join("/");
  switch (name) {
    case "Bash": return "Выполняю команду: " + brief(input.command);
    case "Read": return "Читаю файл " + brief(file, 100);
    case "Edit": case "Write": case "MultiEdit": case "NotebookEdit": return "Правлю файл " + brief(file, 100);
    case "Glob": case "Grep": return "Ищу в файлах: " + brief(input.pattern, 100);
    case "TodoWrite": return null;
    default: return String(name).startsWith("mcp__skeeks__") ? null : "Использую инструмент " + brief(name, 60);
  }
}

/** `status` — api_error_status of the result; `rejected` — the subscription's limit refused the last request (rate_limit_event). */
function refusal(reason, status, rejected) {
  const found = troubleOf(reason, status), kind = rejected && found === "rate" ? "limit" : found;
  if (kind === "limit") return troubleEvent(kind, reason, rejected?.resetsAt ?? null, rejected?.scope ?? limitScope(reason));
  return troubleEvent(kind, reason) ?? otherError(reason);
}

function otherError(reason) {
  const error = (message, more = {}) => ({type: "error", message, ...more});
  if (/context.length|prompt is too long/i.test(reason)) return error("Превышен размер контекста модели.");
  if (/401|authentication|api key|login/i.test(reason)) return error("Claude не вошёл в аккаунт или ключ не принят поставщиком.", {kind: "login", detail: reason.slice(0, 600)});
  if (/max_turns/i.test(reason)) return error("Claude остановился на пределе числа ходов.");
  return error("Claude завершил работу с ошибкой движка или поставщика.");
}
