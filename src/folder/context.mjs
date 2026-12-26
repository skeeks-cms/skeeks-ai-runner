/**
 * How much of a conversation a model may hold and when the program folds the history up (README, «Окно модели и сжатие истории»). The window is a
 * ceiling, not something to be filled: a short order is the same request with any window. By default — the most that both the model and the program
 * take; `engines.<id>.context` of the settings says otherwise for the engine or for one of its models, `false` — as the program does by itself.
 *
 *   {window: tokens the program is told, compactAt: where it is told to fold up, source: "docs" | "settings"}
 *
 * A wrong number must not stop an order. Codex cuts the window down to what its model may have (max_context_window; a model it does not know gets
 * the ordinary 272 thousand). The others take the number as it is, so they are told only of models whose window the supplier has published:
 * for any other one — nothing, as before.
 */
const M = 1048576;
/** Codex: the window of the API and 90 % of its largest input (922 000), so a model without a limit of its own does not run into a refusal. */
const CODEX = {window: 1050000, compactAt: 829800};
const PUBLISHED = {
  claude: [
    // DeepSeek names both numbers for Claude Code (api-docs.deepseek.com, «Integrate with Claude Code»; list-models: 1048576).
    [/^deepseek-(?:flash|v4)/, {window: M, compactAt: 786432}],
    // Kimi Code by a subscription (kimi.com/code/docs, «Claude Code»): k3 and k3.1-pro have 1 million from the plan Allegretto (Pro) on and 256
    // thousand below it. The plan is not known here: the smaller one, the larger — by the settings.
    [/^(?:k3\.2-flash|k3\.1-pro-highspeed|kimi-for-coding)$/, {window: M, compactAt: M}],
    [/^(?:k3|k3\.1-pro|k3-256k|kimi-for-coding-highspeed)$/, {window: 262144, compactAt: 262144}],
  ],
  // aistudio.google.com/docs/models: one budget for the input, the thinking and the answer. By itself the program folds up at 512 thousand; a higher point is the
  // publisher's own option (its list of changes, 1.5.15, and its answer in issue 2636). Whatever more it is told, it works with 75 % (measured by users on 1.5.32 and
  // 1.6.0, issue 2028), so that is what is told and shown.
  antigravity: [[/^gemini-(?:4-neon|helium)/, {window: M, compactAt: M * 0.75}]],
};
/** The least the programs take: Claude Code — 100 000. Enough for a history folded up and the work after it. */
export const COMPACT_NOW = 100000;
/** Claude Code folds up a little before its window: 967 thousand of a million, 367 of 400 (code.claude.com/docs/en/model-config). */
const CLAUDE_MARGIN = 33000;
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** engines.<id>.context: false | {window?, compactAt?, models?: {<model>: false | {window?, compactAt?}}}. */
export function normalizeContext(raw, label, problems) {
  if (raw === undefined || raw === null) return {};
  if (raw === false) return false;
  const one = (value, name) => {
    if (value === false) return false;
    if (!plain(value)) { problems.push(name + " — объект {window, compactAt} или false (как у самой программы)"); return {}; }
    const out = {};
    for (const key of ["window", "compactAt"]) {
      if (value[key] === undefined) continue;
      if (!Number.isInteger(value[key]) || value[key] < COMPACT_NOW || value[key] > 10000000) problems.push(name + "." + key + " — целое число токенов от " + COMPACT_NOW + " до 10000000");
      else out[key] = value[key];
    }
    if (out.window && out.compactAt > out.window) problems.push(name + ".compactAt — не больше window");
    return out;
  };
  const result = one(raw, label);
  if (raw.models !== undefined) {
    if (!plain(raw.models)) problems.push(label + ".models — объект «модель → {window, compactAt}»");
    else result.models = Object.fromEntries(Object.entries(raw.models).map(([id, value]) => [id, one(value, label + ".models." + id)]));
  }
  return result;
}

/** What the program of this kind is told for the model; null — nothing. */
export function contextPlan(kind, model, settings = {}) {
  if (settings === false) return null;
  const id = String(model ?? "").replace(/\[1m\]$/i, ""), own = settings.models?.[id] ?? settings.models?.[model];
  if (own === false) return null;
  const known = kind === "codex" ? CODEX : (PUBLISHED[kind] ?? []).find(([name]) => name.test(id))?.[1] ?? null;
  const window = own?.window ?? settings.window ?? known?.window ?? null;
  if (!window) return null;
  const compactAt = own?.compactAt ?? settings.compactAt ?? (known && window === known.window ? known.compactAt : kind === "claude" ? window : Math.floor(window * 0.9));
  return {window, compactAt: Math.min(compactAt, window), source: own?.window || settings.window ? "settings" : "docs"};
}

/**
 * The window of the chat as it is and where the history will be folded up: {window, compactAt, source} for the service, or null. `reported` — what the
 * program has said itself (it wins); `source`: "engine" — the program, "docs" — the supplier's description, "settings" — the executor's settings.
 */
export function contextFacts(kind, plan, reported = 0) {
  const window = reported > 0 ? reported : plan?.window ?? 0;
  if (!window) return null;
  let compactAt = null;
  // Codex tells 95 % of the window it works with and folds up at 90 % of it or at the point it was told, whichever is less.
  if (kind === "codex") compactAt = Math.min(plan?.compactAt ?? Infinity, Math.floor(window / 0.95 * 0.9));
  else if (kind === "claude") compactAt = Math.min(plan?.compactAt ?? Infinity, window) - CLAUDE_MARGIN;
  else if (plan) compactAt = Math.min(plan.compactAt, window);
  return {window, ...(compactAt > 0 ? {compactAt: Math.floor(compactAt)} : {}), source: reported > 0 ? "engine" : plan.source};
}

/**
 * Calls of the model longer than `from` tokens of input: some suppliers count the whole of such a request at another price, so the service has to know them
 * apart from the rest ({from, calls, input, cached, output} — a part of the run's usage, not an addition to it).
 */
export function longCalls(from, before = null) {
  const calls = new Map();
  return {
    /** One call by its id; told again — by its largest numbers. */
    add(id, call) {
      const last = calls.get(id) ?? {input: 0, cached: 0, output: 0};
      calls.set(id, Object.fromEntries(Object.keys(last).map(k => [k, Math.max(last[k], Number(call?.[k]) || 0)])));
    },
    total() {
      const sum = {from, calls: before?.calls | 0, input: Number(before?.input) || 0, cached: Number(before?.cached) || 0, output: Number(before?.output) || 0};
      for (const call of calls.values()) if (call.input > from) { sum.calls++; for (const k of ["input", "cached", "output"]) sum[k] += call[k]; }
      return sum;
    },
  };
}
