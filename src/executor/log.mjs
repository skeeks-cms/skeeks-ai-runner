/**
 * Journal of the executor: one JSON object per line on stdout (journald / a stand log file).
 * Records carry the level, the event name, run and chat numbers and technical fields only:
 * never message texts, answers, tokens, keys or REST results.
 */
const LEVELS = {debug: 10, info: 20, warn: 30, error: 40};

export function createLog(level = "info", write = line => process.stdout.write(line + "\n")) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const emit = (lvl, event, fields = {}) => {
    if (LEVELS[lvl] < threshold) return;
    const record = {time: new Date().toISOString(), level: lvl, event};
    for (const [key, value] of Object.entries(fields)) {
      // time, level and event belong to the line: a field of the same name never replaces them.
      if (value === undefined || key in record) continue;
      record[key] = value instanceof Error ? value.message.slice(0, 300) : value;
    }
    try { write(JSON.stringify(record)); } catch {}
  };
  return {
    debug: (event, fields) => emit("debug", event, fields),
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}
