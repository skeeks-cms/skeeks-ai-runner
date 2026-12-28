/**
 * Models that do not see pictures (README, «Модель без зрения»). The supplier takes a picture sent to such a model without an error and puts a
 * line «[Unsupported Image]» in its place, so the model may describe what it has never seen. Two things stand against it: the prompt says it
 * plainly, and a picture in a result of our tools is replaced with words. A file of the draft it opens itself goes past us: there only the words help.
 *
 * Told of models whose supplier has published it (DeepSeek: api-docs.deepseek.com, «Pricing» and «Anthropic API»); `engines.<id>.blind` of the
 * settings — a list of models — says it for others, `[]` — that all of them see.
 */
const PUBLISHED = {claude: [/^deepseek-v4-pro/]};

export function normalizeBlind(raw, label, problems) {
  if (raw === undefined || raw === null) return null;
  if (Array.isArray(raw) && raw.every(v => typeof v === "string" && v)) return raw;
  problems.push(label + " — список моделей, которые не видят картинок");
  return null;
}

export function isBlind(kind, model, listed = null) {
  const id = String(model ?? "").replace(/\[1m\]$/i, "");
  return listed ? listed.includes(id) : (PUBLISHED[kind] ?? []).some(name => name.test(id));
}

export const BLIND_NOTE = "Самого изображения ты не видишь: эта модель не понимает картинок. Не описывай его и не делай вид, что посмотрел; опирайся только на текст и измерения из этого ответа.";

export const BLIND_LINES = ["", "## Картинок ты не видишь",
  "- Эта модель не понимает изображений: вместо фото, скана или снимка экрана до тебя доходит только служебная отметка, даже если файл открылся без ошибки. Не описывай картинку и не догадывайся по имени файла, что на ней.",
  "- Просят разобрать картинку — честно скажи, что посмотреть её не можешь, и попроси описать словами или прислать текст. Скан документа можно попробовать прочитать программой распознавания (tesseract, языки rus и eng), если она есть; скажи, что текст распознан и его нужно сверить.",
  "- Создать картинку через image_generate можно, но проверить её глазами нельзя: скажи, что на неё нужно взглянуть.",
  "- Вид страницы проверяй измерениями browser_check и site_check и не хвали то, чего не видел."];

/** The tools of a launch for a model without sight: the same ones, a picture in an answer is replaced with words. */
export const withoutPictures = (tools, say = text => text) => tools.map(tool => ({...tool, call: async args => {
  const result = await tool.call(args);
  if (!result || typeof result !== "object" || !result.image) return result;
  const {image, ...rest} = result;
  return {...rest, text: [rest.text, say(BLIND_NOTE)].filter(Boolean).join("\n\n")};
}}));
