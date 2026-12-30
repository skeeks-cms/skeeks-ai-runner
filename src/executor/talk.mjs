import {randomBytes} from "node:crypto";
import http from "node:http";
import https from "node:https";
import {flat, heardAs, numbersIn} from "./brief.mjs";
import {secretFile} from "./config.mjs";
import {normalizeLook} from "./sample-look.mjs";
import {untold} from "./scene-rules.mjs";

/**
 * A light call to a model for a talk with a guest of the site (README, «Разговор с гостем»): words in, one JSON object out. No engine, no
 * folder, no tools, no launch environment, no CRM; the only thing the caller can get is text. The rules, the scheme and the limits are the
 * service's; here is the key, the queue and what the executor alone knows how to do: tell whether the person has really said it (brief.mjs).
 *
 *     "talk": {"provider": "deepseek", "url": "https://…/chat/completions", "model": "…", "params": {"thinking": {"type": "disabled"}}}
 *
 * The key is the one of sandbox.gateway.providers.<provider>; `url` must be of the same origin as its baseUrl, so the key never goes elsewhere.
 * Words of the guest are never in the journal nor in an error.
 */
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);

export function normalizeTalk(raw, providers, problems) {
  if (raw === undefined || raw === null || raw === false || raw?.enabled === false) return null;
  if (!plain(raw)) { problems.push("talk — объект {provider, url, model}"); return null; }
  const int = (name, fallback, min, max) => {
    const value = raw[name];
    if (value === undefined) return fallback;
    if (!Number.isInteger(value) || value < min || value > max) { problems.push("talk." + name + " — целое число от " + min + " до " + max); return fallback; }
    return value;
  };
  const provider = typeof raw.provider === "string" ? providers[raw.provider] : null;
  if (!provider) problems.push("talk.provider — имя поставщика из sandbox.gateway.providers");
  let url = null;
  try {
    url = new URL(raw.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw Error();
  } catch { url = null; problems.push("talk.url — полный адрес обращения к модели, например https://api.example.com/chat/completions"); }
  if (url && provider && url.origin !== new URL(provider.baseUrl).origin) problems.push("talk.url — на том же узле, что baseUrl поставщика «" + raw.provider + "»: ключ не уходит на другой адрес");
  if (typeof raw.model !== "string" || !raw.model) problems.push("talk.model — имя модели");
  if (raw.auth !== undefined && !["bearer", "x-api-key"].includes(raw.auth)) problems.push("talk.auth — bearer или x-api-key");
  const params = raw.params ?? {};
  if (!plain(params) || ["messages", "tools", "tool_choice", "functions", "stream", "model", "response_format", "max_tokens"].some(k => k in params)) problems.push("talk.params — дополнительные поля обращения; messages, tools, stream, model, response_format и max_tokens задаёт программа");
  const headers = {}, wrong = "talk.headers — список строк «имя: значение» без ключей; Authorization, Content-Type, Host и Cookie задаёт программа";
  if (raw.headers !== undefined && !Array.isArray(raw.headers)) problems.push(wrong);
  for (const line of Array.isArray(raw.headers) ? raw.headers : []) {
    const m = typeof line === "string" ? /^([A-Za-z0-9-]{1,60}):[ \t]*([\x20-\x7e]{1,300})$/.exec(line) : null, name = m?.[1].toLowerCase();
    // A key is a file of the provider, never a line of the settings: they are read by more people than the key.
    if (!m || name in headers || /auth|key|token|secret|cookie|password/.test(name) || /^(host|connection|transfer-encoding|content-.*|expect|te|upgrade)$/.test(name)) problems.push(wrong + ": «" + (m?.[1] ?? "строка " + (raw.headers.indexOf(line) + 1)) + "»");
    else headers[name] = m[2].trim();
  }
  return {shared: provider?.gateway === true, look: normalizeLook(raw.look, problems), headers, provider: raw.provider, keyFile: provider?.keyFile ?? "", url: url?.href ?? "", model: String(raw.model ?? ""), auth: raw.auth ?? "bearer", params: plain(params) ? params : {},
    // The service waits for two calls one after another: a second one is made only while there is time for it (cms-ai-service, SiteTalk::LATE).
    maxConcurrent: int("maxConcurrent", 2, 1, 16), maxWaiting: int("maxWaiting", 4, 0, 100), waitSeconds: int("waitSeconds", 5, 0, 15), timeoutSeconds: int("timeoutSeconds", 12, 1, 20), maxTokens: int("maxTokens", 1500, 100, 16000)};
}

// ---------- has the person said it ----------

const HOURS = ["втор", "трет", "четверт", "пят", "шест", "седьм", "восьм", "девят", "десят", "одиннадцат", "двенадцат"];
const BEFORE = "час|" + HOURS.join("|");
const hourOf = word => word.startsWith("час") ? 1 : HOURS.findIndex(h => word.startsWith(h)) + 2;
const MARK = /\[(?:телефон|почта|мессенджер)\s*\d+\]/gi;
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

/** The words of the person and, after them, the same said in figures: «полдевятого» — 8 30, «две с половиной тысячи» — 2500, «1,5к» — 1500. */
export function spoken(text) {
  const words = String(text ?? "").replace(MARK, " "), t = words.toLowerCase().replace(/ё/g, "е"), more = [];
  const number = v => { const n = Number(v.replace(",", ".")); if (Number.isFinite(n)) return n; const {all} = numbersIn(v); return all.size === 1 ? Number([...all][0]) : null; };
  const back = h => h === 1 ? 12 : h - 1;
  for (const m of t.matchAll(new RegExp("пол(?:овин[аеуы]\\s+|[\\s-]*)(" + BEFORE + ")(?:а|ого|его|ьего)(?![а-я])", "g"))) more.push(back(hourOf(m[1])) + " 30");
  for (const m of t.matchAll(new RegExp("(?<!без\\s)(четверт[ьи]|\\d+\\s*минут|пять\\s+минут|десять\\s+минут|двадцать\\s+минут)\\s+(" + BEFORE + ")(?:а|ого|его|ьего)(?![а-я])", "g"))) more.push(back(hourOf(m[2])) + " " + (m[1].startsWith("четверт") ? 15 : number(m[1].replace(/\s*минут/, ""))));
  for (const m of t.matchAll(/без\s+(четверти|пяти|десяти|двадцати|\d+)\s+([а-я]+|\d+)/g)) { const h = m[2].startsWith("час") ? 1 : number(m[2]), less = m[1] === "четверти" ? 15 : number(m[1]); if (h && less) more.push(back(h) + " " + (60 - less)); }
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?|[а-я]+)\s+с\s+половиной(\s+тыс[а-я]*|\s*к(?![а-я])|\s+миллион[а-я]*|\s*млн)?/g)) { const n = number(m[1]); if (n !== null) { const k = !m[2] ? 1 : /м/.test(m[2]) ? 1e6 : 1000; more.push(String((n + 0.5) * k)); if (k === 1) more.push(n + " 30"); } }
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(к|k|т\.\s?р|тр|млн|миллион[а-я]*|тыс[а-я.]*)(?![а-яa-z])/g)) more.push(String(Math.round(number(m[1]) * (/^м/.test(m[2]) ? 1e6 : 1000))));
  if (/полутора/.test(t)) more.push(/полутора\s+тыс/.test(t) ? "1500" : "1.5");
  if (/полтысяч/.test(t)) more.push("500");
  if (/полмиллион/.test(t)) more.push("500000");
  if (/в\s+полночь|до\s+полуночи/.test(t)) more.push("24 0 00");
  if (/полдень|полудня/.test(t)) more.push("12 00");
  return more.length ? words + "\n" + more.join("\n") : words;
}

