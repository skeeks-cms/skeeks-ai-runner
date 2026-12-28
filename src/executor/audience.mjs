/**
 * Who gives the order (agentStart.audience): an employee of the studio in the CRM or a client on the client's site
 * (cms-ai-service, «Выбор модели»). The texts the executor writes for the engine are written once, for an employee; for a
 * client the same text is told with other words — one table here, never a second copy of a text. Data (files, pages, CRM
 * records, the order itself) is never passed through it: only the executor's own sentences.
 *
 * No field — an employee, as before the field existed. An unknown value — the client's words: they name no CRM and no
 * studio's employee, so a service the executor does not know yet gets the safer text (and the journal says so).
 */
export const AUDIENCES = ["employee", "client"];

/** Longest first: «сотрудником» before «сотрудник». Whole sentences that make no sense for a client come before the words. */
const CLIENT = [
  // A spent limit and other troubles of the model (src/folder/limits.mjs): a client knows no engines and no administrator.
  [/Лимит подключения этого движка исчерпан\./g, "Помощник временно недоступен: его лимит на это время исчерпан."],
  [/ Если ответ нужен сейчас, выберите другой движок в новом чате\./g, ""],
  [/Лимит этой модели исчерпан\./g, "Эта модель временно недоступна: её лимит исчерпан."],
  [/На подключении этого движка закончились средства или оно не оплачено\. Сообщите администратору\./g, "Помощник временно недоступен. Попробуйте позже."],
  [/Модель сейчас перегружена или недоступна\./g, "Помощник сейчас перегружен."],
  [/Модель получила слишком много запросов сразу\./g, "Помощник получил слишком много запросов сразу."],
  [/Связь с моделью прервалась\./g, "Связь с помощником прервалась."],
  [/названия связанных записей написали сотрудники и клиенты/g, "названия связанных записей написал пользователь"],
  [/название и описание написали сотрудники/g, "название и описание написал пользователь"],
  [/Операций CRM и сайта у этого поручения нет/g, "Операций сайта у этого поручения нет"],
  [/CRM в этом режиме закрыта, данных клиентов и задач здесь нет\. /g, ""],
  [/сведения о клиентах, сотрудниках и внутренние данные/g, "сведения о других людях и внутренние данные"],
  [/Сотрудником/g, "Пользователем"], [/сотрудником/g, "пользователем"],
  [/Сотруднику/g, "Пользователю"], [/сотруднику/g, "пользователю"],
  [/Сотруднике/g, "Пользователе"], [/сотруднике/g, "пользователе"],
  [/Сотрудника/g, "Пользователя"], [/сотрудника/g, "пользователя"],
  [/Сотрудники/g, "Пользователи"], [/сотрудники/g, "пользователи"],
  [/Сотрудников/g, "Пользователей"], [/сотрудников/g, "пользователей"],
  [/Сотрудник/g, "Пользователь"], [/сотрудник/g, "пользователь"],
];

/** Why a picture was not made, for a client: no name of the program or of a subscription; when a limit is over, the time stays. */
export function pictureText(reason, text, title) {
  if (["login", "unavailable"].includes(reason)) return "Создание картинок временно недоступно. Попробуйте позже.";
  return String(text ?? "").split(title).join("генератор")
    .replace(/лимит (?:подключения, через которое|модели, через которую) создаются картинки, исчерпан\./, "создание картинок сейчас на паузе.")
    .replace(/на подключении, через которое создаются картинки, закончились средства или оно не оплачено\./, "создание картинок временно недоступно.");
}

export function audienceOf(job, log, run) {
  const value = job?.audience;
  if (value === undefined || value === null) return "employee";
  if (AUDIENCES.includes(value)) return value;
  log?.warn?.("run.audience.unknown", {run, value: String(value).slice(0, 40)});
  return "client";
}

/** The executor's own text for the engine, in the words of the audience (identity for an employee). */
export function wording(audience) {
  if (audience !== "client") return text => text;
  return text => typeof text === "string" ? CLIENT.reduce((out, [pattern, value]) => out.replace(pattern, value), text) : text;
}

/**
 * Why the engine did not do the run (a recognised `kind`, src/folder/limits.mjs), for the person of the chat. A failed sign-in is
 * the studio's own matter: the employee reads what is wrong, a client only that the helper is away; the reason is in the journal.
 */
export function refusalText(audience, kind, text) {
  if (audience === "client" && kind === "login") return "Помощник временно недоступен. Попробуйте позже.";
  return wording(audience)(text);
}
