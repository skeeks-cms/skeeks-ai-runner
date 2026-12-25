/**
 * Pictures of a site beside what a visitor gets (README, «Картинки сайта»). No browser and no network: `seen` — page-probe.mjs, pictures, with the bytes of
 * every file; `made` — the pictures of this run: {url, focus}. `add(level, key, what, fix)`.
 */
export const PICTURE_LIMITS = {firstKb: 250, focus: 0.6, part: 0.4, whole: 0.7};
const nameOf = src => decodeURIComponent(String(src).split(/[?#]/)[0].split("/").pop() ?? "").slice(0, 60);
const POOR_ALT = /\.(png|jpe?g|webp|gif|avif|svg)$|^(image|img|photo|picture|hero|картинка|фото|изображение)[\s_-]*\d*$/i;

export function judgePictures(made, seen, texts, view, add) {
  if (!seen) return;
  const phone = view === "phone", where = phone ? "на телефоне" : "на компьютере", all = seen.images;
  const first = [...new Map(all.filter(i => i.first && i.bytes).map(i => [i.src, i])).values()], kb = Math.round(first.reduce((n, i) => n + i.bytes, 0) / 1024);
  if (kb > PICTURE_LIMITS.firstKb) add("error", "heavy", "картинки первого экрана весят " + kb + " КБ, а можно до " + PICTURE_LIMITS.firstKb + ": " + first.slice(0, 3).map(i => nameOf(i.src) + " — " + Math.round(i.bytes / 1024) + " КБ").join(", "), "оставь на первом экране одну картинку; свою отправь через site_publish, она уменьшится");
  const eager = all.filter(i => i.tag && i.far && !i.lazy);
  if (eager.length) add("error", "lazy", "картинки ниже первого экрана грузятся сразу: " + eager.slice(0, 4).map(i => nameOf(i.src)).join(", "), "поставь им loading=\"lazy\"");
  const dumb = all.filter(i => i.tag && !i.hidden && (i.alt === null || (i.alt === "" && i.large) || POOR_ALT.test(i.alt)));
  if (dumb.length) add("error", "alt", "у картинок нет понятной подписи alt: " + dumb.slice(0, 4).map(i => nameOf(i.src) + (i.alt ? " («" + i.alt.slice(0, 30) + "»)" : "")).join(", "), "напиши, что на картинке, словами");
  for (const i of all) {
    const focus = made.find(m => i.src === m.url || i.src.endsWith(m.url))?.focus;
    if (!focus || !i.crop) continue;
    for (const [axis, from] of [["x", 0], ["y", 2]]) {
      const [a, b] = focus.slice(from, from + 2), [c, d] = i.crop.slice(from, from + 2), size = b - a;
      // A picture that is detail from edge to edge has nothing to lose.
      if (size > PICTURE_LIMITS.whole || size <= 0) continue;
      // The window should be filled with the subject, and a fair part of the subject should be in it: a tall window never holds a wide thing whole.
      const seenPart = Math.max(0, Math.min(b, d) - Math.max(a, c)), kept = seenPart / size;
      if (seenPart / Math.min(size, Math.max(0.01, d - c)) >= PICTURE_LIMITS.focus && kept >= PICTURE_LIMITS.part) continue;
      const room = 1 - (d - c), at = room > 0.01 ? Math.max(0, Math.min(100, Math.round(((a + b) / 2 - (d - c) / 2) / room * 100))) : 50;
      add("error", "crop " + nameOf(i.src), where + " предмет картинки " + nameOf(i.src) + " обрезан: видно " + Math.round(kept * 100) + " %", (i.tag ? "object-position: " : "background-position: ") + (axis === "x" ? at + "% 50%" : "50% " + at + "%") + (phone ? " в @media для телефона или картинка целиком под текстом" : ""));
      break;
    }
  }
  // Half of the pixels are fine and a part is not: the letters lie on the motley side of a picture.
  const lost = texts.filter(t => t.zone === "page" && t.first && t.contrast && !t.clip && (t.role === "h1" || t.role === "act" || t.role === "p") && t.contrast.low < (t.size >= 24 || (t.size >= 18.6 && t.bold) ? 3 : 4.5) - 0.3);
  if (lost.length) {
    const names = {h1: "заголовок", act: "кнопка", p: "текст"}, one = lost.find(t => t.role === "h1") ?? lost.find(t => t.role === "act") ?? lost[0];
    add("error", "motley", where + " " + names[one.role] + " первого экрана лежит на пёстром месте: «" + one.text.slice(0, 50) + "», местами контраст " + one.contrast.low, "сдвинь текст на ровное поле картинки, подложи под него сплошной цвет или затемнение, на телефоне поставь картинку под текст");
  }
}
