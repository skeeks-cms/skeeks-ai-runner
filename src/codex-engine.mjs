import {readFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import {killOnAbort} from "./engine.mjs";

const sdkSource = await readFile(new URL("./catalog-turn.mjs", import.meta.url), "base64");

/**
 * Codex SDK on the engine server over SSH: the step mode (the fallback). The folder mode is src/folder/codex.mjs.
 * options.ssh: {host, identityFile, hostKeyAlias}; options.stepTimeoutSeconds (default 95).
 */
export function createCodexEngine({ssh = {}, remote = {}, stepTimeoutSeconds = 95} = {}) {
  const {host, identityFile, hostKeyAlias} = ssh;
  if (!host || !identityFile || !hostKeyAlias) throw new Error("Для Codex не заданы ssh.host, ssh.identityFile и ssh.hostKeyAlias.");
  // Where the Codex SDK lives on the engine server and as whom it runs: settings, not assumptions.
  const {dir = "/opt/skeeks-ai", user = "codex", node = "/usr/local/bin/node"} = remote;
  for (const value of [dir, user, node]) if (!/^[A-Za-z0-9_./-]+$/.test(value)) throw new Error("Некорректный параметр remote движка Codex.");

  function decide(input, signal) {
    const cmd = 'cd ' + dir + ' && runuser -u ' + user + ' -- ' + node + ' --input-type=module -e "$(printf %s ' + sdkSource + ' | base64 -d)"';
    return new Promise((resolve, reject) => {
      const child = spawn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=7", "-o", "HostKeyAlias=" + hostKeyAlias, "-i", identityFile, host, cmd], {windowsHide: true, stdio: ["pipe", "pipe", "ignore"]});
      let output = "";
      const timer = setTimeout(() => child.kill(), stepTimeoutSeconds * 1000);
      const detach = killOnAbort(signal, () => child.kill());
      child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; if (output.length > 16000) child.kill(); });
      child.on("error", reject);
      child.on("close", code => {
        clearTimeout(timer); detach();
        if (signal?.aborted) return reject(signal.reason ?? new Error("Шаг остановлен."));
        try { if (code !== 0) throw Error(); resolve(JSON.parse(output)); } catch { reject(new Error("Исполнитель Codex SDK не вернул ответ.")); }
      });
      child.stdin.on("error", () => {}); child.stdin.end(JSON.stringify(input));
    });
  }

  return {
    id: "codex",
    // Resumed threads stay: measured 24.11.2026, a fresh thread per call loses the prompt cache and costs
    // more uncached input than a resumed thread, although its total count is lower (statelessTurn of the executor).
    stateless: false,
    capabilities: {tools: "steps", images: true, sessions: true, effort: true, usage: true, cost: false},
    async runStep({binding, sessionId, turn, image, model, effort, signal}) {
      const result = await decide({binding, threadId: sessionId, turn, image, model, effort}, signal);
      if (typeof result.threadId !== "string" || !/^[a-f0-9-]{36}$/.test(result.threadId)) {
        throw new Error("Codex SDK не вернул идентификатор сессии.");
      }
      return {sessionId: result.threadId, step: result.step, usage: result.usage ?? null};
    }
  };
}
