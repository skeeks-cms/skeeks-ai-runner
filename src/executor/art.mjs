/**
 * The art of a site: how its pictures are made, decided by the engine in the plan for this very thing (README, «Художественное решение»; the owner, 26.12.2026: the site whose engine had thought of
 * «гуашевая шелкография в духе туристической афиши» was better than the one with the ready manner alone, smooth and from nowhere). The program puts it into every request, so nobody forgets it; the
 * ready manner of the look is the spare one. The service keeps it with the brief: a picture ordered after the build is of the same hand.
 */
const text = (maxLength, description) => ({type: "string", maxLength, description});
export const ART = {technique: [12, "техника"], texture: [8, "фактура"], light: [8, "свет"], palette: [8, "палитра"], like: [8, "на что похоже"], avoid: [8, "чего избегать"], why: [12, "почему это подходит"]};
export const artSchema = {type: "object", additionalProperties: false, required: ["drawn", ...Object.keys(ART)], description: "Как нарисованы все картинки сайта: одна рука на весь сайт, найденная для этого дела. Программа добавит это к каждой картинке", properties: {
  drawn: {type: "boolean", description: "true — рисунок, false — съёмка (только если готовая манера съёмочная)"},
  technique: text(200, "чем и как сделано, точно: не «иллюстрация», а материал и приём («линогравюра в два оттиска», «сухая кисть по тонированной бумаге»)"), texture: text(160, "что видно вблизи: зерно, край краски, волокно бумаги"),
  light: text(160, "какой свет, откуда, какое время"), palette: text(200, "четыре-пять цветов словами или кодами, в ладу с цветом сайта"), like: text(160, "традиция или жанр, не имя художника и не бренд («путевые афиши тридцатых», «определитель растений»)"),
  avoid: text(200, "чего здесь быть не должно («гладкие заливки, мультяшные контуры, стоковая графика»)"), why: text(300, "почему это подходит именно этому делу и словам человека о настроении")}};

const NOTHING = "No text, letters, numbers, logos or watermarks. No recognisable real building or brand.";
const TAIL = {photo: "Nobody in the picture, not even far away: no people, no faces, no hands. " + NOTHING, drawn: "People only if the subject names them, and only as small anonymous figures far away or from behind, without faces; otherwise nobody. No portraits, no hands close up. " + NOTHING};
/** Said by the person himself: his word stands, the art only makes it exact. */
const named = b => b?.fields?.["look.manner"]?.from === "said";

export const wantsArt = b => !!b?.look?.manner;
/** [what is wrong with it] */
export function artTroubles(art, b) {
  if (!wantsArt(b)) return [];
  if (!art || typeof art !== "object") return ["art — как нарисованы картинки сайта: техника, фактура, свет, палитра, на что похоже, чего избегать и почему это подходит делу"];
  const empty = Object.entries(ART).filter(([key, [least]]) => typeof art[key] !== "string" || art[key].trim().length < least).map(([key, [, title]]) => key + " (" + title + ")");
  return [...(empty.length ? ["art: скажи точнее — " + empty.join(", ")] : []), ...(art.drawn === false && b.look.manner.photo !== true ? ["art: съёмка этому сайту не подходит, её примут за настоящие фото — drawn: true"] : [])];
}
/** Of the ones shown to him (style.mjs) — with the name and the colours of the site. */
export const cleanArt = art => art ? {drawn: art.drawn !== false, ...Object.fromEntries(Object.entries(ART).map(([key]) => [key, String(art[key]).replace(/\s+/g, " ").trim()]))} : null;

/** The brief with the manner its pictures are made in: of the art of the plan, of the art kept by the service, or the ready one. */
export function withArt(b, plan) {
  const art = plan?.art ?? b?.art, base = b?.look?.manner;
  if (!base || !art) return b;
  const photo = named(b) ? base.photo === true : art.drawn === false && base.photo === true, line = (title, value) => value ? title + ": " + value.replace(/[.\s]+$/, "") + "." : null;
  const own = [named(b) ? null : line("Technique", art.technique), line("Texture", art.texture), line("Light", art.light), line("Palette of the series", art.palette), named(b) ? null : line("In the tradition of", art.like), line("Avoid", art.avoid)].filter(Boolean).join(" ");
  return {...b, look: {...b.look, ...(art.colors ? {palette: {...b.look.palette, say: "background " + art.colors.background + ", text " + art.colors.text + ", accent " + art.colors.accent}} : {}), manner: {...base, photo, figures: !photo, say: named(b) ? base.say : art.technique, prompt: (named(b) ? base.prompt + " " : "") + own + " One hand and one technique in every picture of the series. " + (photo ? TAIL.photo : TAIL.drawn)}}};
}
/** For whoever looks at the site: what the pictures were meant to be. */
export const artWords = art => art ? [art.technique, art.texture, art.light].map(t => t.replace(/[.\s]+$/, "")).join("; ") + ". Избегали: " + art.avoid.replace(/[.\s]+$/, "") + "." : "";
