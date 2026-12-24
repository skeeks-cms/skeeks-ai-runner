import http from "node:http";

/**
 * FAKE:propose={…} in the request of a test double of a program (fake-codex.mjs, fake-opencode.mjs): memory_propose is called with this
 * JSON (no spaces in it: \u0020) through the MCP server the executor wrote into the program's own settings, and the tool's answer
 * goes into the text of the double's answer. Of several requests in the prompt the last one counts.
 */
export async function proposeMemory(prompt, url, token) {
  const json = [...prompt.matchAll(/FAKE:propose=(\S+)/g)].at(-1)?.[1];
  if (!json) return "";
  // Not fetch: Node on Windows aborts at process.exit() while a kept connection of fetch is still open.
  const post = (method, params) => new Promise((resolve, reject) => {
    const req = http.request(url, {method: "POST", agent: false, headers: {"content-type": "application/json", authorization: "Bearer " + token, connection: "close"}}, async res => {
      let text = "";
      for await (const part of res.setEncoding("utf8")) text += part;
      resolve(JSON.parse(text));
    });
    req.on("error", reject);
    req.end(JSON.stringify({jsonrpc: "2.0", id: 1, method, params}));
  });
  if (!(await post("tools/list", {})).result.tools.some(tool => tool.name === "memory_propose")) return " Инструмента memory_propose нет.";
  const {result} = await post("tools/call", {name: "memory_propose", arguments: JSON.parse(json)});
  return " memory_propose=" + (result.isError ? "ошибка:" : "") + result.content[0].text;
}
