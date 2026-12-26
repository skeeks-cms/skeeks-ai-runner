import {sectionsOff} from "./brief-turn.mjs";
import {afterSections, replaceConfirmed} from "./everywhere.mjs";

/**
 * A site being made (agentStart.confirmAll; README, «Сайт в разработке»): the employee is asked nothing. What the program would put under the
 * answer as a button it does at once, by the very functions the button calls, one after another: old sections → phrases nobody has said → whatever
 * the next one leaves. Every change is still decided by the service (agentAct) and has its own way back.
 *
 * An action of PROGRAM is {tool, args, …} in s.pending, the next one — `pending` of its finish. A new button of the program is a new line here.
 */
const PROGRAM = {
  site_sections_off: sectionsOff,
  site_replace: async (s, target, p) => {
    const done = await replaceConfirmed(s, target, p), gone = Array.isArray(p.args?.remove) ? p.args.remove : [], parts = (Array.isArray(p.args?.parts) ? p.args.parts : []).map(x => x?.id);
    // What could not be taken out is named by the finish itself.
    if (gone.length) s.claims = (s.claims ?? []).filter(c => !gone.includes(c.text));
    if (parts.length) s.common = (s.common ?? []).filter(c => !parts.includes(c.id));
    return done;
  },
};
/** The words about the next button belong to the button. */
export const withoutButton = text => String(text ?? "").replace(/ [^.]*можно убрать кнопкой ниже[^.]*\./g, "");
const LIMIT = 10;

/**
 * The end of the engine's work: what waits for a button is done. Returns the texts for the answer. The action stays in s.pending while it is done: a
 * restart in the middle takes it up again, what is off already is passed over. The service asks after all — the site has been handed over meanwhile —
 * then the rest waits for its button as always (acts.mjs drops s.confirmAll).
 */
export async function settleAsked(s) {
  const texts = [];
  for (let n = 0; n < LIMIT && s.confirmAll && Object.hasOwn(PROGRAM, s.pending?.tool ?? "") && s.run.targets.site; n++) {
    const p = s.pending, {finish} = await PROGRAM[p.tool](s, s.run.targets.site, p), next = finish.failed && p.tool === "site_sections_off" ? null : (await afterSections(s, s.run.targets.site, p, {text: ""})).pending;
    if (!s.confirmAll) { if (!finish.failed) texts.push(finish.text); break; }
    texts.push(finish.text);
    s.pending = finish.pending ?? next ?? null;
  }
  if (!s.pending) s.claimsButton = s.commonButton = null;
  return texts.filter(Boolean);
}
