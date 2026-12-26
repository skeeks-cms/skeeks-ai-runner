import {copyFile, mkdir, rename, stat, utimes} from "node:fs/promises";
import {dirname, join} from "node:path";

/**
 * Sign-in by a subscription (development only): the engine's sign-in files are copied from the engine's
 * sign-in folder (auth.dir) into the chat's engine folder before the launch; a file the program renewed
 * (a refreshed token) is copied back. The content is never read or logged.
 *
 * Runs, pictures and the check of limits hold copies of one sign-in at the same time. Of the renewals of one sign-in the last one stays,
 * whichever launch returns first: a returned file keeps the moment of its renewal (mtime). A file changed by anybody else is a new
 * sign-in (the owner has signed in again, maybe to another account): copies taken before it never come back over it.
 */
/** from → {mtimeMs: the file as we know it, sign: the number of the sign-in}; from → the end of the line of those who touch it. */
const known = new Map(), lines = new Map();
const signOf = (from, mtimeMs) => {
  const last = known.get(from);
  if (last?.mtimeMs !== mtimeMs) known.set(from, {mtimeMs, sign: (last?.sign ?? 0) + 1});
  return known.get(from).sign;
};
const inLine = (path, act) => {
  const turn = (lines.get(path) ?? Promise.resolve()).then(act);
  const settled = turn.catch(() => {}).finally(() => { if (lines.get(path) === settled) lines.delete(path); });
  lines.set(path, settled);
  return turn;
};

export async function loginIn(engine, home) {
  if (engine.auth.type !== "subscription") return [];
  const copied = [];
  for (const name of engine.loginFiles) {
    const from = join(engine.auth.dir, ...name.split("/")), to = join(home, ...name.split("/"));
    await inLine(from, async () => {
      let info;
      try { info = await stat(from); } catch { return; }
      await mkdir(dirname(to), {recursive: true, mode: 0o700});
      await copyFile(from, to);
      copied.push({from, to, mtimeMs: (await stat(to)).mtimeMs, sourceMtimeMs: info.mtimeMs, sign: signOf(from, info.mtimeMs)});
    });
  }
  return copied;
}

export async function loginBack(copied, log, run) {
  for (const {from, to, mtimeMs, sourceMtimeMs, sign} of copied) {
    try {
      await inLine(from, async () => {
        const now = await stat(to);
        if (now.mtimeMs === mtimeMs) return;
        const source = await stat(from);
        if (signOf(from, source.mtimeMs) !== sign) return;
        if (source.mtimeMs !== sourceMtimeMs && source.mtimeMs >= now.mtimeMs) return;
        await copyFile(to, from + ".skeeks-new");
        await utimes(from + ".skeeks-new", now.atime, now.mtime);
        await rename(from + ".skeeks-new", from);
        known.set(from, {mtimeMs: (await stat(from)).mtimeMs, sign});
        log.info("engine.login.renewed", {run});
      });
    } catch (error) { log.warn("engine.login.sync", {run, error}); }
  }
}
