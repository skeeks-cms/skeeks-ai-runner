import {fileURLToPath} from "node:url";
import {homeEnv, jsonLines} from "./index.mjs";

/**
 * The test «engine in a folder» (engines.test.mode: "folder"; never on a production installation): a small
 * program (test-agent.mjs) that does what the employee's message says — edits files, runs a command, calls
 * tools of the executor's MCP server — and speaks the common events directly. It keeps a session file in
 * its folder, so a second run of the chat and a run continued after a restart show whether the session is kept.
 */
const AGENT = fileURLToPath(new URL("./test-agent.mjs", import.meta.url));

export function testFolder() {
  return {
    capabilities: {tools: "native", images: false, sessions: true, effort: false, usage: true, cost: true},
    launch({ctx, home, prompt, message, session, mcp, gateway, resumed}) {
      return {
        command: ctx.node, args: [AGENT],
        stdin: JSON.stringify({prompt, message, session, resumed}),
        env: {...homeEnv(ctx, home), SKEEKS_AI_TEST_HOME: home, SKEEKS_AI_PROJECT: ctx.projectDir ?? "", SKEEKS_AI_MCP_URL: mcp.url, SKEEKS_AI_MCP_TOKEN: mcp.token,
          ...(gateway ? {SKEEKS_AI_GATEWAY_URL: gateway.url, SKEEKS_AI_MODEL_TOKEN: gateway.token} : {})},
      };
    },
    reader: () => jsonLines(event => typeof event.type === "string" ? [event] : []),
    failure: stderr => /TEST-REFUSAL/.test(stderr) ? "Тестовый движок: поставщик отказал." : null,
  };
}
