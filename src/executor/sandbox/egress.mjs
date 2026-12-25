import http from "node:http";
import net from "node:net";
import {lookup as dnsLookup} from "node:dns/promises";

/**
 * The network mediator of one launch: an HTTP proxy (absolute-URI requests and CONNECT) that listens on a
 * Unix socket mounted into the environment. The environment has no network of its own, so this is its only
 * way out. Three kinds of destinations:
 *
 *   full  — hosts of the launch's list (the target site, model providers): any method, any volume;
 *   read  — every other public host when the internet is "read": GET/HEAD over HTTP with a short URL,
 *           HTTPS tunnels to port 443 with a small budget of bytes sent by the environment;
 *   deny  — denied hosts, private and local addresses, everything when the internet is "off".
 *
 * TLS is not opened: over HTTPS the mediator sees the host name and the volume only. "Read" therefore
 * limits how much can be sent, it cannot prove that nothing is sent (README, «Среда запуска», остаточные риски).
 */
const PRIVATE = new net.BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) PRIVATE.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]]) PRIVATE.addSubnet(address, prefix, "ipv6");

export function isPrivateAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return PRIVATE.check(address, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return PRIVATE.check(mapped[1], "ipv4");
    return PRIVATE.check(address, "ipv6");
  }
  return true;
}

const matches = (rule, host, port) => (rule.port === null || rule.port === port) &&
  (host === rule.host || (rule.subdomains && host.endsWith("." + rule.host)));

/** Decision for a host and port: {kind: "full" | "read" | "deny", why}. */
export function decide(policy, host, port) {
  host = String(host).toLowerCase().replace(/\.$/, "");
  if (policy.deny.some(rule => matches(rule, host, port))) return {kind: "deny", why: "узел запрещён настройками"};
  if (policy.allow.some(rule => matches(rule, host, port))) return {kind: "full"};
  if (policy.internet === "read") return {kind: "read"};
  return {kind: "deny", why: "узел не входит в список разрешённых"};
}

