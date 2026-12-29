import {createHash, randomBytes} from "node:crypto";
import {imageInfo} from "./index.mjs";

/**
 * Pictures by another executor of the studio (README, «Рисование для другого сервера»): this machine has no subscription of its own, the one that has it draws. What
 * goes there is the words of the request and the samples it names, nothing of the project, the chat or the person; what comes back is one picture. Both sides forget
 * the rest at once (src/executor/draw.mjs).
 *
 * The key opens drawing there and nothing else. The number of a request is made here, so an answer lost on the way is asked for again and never drawn twice.
 * Counting, the bounds of a tariff and units stay with the CRM: a picture is counted by the run that has got it.
 *
 * settings: {url, key, pollMs, lostSeconds}
 */
const sleep = (ms, signal) => new Promise(resolve => {
  const timer = setTimeout(done, ms);
  function done() { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); }
  signal?.addEventListener("abort", done, {once: true});
});

export function executorImages({url, key, pollMs = 1500, lostSeconds = 60} = {}) {
  const base = url + "/draw";
  const ask = async (method, path = "", {body, signal, wait = 15000, raw = false} = {}) => {
    const response = await fetch(base + path, {method, redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(wait), ...(signal ? [signal] : [])]),
      headers: {"x-skeeks-ai-draw": key, ...(body ? {"content-type": "application/json"} : {})}, ...(body ? {body: JSON.stringify(body)} : {})});
    if (raw && response.ok) return {status: response.status, data: Buffer.from(await response.arrayBuffer())};
    return {status: response.status, data: await response.json().catch(() => ({}))};
  };
  return {
    id: "executor", title: "студийный сервер", remote: true,
    /** {ok, version?, problem?, account?}: the other executor knows the key and its generator is ready. */
    async check() {
      try {
        const {status, data} = await ask("GET");
        if (status === 403) return {ok: false, problem: "студийный сервер не принимает ключ рисования"};
        if (status !== 200) return {ok: false, problem: status === 404 ? "студийный сервер не рисует для других (раздел draw)" : "студийный сервер ответил " + status};
        return data.ready === true ? {ok: true, version: String(data.version ?? "").slice(0, 20), account: typeof data.account === "string" ? data.account : null} : {ok: false, problem: "генератор студийного сервера не готов"};
      } catch { return {ok: false, problem: "студийный сервер не отвечает"}; }
    },
    /**
     * One picture → {content, format, width, height, seconds, usage}. `fail(text, reason, more)` makes the refusal the caller throws. Whatever the end is, the request is
     * taken back there: nothing of it stays.
     */
    async draw({prompt, references, aspect, maxBytes, limitSeconds, signal, onLimits, fail}) {
      const id = randomBytes(16).toString("hex"), until = Date.now() + limitSeconds * 1000;
      const body = {version: 1, id, prompt, ...(aspect ? {aspect} : {}), references: references.map(ref => ref.content.toString("base64"))};
      let state = null, heard = Date.now(), seen = false;
      const lost = () => fail("Картинка не создана: связь со студийным сервером прервалась. Попробуйте ещё раз.", "network");
      try {
        while (!state || !["done", "failed"].includes(state.state)) {
          if (signal?.aborted) throw signal.reason;
          if (Date.now() > until) throw fail("Картинка не создана: студийный сервер не уложился в " + limitSeconds + " с.", "timeout");
          let answer = null;
          try { answer = state ? await ask("GET", "/" + id, {signal}) : await ask("POST", "", {body, signal, wait: 60000}); }
          catch {
            if (signal?.aborted) throw signal.reason;
            if (Date.now() - heard > lostSeconds * 1000) throw lost();
          }
          if (answer) {
            const {status, data} = answer;
            if (status >= 500 && status !== 503) { if (Date.now() - heard > lostSeconds * 1000) throw lost(); }
            else if (status === 200 || status === 202) { heard = Date.now(); seen = true; state = data; }
            else if (status === 429) throw fail("Создание картинок занято. Попробуйте позже.", "queue");
            else if (status === 403 || (status === 404 && !seen)) throw fail("Создание картинок недоступно.", "unavailable");
            else if (status === 413) throw fail("Картинка не создана: образцы слишком большие. Возьмите меньше образцов или уменьшите их.", "request");
            // Restarted meanwhile: it knows nothing of the request any more.
            else if (status === 404 || status === 503) throw lost();
            else throw fail("Картинка не создана: студийный сервер отклонил запрос.", "request");
          }
          if (!state || !["done", "failed"].includes(state.state)) await sleep(pollMs, signal);
        }
        if (Array.isArray(state.limits) && state.limits.length) onLimits?.(state.limits);
        const seconds = Number(state.seconds) || 0, usage = state.usage && typeof state.usage === "object" ? state.usage : null;
        if (state.state === "failed") throw fail(String(state.message || "Картинка не создана.").slice(0, 400), String(state.reason || "error").slice(0, 20), {seconds, usage});
        for (;;) {
          let file = null;
          try { file = await ask("GET", "/" + id + "/file", {signal, wait: 60000, raw: true}); } catch { if (signal?.aborted) throw signal.reason; }
          if (file?.status === 200) {
            // Never by the word of the other side: the bytes are those it has drawn, and they are a picture.
            const info = file.data.length <= maxBytes && createHash("sha256").update(file.data).digest("hex") === state.sha256 ? imageInfo(file.data) : null;
            if (!info) throw fail("Картинка не создана: файл пришёл повреждённым.", "no-file", {seconds, usage});
            return {content: file.data, ...info, seconds, usage};
          }
          if (file?.status === 404 || Date.now() - heard > lostSeconds * 1000) throw lost();
          await sleep(pollMs, signal);
        }
      } finally {
        await ask("DELETE", "/" + id, {wait: 5000}).catch(() => {});
      }
    },
  };
}
