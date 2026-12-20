import {copyFile, mkdir, rename, stat} from "node:fs/promises";
import {dirname, join} from "node:path";

/**
 * Sign-in by a subscription (development only): the engine's sign-in files are copied from the engine's
 * sign-in folder (auth.dir) into the chat's engine folder before the launch; a file the program renewed
 * (a refreshed token) is copied back. The content is never read or logged.
 */
export async function loginIn(engine, home) {
  if (engine.auth.type !== "subscription") return [];
  const copied = [];
  for (const name of engine.loginFiles) {
    const from = join(engine.auth.dir, ...name.split("/")), to = join(home, ...name.split("/"));
    let info;
    try { info = await stat(from); } catch { continue; }
    await mkdir(dirname(to), {recursive: true, mode: 0o700});
    await copyFile(from, to);
    copied.push({from, to, mtimeMs: (await stat(to)).mtimeMs, sourceMtimeMs: info.mtimeMs});
  }
  return copied;
}

export async function loginBack(copied, log, run) {
  for (const {from, to, mtimeMs, sourceMtimeMs} of copied) {
    try {
      const now = await stat(to);
      if (now.mtimeMs === mtimeMs) continue;
      // Another run of this engine may have renewed the sign-in meanwhile: the newer file stays.
      if ((await stat(from)).mtimeMs !== sourceMtimeMs) continue;
      await copyFile(to, from + ".skeeks-new");
      await rename(from + ".skeeks-new", from);
      log.info("engine.login.renewed", {run});
    } catch (error) { log.warn("engine.login.sync", {run, error}); }
  }
}
