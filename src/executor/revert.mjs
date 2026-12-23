import {createHash} from "node:crypto";
import {report} from "./acts.mjs";
import {restoreRecord} from "./restore.mjs";
import {Stop} from "./run.mjs";

/**
 * «Вернуть как было» (contract 4, `action: "revert"`; README, «Возврат прежнего»): a run without an engine, a folder or the CRM. The
 * service names the changes of one answer, the latest first, with the keys of their former states; nothing else is taken from
 * anybody. Records go one after another: the service is asked before each (agentBack) and told after it (agentBacked). A restart
 * begins with what is not told yet: the site itself shows what has been put back.
 */
export async function revertRun(run, workspaces) {
  const s = {run, blobs: workspaces?.blobs ?? null, unsaid: []};
  const job = await run.bridge("agentStart", {});
  if (job.done) return {done: true};
  run.markStarted();
  const stopped = () => run.finish({text: "", canceled: true});
  if (job.cancel) return stopped();
  const target = run.targets.site;
  if (!s.blobs) return run.finish({text: "Хранилище файлов на исполнителе не настроено, прежнее состояние взять неоткуда.", failed: true});
  const records = new Map();
  for (const item of Array.isArray(job.revert) ? job.revert : []) {
    const key = String(item.tool).replace(/_(create|update)$/, "") + ":" + item.object;
    records.set(key, [...(records.get(key) ?? []), item]);
  }
  try {
    for (const items of records.values()) {
      await run.boundary();
      const answer = await run.bridge("agentBack", {items: items.map(item => item.id)});
      if (answer.cancel) return stopped();
      if (answer.decision !== "do") return run.finish({text: String(answer.reason ?? "Сервис не разрешил возврат."), failed: true});
      let result;
      try {
        for (const item of items) item.former = await formerState(s, item);
        result = await restoreRecord(s, target, items);
      } catch (error) {
        if (error instanceof Stop) throw error;
        run.log.warn("revert.failed", {run: run.id, tool: items[0].tool, error});
        result = {items: items.map(item => ({id: item.id, state: "failed", reason: String(error.message).slice(0, 300)}))};
      }
      // Not told — not known: the run is given up and handed over again, the site is read anew.
      if (!await report(s, {items: result.items, ...(result.path ? {path: result.path} : {})}, "agentBacked")) { run.stop("lost"); throw new Stop("lost"); }
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    if (error.reason === "drain") return run.release(null);
    if (error.reason === "cancel") return stopped();
    if (error.reason === "expired") return run.finish({text: "", failed: true, expired: true});
    throw error;
  }
  return run.finish({text: ""});
}

/** The former state of a change from our store, checked by its own name — the sha256 of the bytes. */
async function formerState(s, item) {
  let content;
  try { content = await s.blobs.get(s.run.project.id, item.beforeKey); }
  catch (error) { if ([400, 404].includes(error?.status)) throw new Error("Прежнее состояние в хранилище не найдено."); throw error; }
  if (createHash("sha256").update(content).digest("hex") !== String(item.beforeKey).split("/").pop()) throw new Error("Прежнее состояние в хранилище повреждено.");
  const former = JSON.parse(content.toString("utf8"));
  if (former.version !== 1 || former.tool !== item.tool || (/_update$/.test(item.tool) && !former.record)) throw new Error("Прежнее состояние относится к другому изменению.");
  return former;
}
