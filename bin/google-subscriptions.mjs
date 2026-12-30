// Standalone Google worker. No executor config, bridge keys, workspace or public listener.
import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {createSandbox, normalizeSandbox} from "../src/executor/sandbox/index.mjs";
import {hostRule} from "../src/executor/sandbox/config.mjs";
import {worker} from "../src/executor/subscription-worker.mjs";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const file = process.argv[2], settings = read(file);
const {profile, sandbox: raw, allow} = settings;
const account = read(process.argv[3]).profiles?.antigravity;
const problems = [];
const options = normalizeSandbox(raw, dirname(file), problems);
if (problems.length || options.mode !== "linux" || !options.requireIsolation || options.network.internet !== "off" ||
    raw.gateway || !Array.isArray(allow) || !allow.length || allow.some(host => typeof host !== "string" || !hostRule(host)) ||
    !profile || profile.engine !== "antigravity" || profile.service !== null || !Number.isSafeInteger(profile.owner) || profile.owner < 1 ||
    !/^[a-z][a-z0-9-]{0,23}$/.test(profile.server) || account?.engine !== profile.engine || !account.model || account.model !== profile.model ||
    typeof account.account !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(account.account) || !account.bin?.startsWith("/"))
  throw Error("Invalid Google profile or sandbox");
const root = process.env.STATE_DIRECTORY;
const config = {profiles: {antigravity: profile}, engines: {antigravity: {
  bin: account.bin, defaultModel: account.model, ownerUserIds: [profile.owner], network: {allow},
  auth: {type: "subscription", dir: join("/var/lib/skeeks-ai-accounts/antigravity", account.account)}
}}};
const sandbox = createSandbox(options);
if (!sandbox.isolated || (await sandbox.check()).problems.length) throw Error("Sandbox unavailable");
if (process.argv[4] === "--check") {
  console.log("Google sandbox OK");
} else {
  if (!root || Number(process.env.LISTEN_PID) !== process.pid || process.env.LISTEN_FDS !== "1") throw Error("systemd socket required");
  worker({config, root, sandbox}).listen({fd: 3});
}
