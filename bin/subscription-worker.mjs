import {loadConfig} from "../src/executor/config.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {worker} from "../src/executor/subscription-worker.mjs";

const config = loadConfig(process.argv[2]);
config.profiles = JSON.parse((await import("node:fs")).readFileSync(process.argv[3], "utf8"));
const root = process.env.STATE_DIRECTORY;
if (!root || !config.profiles ||
    Number(process.env.LISTEN_PID) !== process.pid || process.env.LISTEN_FDS !== "1" ||
    config.sandbox.mode !== "linux") throw Error("Нет закрытой среды, владельца или сокета systemd");
const sandbox = createSandbox(config.sandbox);
if ((await sandbox.check()).problems.length) throw Error("Закрытая среда недоступна");
worker({config, root, sandbox}).listen({fd: 3});