/** 12.06.2027 — «12 июня 2027»: heardAs knows months by name. */
const dates = text => String(text).replace(/(?<![\d.])(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?(?![\d.])/g, (all, d, m, y) => Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? Number(d) + " " + MONTHS[m - 1] + (y ? " " + (y.length === 2 ? "20" + y : y) : "") : all);
const thousands = text => text.replace(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:тыс(?:яч[а-я]*)?\.?|к)(?![а-яa-z])/gi, (all, n) => String(Math.round(Number(n.replace(",", ".")) * 1000)));
const each = (value, act) => typeof value === "string" || typeof value === "number" ? act(String(value)) : Array.isArray(value) ? value.map(v => each(v, act)) : plain(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, each(v, act)])) : value;
const strings = value => typeof value === "string" ? [value] : typeof value === "number" ? [String(value)] : Array.isArray(value) ? value.flatMap(strings) : plain(value) ? Object.values(value).flatMap(strings) : [];

/** Figures of the value the person has not said, in any way of saying them; [] — all are his. */
export function strangeFigures(value, heard) {
  const {all, digits} = numbersIn(heard), said = flat(heard), out = [];
  const has = n => all.has(String(Number(n))), noon = h => has(h) || (h > 12 && has(h - 12)) || (h % 24 === 0 && /полноч|полуноч/.test(said)) || (h % 12 === 0 && has(12));
  for (let text of strings(value)) {
    text = text.replace(MARK, " ").replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1");
    const take = (pattern, good) => { text = text.replace(pattern, (whole, ...g) => { if (!good(...g)) out.push(whole.trim()); return " "; }); };
    take(/(?<![\d.,])(\d{1,2}):(\d{2})(?!\d)/g, (h, m) => noon(Number(h)) && (m === "00" || has(m)));
    take(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(тыс[а-я]*\.?|к|млн|миллион[а-я]*)(?![а-яa-z])/gi, (n, unit) => { const v = Number(n.replace(",", ".")); return has(v) || has(Math.round(v * (/^м/i.test(unit) ? 1e6 : 1000))); });
    take(/(\d+(?:[.,]\d+)?)/g, n => has(n.replace(",", ".")) || (n.length >= 5 && digits.includes(n.replace(/\D/g, ""))) || (/^20\d\d$/.test(n) && has(n.slice(2))));
    // Figures in words: small ones are ordinary speech («один из», «первый»), the rest is a price or a year.
    for (const n of numbersIn(text).all) if (Number(n) >= 13 && !has(n)) out.push(n);
  }
  return [...new Set(out)];
}

