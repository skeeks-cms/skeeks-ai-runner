/**
 * Limits of an engine's subscription (README, «Лимиты подключений»): how much of each period is spent, as the program itself
 * recorded it, and a refusal because of a spent limit told apart from an overloaded model, too many requests at once and a
 * broken connection. The programs' own words are only recognised here: people read the texts of `troubleText`, which name
 * neither the supplier nor the program.
 *
 * A window: {window: minutes, usedPercent: 0–100, resetsAt: unix seconds or null, at: unix seconds when it was received}.
 * What a program did not say is absent — nothing is guessed.
 */
const YEAR = 366 * 24 * 60;
/** Unix seconds; milliseconds, text and other rubbish are not a time. */
const unix = value => typeof value === "number" && Number.isFinite(value) && value > 1e9 && value < 1e11 ? Math.floor(value) : null;

/** One window checked, or null. Above 100 is a real overrun of a limit (the programs do report it) and is told as 100. */
export function limitWindow({window, usedPercent, resetsAt, at}) {
  if (!Number.isInteger(window) || window < 1 || window > YEAR) return null;
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent) || usedPercent < 0) return null;
  const received = unix(at);
  if (!received) return null;
  return {window, usedPercent: Math.min(100, Math.round(usedPercent * 10) / 10), resetsAt: unix(resetsAt), at: received};
}

/**
 * `rate_limits` of a Codex session journal (`token_count`, 0.145–0.180): primary and secondary, whose places say nothing —
 * the weekly window is the primary one when there is no five-hour one — so a window is told by its minutes.
 * `other` — not the subscription's own windows (limit_name, a limit_id of its own); `model` — a separate limit of one model:
 * Codex itself takes the names «codex» and «gpt-reserve» for the ordinary limit (0.169, protocol/src/error.rs).
 */
export function codexLimits(raw, at) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const windows = [raw.primary, raw.secondary].filter(w => w && typeof w === "object")
    .map(w => limitWindow({window: w.window_minutes, usedPercent: w.used_percent, resetsAt: w.resets_at, at})).filter(Boolean);
  const name = typeof raw.limit_name === "string" ? raw.limit_name.trim().toLowerCase() : "";
  return {windows, other: (!!name && name !== "codex") || (typeof raw.limit_id === "string" && raw.limit_id !== "codex"), model: !!name && !["codex", "gpt-reserve"].includes(name)};
}

/**
 * The answer of `account/rateLimits/read` of Codex's app-server (its documented protocol, the schema of 0.180): the same limits as in
 * the journal under other names. The bucket «codex» is the ordinary limit; {windows} or null — not an answer about it.
 */
export function codexRateLimits(result, at) {
  const own = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!own || typeof own !== "object") return null;
  const window = w => w && typeof w === "object" ? {window_minutes: w.windowDurationMins, used_percent: w.usedPercent, resets_at: w.resetsAt} : null;
  const found = codexLimits({limit_id: own.limitId, limit_name: own.limitName, primary: window(own.primary), secondary: window(own.secondary)}, at);
  return found && !found.other ? {windows: found.windows} : null;
}

/** Periods of `agy usage --json` by their names (minutes). */
const AGY_PERIODS = {"5h": 300, weekly: 10080};
/**
 * The answer of `agy usage --json` (Antigravity CLI 1.5.22 and newer; the publisher describes the command, not the fields): groups of models with a
 * share left and the time of renewal. Only the group of Gemini: the other models of the plan are not connected here. Null — not that answer.
 */
export function antigravityUsage(text, at) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (data?.status !== "SUCCESS" || data.command?.name !== "usage" || !Array.isArray(data.command.data?.groups)) return null;
  const buckets = data.command.data.groups.flatMap(group => Array.isArray(group?.buckets) ? group.buckets : []).filter(b => typeof b?.id === "string" && b.id.startsWith("gemini-"));
  return {windows: buckets.map(b => typeof b.remaining_fraction === "number" && b.remaining_fraction >= 0 && b.remaining_fraction <= 1
    ? limitWindow({window: AGY_PERIODS[b.window], usedPercent: (1 - b.remaining_fraction) * 100, resetsAt: typeof b.reset_time === "string" ? Math.floor(Date.parse(b.reset_time) / 1000) : null, at}) : null).filter(Boolean)};
}

/** When a spent limit is renewed: the latest of its full windows (all of them must be over), or null when it is not known. */
export function renewedAt(windows, now = Date.now() / 1000) {
  const full = (windows ?? []).filter(w => w.usedPercent >= 100);
  if (!full.length || full.some(w => !w.resetsAt)) return null;
  const at = Math.max(...full.map(w => w.resetsAt));
  return at > now ? at : null;
}

/** The latest known windows: one per connection and period. `engine` is null for the run's own connection. */
export function keepLimits(known, windows, engine = null) {
  for (const w of windows ?? []) {
    const key = (engine ?? "") + ":" + w.window, before = known.get(key);
    if (!before || w.at >= before.at) known.set(key, engine ? {...w, engine} : w);
  }
  return known;
}

