import {spawn} from "node:child_process";
import {killOnAbort} from "./engine.mjs";

const profiles = {vclaude: "skeeks-claude", personal: "skeeks-claude-personal"};

/**
 * Claude Agent SDK on the engine server over SSH (profiles/claude is installed there).
 * options: {profile: "vclaude"|"personal", ssh: {host, identityFile, hostKeyAlias}, stepTimeoutSeconds}.
 */
export function createClaudeEngine({profile, ssh = {}, remote = {}, stepTimeoutSeconds = 105} = {}) {
  if (!Object.hasOwn(profiles, profile)) throw Error("Не выбран профиль Claude (vclaude или personal).");
  const {host, identityFile, hostKeyAlias} = ssh;
  if (!host || !identityFile || !hostKeyAlias) throw Error("Для Claude не заданы ssh.host, ssh.identityFile и ssh.hostKeyAlias.");
  // The profile's system user and the turn script on the engine server: settings with the pilot defaults.
  const {user = profiles[profile], node = "/usr/local/bin/node", script = "/opt/skeeks-ai/claude/claude-turn.mjs"} = remote;
  for (const value of [user, node, script]) if (!/^[A-Za-z0-9_./-]+$/.test(value)) throw Error("Некорректный параметр remote движка Claude.");
  return {
    id: "claude-" + profile,
    capabilities: {tools: "steps", images: true, sessions: true, effort: true, usage: true, cost: true},
    async runStep({binding, sessionId, turn, image, model, effort, signal}) {
      const command = "runuser -u " + user + " -- " + node + " " + script + " " + profile;
      return new Promise((resolve, reject) => {
        const child = spawn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8", "-o", "HostKeyAlias=" + hostKeyAlias, "-i", identityFile, host, command], {windowsHide: true, stdio: ["pipe", "pipe", "ignore"]});
        let output = "";
        const timeout = setTimeout(() => child.kill(), stepTimeoutSeconds * 1000);
        const detach = killOnAbort(signal, () => child.kill());
        child.stdout.setEncoding("utf8").on("data", part => { output += part; if (output.length > 64000) child.kill(); });
        child.on("error", reject);
        child.on("close", code => {
          clearTimeout(timeout); detach();
          if (signal?.aborted) return reject(signal.reason ?? Error("Шаг остановлен."));
          if (code === 42) return reject(Error("Для профиля VClaude не настроен ключ."));
          const reasons = {43: "Провайдер сообщил об ограничении тарифа или баланса.", 44: "Провайдер ограничил частоту запросов.", 45: "Превышен размер контекста Claude.", 46: "Claude завершил запрос с ошибкой SDK или провайдера.", 47: "Claude вернул ответ вне формата JSON."};
          if (reasons[code]) return reject(Error(reasons[code]));
          if (code !== 0) return reject(Error("Claude Agent SDK не завершил шаг. Проверьте подключение, модель и лимит профиля."));
          try { resolve(JSON.parse(output)); } catch { reject(Error("Некорректный ответ Claude Agent SDK.")); }
        });
        child.stdin.on("error", () => {});
        child.stdin.end(JSON.stringify({binding, sessionId, turn, image, model, effort}));
      });
    }
  };
}
