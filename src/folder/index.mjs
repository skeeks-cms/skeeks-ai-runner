import {spawnSync} from "node:child_process";
import path from "node:path";

/**
 * Engines in the folder mode (`engines.<id>.mode: "folder"`): the engine's own program runs on the executor
 * machine inside the launch environment (src/executor/sandbox), in the chat's draft, and does the work with
 * its native tools. An adapter only knows its program: how to start it, where it keeps its files and how
 * its output reads. Everything else — the prompt, the MCP server, stop and deadline, the commit — is the
 * executor's (src/executor/folder.mjs).
 *
 * An adapter:
 *   id, kind, folder: true
 *   home                 its folder inside the chat's engine folder (sessions, settings): engineDir/<home>
 *   loginFiles           files of a subscription sign-in, relative to home (copied from auth.dir, see folder.mjs)
 *   auth, network, limits, idleSeconds, defaultModel     from the settings
 *   commands: "apart"    the program's own shell is off, commands are the executor's tool shell_run (src/executor/shell.mjs)
 *   personal             an engine by one person's subscription: never for a client's order (agent.mjs), only for its owner (config.mjs)
 *   async launch({ctx, home, homeReal, draftReal, prompt, message, session, model, effort, mcp, gateway, resumed, context})
 *                        → {command, args, env, stdin, model?, files?: {[relative to home]: content}}
 *                        `home` is the path inside the environment, `homeReal` on the machine; `files` are
 *                        written by the executor before the start (settings with the addresses of this launch);
 *                        `context` — {window, compactAt} the program is to be told (context.mjs), null — nothing;
 *                        `model` is the model of this launch, given back to reader and journal
 *   reader({model, resumed}) → {push(line) → events, end() → events}: the program's output as common events
 *                        {type: "session", id} | {type: "message", text} | {type: "tool", label}
 *                        | {type: "usage", input, cached, output, model?, costUsd?} | {type: "result", text}
 *                        | {type: "error", message, kind?, detail?, limit?: {resetsAt, scope?}} (limits.mjs: troubleEvent)
 *                        | {type: "limits", windows}: the subscription's limits (limits.mjs), when the output has them
 *                        `last: true` on an event — the program has nothing more to say and only has to end: one that does not within
 *                        runs.engineEndSeconds is ended by the executor, its answer stands
 *   failure(stderr, code) → a text for the employee when the program could not sign in, or null (a client is not told: audience.mjs)
 *   usageCheck           {launch({ctx, home}) → {command, args, env, files, input?: lines}, answered?(line), read({stdout, stderr, code, at})
 *                        → {windows} | {reason}}: what is left of the subscription, asked of the program without a run and without a
 *                        model (src/executor/limits-check.mjs); absent — the supplier offers no such way
 *   version()            → the program's version line or null (check)
 *
 * One adapter serves every run of its engine, several at once: it keeps nothing of a launch in itself — what is known
 * of a launch comes back through `built` (a shared «last model» once counted one run by the model of another).
 *
 * Paths and addresses come from `ctx` only (README, «Среда запуска»): /work in the closed environment, the real
 * folder without isolation. The model key is never in `env` when the engine goes through the key gateway.
 */
export const FOLDER_KINDS = ["codex", "claude", "opencode", "antigravity", "test"];

