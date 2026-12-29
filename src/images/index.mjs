/**
 * Image providers of the executor's image_generate tool (src/executor/images.mjs). A provider knows one way to make
 * a picture: today the Codex program with its built-in image generation by the studio's ChatGPT subscription
 * (owner decision 20.12.2026: development and the studio's own trials only); later a provider API with a key
 * (OpenAI Images, Google) becomes another file here with the same shape. The queue, the launch environment, the
 * temporary folder, the check of the result and the accounting are not the provider's.
 *
 * A provider:
 *   id, title                  «codex», «Codex (подписка ChatGPT)»
 *   loginFiles, auth           sign-in files copied from auth.dir into the provider's home of one generation
 *   home                       its folder inside the generation's engine folder
 *   network                    {allow: [...]} hosts with full access for the launch
 *   version()                  the program's version line or null (check, /health/ready)
 *   launch({ctx, home, prompt, references, aspect, output})
 *                              → {command, args, env, stdin, files?: {[relative to home]: content}}
 *   reader()                   → {push(line) → events, end() → events}: {type: "message"|"usage"|"error", …}
 *   failure(text, {limitUntil, scope}) → {text, login?} for a known refusal (no sign-in, a spent limit) or null
 *   limits(home)               → {limits, limitUntil, limitScope} the generation recorded, or null (optional)
 *
 * A provider that runs no program here (`remote: true`, executor.mjs — another executor of the studio) has instead of them
 *   check()                    → a promise of {ok, version?, problem?, account?}
 *   draw({prompt, references, aspect, maxBytes, limitSeconds, signal, onLimits, fail}) → {content, format, width, height, seconds, usage}
 */
export const IMAGE_PROVIDERS = ["codex", "executor"];

export async function createImageProvider(kind, options = {}) {
  switch (kind) {
    case "codex": return (await import("./codex.mjs")).codexImages(options);
    case "executor": return (await import("./executor.mjs")).executorImages(options);
    default: throw new Error("Неизвестный поставщик картинок: " + kind);
  }
}

/** Proportions the tool offers, as words for the provider's prompt. */
export const ASPECTS = {
  "1:1": "square, 1:1",
  "16:9": "wide landscape, 16:9",
  "9:16": "tall portrait, 9:16",
  "4:3": "landscape, 4:3",
  "3:4": "portrait, 3:4",
  "3:2": "landscape, 3:2",
  "2:3": "portrait, 2:3",
};

/**
 * Format and size of a raster image by its first bytes (PNG, JPEG, WebP), or null: a file is taken as a picture only
 * when its header says so, whatever its name.
 */
export function imageInfo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  const valid = (format, width, height) => width > 0 && height > 0 && width <= 30000 && height <= 30000 ? {format, width, height} : null;
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a && buf.toString("latin1", 12, 16) === "IHDR") {
    return valid("png", buf.readUInt32BE(16), buf.readUInt32BE(20));
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const length = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return valid("jpeg", buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5));
      if (length < 2) return null;
      i += 2 + length;
    }
    return null;
  }
  if (buf.length >= 30 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    const chunk = buf.toString("latin1", 12, 16);
    if (chunk === "VP8 ") return valid("webp", buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff);
    if (chunk === "VP8L") { const bits = buf.readUInt32LE(21); return valid("webp", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1); }
    if (chunk === "VP8X") return valid("webp", buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1);
  }
  return null;
}

export const EXTENSIONS = {png: "png", jpeg: "jpg", webp: "webp"};
