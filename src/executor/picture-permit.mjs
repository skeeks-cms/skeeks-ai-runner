import {randomBytes} from "node:crypto";
import {ImageFailure} from "./images.mjs";

/**
 * A picture of a client's run is taken at the service before it is made (agentPicture): other runs of the same service draw at the same time, and what was left when this one
 * began (agentStart.pictures.left) holds no bound for them together. One that has not come out is given back. A service that does not ask for it (`ask`) — as before.
 */
export async function withPermit(s, make) {
  if (!s.picturesAsk) return make();
  const token = randomBytes(8).toString("hex"), {run} = s;
  let answer = null;
  try { answer = await run.bridge("agentPicture", {take: token}); }
  catch (error) { run.log.warn("image.permit", {run: run.id, error}); }
  if (answer?.granted !== true) {
    // The service may have written it down and its answer been lost.
    if (!answer) await run.bridge("agentPicture", {back: token}).catch(() => {});
    throw new ImageFailure(typeof answer?.why === "string" && answer.why ? answer.why.slice(0, 300) : "Создать картинку сейчас не получилось. Повторите чуть позже.", "limit");
  }
  try { return await make(); }
  catch (error) { await run.bridge("agentPicture", {back: token}).catch(error => run.log.warn("image.permit", {run: run.id, error})); throw error; }
}