/**
 * Sentences of a reply with a figure nobody has named: [{said, figures}]. `allowed` — all it may rest on: his words, documents, what has been seen, the terms. A small number without
 * a measure is ordinary speech («три шага», «2–3 вопроса»); with one it is a promise.
 */
export function strangeSentences(reply, allowed) {
  const known = spoken(allowed), out = [];
  for (const said of String(reply ?? "").split(/(?<=[.!?…])\s+/)) {
    const figures = strangeFigures(said, known).filter(f => {
      const n = Number(f.replace(",", "."));
      return !(n < 13) || new RegExp("(?<![\\d.,])" + f.replace(/[.]/g, "\\.") + "\\s*(%|₽|руб|тыс|лет|год|месяц|недел|дн|день|час|минут|метр|м²|кг|шт)", "i").test(said);
    });
    if (figures.length) out.push({said, figures});
  }
  return out;
}

/** One field of the answer against the words: {value} — his, the unsaid year of a date is dropped; {strange} — not found in them. */
export function check(field, value, words) {
  const heard = spoken(words);
  value = each(value, v => dates(thousands(v)));
  if (field === "content.date" && typeof value === "string") {
    const {all} = numbersIn(heard);
    value = value.replace(/\s*(20\d\d)(\s*(?:года|г\.?))?(?![\d])/g, (whole, year) => all.has(year) || all.has(String(Number(year.slice(2)))) ? whole : "").trim();
    if (!value) return {strange: []};
  }
  // A mark stands for a contact the program itself has taken out of his words: which marks there are the service knows.
  if (field.startsWith("contact.") && typeof value === "string" && new RegExp(MARK.source, "i").test(value)) return {value};
  const strange = strangeFigures(value, heard);
  return strange.length || heardAs(field, field === "content.date" ? String(value).replace(/\d{1,2}:\d{2}/g, " ") : value, heard) === false ? {strange} : {value};
}

/** Hours and a date are told in words and written in figures: such a sentence is not lost when they are written down. */
const WHEN = /открыт|работаем|ежедневн|кажд[а-я]+ день|будн|выходн|утра|вечера|полудн|полдень|полноч|полуноч|числа/;
/** What the last words tell and neither the brief (`known`) nor this answer has. A hint for the service, not a refusal. */
export function forgotten(last, known, set) {
  const when = ["contact.hours", "content.date", "content.program"].some(f => set?.[f]);
  return untold([String(last ?? "").replace(MARK, " ")], String(known ?? "") + "\n" + JSON.stringify(set ?? {})).filter(t => !(when && WHEN.test(flat(t))));
}

// ---------- the call ----------

const refusal = (status, reason, error, more = {}) => Object.assign(Error(error), {status, reason, ...more});

