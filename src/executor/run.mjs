import {masked} from "./mask.mjs";

/**
 * One accepted run inside the executor: its lease, token, deadline and the guards around every call.
 *
 * - Every bridge call carries {run, lease}; a 403/404 answer or {done:true} means the service closed the
 *   run or gave it to another delivery (a new lease): the run stops at once and writes nothing more.
 * - Contact: any successful bridge call renews it; a heartbeat is sent when nothing else was sent for
 *   runs.heartbeatSeconds. Without contact for runs.contactTimeoutSeconds the run stops ("lost") and makes
 *   no further REST or bridge calls: the service will redeliver it or close it with a reason.
 * - Stop requests (cancel from the chat), the deadline and draining abort the current engine step.
 */
export class Stop extends Error {
  constructor(reason, message = "Поручение остановлено: " + reason) {
    super(message);
    this.reason = reason;
  }
}

const ACCEPTS_NOTES = {acceptsNotes: true};

/**
 * Why the CRM refused a REST call, in a short line for the employee and the engine: the message and the field errors of
 * the answer ({success: false, error}, a Yii error {message}, validation [{field, message}] or {errors: {field: [..]}}),
 * nothing else of the body. A body that is not JSON (an HTML error page) gives nothing; known secrets and anything that
 * looks like a token are masked.
 */
export function crmRefusal(body, secrets = []) {
  let data;
  try { data = JSON.parse(String(body ?? "")); } catch { return ""; }
  const text = value => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "";
  const fields = [];
  const addFields = errors => {
    if (Array.isArray(errors)) {
      for (const item of errors) {
        if (typeof item === "string") fields.push(text(item));
        else if (item && typeof item === "object") fields.push([text(item.field ?? item.attribute ?? item.name), text(item.message ?? item.error)].filter(Boolean).join(" — "));
      }
    } else if (errors && typeof errors === "object") {
      for (const [field, list] of Object.entries(errors)) {
        const messages = (Array.isArray(list) ? list : [list]).map(text).filter(Boolean);
        if (messages.length) fields.push(text(field) + " — " + messages.join("; "));
      }
    }
  };
  let message = "";
  if (Array.isArray(data)) addFields(data);
  else if (data && typeof data === "object") {
    const error = data.error;
    message = text(error) || text(error?.message) || text(data.message);
    addFields(error?.errors ?? error?.details ?? data.errors ?? data.details);
  }
  const list = fields.filter(field => field && field !== message).slice(0, 8);
  let reason = message && list.length ? message.replace(/[.\s]*$/, ".") + " Поля: " + list.join("; ") : message || list.join("; ");
  reason = masked(reason, secrets);
  return reason.length > 500 ? reason.slice(0, 499) + "…" : reason;
}

export class Run {
  constructor({delivery, token, config, log, service = config.service}) {
    this.id = delivery.run;
    this.chat = delivery.chat;
    this.lease = delivery.lease;
    this.project = delivery.project;
    this.timeLimitSeconds = delivery.timeLimitSeconds;
    this.token = token;
    this.config = config;
    this.log = log;
    // The service that delivered the run: every bridge call goes back to it, with its key only.
    this.service = service;
    this.bridgeKey = service.bridgeKey;
    this.target = {kind: delivery.target.kind, origin: new URL(delivery.target.url).origin};
    this.target.rest = this.target.origin + "/cms/rest-api";
    this.acceptedAt = Date.now();
    this.deadlineAt = this.acceptedAt + delivery.timeLimitSeconds * 1000;
    this.lastContact = Date.now();
    this.lastSent = 0;
    this.stopReason = null;
    this.stepAbort = null;
    this.notes = [];
    this.state = "accepted";
    this.events = Promise.resolve();
    this.timers = [];
  }

