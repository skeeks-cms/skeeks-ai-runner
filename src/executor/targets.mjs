import http from "node:http";
import https from "node:https";
import {lookup as dnsLookup} from "node:dns";
import {hostRule} from "./sandbox/config.mjs";
import {isPrivateAddress} from "./sandbox/egress.mjs";

/**
 * Targets of a run: where its tools may work and with what key (README, «Цели поручения»).
 *
 *   crm   the CRM of the service, with the rights of the employee: an address from the settings (service.url, allowedTargets);
 *   site  one site of the platform, its content only: https on a direct subdomain of a domain from service.sites.hosts.
 *
 * Every target has a key of its own, sent to its own address only. The link key of the run is none of them: it opens the
 * bridge of the service. No request follows a redirect, a site is never looked for on an internal address.
 */
export const KINDS = ["crm", "site"];
const KEY = /^[\x21-\x7e]{16,512}$/;

/**
 * service.sites: {hosts: ["*.sites.example.com"], stand: false}. A pattern covers one label only. `stand` (a stand on this
 * computer, never a production one) also allows http, a port and addresses of this machine and the local network.
 */
export function normalizeSites(raw, label, problems) {
  if (raw === undefined || raw === null) return {rules: [], stand: false};
  if (typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.hosts ?? [])) { problems.push(label + " — объект {hosts: [\"*.sites.example.com\"], stand}"); return {rules: [], stand: false}; }
  if (raw.stand !== undefined && typeof raw.stand !== "boolean") problems.push(label + ".stand — true или false (true — только для стенда: http, порты и локальные адреса)");
  const stand = raw.stand === true;
  const rules = (raw.hosts ?? []).map(text => {
    const rule = hostRule(text);
    if (!rule?.subdomains || (!stand && (rule.port !== null || !rule.host.includes(".")))) {
      problems.push(label + ".hosts: «" + text + "» — образец поддоменов платформы, например *.sites.example.com");
      return null;
    }
    return rule;
  }).filter(Boolean);
  return {rules, stand};
}

/** Whether a host is a direct subdomain of one of the patterns. */
export const siteHost = (sites, host, port = null) => sites.rules.some(rule => host.endsWith("." + rule.host) && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host.slice(0, -rule.host.length - 1))
  && (rule.port === null || rule.port === port));

/** The origin of a target of `service` when it is allowed, else throws {status, message}. */
function originOf(kind, value, service) {
  const refuse = (status, message) => Object.assign(Error(message), {status});
  let url;
  try { url = new URL(value); } catch { throw refuse(400, "Некорректная цель поручения."); }
  if (kind === "crm") {
    if (!service.allowedTargets.includes(url.origin)) throw refuse(422, "Цель поручения не разрешена настройками исполнителя.");
    return url.origin;
  }
  const sites = service.sites ?? {rules: [], stand: false};
  if (!sites.rules.length) throw refuse(422, "Работа с сайтами не настроена на исполнителе (service.sites.hosts).");
  const plain = !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  const port = url.port ? Number(url.port) : null;
  if (!plain || !(url.protocol === "https:" || (sites.stand && url.protocol === "http:")) || (port !== null && !sites.stand) || !siteHost(sites, url.hostname, port)) {
    throw refuse(422, "Адрес сайта не относится к платформе сайтов, разрешённой настройками исполнителя.");
  }
  return url.origin;
}

/**
 * The targets of a delivery: [{kind, url, key}]. Contracts 2 and 3 — `targets`, possibly empty; contract 1 — one `target` of the CRM
 * whose key is the run's only key (`token`).
 */
export function deliveryTargets(d, token, service) {
  const bad = message => Object.assign(Error(message), {status: 400});
  if (d.version === 1) {
    const target = d.target ?? {};
    if (target.kind === "crm") return [{kind: "crm", url: originOf("crm", target.url, service), key: token}];
    try { new URL(target.url); } catch { throw bad("Некорректная цель поручения."); }
    throw Object.assign(Error("Цель вида «" + target.kind + "» пока не поддерживается."), {status: 422});
  }
  if (!Array.isArray(d.targets) || d.targets.length > KINDS.length) throw bad("Некорректный список целей поручения.");
  const seen = new Set([token]), kinds = new Set();
  return d.targets.map(target => {
    if (!target || !KINDS.includes(target.kind)) throw Object.assign(Error("Цель вида «" + target?.kind + "» не поддерживается."), {status: 422});
    if (kinds.has(target.kind)) throw bad("Две цели одного вида.");
    // One key for two doors is what this contract is against.
    if (typeof target.key !== "string" || !KEY.test(target.key) || seen.has(target.key)) throw bad("Некорректный ключ цели «" + target.kind + "».");
    kinds.add(target.kind); seen.add(target.key);
    return {kind: target.kind, url: originOf(target.kind, target.url, service), key: target.key};
  });
}

/** *.localhost is this computer (RFC 6761); not every system's resolver knows. */
const localName = host => host === "localhost" || host.endsWith(".localhost");

/**
 * The address of a site is looked up here, and the connection goes to the address that was checked: a name that points inside
 * is refused, whatever it pointed to a moment before.
 */
const guarded = stand => (hostname, options, callback) => {
  const give = list => options.all ? callback(null, list) : callback(null, list[0].address, list[0].family);
  if (stand && localName(hostname)) return give([{address: "127.0.0.1", family: 4}]);
  dnsLookup(hostname, {...options, all: true}, (error, list) => {
    if (error) return callback(error);
    if (!list.length || (!stand && list.some(item => isPrivateAddress(item.address)))) return callback(Object.assign(new Error("Имя сайта указывает на внутренний адрес: запрос не отправлен."), {code: "EPRIVATE"}));
    give(list);
  });
};

/** fetch() for a site of the platform: the guarded lookup, a size limit, no redirect is followed. Resolves with a Response. */
export function siteFetch(url, {method = "GET", headers = {}, body, timeoutMs = 20000, maxBytes = 30 * 1048576, stand = false} = {}) {
  url = new URL(url);
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(body);
    const request = (url.protocol === "https:" ? https : http).request(url, {method, agent: false, lookup: guarded(stand), signal: AbortSignal.timeout(timeoutMs),
      headers: {...headers, ...(payload ? {"content-length": payload.length} : {})}}, answer => {
      if (answer.statusCode >= 300 && answer.statusCode < 400) {
        request.destroy();
        return reject(Object.assign(new Error("Сайт перенаправляет на другой адрес — переход не выполняется."), {redirect: true, status: answer.statusCode}));
      }
      const chunks = [];
      let size = 0;
      answer.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) { request.destroy(); reject(new Error("Ответ сайта слишком большой.")); } else chunks.push(chunk);
      });
      answer.on("error", reject);
      answer.on("end", () => resolve(new Response([204, 205].includes(answer.statusCode) ? null : Buffer.concat(chunks),
        {status: answer.statusCode, headers: {"content-type": String(answer.headers["content-type"] ?? "")}})));
    });
    request.on("error", error => reject(error.name === "AbortError" || error.name === "TimeoutError" ? Object.assign(new Error("Сайт не ответил за " + Math.round(timeoutMs / 1000) + " с."), {timeout: true})
      : error.code === "EPRIVATE" ? error : Object.assign(new Error("Сайт недоступен (" + (error.code || "нет связи") + ")."), {cause: error})));
    request.end(payload ?? undefined);
  });
}
