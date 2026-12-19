import http from "node:http";
import https from "node:https";
import {readFileSync} from "node:fs";
import {createHash, randomBytes, timingSafeEqual} from "node:crypto";

/**
 * The key gateway of one launch: the engine inside the environment calls
 * `http://127.0.0.1:<port>/<provider>/…` with a one-time launch token instead of a provider key; the gateway,
 * which runs in the executor outside the environment, checks the token, puts the real key from the
 * provider's key file and forwards the request. The key never enters the environment.
 *
 * Accounting here is technical (requests, bytes, statuses per provider); tokens and cost are still
 * reported by the engine adapters. Used when a provider works by an API key; an engine signed in with a
 * personal subscription keeps its sign-in data in its own service folder and does not go through the gateway.
 */
const HOP = new Set(["connection", "proxy-connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade",
  "host", "authorization", "x-api-key", "api-key", "content-length"]);

const same = (a, b) => timingSafeEqual(createHash("sha256").update(String(a ?? "")).digest(), createHash("sha256").update(b).digest());

export function createGateway({providers, log, run}) {
  const token = "skai-run-" + randomBytes(24).toString("base64url");
  const stats = {};
  const sockets = new Set();

  const server = http.createServer((req, res) => {
    const fail = (status, text) => { res.writeHead(status, {"content-type": "application/json; charset=utf-8"}); res.end(JSON.stringify({error: {message: "skeeks-ai gateway: " + text}})); };
    const match = /^\/([a-z0-9][a-z0-9-]*)(\/.*)?$/.exec(req.url || "");
    const provider = match && providers[match[1]];
    if (!provider) return fail(404, "поставщик не настроен");
    const presented = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1] ?? req.headers["x-api-key"] ?? req.headers["api-key"];
    if (!same(presented, token)) return fail(401, "неверный маркер запуска");
    let key;
    try { key = readFileSync(provider.keyFile, "utf8").trim(); } catch { key = ""; }
    if (!key) { log?.error("sandbox.gateway.key", {run, provider: match[1]}); return fail(503, "ключ поставщика недоступен"); }
    const stat = stats[match[1]] ??= {requests: 0, bytesSent: 0, bytesReceived: 0, statuses: {}};
    stat.requests++;
    const url = new URL(provider.baseUrl + (match[2] ?? ""));
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name)) headers[name] = value;
    if (provider.auth === "x-api-key") headers["x-api-key"] = key; else headers.authorization = "Bearer " + key;
    if (req.headers["content-length"]) headers["content-length"] = req.headers["content-length"];
    const upstream = (url.protocol === "https:" ? https : http).request(url, {method: req.method, headers}, answer => {
      stat.statuses[answer.statusCode] = (stat.statuses[answer.statusCode] ?? 0) + 1;
      const out = {};
      for (const [name, value] of Object.entries(answer.headers)) if (!["connection", "keep-alive", "transfer-encoding"].includes(name)) out[name] = value;
      res.writeHead(answer.statusCode, out);
      answer.on("data", chunk => { stat.bytesReceived += chunk.length; });
      answer.pipe(res);
    });
    upstream.on("error", () => { if (!res.headersSent) fail(502, "поставщик не отвечает"); else res.destroy(); });
    req.on("data", chunk => { stat.bytesSent += chunk.length; });
    req.pipe(upstream);
    res.on("close", () => upstream.destroy());
  });
  server.on("clientError", (error, socket) => socket.destroy());
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });

  return {
    token, stats,
    listen: target => new Promise((resolve, reject) => { server.once("error", reject); server.listen(target, () => resolve(server.address())); }),
    close: () => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