  /** Starts the heartbeat and the deadline; `onStop` is called once when a stop reason appears. */
  start() {
    const {heartbeatSeconds} = this.config.runs;
    this.timers.push(setInterval(() => this.tick(), Math.max(250, heartbeatSeconds * 250)));
    this.timers.push(setTimeout(() => this.stop("expired"), Math.max(0, this.deadlineAt - Date.now())));
  }

  dispose() {
    for (const timer of this.timers) { clearInterval(timer); clearTimeout(timer); }
    this.timers = [];
  }

  markStarted() { this.state = "running"; }

  stop(reason) {
    if (this.stopReason) return;
    this.stopReason = reason;
    this.log.info("run.stop", {run: this.id, chat: this.chat, reason});
    this.stepAbort?.abort(new Stop(reason));
  }

  /** Throws when the run must not continue (checked before every step and every REST call). */
  checkStop() {
    if (this.stopReason) throw new Stop(this.stopReason);
  }

  contactAge() { return Date.now() - this.lastContact; }

  /** No CRM change without a living link to the service. */
  ensureContact() {
    if (this.contactAge() > this.config.runs.contactTimeoutSeconds * 1000) this.stop("lost");
    if (this.stopReason === "lost" || this.stopReason === "fenced") throw new Stop(this.stopReason);
  }

  async tick() {
    if (this.state === "finished") return;
    if (this.contactAge() > this.config.runs.contactTimeoutSeconds * 1000) { this.stop("lost"); return; }
    if (Date.now() - this.lastSent < this.config.runs.heartbeatSeconds * 1000 || this.heartbeating) return;
    this.heartbeating = true;
    try {
      const answer = await this.bridge("agentHeartbeat", ACCEPTS_NOTES);
      this.absorb(answer);
    } catch {
      // A failed heartbeat only ages the contact; Stop is already recorded for a fenced run.
    } finally {
      this.heartbeating = false;
    }
  }

  absorb(answer) {
    if (!answer || typeof answer !== "object") return;
    if (answer.done) this.stop("fenced");
    if (answer.cancel) this.stop("cancel");
    if (Array.isArray(answer.notes) && answer.notes.length) this.notes.push(...answer.notes.map(String));
  }

  takeNotes() { return this.notes.splice(0); }

