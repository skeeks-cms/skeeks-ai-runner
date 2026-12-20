/**
 * A fake provider with the Anthropic Messages API for a check of the Claude engine without an account
 * (tests/real-engine.mjs with auth.type "gateway"): it answers a fixed scenario — a CRM read through the
 * executor's MCP server, a file written by the engine's own tool, the final answer — and records what key
 * every request carried.
 *
 *   node tests/fake-anthropic.mjs <port> <log file>
 */
import http from "node:http";
import {appendFileSync} from "node:fs";

const [port, logFile] = process.argv.slice(2);
const note = data => appendFileSync(logFile, JSON.stringify(data) + "\n");
const sse = (res, events) => {
  res.writeHead(200, {"content-type": "text/event-stream", "cache-control": "no-cache"});
  for (const event of events) res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
  res.end();
};
const message = (model, content, stop) => ({id: "msg_" + Date.now(), type: "message", role: "assistant", model, content, stop_reason: stop, stop_sequence: null, usage: {input_tokens: 120, output_tokens: 30}});
function stream(model, block, stop) {
  const start = block.type === "text" ? {type: "text", text: ""} : {type: "tool_use", id: block.id, name: block.name, input: {}};
  const delta = block.type === "text" ? {type: "text_delta", text: block.text} : {type: "input_json_delta", partial_json: JSON.stringify(block.input)};
  return [{type: "message_start", message: {...message(model, [], null), usage: {input_tokens: 120, output_tokens: 1}}},
    {type: "content_block_start", index: 0, content_block: start}, {type: "content_block_delta", index: 0, delta}, {type: "content_block_stop", index: 0},
    {type: "message_delta", delta: {stop_reason: stop, stop_sequence: null}, usage: {output_tokens: 30}}, {type: "message_stop"}];
}

http.createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  let body = {};
  try { body = JSON.parse(text); } catch {}
  const key = req.headers["x-api-key"] ?? req.headers.authorization ?? "";
  if (/count_tokens/.test(req.url)) { res.writeHead(200, {"content-type": "application/json"}); return res.end(JSON.stringify({input_tokens: 100})); }
  if (req.method !== "POST" || !/\/v1\/messages/.test(req.url)) { note({url: req.url, method: req.method, key}); res.writeHead(404, {"content-type": "application/json"}); return res.end("{}"); }
  const all = JSON.stringify(body.messages ?? []);
  const results = (all.match(/"type":"tool_result"/g) ?? []).length;
  const tools = (body.tools ?? []).map(tool => tool.name);
  note({url: req.url, key, model: body.model, stream: !!body.stream, tools: tools.length, mcp: tools.filter(name => name.startsWith("mcp__")), results});
  const prompt = (Array.isArray(body.system) ? body.system.map(part => part.text ?? "").join("\n") : String(body.system ?? "")) + "\n" + all.replace(/\\\\/g, "\\").replace(/\\n/g, "\n");
  const cwd = /(?:Working directory|working directory|cwd): *([^\n"<]+)/.exec(prompt)?.[1]?.trim() ?? /черновик этого чата \(([^)\n]+)\)/.exec(prompt)?.[1];
  let block, stop = "tool_use";
  if (!tools.length) { block = {type: "text", text: "SkeekS AI"}; stop = "end_turn"; }
  else if (results === 0 && tools.includes("mcp__skeeks__crm_call")) block = {type: "tool_use", id: "toolu_crm", name: "mcp__skeeks__crm_call", input: {name: "cms_task_list", arguments: {}}};
  else if (results <= 1 && tools.includes("Write") && cwd) block = {type: "tool_use", id: "toolu_write", name: "Write", input: {file_path: cwd + (cwd.includes("\\") ? "\\" : "/") + "claude.txt", content: "Файл записан движком Claude\n"}};
  else { block = {type: "text", text: "Готово: задачи прочитаны через CRM, файл claude.txt записан. Результатов инструментов: " + results + "."}; stop = "end_turn"; }
  if (body.stream) return sse(res, stream(body.model, block, stop));
  res.writeHead(200, {"content-type": "application/json"});
  res.end(JSON.stringify(message(body.model, [block], stop)));
}).listen(Number(port), "127.0.0.1", () => console.log("fake anthropic on " + port));
