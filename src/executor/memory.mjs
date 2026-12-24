/**
 * A proposal of the memory_propose tool (README, «Предложение в память проекта»): what the engine offers to add to, correct in or
 * remove from the project's rules and skills. Nothing is saved here: the proposal goes with the answer (agentFinish.memoryProposal)
 * and the person saves it with a button in the chat. Everything that would make a card impossible to save is refused at once, in
 * words the engine can act on.
 *
 * Every `old` is looked for in the text the run was given, not in the result of the changes before it; the fragments never overlap.
 */
export const MEMORY = {changes: 5, chars: 4000, total: 20000, note: 500, section: 12000};
const SECTIONS = {instructions: "projectRules", skills: "projectSkills"};
const FIELDS = {add: ["text"], replace: ["old", "text"], remove: ["old"]};
/** What a person would not see on the card (the same set as the service's, MemoryProposal::HIDDEN): it drops such a proposal without a word. */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/u;
const SKILLS = /^## [^\r\n]+\n[\s\S]*\S/;
const length = text => [...text].length;
/** As the service trims (PHP): a no-break space at the edge stays. */
const trim = text => text.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, "");
const unix = text => text.replace(/\r\n/g, "\n");

/**
 * The project's memory of this run, or null — then there is no tool: the service names it (agentStart.memory) only for a chat of a
 * real project and only when it can show the proposal to the person.
 */
export function memoryContext(job, project) {
  const given = job?.memory;
  if (!given || typeof given !== "object" || Array.isArray(given) || project?.kind !== "project") return null;
  const limit = Number(given.limit);
  return {limit: Number.isSafeInteger(limit) && limit > 0 ? limit : MEMORY.section,
    ...Object.fromEntries(Object.entries(SECTIONS).map(([section, field]) => [section, String(job.knowledge?.[field] ?? "")]))};
}

/** The checked proposal ({changes, note?}), null for an empty list, or a text — why the engine must correct it. */
export function memoryProposal(memory, input, hide = text => text) {
  const list = input?.changes;
  if (!Array.isArray(list)) return "changes — список изменений памяти.";
  if (!list.length) return null;
  if (list.length > MEMORY.changes) return "За один раз — не больше " + MEMORY.changes + " изменений. Оставь самое нужное.";
  const changes = [], places = {instructions: [], skills: []}, added = {instructions: [], skills: []};
  let total = 0;
  for (const [index, item] of list.entries()) {
    const at = list.length > 1 ? "Изменение " + (index + 1) + ": " : "";
    if (!item || typeof item !== "object" || Array.isArray(item)) return at + "нужен объект с полями section, action и текстами.";
    const {section, action} = item, fields = Object.hasOwn(FIELDS, action) ? FIELDS[action] : null;
    if (!Object.hasOwn(SECTIONS, section)) return at + "section — instructions (правила проекта) или skills (навыки).";
    if (!fields) return at + "action — add, replace или remove.";
    const change = {section, action};
    for (const name of ["old", "text"]) {
      const value = item[name];
      if (value !== undefined && value !== null && typeof value !== "string") return at + name + " — строка.";
      if (!fields.includes(name)) {
        if (value) return at + "для " + action + " поле " + name + " не нужно.";
        continue;
      }
      if (!value?.trim()) return at + "для " + action + " нужен непустой " + name + ".";
      if (length(value) > MEMORY.chars) return at + name + " длиннее " + MEMORY.chars + " знаков. Сократи его" + (name === "old" ? " до отрывка, который меняется." : ".");
      if (!value.isWellFormed()) return at + name + " содержит испорченные знаки.";
      total += length(value);
      change[name] = unix(value);
      if (HIDDEN.test(change[name])) return at + "в " + name + " есть управляющие или невидимые знаки. " + (name === "old" ? "Возьми отрывок без них." : "Убери их.");
    }
    const text = change.text;
    if (text !== undefined && hide(text) !== text) return at + "в text попал ключ доступа. Ключи и пароли в память не записывают.";
    const own = memory[section];
    if (action === "add") {
      change.text = trim(text);
      if (section === "skills" && !SKILLS.test(change.text)) return at + "новый навык начинается строкой «## Название», ниже — указания.";
      if (("\n" + unix(own) + "\n").includes("\n" + change.text + "\n")) return at + "такая запись в памяти уже есть.";
      added[section].push(change.text);
    } else {
      // The memory may have been written with Windows line breaks: the fragment is given back exactly as it stands there.
      const plain = unix(own), found = plain.indexOf(change.old);
      if (found < 0) return at + "отрывка old в этом разделе памяти нет. Возьми его дословно." + present(section, own);
      if (plain.indexOf(change.old, found + 1) >= 0) return at + "отрывок old встречается в разделе не один раз. Возьми отрывок длиннее, чтобы он был единственным.";
      if (change.old === change.text) return at + "old и text одинаковы, менять нечего.";
      const start = found;
      let end = found + change.old.length;
      // The service removes a whole line with its end (MemoryProposal::apply): that end belongs to this change too.
      if (action === "remove" && plain[end] === "\n" && (start === 0 || plain[start - 1] === "\n")) end++;
      if (places[section].some(place => start < place.end && end > place.start)) return at + "отрывок пересекается с другим изменением. Объедини их в одно.";
      // Given back exactly as it stands in the memory.
      change.old = own.slice(placeIn(own, found), placeIn(own, found + change.old.length));
      places[section].push({start, end, text: change.text ?? ""});
    }
    changes.push(change);
  }
  if (total > MEMORY.total) return "Все тексты предложения вместе длиннее " + MEMORY.total + " знаков. Оставь самое нужное.";
  // What the memory would be: a section the service cannot save must not become a card.
  for (const section of Object.keys(SECTIONS)) {
    if (!places[section].length && !added[section].length) continue;
    let text = unix(memory[section]);
    for (const place of places[section].sort((a, b) => b.start - a.start)) text = text.slice(0, place.start) + place.text + text.slice(place.end);
    text = [trim(text), ...added[section]].filter(Boolean).join(section === "skills" ? "\n\n" : "\n");
    if (length(text) > memory.limit) return "Раздел " + section + " станет длиннее " + memory.limit + " знаков. Сократи запись или предложи убрать лишнее.";
    if (section === "skills" && text && !SKILLS.test(text)) return "Раздел skills после изменений должен начинаться строкой «## Название», ниже — указания.";
  }
  const note = String(input.note ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return {changes, ...(note ? {note: hide([...note].slice(0, MEMORY.note).join(""))} : {})};
}

/** Where the place of the text with plain line breaks is in the text itself. */
function placeIn(own, place) {
  let at = 0;
  for (let i = 0; i < place; i++) at += own.startsWith("\r\n", at) ? 2 : 1;
  return at;
}

const present = (section, own) => own.trim() ? " Раздел " + section + " сейчас:\n" + own : " Раздел " + section + " сейчас пуст: для новой записи — add.";
