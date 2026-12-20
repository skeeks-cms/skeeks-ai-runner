import http from "node:http";
import {createHash, randomBytes, timingSafeEqual} from "node:crypto";

/**
 * The MCP server of one run (Model Context Protocol, streamable HTTP, answers as plain JSON).
 *
 * It lives in the executor, outside the launch environment; the engine inside reaches it through one more
 * «port → socket» pair of the environment (sandbox spec.services) and presents the one-time token of the
 * launch. The engine gets tool names and results only: the employee's REST token, the bridge key and site
 * keys never leave the executor. What a tool may do is decided by the service (REST rights of the employee,
 * confirmations through the bridge), not here.
 *
 *   const mcp = createMcpServer({tools, log, run});
 *   sandbox.run({…, services: [mcp.service]})      →  ctx.services.mcp.url + "/mcp", Authorization: Bearer mcp.token
 *
 * A tool: {name, description, inputSchema, call: async (args) => string | {text, image?, isError?}}.
 */
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const same = (a, b) => timingSafeEqual(createHash("sha256").update(String(a ?? "")).digest(), createHash("sha256").update(b).digest());

export function createMcpServer({tools, log, run, name = "skeeks", instructions = ""}) {
  const token = "skai-mcp-" + randomBytes(24).toString("base64url");
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const stats = {calls: 0, errors: 0, refused: 0};
  const sockets = new Set();
  let closed = false;

  async function rpc(message) {
    const {id, method, params = {}} = message ?? {};
    const reply = result => ({jsonrpc: "2.0", id, result});
    const fail = (code, text) => ({jsonrpc: "2.0", id: id ?? null, error: {code, message: text}});
    if (typeof method !== "string") return fail(-32600, "Invalid request");
    if (id === undefined || id === null) return null; // a notification: nothing to answer
    switch (method) {
      case "initialize":
        return reply({protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
          capabilities: {tools: {listChanged: false}}, serverInfo: {name, version: "1"}, ...(instructions ? {instructions} : {})});
      case "ping":
        return reply({});
      case "tools/list":
        return reply({tools: tools.map(tool => ({name: tool.name, description: tool.description, inputSchema: tool.inputSchema}))});
      case "resources/list":
        return reply({resources: []});
      case "resources/templates/list":
        return reply({resourceTemplates: []});
      case "prompts/list":
        return reply({prompts: []});
      case "tools/call": {
        const tool = byName.get(params.name);
        if (!tool) return fail(-32602, "Unknown tool: " + String(params.name).slice(0, 80));
        stats.calls++;
        let result;
        try {
          if (closed) throw new Error("Поручение завершается, инструменты больше не выполняются.");
          const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
          result = await tool.call(args);
        } catch (error) {
          stats.errors++;
          log?.debug("mcp.tool.error", {run, tool: tool.name, error});
          result = {text: String(error?.message || "Ошибка инструмента.").slice(0, 2000), isError: true};
        }
        if (typeof result === "string") result = {text: result};
        const content = [{type: "text", text: String(result.text ?? "")}];
        if (result.image) content.push({type: "image", data: result.image, mimeType: "image/jpeg"});
        return reply({content, isError: result.isError === true});
      }
      default:
        return fail(-32601, "Method not found: " + method.slice(0, 80));
    }
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, data, headers = {}) => {
      const body = data === undefined ? "" : JSON.stringify(data);
      res.writeHead(status, {...(body ? {"content-type": "application/json"} : {}), "cache-control": "no-store", ...headers});
      res.end(body);
    };
    const presented = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
    if (!same(presented, token)) { stats.refused++; return send(401, {jsonrpc: "2.0", id: null, error: {code: -32001, message: "Unauthorized"}}); }
    if (!/^\/mcp\/?(\?|$)/.test(req.url || "")) return send(404, {error: "not found"});
    // No server-to-client stream and no sessions: every request is answered by its own JSON.
    if (req.method === "DELETE") return send(200, {});
    if (req.method !== "POST") return send(405, {jsonrpc: "2.0", id: null, error: {code: -32000, message: "Method not allowed"}}, {allow: "POST"});
    let text = "";
    try {
      req.setEncoding("utf8");
      for await (const chunk of req) { text += chunk; if (text.length > 4000000) throw new Error("too large"); }
    } catch { return send(413, {jsonrpc: "2.0", id: null, error: {code: -32600, message: "Request too large"}}); }
    let message;
    try { message = JSON.parse(text); } catch { return send(400, {jsonrpc: "2.0", id: null, error: {code: -32700, message: "Parse error"}}); }
    const answers = [];
    for (const item of Array.isArray(message) ? message : [message]) { const answer = await rpc(item); if (answer) answers.push(answer); }
    if (!answers.length) return send(202);
    send(200, Array.isArray(message) ? answers : answers[0]);
  });
  server.on("clientError", (error, socket) => socket.destroy());
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  // A tool call may wait for the CRM or the browser: no request timeout shorter than the run.
  server.requestTimeout = 0;

  const service = {
    name: "mcp",
    listen: target => new Promise((resolve, reject) => { server.once("error", reject); server.listen(target, () => resolve(server.address())); }),
    close: () => new Promise(resolve => { closed = true; for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
  return {token, stats, service, /** No further tool runs (the run is being stopped); answers stay polite errors. */ stop: () => { closed = true; }};
}
