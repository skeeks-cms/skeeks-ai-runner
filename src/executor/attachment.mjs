import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";

/** Converts one chat attachment ({name, base64}) into model input with attachment.py (Pillow, PyMuPDF). */
export function extractFile(file, python = "python3") {
  return new Promise((resolve, reject) => {
    const proc = spawn(python, ["-P", fileURLToPath(new URL("./attachment.py", import.meta.url))], {windowsHide: true, stdio: ["pipe", "pipe", "ignore"]});
    let result = "";
    const timer = setTimeout(() => proc.kill(), 20000);
    proc.stdout.setEncoding("utf8").on("data", chunk => { result += chunk; if (result.length > 5000000) proc.kill(); });
    proc.on("error", () => { clearTimeout(timer); reject(Error("Разбор вложений недоступен на исполнителе.")); });
    proc.on("close", () => { clearTimeout(timer); try { resolve(JSON.parse(result)); } catch { reject(Error("Не удалось обработать вложение.")); } });
    proc.stdin.on("error", () => {});
    proc.stdin.end(JSON.stringify(file));
  });
}
