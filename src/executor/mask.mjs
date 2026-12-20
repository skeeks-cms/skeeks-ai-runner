/**
 * Output of programs on the executor (engines, the image generator) goes to the journal only through `masked`:
 * the known secrets of the launch (the MCP token, the gateway's launch token) and anything that looks like a token
 * or a key are replaced. A tail of the output is what is kept: enough to see why a program failed.
 */
export function masked(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of secrets) if (typeof secret === "string" && secret.length >= 8) out = out.split(secret).join("[скрыто]");
  return out
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+/g, "[скрыто]")
    .replace(/\b(Bearer|token|key|secret|password)([=:\s"']+)[^\s"']{12,}/gi, "$1$2[скрыто]")
    .replace(/\bsk-[\w-]{12,}/g, "[скрыто]");
}

/** The last `chars` characters of a text, starting at a line when possible. */
export function tailOf(text, chars = 1500) {
  const value = String(text ?? "");
  if (value.length <= chars) return value.trim();
  const cut = value.slice(-chars);
  const line = cut.indexOf("\n");
  return (line >= 0 && line < chars / 2 ? cut.slice(line + 1) : cut).trim();
}
