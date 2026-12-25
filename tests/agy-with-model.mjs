#!/usr/bin/env node
/**
 * The real `agy` with a double of the model beside it, for tests/antigravity-scenarios.mjs --agy=<program>. The executor starts this file as the
 * engine's program; it runs inside the same launch environment, starts the double on the loopback, points the program at it and hands everything
 * else through untouched: the arguments, the settings, the hooks and the MCP servers are those the adapter has written.
 *
 * The words of the order say what the model asks for: CALLS:<base64 of [[tool, arguments], …]>, one call a turn. The last answer of the model is what
 * the program has told it of every call, the names of its tools, and whether the sign-in was in any request.
 */
import http from "node:http";
import {spawn} from "node:child_process";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

const args = process.argv.slice(2), real = args.shift();
if (args.includes("--version")) spawn(real, args, {stdio: "inherit"}).on("close", code => process.exit(code ?? 1));
else {
  let text = "";
  for await (const part of process.stdin) text += part;
  const calls = JSON.parse(Buffer.from(/CALLS:([A-Za-z0-9+/=]+)/.exec(JSON.parse(text.split("\n")[0]).message.content)?.[1] ?? "W10=", "base64").toString("utf8"));
  const data = join(process.env.HOME, ".gemini", "antigravity-cli"), login = readFileSync(join(data, "antigravity-oauth-token"), "utf8").trim();
  let turn = 0, leaked = false, tools = [], about = "", before = null;
  const model = http.createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    if (body.includes(login) || JSON.stringify(req.headers).includes(login) || body.includes(Buffer.from(login).toString("base64").slice(0, 24))) leaked = true;
    if (!/generateContent/i.test(req.url)) { res.writeHead(404, {"content-type": "application/json"}); return res.end('{"error":{"code":404,"message":"no","status":"NOT_FOUND"}}'); }
    const asked = JSON.parse(body), main = !!asked.tools?.length;
    let parts = [{text: "ok"}];
    if (main) {
      before ??= asked.contents.length;
      tools = asked.tools.flatMap(t => t.functionDeclarations ?? []).map(t => t.name);
      about = JSON.stringify(asked.systemInstruction ?? "") + JSON.stringify(asked.contents.slice(0, before));
      const call = calls[turn++];
      const told = asked.contents.slice(before).flatMap(c => c.parts ?? []).filter(p => p.functionResponse).map(p => p.functionResponse.name + " => " + JSON.stringify(p.functionResponse.response).slice(0, 700));
      parts = call ? [{functionCall: {name: call[0], args: call[1], id: "c" + turn}, thoughtSignature: "c2ln"}]
        : [{text: told.join("\n") + "\nИНСТРУМЕНТЫ: " + tools.join(",") + "\nНАВЫКИ: " + [...new Set(about.match(/[^\s"'\\]*SKILL\.md/g) ?? [])].join(",") + "\nВХОД " + (leaked ? "УТЁК" : "не виден")}];
    }
    const out = JSON.stringify({candidates: [{content: {role: "model", parts}, finishReason: "STOP", index: 0}], modelVersion: "double", responseId: "r" + turn,
      usageMetadata: {promptTokenCount: 1000, cachedContentTokenCount: 600, candidatesTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 1025}});
    const stream = /stream/i.test(req.url);
    res.writeHead(200, {"content-type": stream ? "text/event-stream" : "application/json"});
    res.end(stream ? "data: " + out + "\r\n\r\n" : out);
  });
  await new Promise(r => model.listen(0, "127.0.0.1", r));
  const file = join(data, "settings.json");
  writeFileSync(file, JSON.stringify({...JSON.parse(readFileSync(file, "utf8")), modelProvider: "gemini"}));
  const agy = spawn(real, args, {stdio: ["pipe", "inherit", "inherit"], env: {...process.env, GEMINI_API_KEY: "double", GOOGLE_GEMINI_BASE_URL: "http://127.0.0.1:" + model.address().port}});
  agy.stdin.end(text);
  agy.on("close", code => process.exit(code ?? 1));
}
