/** The longest answer a message holds, in characters: the service keeps as many (RunBridge::ANSWER). */
export const ANSWER_MAX = 20000;
const CUT = "\n\nОтвет обрезан: он длиннее, чем помещается в одно сообщение. Попросите продолжение или весь текст файлом.";

/** The answer within `room` characters. A longer one ends at a line or a word, and says that it is not whole. */
export function fitAnswer(text, room = ANSWER_MAX) {
  const all = String(text ?? "");
  if (all.length <= room) return all;
  const head = all.slice(0, Math.max(0, room - CUT.length));
  const line = head.lastIndexOf("\n"), word = head.lastIndexOf(" ");
  const at = line > head.length * 0.8 ? line : word > head.length * 0.8 ? word : head.length;
  return head.slice(0, at).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + CUT;
}