export function createTalk({config, log}) {
  let busy = 0, failures = 0;
  const waiting = [];
  const free = () => { busy--; const next = waiting.shift(); if (next) { busy++; clearTimeout(next.timer); next.go(); } };
  const place = () => new Promise((resolve, reject) => {
    if (busy < config.maxConcurrent) { busy++; return resolve(); }
    if (waiting.length >= config.maxWaiting) return reject(refusal(429, "busy", "Все места разговоров заняты."));
    const item = {go: resolve};
    item.timer = setTimeout(() => { waiting.splice(waiting.indexOf(item), 1); reject(refusal(429, "busy", "Все места разговоров заняты.")); }, config.waitSeconds * 1000);
    waiting.push(item);
  });

  /** {status, text}; the reason of a failure is ours, never the provider's words: they may repeat the message. */
  const ask = (body, seconds = config.timeoutSeconds, pass) => new Promise((resolve, reject) => {
    if (config.shared && !pass) return reject(refusal(403, "pass", "Нет метки гостевого запроса."));
    const key = secretFile(config.keyFile, "talk", []);
    if (!key) return reject(refusal(503, "key", "Ключ поставщика недоступен."));
    const url = new URL(config.url), text = JSON.stringify(body);
    const request = (url.protocol === "https:" ? https : http).request(url, {method: "POST", headers: {...config.headers, ...(config.shared ? {"x-skeeks-ai-pass":pass, "x-skeeks-ai-request":randomBytes(16).toString("hex")} : {}), "content-type": "application/json", "content-length": Buffer.byteLength(text), ...(config.auth === "x-api-key" ? {"x-api-key": key} : {authorization: "Bearer " + key})}}, answer => {
      const parts = [];
      let size = 0;
      answer.on("data", part => { size += part.length; if (size > 1048576) request.destroy(Error("size")); else parts.push(part); });
      answer.on("end", () => { clearTimeout(timer); resolve({status: answer.statusCode, text: Buffer.concat(parts).toString("utf8")}); });
      answer.on("error", () => { clearTimeout(timer); reject(refusal(502, "engine", "Модель не ответила.")); });
    });
    const timer = setTimeout(() => { reject(refusal(504, "timeout", "Модель не ответила вовремя.")); request.destroy(); }, seconds * 1000);
    request.on("error", () => { clearTimeout(timer); reject(refusal(502, "engine", "Модель не ответила.")); });
    request.end(text);
  });

  function read(answer) {
    if (answer.status === 402) throw refusal(502, "balance", "На счёте поставщика нет денег.");
    if (answer.status === 401 || answer.status === 403) throw refusal(502, "key", "Поставщик не принял ключ.");
    if (answer.status === 429) throw refusal(502, "limit", "Поставщик ограничил обращения.");
    if (answer.status !== 200) throw refusal(502, "engine", "Модель ответила ошибкой " + answer.status + ".");
    let data = null;
    try { data = JSON.parse(answer.text); } catch {}
    const u = data?.usage ?? {}, whole = v => Number.isSafeInteger(v) && v >= 0 ? v : 0, cached = Math.min(whole(u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens), whole(u.prompt_tokens));
    // Nothing is told of the usage — the service leaves its estimate.
    const usage = whole(u.prompt_tokens) ? {input: whole(u.prompt_tokens) - cached, cached, output: whole(u.completion_tokens)} : null, bad = why => refusal(422, "answer", "Негодный ответ модели: " + why + ".", {usage});
    const choice = data?.choices?.[0], message = choice?.message;
    if (!message) throw bad("пусто");
    if ((message.tool_calls?.length ?? 0) || message.function_call) throw bad("вызов инструмента");
    if (choice.finish_reason !== undefined && choice.finish_reason !== "stop") throw bad("не закончен");
    let value;
    try { value = JSON.parse(message.content); } catch { throw bad("не JSON"); }
    if (!plain(value)) throw bad("не объект");
    return {answer: value, usage};
  }

  /**
   * {system, messages: [{role, text}], heard: [words of the person], known?: values of the brief as text, told?: what else a reply may rest on} → {answer, unheard: {field: figures}, untold: [sentences], strange: [{said, figures}] of the reply when `told` is given, usage, model, spoke}. A field that is
   * not of the person is taken out of answer.set. spoke — there is a number in his last words (the service asks again, not twice).
   */
  async function talk(request, pass) {
    const bad = () => refusal(400, "request", "Некорректный запрос разговора.");
    if (!plain(request) || request.version !== 1 || typeof request.system !== "string" || !request.system || !Array.isArray(request.messages) || !request.messages.length || request.messages.length > 300
      || request.messages.some(m => !plain(m) || !["user", "assistant"].includes(m.role) || typeof m.text !== "string") || !Array.isArray(request.heard) || request.heard.some(h => typeof h !== "string") || (request.known !== undefined && typeof request.known !== "string") || (request.told !== undefined && typeof request.told !== "string")) throw bad();
    const started = Date.now();
    let usage = null, state = "ok";
    try {
      await place();
      let got;
      try {
        got = read(await ask({...config.params, model: config.model, max_tokens: config.maxTokens, stream: false, response_format: {type: "json_object"},
          messages: [{role: "system", content: request.system}, ...request.messages.map(m => ({role: m.role, content: m.text}))]}, undefined, pass));
      } finally { free(); }
      usage = got.usage; failures = 0;
      const unheard = {}, words = request.heard.join("\n");
      if (plain(got.answer.set)) {
        for (const [field, value] of Object.entries(got.answer.set)) {
          if (value === null || value === "" || (Array.isArray(value) && !value.length)) { delete got.answer.set[field]; continue; }
          if (field === "content.facts" && Array.isArray(value)) {
            // Every fact is by itself: an invented one does not take the others with it.
            const rows = value.map(v => check(field, [v], words)), strange = rows.filter(r => !("value" in r));
            got.answer.set[field] = rows.flatMap(r => r.value ?? []);
            if (strange.length) unheard[field] = strange.flatMap(r => r.strange).slice(0, 5);
            if (!got.answer.set[field].length) delete got.answer.set[field];
            continue;
          }
          const result = check(field, value, words);
          if ("value" in result) got.answer.set[field] = result.value;
          else { delete got.answer.set[field]; unheard[field] = result.strange.slice(0, 5); }
        }
      }
      // An idea of the assistant may not rest on a figure the person has not named: a term, a price, a number of works.
      if (Array.isArray(got.answer.ideas)) {
        const strange = [];
        got.answer.ideas = got.answer.ideas.filter(idea => { const result = check("pages.ideas", idea, words); if (!("value" in result)) strange.push(...result.strange); return "value" in result; });
        if (strange.length) unheard["pages.ideas"] = strange.slice(0, 5);
      }
      const last = spoken(request.heard.at(-1) ?? "");
      // Not his former replies nor the remarks of the program about them: a figure once invented would be true for ever.
      const strange = request.told === undefined ? [] : strangeSentences(got.answer.reply, [words, request.known ?? "", request.told, ...request.messages.filter(m => m.role === "user" && !m.text.startsWith('{"program"')).map(m => m.text)].join("\n"));
      return {answer: got.answer, unheard, strange, untold: request.known === undefined ? [] : forgotten(request.heard.at(-1), request.known, plain(got.answer.set) ? got.answer.set : null), usage, model: config.model, spoke: numbersIn(last).all.size > 0 || /круглосут|полноч|полуноч|полдень|полудн/.test(flat(last))};
    } catch (error) {
      if (!error.reason) error = refusal(500, "failed", "Ошибка исполнителя.");
      state = error.reason; usage = error.usage ?? null;
      if (!["busy", "answer", "request"].includes(state)) failures++;
      throw error;
    } finally {
      log[state === "ok" ? "info" : "warn"]("talk.end", {state, ms: Date.now() - started, ...(usage ?? {})});
    }
  }

  /**
   * The page of a stranger in its own call (sample-look.mjs): facts and pictures in, an object or null out. A provider that takes no pictures is asked once more without them;
   * whatever fails, the program's own facts are enough to go on, so nothing is thrown.
   */
  async function describe({system, text, pictures = [], seconds, pass}) {
    let reason = null;
    for (const images of pictures.length ? [pictures, []] : [[]]) {
      try {
        await place();
        try {
          return read(await ask({...(config.look?.params ?? config.params), model: config.look?.model ?? config.model, max_tokens: config.maxTokens, stream: false, response_format: {type: "json_object"}, messages: [{role: "system", content: system},
            {role: "user", content: images.length ? [{type: "text", text}, ...images.map(url => ({type: "image_url", image_url: {url}}))] : text}]}, seconds, pass));
        } finally { free(); }
      } catch (error) {
        reason = error.reason ?? "failed";
        if (error.usage) return {answer: null, usage: error.usage, reason};
        if (reason !== "engine") break;
      }
    }
    return {answer: null, usage: null, reason};
  }

  return {talk, describe, state: () => ({model: config.model, busy, waiting: waiting.length, ok: failures === 0})};
}
