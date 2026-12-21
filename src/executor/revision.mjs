import {readFileSync, statSync} from "node:fs";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

/**
 * The code of the program: its version and the commit of its checkout, read from the files of `.git` without
 * starting git (the program folder belongs to root; the service user's git would refuse it as «dubious ownership»).
 * The service reads it once at start — that is the code it runs — and shows it in /health/ready and the journal;
 * ops/install.sh compares it with the checkout and restarts the service when they differ (README «Обновление»).
 */
export const PROGRAM_DIR = fileURLToPath(new URL("../..", import.meta.url));
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** {version, commit, short, ref} — commit, short and ref are null outside a git checkout. */
export function codeRevision(dir = PROGRAM_DIR) {
  let version = null;
  try { version = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version ?? null; } catch {}
  const commit = headCommit(dir);
  return {version, commit: commit?.commit ?? null, short: commit ? commit.commit.slice(0, 7) : null, ref: commit?.ref ?? null};
}

function headCommit(dir) {
  try {
    let gitDir = join(dir, ".git");
    // A linked worktree: `.git` is a file «gitdir: <path>», its branches live in the common folder.
    if (statSync(gitDir).isFile()) gitDir = resolve(dir, /^gitdir:\s*(.+)$/m.exec(readFileSync(gitDir, "utf8"))[1].trim());
    let common = gitDir;
    try { common = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim()); } catch {}
    const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
    if (COMMIT.test(head)) return {commit: head, ref: null};  // a tag or a commit checked out: detached
    const ref = /^ref:\s*(refs\/[A-Za-z0-9._\/-]+)$/.exec(head)?.[1];
    if (!ref || ref.includes("..")) return null;
    for (const base of [gitDir, common]) {
      try { const value = readFileSync(join(base, ref), "utf8").trim(); if (COMMIT.test(value)) return {commit: value, ref: ref.replace(/^refs\/heads\//, "")}; } catch {}
    }
    for (const line of readFileSync(join(common, "packed-refs"), "utf8").split("\n")) {
      const [value, name] = line.trim().split(" ");
      if (name === ref && COMMIT.test(value)) return {commit: value, ref: ref.replace(/^refs\/heads\//, "")};
    }
  } catch {}
  return null;
}
