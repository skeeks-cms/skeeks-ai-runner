/**
 * Engine contract: runStep({binding, sessionId, turn, image, history, request, steps, model, effort, signal})
 * returns {sessionId, step, usage}. binding is the stable chat key. sessionId is
 * opaque, or null for an API without resumable sessions. history contains the
 * site's visible messages; request and steps carry the current tool loop.
 * Tools and confirmations are executed by the executor, never by this adapter.
 * An adapter may declare `stateless: true` (the executor then sends the whole context with
 * every call) and `capabilities` (tools, images, sessions, effort, usage, cost).
 *
 * `signal` (AbortSignal) stops the step: the adapter kills its process and rejects. An adapter
 * gets its settings from the executor configuration (`options`), never from the environment.
 *
 * `workspace` — the run's folder or null when the executor has no workspaces: {project, chat, mode,
 * draftDir (the engine works and writes here), projectDir (the project, read only), engineDir (the chat's
 * service folder of the engine: sessions, settings), gitDir (the draft's git: never writable by the engine)}.
 * Absolute paths of this machine; the service never sees them (README, «Рабочие папки»).
 */
export const ENGINES = ["codex", "claude", "opencode", "antigravity", "test"];

/**
 * `id` is the key of the engine in the settings: a kind (codex, claude, opencode, antigravity, test) or «<kind>-<profile>».
 * `options.mode: "folder"` — the engine's own program works in the chat's folder (src/folder/index.mjs);
 * otherwise the step adapters below (the fallback, and the only way without working folders).
 */
export async function loadEngine(id, options = {}) {
  const kind = options.kind ?? id;
  if (options.mode === "folder") return (await import("./folder/index.mjs")).createFolderEngine(kind, options);
  const engine = await loadStepEngine(kind, options);
  // A second engine of a kind (a key with a profile) is addressed by its key; Claude names its profile itself.
  return options.id && kind !== "claude" ? {...engine, id: options.id} : engine;
}

async function loadStepEngine(id, options) {
  switch (id) {
    case "claude":
      return (await import("./claude-engine.mjs")).createClaudeEngine(options);
    case "codex":
      return (await import("./codex-engine.mjs")).createCodexEngine(options);
    case "opencode":
      return (await import("./opencode-engine.mjs")).createOpencodeEngine(options);
    case "test":
      return (await import("./test-engine.mjs")).createTestEngine(options);
    default:
      throw new Error("Неизвестный движок SkeekS AI: " + id);
  }
}

const actions = new Set(["answer", "skill", "schema", "execute", "attachment", "background"]);

export async function runEngineStep(engine, input) {
  if (input.signal?.aborted) throw input.signal.reason ?? new Error("Шаг остановлен.");
  const {sessionId, step, usage = null} = await engine.runStep(input);
  if (sessionId !== null && (typeof sessionId !== "string" || !sessionId.length || sessionId.length > 255)) {
    throw new Error("Некорректный идентификатор сессии движка.");
  }
  if (input.sessionId !== null && sessionId !== input.sessionId) {
    throw new Error("Сессия движка не совпадает с чатом.");
  }
  if (!step || !actions.has(step.action) ||
      (step.action === "answer" ? typeof step.answer !== "string" : typeof step.tool !== "string") ||
      (step.action === "execute" && typeof step.arguments_json !== "string")) {
    throw new Error("Некорректный ответ движка.");
  }
  return {sessionId, step, usage};
}

/** Kills a child process when the step's signal fires; returns the detach function. */
export function killOnAbort(signal, kill) {
  if (!signal) return () => {};
  if (signal.aborted) { kill(); return () => {}; }
  signal.addEventListener("abort", kill, {once: true});
  return () => signal.removeEventListener("abort", kill);
}