export async function createFolderEngine(kind, options = {}) {
  let adapter;
  switch (kind) {
    case "codex": adapter = (await import("./codex.mjs")).codexFolder(options); break;
    case "claude": adapter = (await import("./claude.mjs")).claudeFolder(options); break;
    case "opencode": adapter = (await import("./opencode.mjs")).opencodeFolder(options); break;
    case "antigravity": adapter = (await import("./antigravity.mjs")).antigravityFolder(options); break;
    case "test": adapter = (await import("./test.mjs")).testFolder(options); break;
    default: throw new Error("Неизвестный движок SkeekS AI: " + kind);
  }
  const auth = options.auth ?? {type: "none"};
  if (auth.type === "remote") adapter = (await import("../executor/remote.mjs")).remoteAdapter(auth);
  return {
    kind, folder: true, stateless: false, home: kind,
    loginFiles: [], failure: () => null,
    capabilities: {tools: "native", images: false, sessions: true, effort: false, usage: true, cost: false},
    ...adapter,
    ...(auth.plan ? {personal:true, home:"codex-plan", usageCheck:null} : {}),
    id: options.id ?? adapter.id ?? kind,
    auth, network: options.network === false ? false : {allow: options.network?.allow ?? []},
    programCost: options.programCost ?? auth.type === "none",
    context: options.context ?? {}, blind: options.blind ?? null, limits: options.limits ?? {}, idleSeconds: options.idleSeconds ?? 1200, defaultModel: options.defaultModel ?? adapter.defaultModel ?? null,
    version() {
      if (adapter.remote) return "удалённая программа";
      if (!adapter.versionCommand) return "встроенная программа";
      const [command, ...args] = adapter.versionCommand;
      const probe = spawnSync(command, args, {encoding: "utf8", timeout: 20000, windowsHide: true});
      return probe.error || probe.status !== 0 ? null : String(probe.stdout || probe.stderr).trim().split("\n")[0].slice(0, 60);
    },
  };
}

/**
 * What engine programs keep in a chat's engine folder that they rebuild by themselves, relative to the engine folder:
 * the XDG cache of every engine (homeEnv), Codex's own cache and temporary folders, OpenCode's TEMP. Not needed to
 * continue a session (Codex — sessions/ and state_*.sqlite, Claude — projects/, OpenCode — data/opencode/): these
 * are left out of the backups (backup.mjs) and removed when a draft is archived (storage.mjs).
 */
/**
 * Folders of a chat's engines beside its draft: the ordinary one and the one of the mode «Подтверждать за меня» (contract 3). The
 * second never sees the first: its sessions hold what the CRM answered. Whatever keeps, moves, packs or measures engine folders
 * goes through this list.
 */
export const ENGINE_FOLDERS = ["engine", "engine-site"];
export const ENGINE_CACHES = ["*/cache", "codex/plugins/cache", "codex/.tmp", "codex/tmp", "opencode/tmp",
  // Antigravity: downloads and journals, and the copy of the owner's sign-in (it comes from auth.dir before every launch).
  ...["cache", "log", "cli.log", "updater", "builtin", "crashes", "presence", "mcp", "antigravity-oauth-token", "antigravity-oauth-token-unified"].map(name => "antigravity/.gemini/antigravity-cli/" + name)];

/** Path helpers of the launch environment: POSIX inside the closed one, the machine's own without isolation. */
export const pathsOf = ctx => ctx.isolated ? path.posix : path;

/** The environment every engine program gets: its own home and configuration folders, nothing of the machine's user. */
export function homeEnv(ctx, home) {
  const p = pathsOf(ctx);
  return {
    HOME: home, USERPROFILE: home, APPDATA: p.join(home, "appdata"), LOCALAPPDATA: p.join(home, "appdata"),
    XDG_CONFIG_HOME: p.join(home, "config"), XDG_DATA_HOME: p.join(home, "data"), XDG_STATE_HOME: p.join(home, "state"), XDG_CACHE_HOME: p.join(home, "cache"),
    LANG: "C.UTF-8", NO_COLOR: "1", TERM: "dumb", CI: "1",
    // Python packages go only into the draft's own environment (python3 -m venv --system-site-packages .venv, excluded
    // from Git: store.mjs PYTHON_ENV): pip refuses to install anywhere else, its cache and the byte code stay in the
    // launch's temporary folder, not in the draft nor in the engine folder.
    PIP_REQUIRE_VIRTUALENV: "1", PIP_CACHE_DIR: p.join(ctx.tmpDir ?? p.join(home, "tmp"), "pip-cache"), PIP_DISABLE_PIP_VERSION_CHECK: "1",
    PYTHONPYCACHEPREFIX: p.join(ctx.tmpDir ?? p.join(home, "tmp"), "pycache"),
  };
}

/** JSONL reader: calls `parse(event)` for every JSON line, ignores anything else. */
export function jsonLines(parse, end = () => []) {
  return {
    push(line) {
      let event;
      try { event = JSON.parse(line); } catch { return []; }
      return event && typeof event === "object" ? parse(event) ?? [] : [];
    },
    end,
  };
}

export const brief = (value, length = 160) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > length ? text.slice(0, length) + "…" : text;
};
