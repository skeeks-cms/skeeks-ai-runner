import {mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

/**
 * The ordinary tools engines are expected to have in the closed environment (README, «Средства движков»): Python with
 * numpy and Pillow, its venv with pip for packages of the draft, ImageMagick. They are system packages of the machine
 * (ops/install.sh) and are visible read-only through /usr; this probe launches the environment itself, so what it
 * reports is what an engine sees, not what the machine has.
 */
export const ENGINE_TOOLS = [
  {name: "python3", label: "Python 3", package: "python3"},
  {name: "numpy", label: "numpy", package: "python3-numpy"},
  {name: "PIL", label: "Pillow", package: "python3-pil"},
  {name: "venv", label: "venv и pip (пакеты Python в .venv черновика)", package: "python3-venv"},
  {name: "magick", label: "ImageMagick", package: "imagemagick"},
  // Documents (owner's decision 24.12.2026): Word, Excel, PDF — read, made from HTML, joined — and scans with Russian.
  {name: "docx", label: "python-docx", package: "python3-docx"},
  {name: "openpyxl", label: "openpyxl", package: "python3-openpyxl"},
  {name: "pypdf", label: "pypdf", package: "python3-pypdf"},
  {name: "weasyprint", label: "WeasyPrint", package: "weasyprint"},
  {name: "pdftotext", label: "pdftotext и pdftoppm", package: "poppler-utils"},
  {name: "tesseract", label: "Tesseract с русским", package: "tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng"},
  // Only on a machine with room for it (ops/node.sh): its absence is not a fault.
  {name: "soffice", label: "LibreOffice", package: "libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui", optional: true},
];

const SCRIPT = [
  'if command -v python3 >/dev/null 2>&1; then echo "python3 $(python3 -c "import sys; print(sys.version.split()[0])")";',
  '  python3 -c "import importlib.util as u; [print(m, 1 if u.find_spec(m) else 0) for m in (\'numpy\', \'PIL\', \'docx\', \'openpyxl\', \'pypdf\', \'weasyprint\')]";',
  // Debian strips ensurepip from the standard library: without python3-venv `python3 -m venv` cannot put pip into .venv.
  '  python3 -c "import ensurepip" >/dev/null 2>&1 && echo "venv 1" || echo "venv 0";',
  "else echo 'python3 0'; fi",
  "command -v magick >/dev/null 2>&1 || command -v convert >/dev/null 2>&1 && echo 'magick 1' || echo 'magick 0'",
  "command -v pdftotext >/dev/null 2>&1 && command -v pdftoppm >/dev/null 2>&1 && echo 'pdftotext 1' || echo 'pdftotext 0'",
  // Without the Russian data tesseract reads Russian scans as garbage: it counts only with «rus».
  "command -v tesseract >/dev/null 2>&1 && tesseract --list-langs 2>/dev/null | grep -qx rus && echo 'tesseract 1' || echo 'tesseract 0'",
  "command -v soffice >/dev/null 2>&1 && echo 'soffice 1' || echo 'soffice 0'",
].join("\n");

/** {ok, found: {name: version|true|false}, missing: [{label, package}], text} — or {skipped} without isolation. */
export async function probeTools(sandbox) {
  if (!sandbox.isolated) return {skipped: true, text: "не проверяются: среда запуска выключена (команды видят программы машины как есть)"};
  // The environment's own runtime folder, like its trial launch (a /tmp of another user may not be reachable).
  mkdirSync(sandbox.runtimeRoot ?? tmpdir(), {recursive: true, mode: 0o700});
  const dir = mkdtempSync(join(sandbox.runtimeRoot ?? tmpdir(), "tools-"));
  try {
    let stdout = "";
    const launch = await sandbox.run({command: "/bin/sh", args: ["-c", SCRIPT], draftDir: dir, projectId: 1, runId: "tools", limits: {timeoutSeconds: 30}, network: false, gateway: false});
    launch.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    launch.stderr.resume();
    launch.stdin.end();
    const done = await launch.done;
    if (done.reason !== "exit") return {ok: false, found: {}, missing: [], text: "проверка не прошла: " + (done.error ?? done.reason)};
    const found = {};
    for (const line of stdout.split("\n")) {
      const [name, value] = line.trim().split(/\s+/);
      if (name) found[name] = value === "0" ? false : value === "1" ? true : value;
    }
    // The CRM takes a false of /health/ready for a trouble of the server: an optional program that is not there is not named at all.
    for (const tool of ENGINE_TOOLS) if (tool.optional && !found[tool.name]) delete found[tool.name];
    const missing = ENGINE_TOOLS.filter(tool => !found[tool.name] && !tool.optional);
    const text = ENGINE_TOOLS.filter(tool => found[tool.name] || !tool.optional).map(tool => tool.label + (found[tool.name] ? (typeof found[tool.name] === "string" ? " " + found[tool.name] : "") : " — нет")).join(", ") +
      (missing.length ? "; поставить на машине: " + missing.map(tool => tool.package).join(" ") + " (ops/install.sh)" : "");
    return {ok: !missing.length, found, missing, text};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

/**
 * The line of the engine's rules about documents (folder.mjs, «Программы и пакеты»): only the tools the environment has,
 * null when it has none — then the rules are the ones there were before. Short: it is read in every order.
 */
export function documentsLine(found) {
  if (!found) return null;
  const pdf = [found.weasyprint ? "создавай из HTML через weasyprint (шрифт Noto Sans)" : null, found.pdftotext ? "читай pdftotext и pdftoppm" : null, found.pypdf ? "склеивай pypdf" : null].filter(Boolean);
  const kinds = [found.docx ? "Word — python-docx" : null, found.openpyxl ? "Excel — openpyxl" : null, pdf.length ? "PDF — " + pdf.join(", ") : null].filter(Boolean);
  if (!kinds.length && !found.tesseract && !found.soffice) return null;
  return "- Для документов всё уже установлено, ничего не ставь: " + [kinds.join(", "), found.tesseract ? "сканы — tesseract -l rus+eng" : null,
    found.soffice ? "Word, Excel и PowerPoint в PDF, старые .doc, .xls, .ppt — soffice --headless --convert-to" : null].filter(Boolean).join("; ") + "." +
    (found.pdftotext ? " Готовый документ посмотри глазами: переведи страницы в картинки в /tmp и проверь вид." : "");
}