  /** A call to the bridge of the service (ai-chat-store) for this run. */
  async bridge(op, fields = {}) {
    if (this.stopReason === "lost" || this.stopReason === "fenced") throw new Stop(this.stopReason);
    this.lastSent = Date.now();
    let response;
    try {
      response = await fetch(this.service.url + "/ai-chat-store/index", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
        headers: {authorization: "Bearer " + this.token, "content-type": "application/json", "x-skeeks-ai-bridge": this.bridgeKey},
        body: JSON.stringify({op, id: this.chat, run: this.id, lease: this.lease, ...fields}),
      });
    } catch (error) {
      throw Object.assign(new Error("Сервис SkeekS AI недоступен."), {bridgeUnavailable: true, cause: error});
    }
    if (response.status === 403 || response.status === 404 || response.status === 401) {
      this.stop("fenced");
      throw new Stop("fenced");
    }
    if (!response.ok) throw Object.assign(new Error("Сервис SkeekS AI ответил " + response.status + "."), {bridgeUnavailable: true, status: response.status});
    const data = await response.json();
    this.lastContact = Date.now();
    if (data?.done && op !== "agentFinish" && op !== "agentRelease" && op !== "agentStart") this.stop("fenced");
    return data;
  }

  /** Progress event in order; it also brings the stop request and the employee's notes. */
  event(text, type = "step") {
    this.events = this.events.then(() => this.bridge("agentEvent", {text, type, ...ACCEPTS_NOTES}))
      .then(answer => this.absorb(answer)).catch(() => {});
  }

  /** A step boundary: earlier events are delivered, a stop or a drain takes effect here. */
  async boundary() {
    await this.events;
    if (this.draining) this.stop("drain");
    this.ensureContact();
    this.checkStop();
  }

  /**
   * One engine step under its own abort signal: stop, deadline, drain and the step timeout end it.
   * `timeoutSeconds` 0 — no step timeout (an engine working in its folder is one long step that watches
   * its own silence; the run's deadline still ends it).
   */
  async step(call, timeoutSeconds = this.config.runs.stepTimeoutSeconds) {
    this.checkStop();
    const controller = new AbortController();
    this.stepAbort = controller;
    const timer = timeoutSeconds > 0 ? setTimeout(() => controller.abort(new Stop("step-timeout")), timeoutSeconds * 1000) : null;
    try {
      return await call(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        const reason = controller.signal.reason;
        throw reason instanceof Stop ? reason : new Stop(this.stopReason || "cancel");
      }
      throw error;
    } finally {
      clearTimeout(timer);
      this.stepAbort = null;
    }
  }

  /** A REST call to the target with the employee's token of this run. */
  async api(path, args, headers = {}) {
    this.ensureContact();
    const url = this.target.rest + path;
    const response = await fetch(url, {headers: {...headers, authorization: "Bearer " + this.token, "content-type": "application/json"},
      ...(args === undefined ? {} : {method: "POST", body: JSON.stringify(args)}), redirect: "error", signal: AbortSignal.timeout(20000)});
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const reason = crmRefusal(body, [this.token, this.bridgeKey]);
      const error = new Error("CRM отклонила запрос (HTTP " + response.status + ")" + (reason ? ": " + reason : "."));
      error.status = response.status;
      error.reason = reason;
      if (response.status === 422 && path.startsWith("/tools/cms_tree_resolve")) error.treeMissing = body.includes("cms_tree not found");
      throw error;
    }
    const data = await response.json();
    if (!data.success) {
      const reason = crmRefusal(JSON.stringify(data), [this.token, this.bridgeKey]);
      throw Object.assign(new Error("Операция отклонена CRM" + (reason ? ": " + reason : ".")), {reason});
    }
    return data;
  }

  /**
   * The answer is handed over until the service takes it; the engine's work is never repeated for a lost answer.
   * The service's failure (no answer, 5xx) and its explicit refusal (`{accepted: false}` — it could not save the answer)
   * are retried after the pauses of runs.finishRetrySeconds; `{done: true}` and 401/403/404 end it. An answer never
   * taken — or a link lost while retrying — marks the run `answerRejected`: `GET /runs/{run}` says
   * `answer: "rejected"` and the service closes the run with that reason instead of delivering it again.
   */
  async finish(fields) {
    await this.events;
    const pauses = this.config.runs.finishRetrySeconds ?? [];
    for (let attempt = 0; ; attempt++) {
      let answer = null, failure = null;
      try {
        answer = await this.bridge("agentFinish", fields);
      } catch (error) {
        if (error instanceof Stop) {
          if (error.reason === "lost") this.answerRejected = true;
          throw error;
        }
        failure = error;
      }
      if (answer && answer.accepted !== false) {
        this.state = "finished";
        return answer;
      }
      const reason = failure ? (failure.status ? "HTTP " + failure.status : "нет связи") : "не сохранён сервисом";
      if (attempt >= pauses.length) {
        this.answerRejected = true;
        this.log.warn("run.finish.rejected", {run: this.id, chat: this.chat, attempts: attempt + 1, reason});
        throw new Stop("answer-rejected", "Сервис SkeekS AI не принял итог поручения: " + reason);
      }
      this.log.warn("run.finish.retry", {run: this.id, chat: this.chat, attempt: attempt + 1, reason, pauseSeconds: pauses[attempt]});
      await new Promise(resolve => setTimeout(resolve, pauses[attempt] * 1000));
    }
  }

  /** Graceful stop of the executor: the service redelivers the run, which continues from the checkpoint. */
  async release(checkpoint) {
    await this.events;
    const answer = await this.bridge("agentRelease", {checkpoint});
    this.state = "released";
    return answer;
  }
}
