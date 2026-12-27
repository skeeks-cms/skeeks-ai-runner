import {Stop} from "./run.mjs";
import {sectionsOff} from "./brief-turn.mjs";
import {browserUnavailable} from "./tools.mjs";
import {afterSections, replaceConfirmed} from "./everywhere.mjs";
import {finalCheck} from "./site-check.mjs";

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
 * The end of the engine's work: what waits for a button is done. Returns {texts — for the answer, changed — the site is another one now, removed — {at: its text in texts, undo, claims} of the sentences
 * taken out}. The action stays in s.pending while it is done: a
 * restart in the middle takes it up again, what is off already is passed over. The service asks after all — the site has been handed over meanwhile —
 * then the rest waits for its button as always (acts.mjs drops s.confirmAll).
 */
export async function settleAsked(s) {
  const texts = [], rev = s.siteRev ?? 0;
  let removed = null;
  for (let n = 0; n < LIMIT && s.confirmAll && Object.hasOwn(PROGRAM, s.pending?.tool ?? "") && s.run.targets.site; n++) {
    const p = s.pending, claims = s.claims, {finish, undo} = await PROGRAM[p.tool](s, s.run.targets.site, p), next = finish.failed && p.tool === "site_sections_off" ? null : (await afterSections(s, s.run.targets.site, p, {text: ""})).pending;
    if (!s.confirmAll) { if (!finish.failed) texts.push(finish.text); break; }
    if (undo) removed = {at: texts.length, undo, claims};
    texts.push(finish.text);
    s.pending = finish.pending ?? next ?? null;
  }
  if (!s.pending) s.claimsButton = s.commonButton = null;
  return {texts, removed, changed: (s.siteRev ?? 0) !== rev};
}

const TIME = 150;
/** Will there be time and a browser to look at the site once more after the program's own changes. Without it no sentence is taken out by nobody's order. */
export const canLook = async s => !!s.options.browser?.check?.auto && s.run.deadlineAt - Date.now() > TIME * 1000 && !(await browserUnavailable(s.options.browser));
/** What worked under the hand of a visitor and does not any more: [words]. */
export function stopped(before = [], after = []) {
  const left = [...after], out = [];
  for (const one of before) {
    const at = left.findIndex(x => x.key === one.key), now = at < 0 ? null : left.splice(at, 1)[0];
    if (!now || (one.works && !now.works)) out.push(one.key.split("|").at(-1) || one.key.split("|").at(-2));
  }
  return [...new Set(out)];
}
/** Why the site is worse than it was; null — it is not. An error is known by its sign and its page, so that those of before are not counted. */
export function worse(before, after) {
  if (!after?.errors) return "проверить сайт после этого не удалось";
  const lost = stopped(before?.controls, after.controls), had = new Set(before?.errors ?? []), fresh = after.errors.filter(id => !had.has(id));
  return lost.length ? "без них перестаёт работать: " + lost.slice(0, 4).map(t => "«" + t + "»").join(", ") : fresh.length ? "без них на странице появляется ошибка" : null;
}
/**
 * The last look at the site after the program's own changes (proba-28: the sentences were taken out after the last look, and nobody saw that a section had stopped). `checked` — the look before them.
 * It costs no model: worse — the sentences go back where they were, and are named to the person in words. Returns the look the answer is told by.
 */
export async function lookedAgain(s, checked, settled) {
  if (!settled.changed || !s.building || !checked) return checked;
  const again = () => s.run.step(async () => finalCheck(s, {unavailable: await browserUnavailable(s.options.browser ?? {})}), 0);
  s.run.event("Проверяю сайт после последних правок", "tool");
  const {removed} = settled;
  let now = await again();
  // It waits for the person after all, or there is nothing to compare with.
  if (removed && checked.errors) {
    const why = worse(checked, now);
    if (why) {
      const back = await removed.undo().catch(error => { if (error instanceof Stop) throw error; return false; });
      s.run.log.info("claims.back", {run: s.run.id, why, back});
      s.claims = removed.claims;
      settled.texts[removed.at] = back ? "Фразы, которых вы не говорили, я убрал и вернул: " + why + ". Они названы ниже, решите сами." : "Фразы, которых вы не говорили, убраны, но " + why.replace("без них", "после этого") + ". Посмотрите страницу; вернуть можно кнопкой «Вернуть как было».";
      if (back) { s.run.event("Возвращаю фразы: " + why, "step"); now = await again(); if (!now?.errors) s.claims = removed.claims; }
    }
  }
  return now?.line ? now : checked;
}