const LIMIT = [
  // Codex («You’ve hit your usage limit…», «You hit your spend cap…»), Claude Code («You've hit your session limit»),
  // Kimi («You've reached your weekly (7-day) usage limit», «… monthly usage limit for this billing cycle»).
  /\b(?:hit|reached|exceeded) (?:your|the|its) (?:[\w'’()-]+ ){0,4}?(?:usage|session|weekly|daily|monthly|spend|spending|opus|sonnet|haiku|fable)\b[^."\n]{0,30}?\b(?:limit|cap)\b/i,
  /\bhit your limit\b/i, /\busage[ _]limit(?: has been| was)?[ _](?:reached|exceeded)/i,
  /\bextra usage (?:balance|limit)\b/i, /\bout of (?:usage )?credits\b/i,
  // OpenCode keeps the supplier's answer: FreeUsageLimitError, GoUsageLimitError, BudgetLimitError.
  /\b(?:free|go)?usagelimiterror|\bbudgetlimiterror/i,
];
/**
 * A spent limit of one model, the rest of the connection works: Codex «You’ve hit your usage limit for <model>. Switch to another
 * model now…», Claude Code «You've hit your Opus limit». Kimi's «usage limit for this billing cycle» is the whole connection.
 */
const ONE_MODEL = /\busage limit for [^\n"]{1,80}?\. Switch to another model\b|\b(?:hit|reached) your (?:weekly )?(?:opus|sonnet|haiku|fable) (?:weekly )?(?:usage )?limit\b/i;
export const limitScope = text => ONE_MODEL.test(String(text ?? "")) ? "model" : null;

const BALANCE = /credit balance|insufficient[ _](?:funds|balance|quota)|exceeded your current quota|quota exceeded|billing details|with your chatgpt plan, upgrade/i;
const BUSY = /overloaded|at capacity|capacity (?:is )?unavailable|high demand|high load|bad gateway|service unavailable|internal server error|(?:status|error|code)\W{0,4}5\d\d\b/i;
const RATE = /\b429\b|too many (?:concurrent )?requests|rate[ _-]?limit|concurrent request|temporarily limiting requests/i;
const NETWORK = /stream disconnected|request timed out|error sending request|connection error|stream idle timeout|fetch failed|network error|\bECONN(?:RESET|REFUSED|ABORTED)\b|\bETIMEDOUT\b/i;

/**
 * What stopped the model, by the program's words and the HTTP status it named: "limit" (the subscription's period is spent),
 * "balance", "busy" (the supplier is overloaded), "rate" (too many requests at once), "network", or null — something else.
 * The words come first: suppliers answer 429 to a spent limit, to an overload and to a burst alike.
 */
export function troubleOf(text, status = 0) {
  // Claude Code: «Server is temporarily limiting requests (not your usage limit)».
  const said = String(text ?? "").replace(/\(not your usage limit\)/gi, "");
  // The studio's gateway of models: a bound of the day of ours, not a limit of the supplier — the connection is not closed for others.
  if (/skeeks-ai gateway: day limit/i.test(said)) return "spend";
  if (LIMIT.some(pattern => pattern.test(said))) return "limit";
  if (status === 402 || BALANCE.test(said)) return "balance";
  if (status >= 500 || BUSY.test(said)) return "busy";
  if (status === 429 || RATE.test(said)) return "rate";
  if (NETWORK.test(said) && !/\bmcp\b/i.test(said)) return "network";
  return null;
}

/** «после 18:40», «после 25 декабря, 03:10» — Moscow time, rounded up to a minute; without a known time — «позже». */
export function retryWhen(resetsAt, now = Date.now()) {
  if (!resetsAt || resetsAt * 1000 <= now) return "позже";
  const at = new Date(Math.ceil(resetsAt / 60) * 60000), zone = {timeZone: "Europe/Moscow"};
  const day = date => new Intl.DateTimeFormat("ru-RU", {...zone, day: "numeric", month: "long"}).format(date);
  const time = new Intl.DateTimeFormat("ru-RU", {...zone, hour: "2-digit", minute: "2-digit"}).format(at);
  return "после " + (day(at) === day(new Date(now)) ? "" : day(at) + ", ") + time + " по московскому времени";
}

/** The text for a person: written for an employee, a client reads it in the words of audience.mjs. `scope` — limitScope. */
export function troubleText(kind, resetsAt = null, scope = null) {
  switch (kind) {
    case "limit": if (scope === "model") return "Лимит этой модели исчерпан. Попробуйте снова " + retryWhen(resetsAt) + " или выберите другую модель.";
      return "Лимит подключения этого движка исчерпан. Попробуйте снова " + retryWhen(resetsAt) + ". Если ответ нужен сейчас, выберите другой движок в новом чате.";
    case "balance": return "На подключении этого движка закончились средства или оно не оплачено. Сообщите администратору.";
    case "spend": return "Дневной предел расхода исчерпан. Новые поручения можно отправить завтра.";
    case "busy": return "Модель сейчас перегружена или недоступна. Повторите поручение через несколько минут.";
    case "rate": return "Модель получила слишком много запросов сразу. Повторите поручение " + (resetsAt ? retryWhen(resetsAt) : "через несколько минут") + ".";
    case "network": return "Связь с моделью прервалась. Повторите поручение.";
    default: return null;
  }
}

/**
 * The error event of an adapter for a recognised trouble, or null. `limit` is there only for a spent limit; its time may still
 * come from the program's journal (folder.mjs); `limit.scope: "model"` — only the run's model is over, no scope — the whole
 * connection. `detail` is the program's own text, for the executor's journal only.
 */
export function troubleEvent(kind, detail, resetsAt = null, scope = limitScope(detail)) {
  if (!kind) return null;
  return {type: "error", kind, message: troubleText(kind, resetsAt, scope), detail: String(detail ?? "").slice(0, 600), ...(kind === "limit" ? {limit: {resetsAt, ...(scope ? {scope} : {})}} : {})};
}
