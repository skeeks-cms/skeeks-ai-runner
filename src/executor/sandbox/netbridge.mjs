/**
 * Runs INSIDE the launch environment, before the command. The environment has its own empty network
 * (loopback only); this program listens on loopback ports and passes every connection to a Unix socket of
 * the executor mounted into the environment (the network mediator, the key gateway). Then it starts the
 * command, hands over its exit code and ends with it.
 *
 *   node netbridge.mjs <port>=<socket> [<port>=<socket> …] -- <command> [args…]
 *
 * No dependencies and no imports from the package: only this file is mounted into the environment.
 */
import net from "node:net";
import {spawn} from "node:child_process";

const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const maps = argv.slice(0, split).map(item => { const at = item.indexOf("="); return [Number(item.slice(0, at)), item.slice(at + 1)]; });
const [command, ...args] = argv.slice(split + 1);

const listen = ([port, path]) => new Promise((resolve, reject) => {
  const server = net.createServer(client => {
    const upstream = net.connect(path);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => { server.unref(); resolve(); });
});

try {
  await Promise.all(maps.map(listen));
} catch (error) {
  process.stderr.write("skeeks-ai: сетевой мост среды не запустился: " + error.message + "\n");
  process.exit(125);
}
const child = spawn(command, args, {stdio: "inherit"});
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", error => {
  process.stderr.write("skeeks-ai: команда не запустилась: " + (error.code === "ENOENT" ? "нет программы " + command : error.message) + "\n");
  process.exit(error.code === "ENOENT" ? 127 : 126);
});
child.on("exit", (code, signal) => process.exit(signal ? 128 + (({SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15})[signal] ?? 0) : code ?? 0));
