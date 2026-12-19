/**
 * Test engine for checks without a model (engines.test.enabled in the executor configuration; never on a
 * production installation). It is stateless and follows directives written in the employee's message:
 *
 *   #steps=N     N intermediate steps before the answer (default 0)
 *   #sleep=S     every step takes S seconds (default 0; fractions allowed)
 *   #hang        the first step never returns: only the step timeout, a stop or the deadline end it
 *   #fail        the provider refuses (engineFailure): the run ends with this message, no retry
 *   #error       an ordinary error of the step
 *   #read=TOOL   execute the read operation TOOL with {} once, then continue
 *   #readall=TOOL every intermediate step executes the read operation TOOL (instead of an idle step)
 *   #write=TOOL  propose the write operation TOOL with {} (the executor asks for confirmation)
 *
 * The answer lists the number of steps seen, so a resumed run shows whether earlier steps were kept.
 */
export function createTestEngine() {
  return {
    id: "test",
    stateless: true,
    capabilities: {tools: "steps", images: false, sessions: false, effort: false, usage: true, cost: true},
    async runStep({turn, signal}) {
      const text = String(turn?.message ?? "");
      const number = (name, fallback) => {
        const match = new RegExp("#" + name + "=([0-9]+(?:\\.[0-9]+)?)").exec(text);
        return match ? Number(match[1]) : fallback;
      };
      const steps = Array.isArray(turn?.stepsOfThisRequest) ? turn.stepsOfThisRequest : [];
      const done = steps.length + (Number(turn?.omittedEarlierSteps) || 0);
      const usage = {input: JSON.stringify(turn ?? {}).length, cached: 0, output: 10, model: "test", costUsd: 0};
      if (/#hang\b/.test(text) && done === 0) await sleep(24 * 3600, signal);
      await sleep(number("sleep", 0), signal);
      if (/#fail\b/.test(text)) throw Object.assign(new Error("Тестовый движок: поставщик отказал."), {engineFailure: true});
      if (/#error\b/.test(text)) throw new Error("Тестовый движок: ошибка шага.");
      const write = /#write=([a-z0-9_]+)/.exec(text)?.[1];
      if (write && !steps.some(s => s?.tool === write) && !turn?.outcome) {
        return {sessionId: null, usage, step: {action: "execute", tool: write, arguments_json: "{}", answer: ""}};
      }
      const read = /#read=([a-z0-9_]+)/.exec(text)?.[1];
      if (read && !steps.some(s => s?.tool === read)) {
        return {sessionId: null, usage, step: {action: "execute", tool: read, arguments_json: "{}", answer: ""}};
      }
      const readAll = /#readall=([a-z0-9_]+)/.exec(text)?.[1];
      if (readAll && done < number("steps", 0)) {
        return {sessionId: null, usage, step: {action: "execute", tool: readAll, arguments_json: "{}", answer: ""}};
      }
      if (done < number("steps", 0)) return {sessionId: null, usage, step: {action: "background", tool: "", arguments_json: "{}", answer: ""}};
      return {sessionId: null, usage, step: {action: "answer", tool: "", arguments_json: "{}",
        answer: "Тестовый ответ: шагов " + done + (turn?.outcome ? ", действие выполнено" : "") + "."}};
    },
  };
}

function sleep(seconds, signal) {
  if (!(seconds > 0)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Шаг остановлен."));
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, seconds * 1000);
    const stop = () => { clearTimeout(timer); reject(signal.reason ?? new Error("Шаг остановлен.")); };
    signal?.addEventListener("abort", stop, {once: true});
  });
}
