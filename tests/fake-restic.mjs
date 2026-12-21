/**
 * A test double of restic for tests/backup-scenarios.mjs: a local folder «repository» with plain copies, the same
 * commands, options, environment and exit codes the executor relies on (backup.mjs). Not a backup program.
 *
 *   version | cat config | init | backup --json --tag T --host H [--exclude P]… PATHS | forget … | check …
 *   snapshots --json --tag T --latest 1 | restore ID --target DIR --include PATTERN…
 *
 * Every call is appended to <repository>/calls.log (arguments and the names of the RESTIC_/AWS_ variables), so the
 * scenarios can see that no secret travels on the command line.
 */
import {appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {createHash, randomBytes} from "node:crypto";

const args = process.argv.slice(2);
const repo = process.env.RESTIC_REPOSITORY;
const out = text => process.stdout.write(text + "\n");
const fail = (code, text) => { process.stderr.write("Fatal: " + text + "\n"); process.exit(code); };
if (args[0] === "version") { out("restic 0.0.0-fake (test double)"); process.exit(0); }
if (!repo) fail(1, "Please specify repository location (-r or --repository-file)");
mkdirSync(repo, {recursive: true});
appendFileSync(join(repo, "calls.log"), JSON.stringify({args, env: Object.keys(process.env).filter(k => /^(RESTIC|AWS)_/.test(k)).sort(),
  secretFromEnvFile: process.env.AWS_SECRET_ACCESS_KEY ? createHash("sha256").update(process.env.AWS_SECRET_ACCESS_KEY).digest("hex") : null}) + "\n");
const password = (() => { try { return readFileSync(process.env.RESTIC_PASSWORD_FILE, "utf8").trim(); } catch { return null; } })();
if (!password) fail(1, "Resolving password failed: no password file");
const config = join(repo, "config.json");
const hash = createHash("sha256").update(password).digest("hex");
const opened = () => {
  if (!existsSync(config)) fail(10, "repository does not exist: unable to open config file: stat " + repo + "/config: no such file or directory\nIs there a repository at the following location?\n" + repo);
  if (JSON.parse(readFileSync(config, "utf8")).hash !== hash) fail(12, "wrong password or no key found");
};
const flag = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const flags = name => args.flatMap((a, i) => a === name ? [args[i + 1]] : []);
const glob = pattern => new RegExp("^" + pattern.replace(/\\/g, "/").split("*").map(p => p.replace(/[.+?^${}()|[\]]/g, "\\$&")).join("[^/]*") + "$");
const plain = path => path.replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1");
const snapshots = join(repo, "snapshots");

switch (args[0]) {
  case "cat": opened(); out("{}"); break;
  case "init":
    if (existsSync(config)) fail(1, "config file already exists");
    writeFileSync(config, JSON.stringify({hash}));
    out("created restic repository at " + repo);
    break;
  case "backup": {
    opened();
    // A pattern without a leading separator matches the trailing part of a path (restic's rule).
    const excludes = flags("--exclude").map(p => new RegExp("(^|/)" + glob(p).source.slice(1)));
    const skip = new Set(["--tag", "--host", "--exclude"]);
    const paths = args.slice(1).filter((a, i, all) => !a.startsWith("--") && !skip.has(all[i - 1]));
    const id = randomBytes(32).toString("hex");
    const dir = join(snapshots, id);
    let files = 0, bytes = 0;
    const walk = (src, dst) => {
      const p = plain(src);
      if (excludes.some(re => re.test(p) || re.test(basename(p)))) return;
      const st = statSync(src);
      if (st.isDirectory()) { mkdirSync(dst, {recursive: true}); for (const n of readdirSync(src)) walk(join(src, n), join(dst, n)); return; }
      cpSync(src, dst); files++; bytes += st.size;
    };
    for (const path of paths) walk(path, join(dir, "data", ...plain(path).split("/").filter(Boolean)));
    writeFileSync(join(dir, "meta.json"), JSON.stringify({id, short_id: id.slice(0, 8), time: new Date().toISOString(), tags: flags("--tag"), hostname: flag("--host"), paths}));
    out(JSON.stringify({message_type: "status", percent_done: 1}));
    out(JSON.stringify({message_type: "summary", snapshot_id: id, total_files_processed: files, total_bytes_processed: bytes, data_added: bytes}));
    break;
  }
  case "forget": opened(); out("keep " + readdirSync(snapshots).length + " snapshots"); break;
  case "check":
    opened();
    if (existsSync(join(repo, "broken"))) fail(1, "pack 1234: not referenced in any index\nFatal: repository contains errors");
    out("no errors were found");
    break;
  case "snapshots": {
    opened();
    const list = existsSync(snapshots) ? readdirSync(snapshots).map(id => JSON.parse(readFileSync(join(snapshots, id, "meta.json"), "utf8"))) : [];
    out(JSON.stringify(list.sort((a, b) => b.time.localeCompare(a.time)).slice(0, Number(flag("--latest")) || list.length)));
    break;
  }
  case "restore": {
    opened();
    const dir = join(snapshots, args[1], "data"), target = flag("--target"), includes = flags("--include").map(p => glob(plain(p)));
    if (!existsSync(dir)) fail(1, "no matching ID found for prefix " + args[1]);
    const walk = (src, rel) => {
      if (statSync(src).isDirectory()) {
        for (const n of readdirSync(src)) {
          const child = rel + "/" + n;
          if (includes.some(include => include.test(child))) cpSync(join(src, n), join(target, ...child.split("/").filter(Boolean)), {recursive: true});
          else walk(join(src, n), child);
        }
      }
    };
    walk(dir, "");
    break;
  }
  default: fail(1, "unknown command " + args[0]);
}
