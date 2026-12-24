import {existsSync} from "node:fs";
import {join} from "node:path";
import {brief, homeEnv, jsonLines, pathsOf} from "./index.mjs";
import {troubleEvent, troubleOf} from "./limits.mjs";

/**
 * OpenCode CLI in the folder mode: `opencode run --format json` in the chat's draft with its own tools allowed
 * inside the draft; its configuration, database and sessions live in the chat's engine folder.
 *
 * settings: bin, defaultModel ("provider/model" or a model of OpenCode Zen), agent, config (an object merged
 * into the written opencode.json: providers and options of this installation; the strings "{gateway.url}" and
 * "{gateway.token}" are replaced with the key gateway of the launch),
 * auth: {type: "none"} — free models of OpenCode Zen need no sign-in;
 *       {type: "subscription", dir} — auth.json of `opencode auth` is copied into the chat's engine folder.
 */
const ALLOW = ["read", "edit", "glob", "grep", "shell", "skill", "subagent", "question", "skeeks_*"];
const DENY = ["external_directory", "webfetch", "websearch", "generate_image"];

export function opencodeFolder({bin = "opencode", binArgs = [], defaultModel = "deepseek-v4.1-flash-free", agent = null, config: own = {}, env: extra = {}} = {}) {
  return {
    loginFiles: ["data/opencode/auth.json"],
    capabilities: {tools: "native", images: false, sessions: true, effort: false, usage: true, cost: true},
    defaultModel,
    versionCommand: [bin, ...binArgs, "--version"],
    // `run --standalone`, `permissions` as a rule list and `mcp.servers` are OpenCode 2; the npm package
    // opencode-ai is still 1.x, and with it the engine fails within a second with exit code 1.
    versionProblem(line) {
      const major = Number(/(\d+)\.\d+/.exec(String(line))?.[1]);
      if (!Number.isInteger(major)) return null;
      return major < 2 ? "программа OpenCode версии " + brief(line, 40) + ", адаптер рассчитан на OpenCode 2 (run --standalone; проверено на 2.4.6). Поставьте OpenCode 2 из выпусков издателя на GitHub (README, «Что нужно на машине исполнения»): пакет opencode-ai из npm — версия 1" : null;
    },
    launch({ctx, home, prompt, session, model, mcp, gateway}) {
      const chosen = typeof model === "string" && /^[a-z0-9][a-z0-9./#-]{0,119}$/i.test(model) ? model : defaultModel;
      const fill = value => typeof value === "string" ? value.replaceAll("{gateway.url}", gateway?.url ?? "").replaceAll("{gateway.token}", gateway?.token ?? "")
        : Array.isArray(value) ? value.map(fill) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)])) : value;
      const config = {
        $schema: "https://opencode.ai/config.json", autoupdate: false, share: "disabled",
        ...fill(own),
        // The last matching rule wins: everything is denied, the tools of the draft and of the executor are allowed.
        permissions: [{action: "*", resource: "*", effect: "deny"}, ...ALLOW.map(action => ({action, resource: "*", effect: "allow"})),
          ...DENY.map(action => ({action, resource: "*", effect: "deny"}))],
        mcp: {servers: {skeeks: {type: "remote", url: mcp.url, headers: {Authorization: "Bearer " + mcp.token}}}},
      };
      const args = [...binArgs, "run", "--standalone", "--model", chosen.includes("/") ? chosen : "opencode/" + chosen, "--format", "json",
        "--title", "SkeekS AI", "--archived", "--auto"];
      if (agent) args.push("--agent", agent);
      if (session) args.push("--session", session);
      const p = pathsOf(ctx);
      return {
        command: bin, args, stdin: prompt, model: chosen,
        files: {"config/opencode/opencode.json": JSON.stringify(config, null, 2) + "\n"},
        env: {...homeEnv(ctx, home), TEMP: p.join(home, "tmp"), TMP: p.join(home, "tmp"),
          OPENCODE_DISABLE_CLAUDE_CODE: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1", ...extra},
        dirs: ["tmp"],
      };
    },
    reader({model = null} = {}) {
      const texts = new Map();
      let session = null, lastText = "";
      return jsonLines(event => {
        const out = [];
        const part = event.part ?? {};
        const id = event.sessionID ?? part.sessionID;
        if (typeof id === "string" && id && id !== session) { session = id; out.push({type: "session", id}); }
        if (event.type === "error") { out.push(opencodeError(event.error ?? {})); return out; }
        // The session compacted its history (a «compaction» part, OpenCode 2.x): the executor tells the whole prompt next time.
        if (part.type === "compaction" || event.type === "compaction" || event.type === "session.compacted") out.push({type: "compacted"});
        if (event.type === "text" && typeof part.text === "string" && part.text.trim()) {
          texts.set(part.id ?? texts.size, part.text);
          lastText = part.text;
          out.push({type: "message", text: part.text});
        }
        if (event.type === "tool_use" || part.type === "tool") {
          const label = toolLabel(String(part.tool ?? event.tool ?? ""), part.state?.input ?? {});
          if (label && (part.state?.status === undefined || ["completed", "running", "error"].includes(part.state.status))) out.push({type: "tool", label});
        }
        const tokens = part.tokens;
        if (tokens && typeof tokens === "object") {
          const read = Number(tokens.cache?.read) || 0, written = Number(tokens.cache?.write) || 0;
          out.push({type: "usage", input: (Number(tokens.input) || 0) + read + written, cached: read,
            output: (Number(tokens.output) || 0) + (Number(tokens.reasoning) || 0), model: model ?? undefined, costUsd: typeof part.cost === "number" ? part.cost : undefined});
        }
        return out;
      }, () => lastText ? [{type: "result", text: lastText}] : []);
    },
    /**
     * Usage of the launch from OpenCode's own session database (XDG_DATA_HOME/opencode/opencode.db, OpenCode 2): every
     * model call is an `assistant` message (a summary — `compaction`) with its tokens and cost, saved when the call ends
     * (the format seen in a 2.x database on 2026-12-21). The output of a launch stopped on the stand (2.4.6) brought no
     * step's tokens at all, like Codex, whose call is reported only after its tools. The totals of the messages this launch created
     * (`launchTotals`: the executor adds only what the output did not show). Only the session's message rows are read;
     * the database's sign-in tables are never touched. Without node:sqlite (Node 22 before 22.13) — nothing.
     */
    async journal({home, session, startedAt, model: asked = null}) {
      const file = join(home, "data", "opencode", "opencode.db");
      if (!session || !existsSync(file)) return null;
      let DatabaseSync;
      try { ({DatabaseSync} = await import("node:sqlite")); } catch { return null; }
      const db = new DatabaseSync(file, {readOnly: true});
      try {
        const rows = db.prepare("SELECT data FROM session_message WHERE type IN ('assistant', 'compaction') AND time_created >= ? AND " +
          "session_id IN (SELECT id FROM session_v2 WHERE id = ? OR parent_id = ?)").all(Math.floor(startedAt) - 1000, session, session);
        const total = {input: 0, cached: 0, output: 0, calls: 0, costUsd: 0};
        let model = null;
        for (const row of rows) {
          let data;
          try { data = JSON.parse(row.data); } catch { continue; }
          const tokens = data?.tokens;
          if (!tokens || typeof tokens !== "object") continue;
          const read = Number(tokens.cache?.read) || 0, written = Number(tokens.cache?.write) || 0;
          total.input += (Number(tokens.input) || 0) + read + written;
          total.cached += read;
          total.output += (Number(tokens.output) || 0) + (Number(tokens.reasoning) || 0);
          total.costUsd += typeof data.cost === "number" ? data.cost : 0;
          total.calls++;
          if (typeof data.model?.id === "string") model = data.model.id;
        }
        if (!total.calls) return {usage: null, model: null};
        return {usage: {launchTotals: true, ...total, model: asked ?? model ?? undefined}, model: asked ?? model};
      } finally { db.close(); }
    },
  };
}

