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
 *
 * A provider with `gateway: true` is the studio's shared gateway (skeeks-ai-gateway): the supplier's key is there, here is only the key of this machine. The request
 * gets the pass of its run (`pass`, signed by the CRM) and a number of its own; neither enters the environment. While nothing has been taken by the first gateway the
 * same request, with the same number, is given to a spare one; an answer that has begun is never asked again.
 */
const HOP = new Set(["connection", "proxy-connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade",
  "host", "authorization", "x-api-key", "api-key", "content-length"]);

const same = (a, b) => timingSafeEqual(createHash("sha256").update(String(a ?? "")).digest(), createHash("sha256").update(b).digest());

/** Gateways found silent: address → until when they are asked last. Common to all launches of this executor. */
const away = new Map();
const AWAY = 30000, CONNECT = 5000, BODY = 41943040;

export function createGateway({providers, log, run, pass = null}) {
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
    if (provider.gateway) return void shared({req, res, provider, path: match[2] ?? "", headers, stat, fail, name: match[1]}).catch(error => { log?.warn("sandbox.gateway.shared", {run, error}); if (!res.headersSent) fail(502, "шлюз моделей не отвечает"); else res.destroy(); });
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
  /** One request to the first gateway that takes it. The body is held until then: another one may need it. */
  async function shared({req, res, provider, path, headers, stat, fail, name}) {
    if (!pass) return fail(403, "нет метки поручения: сервис SkeekS AI не настроен на работу через шлюз");
    const parts = [];
    let size = 0;
    for await (const part of req) { size += part.length; if (size <= BODY) parts.push(part); }
    stat.bytesSent += size;
    if (size > BODY) return fail(413, "запрос слишком большой");
    const body = Buffer.concat(parts), number = randomBytes(16).toString("hex"), now = Date.now();
    Object.assign(headers, {"x-skeeks-ai-pass": pass, "x-skeeks-ai-request": number, "content-length": body.length});
    const all = [provider.baseUrl, ...provider.spare], line = [...all.filter(a => !(away.get(a) > now)), ...all.filter(a => away.get(a) > now)];
    let gone = false, active = null;
    res.on("close", () => { gone = !res.writableFinished; if (gone) active?.destroy(); });
    for (const [index, address] of line.entries()) {
      const last = index === line.length - 1, url = new URL(address + path);
      const {answer, error, connected} = await new Promise(resolve => {
        let connected = false;
        const request = active = (url.protocol === "https:" ? https : http).request(url, {method: req.method, headers, agent: false}, answer => resolve({answer}));
        const timer = setTimeout(() => { if (!connected) request.destroy(Object.assign(Error("no connection"), {code: "ETIMEDOUT"})); }, CONNECT);
        request.on("socket", socket => socket.once(url.protocol === "https:" ? "secureConnect" : "connect", () => { connected = true; clearTimeout(timer); }));
        request.on("error", error => { clearTimeout(timer); resolve({error, connected}); });
        request.end(body);
      });
      if (gone) return;
      const passed = answer?.headers["x-skeeks-ai-failover"] === "1";
      if (error || passed) {
        away.set(address, Date.now() + AWAY);
        log?.warn("sandbox.gateway.away", {run, provider: name, gateway: index + 1, status: answer?.statusCode, error});
        // It had the request in its hands: it may be doing it. The program asks again by itself, as after any broken link.
        if (error && connected) return fail(502, "связь со шлюзом моделей прервалась");
        if (!last) { answer?.resume(); continue; }
        if (error) return fail(503, "шлюз моделей не отвечает");
      } else away.delete(address);
      stat.statuses[answer.statusCode] = (stat.statuses[answer.statusCode] ?? 0) + 1;
      const out = {};
      for (const [key, value] of Object.entries(answer.headers)) if (!["connection", "keep-alive", "transfer-encoding", "x-skeeks-ai-failover"].includes(key)) out[key] = value;
      res.writeHead(answer.statusCode, out);
      answer.on("data", chunk => { stat.bytesReceived += chunk.length; });
      answer.on("error", () => res.destroy());
      answer.on("aborted", () => res.destroy());
      answer.pipe(res);
      return;
    }
  }
  server.on("clientError", (error, socket) => socket.destroy());
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });

  return {
    token, stats,
    listen: target => new Promise((resolve, reject) => { server.once("error", reject); server.listen(target, () => resolve(server.address())); }),
    close: () => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