const HOP = new Set(["connection", "proxy-connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);

/**
 * @param policy {allow, deny, internet, readUrlLength, readUploadBytesPerConnection, readUploadBytesPerRun, allowPrivate}
 * @param sent {bytes} counted by several launches together: the commands of one run (shell.mjs) have one budget of sending, not one each
 * @param resolveHost optional DNS for tests: async host => [{address, family}]
 */
export function createEgress({policy, log, run, resolveHost, sent: total = {bytes: 0}}) {
  const stats = {allowed: 0, denied: 0, readBytesSent: 0, bytesReceived: 0, deniedHosts: []};
  // A limit of what the caller may receive through this mediator (web-view.mjs: a page's volume, chunked answers included); none for engines.
  const received = (chunk, stop) => {
    stats.bytesReceived += chunk.length;
    if (policy.receiveBytes && stats.bytesReceived > policy.receiveBytes) { if (!stats.overReceived) { stats.overReceived = true; log?.info("sandbox.net.denied", {run, host: "*", port: 0, why: "превышен объём"}); } stop(); return false; }
    return true;
  };
  const sockets = new Set();
  const privateAllowed = new Set(policy.allowPrivate ?? []);
  // Addresses that are never a destination though public (this machine's own: web-view.mjs); empty for the engines' launches.
  const ownAddresses = policy.denyAddresses instanceof Set ? policy.denyAddresses : new Set(policy.denyAddresses ?? []);

  const deny = (host, port, why) => {
    stats.denied++;
    if (stats.deniedHosts.length < 20 && !stats.deniedHosts.includes(host + ":" + port)) stats.deniedHosts.push(host + ":" + port);
    log?.info("sandbox.net.denied", {run, host, port, why});
  };

  /** Resolves the host here (never inside the environment) and refuses private addresses: the name cannot be rebound to an internal one. */
  async function address(host, port) {
    const list = net.isIP(host) ? [{address: host, family: net.isIP(host)}]
      : resolveHost ? await resolveHost(host) : await dnsLookup(host, {all: true, verbatim: false});
    for (const item of list) {
      if (ownAddresses.has(item.address)) continue;
      if (!isPrivateAddress(item.address) || privateAllowed.has(item.address + ":" + port) || privateAllowed.has(host + ":" + port)) return item.address;
    }
    throw Object.assign(Error(list.some(item => ownAddresses.has(item.address)) ? "адрес этой машины" : "частный или локальный адрес"), {denied: true});
  }

  const server = http.createServer(async (req, res) => {
    const fail = (status, text) => { res.writeHead(status, {"content-type": "text/plain; charset=utf-8", connection: "close", "x-skeeks-ai-refused": "1"}); res.end("skeeks-ai: " + text + "\n"); };
    let url;
    try { url = new URL(req.url); } catch { return fail(400, "ожидается запрос посредника с полным адресом"); }
    if (url.protocol !== "http:") return fail(400, "поддерживаются http:// и CONNECT");
    const port = Number(url.port || 80);
    const verdict = decide(policy, url.hostname, port);
    if (verdict.kind === "deny") { deny(url.hostname, port, verdict.why); return fail(403, "адрес недоступен из среды: " + verdict.why); }
    if (verdict.kind === "read") {
      // A small POST only where the caller allows it (web-view.mjs: a script of the page to its own site, checked in the browser).
      const smallPost = req.method === "POST" && policy.readPostBytes > 0 && Number(req.headers["content-length"] ?? Infinity) <= policy.readPostBytes;
      if (!["GET", "HEAD"].includes(req.method) && !smallPost) { deny(url.hostname, port, "метод " + req.method); return fail(403, "на этот узел разрешено только чтение (GET, HEAD)"); }
      if (req.url.length > policy.readUrlLength) { deny(url.hostname, port, "длинный адрес"); return fail(403, "слишком длинный адрес для узла, открытого только на чтение"); }
      if (policy.httpPorts && !policy.httpPorts.includes(port) && !privateAllowed.has(url.hostname + ":" + port)) { deny(url.hostname, port, "порт"); return fail(403, "на узлы, открытые только на чтение, разрешён порт " + policy.httpPorts.join(", ")); }
    }
    let target;
    try { target = await address(url.hostname, port); } catch (error) {
      deny(url.hostname, port, error.denied ? error.message : "имя не найдено");
      return fail(error.denied ? 403 : 502, error.denied ? "адрес недоступен из среды: " + error.message : "узел не найден");
    }
    stats.allowed++;
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name)) headers[name] = value;
    headers.host = url.host;
    const posting = verdict.kind === "read" && req.method === "POST";
    if (verdict.kind === "read") { if (!posting) delete headers["content-length"]; delete headers.cookie; delete headers.authorization; }
    const upstream = http.request({host: target, port, method: req.method, path: url.pathname + url.search, headers, timeout: 60000}, answer => {
      const out = {};
      for (const [name, value] of Object.entries(answer.headers)) if (!HOP.has(name)) out[name] = value;
      res.writeHead(answer.statusCode, out);
      if (policy.receiveBytes) answer.on("data", chunk => { if (received(chunk, () => { answer.destroy(); res.destroy(); })) res.write(chunk); }).on("end", () => res.end());
      else answer.pipe(res);
    });
    upstream.on("timeout", () => upstream.destroy(Error("timeout")));
    upstream.on("error", () => { if (!res.headersSent) fail(502, "узел не отвечает"); else res.destroy(); });
    if (verdict.kind === "read" && !posting) { req.resume(); upstream.end(); } else req.pipe(upstream);
  });

  server.on("connect", async (req, client, head) => {
    client.on("error", () => {});
    const refuse = (status, text) => client.end("HTTP/1.1 " + status + " Denied\r\ncontent-type: text/plain; charset=utf-8\r\nconnection: close\r\n\r\nskeeks-ai: " + text + "\n");
    const match = /^(\[[0-9a-f:.]+\]|[^:]+):(\d{1,5})$/i.exec(req.url || "");
    if (!match) return refuse(400, "ожидается узел:порт");
    const host = match[1].replace(/^\[|\]$/g, ""), port = Number(match[2]);
    const verdict = decide(policy, host, port);
    if (verdict.kind === "deny") { deny(host, port, verdict.why); return refuse(403, "адрес недоступен из среды: " + verdict.why); }
    if (verdict.kind === "read" && !(policy.readPorts ?? [443]).includes(port)) { deny(host, port, "порт"); return refuse(403, "на узлы, открытые только на чтение, разрешён порт 443"); }
    if (verdict.kind === "read" && total.bytes >= policy.readUploadBytesPerRun) { deny(host, port, "исчерпан объём отправки"); return refuse(403, "исчерпан объём отправки на узлы, открытые только на чтение"); }
    let target;
    try { target = await address(host, port); } catch (error) {
      deny(host, port, error.denied ? error.message : "имя не найдено");
      return refuse(error.denied ? 403 : 502, error.denied ? "адрес недоступен из среды: " + error.message : "узел не найден");
    }
    const upstream = net.connect({host: target, port});
    sockets.add(upstream);
    const close = () => { sockets.delete(upstream); upstream.destroy(); client.destroy(); };
    upstream.setTimeout(600000, close);
    let connected = false;
    upstream.on("error", () => { if (connected) close(); else { sockets.delete(upstream); refuse(502, "узел не отвечает"); } });
    upstream.on("connect", () => {
      connected = true;
      stats.allowed++;
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (verdict.kind === "full") {
        if (head?.length) upstream.write(head);
        client.pipe(upstream);
      } else {
        // Reading only: count what the environment sends and cut the tunnel when a budget is spent.
        let sent = 0;
        const forward = chunk => {
          sent += chunk.length;
          stats.readBytesSent += chunk.length;
          total.bytes += chunk.length;
          if (sent > policy.readUploadBytesPerConnection || total.bytes > policy.readUploadBytesPerRun) {
            deny(host, port, "превышен объём отправки");
            return close();
          }
          if (!upstream.write(chunk)) { client.pause(); upstream.once("drain", () => client.resume()); }
        };
        if (head?.length) forward(head);
        client.on("data", forward);
        client.on("end", () => upstream.end());
      }
      if (policy.receiveBytes) upstream.on("data", chunk => { if (received(chunk, close)) client.write(chunk); });
      else upstream.pipe(client);
    });
    client.on("close", close);
    upstream.on("close", close);
  });
  server.on("clientError", (error, socket) => socket.destroy());
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });

  return {
    stats,
    listen: target => new Promise((resolve, reject) => { server.once("error", reject); server.listen(target, () => resolve(server.address())); }),
    close: () => new Promise(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}