function toolLabel(tool, input) {
  const file = String(input.filePath ?? input.path ?? input.file ?? "").split(/[\\/]/).slice(-2).join("/");
  if (!tool || tool.startsWith("skeeks_")) return null;
  if (["bash", "shell"].includes(tool)) return "Выполняю команду: " + brief(input.command);
  if (tool === "read") return "Читаю файл " + brief(file, 100);
  if (["edit", "write", "patch", "apply_patch"].includes(tool)) return "Правлю файл " + brief(file, 100);
  if (["glob", "grep"].includes(tool)) return "Ищу в файлах: " + brief(input.pattern, 100);
  if (tool === "todowrite" || tool === "todoread") return null;
  return "Использую инструмент " + brief(tool, 60);
}

/** What OpenCode 2 itself calls the error (`error.type`, seen in the program of 2026-12); the rest is told by the text and the status. */
const TROUBLES = {
  "provider.free-limit": "limit", "provider.go-limit": "limit", "provider.budget-limit": "limit", "provider.model-budget-limit": "limit",
  "provider.chatgpt-limit": "limit", "provider.chatgpt-workspace-limit": "limit",
  "provider.quota": "balance", "provider.rate-limit": "rate", "provider.internal": "busy", "provider.transport": "network", "provider.timeout": "network",
};

/** The error event of OpenCode's `error` line. The time to retry is `retryAfterMs`; OpenCode has it only when the supplier named it. */
export function opencodeError(error) {
  const status = Number(error.status ?? error.data?.statusCode) || 0, text = JSON.stringify(error);
  const wait = Number(error.retryAfterMs), resetsAt = wait > 0 && wait < 366 * 86400000 ? Math.ceil((Date.now() + wait) / 1000) : null;
  // The words of the supplier's answer first: 429 is a burst for one supplier and a spent limit for another.
  const said = troubleOf(text), kind = said === "limit" ? said : TROUBLES[error.type] ?? (status === 401 || status === 403 ? null : troubleOf(text, status));
  const trouble = troubleEvent(kind, text, resetsAt, error.type === "provider.model-budget-limit" ? "model" : null);
  if (trouble) return trouble;
  if (status === 401 || status === 403) return {type: "error", kind: "login", detail: text.slice(0, 600), message: "OpenCode отказал в доступе к модели (" + status + ")."};
  return {type: "error", message: "OpenCode завершил запрос с ошибкой" + (status ? " (" + status + ")" : "") + ": " + brief(error.message ?? error.data?.message ?? error.name ?? "", 200)};
}
