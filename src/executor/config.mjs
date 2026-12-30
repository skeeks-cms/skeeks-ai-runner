import {readFileSync, statSync} from "node:fs";
import {X509Certificate, createPrivateKey} from "node:crypto";
import {homedir} from "node:os";
import {isAbsolute, resolve, dirname, join} from "node:path";
import {normalizeWorkspaces} from "./workspace/store.mjs";
import {normalizeSandbox, hostRule} from "./sandbox/config.mjs";
import {normalizeBackup} from "./backup.mjs";
import {normalizeImages} from "./images.mjs";
import {normalizeDraw} from "./draw.mjs";
import {normalizeSites, siteHost} from "./targets.mjs";
import {normalizeWeb} from "./web-view.mjs";
import {normalizeCheck} from "./site-check.mjs";
import {normalizeTalk} from "./talk.mjs";
import {normalizeContext} from "../folder/context.mjs";
import {normalizeBlind} from "../folder/sight.mjs";

/**
 * Configuration of the executor: one JSON file (config/executor.example.json describes every field).
 * Secrets are not in this file: it names files that hold them (service.bridgeKeyFile, engines.*.ssh.identityFile).
 * Every problem is collected and reported at once, before the executor listens.
 */
export const DEFAULT_PATH = "/etc/skeeks-ai/executor.json";

export class ConfigError extends Error {
  constructor(problems) {
    super("Настройки исполнителя неполны:\n- " + problems.join("\n- "));
    this.problems = problems;
  }
}

/** Path of the configuration: --config, then SKEEKS_AI_EXECUTOR_CONFIG (only the path), then the default. */
export function configPath(argv = process.argv.slice(2), env = process.env) {
  const index = argv.indexOf("--config");
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  const inline = argv.find(a => a.startsWith("--config="));
  if (inline) return inline.slice(9);
  return env.SKEEKS_AI_EXECUTOR_CONFIG || DEFAULT_PATH;
}

export function loadConfig(path) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError([error.code === "ENOENT" ? "нет файла настроек " + path : "файл настроек " + path + " не читается как JSON: " + error.message]);
  }
  return normalize(raw, dirname(resolve(path)));
}

function expand(value, base) {
  if (typeof value !== "string" || value === "") return value;
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) value = homedir() + value.slice(1);
  return isAbsolute(value) ? value : resolve(base, value);
}

/** Groups of this process: the primary one and the supplementary ones (POSIX). */
export const processGroups = () => process.platform === "win32" ? [] : [...new Set([process.getgid?.(), ...(process.getgroups?.() ?? [])].filter(Number.isInteger))];

/**
 * What is wrong with the permissions of a secret file (POSIX), or null. Allowed: 600 — the owner only; 640 — and
 * reading by the file's group, when that group is one of the service's own (root:skai-exec 0640). Never: writing by
 * the group, any access of others, reading by a group the service is not in.
 */
export function secretModeProblem({mode, gid}, groups = processGroups()) {
  const perm = mode & 0o777;
  if (perm & 0o007) return "открыт другим пользователям (права " + perm.toString(8).padStart(3, "0") + "; нужно chmod 600 или 640 с группой службы)";
  if (perm & 0o030) return "группа может его менять (права " + perm.toString(8).padStart(3, "0") + "; нужно chmod 600 или 640)";
  if ((perm & 0o040) && !groups.includes(gid)) return "читать его может группа " + gid + ", в которой служба не состоит (нужно chmod 600 или chgrp на группу службы и chmod 640)";
  return null;
}

/** A secret file must exist, be readable and, on POSIX, closed to others (secretModeProblem). */
export function secretFile(path, label, problems) {
  try {
    const info = statSync(path);
    if (!info.isFile()) { problems.push(label + ": " + path + " не файл"); return null; }
    const mode = process.platform === "win32" ? null : secretModeProblem(info);
    if (mode) problems.push(label + ": " + path + " " + mode);
    const value = readFileSync(path, "utf8").trim();
    if (!value) { problems.push(label + ": " + path + " пуст"); return null; }
    return value;
  } catch (error) {
    problems.push(label + ": " + path + (error.code === "ENOENT" ? " не найден" : " не читается (" + error.code + ")"));
    return null;
  }
}

const LOCAL_HOSTS = ["127.0.0.1", "::1", "localhost"];

/**
 * listen.tls: {host, port, certFile, keyFile} — the HTTPS listener. The certificate (the chain, PEM) is public, the key is
 * a secret file (secretFile: 600, or 640 with the service's group). The files are read again on SIGHUP (systemctl reload).
 */
function normalizeTls(raw, base, problems) {
  if (raw === undefined || raw === null || raw === false) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) { problems.push("listen.tls — объект {host, port, certFile, keyFile}"); return null; }
  const tls = {
    host: typeof raw.host === "string" && raw.host.trim() ? raw.host.trim() : "",
    port: int(raw.port, 18765, 1, 65535, "listen.tls.port", problems),
    certFile: expand(raw.certFile, base) || "",
    keyFile: expand(raw.keyFile, base) || "",
  };
  if (!tls.host) problems.push("listen.tls.host — адрес машины, на котором служба принимает HTTPS (не 0.0.0.0: на машине есть другие службы)");
  if (!tls.certFile) problems.push("listen.tls.certFile — файл сертификата с цепочкой (PEM, fullchain.pem)");
  if (!tls.keyFile) problems.push("listen.tls.keyFile — файл закрытого ключа сертификата (PEM)");
  if (tls.certFile && tls.keyFile) {
    const read = readTls(tls, problems);
    if (read) tls.certificate = read.certificate;
  }
  return tls;
}

/**
 * Reads the certificate and the key of listen.tls: {key, cert, certificate: {subject, names, validTo, daysLeft}} or null
 * with the problem in problems. Used at start and on every reload.
 */
export function readTls(tls, problems) {
  let cert;
  try {
    cert = readFileSync(tls.certFile, "utf8");
  } catch (error) {
    problems.push("listen.tls.certFile: " + tls.certFile + (error.code === "ENOENT" ? " не найден" : " не читается (" + error.code + ")"));
    return null;
  }
  const key = secretFile(tls.keyFile, "listen.tls.keyFile", problems);
  if (!key) return null;
  let x509;
  try {
    x509 = new X509Certificate(cert);
  } catch {
    problems.push("listen.tls.certFile: " + tls.certFile + " — не сертификат PEM");
    return null;
  }
  try {
    if (!x509.checkPrivateKey(createPrivateKey(key))) { problems.push("listen.tls.keyFile не подходит к сертификату listen.tls.certFile"); return null; }
  } catch {
    problems.push("listen.tls.keyFile: " + tls.keyFile + " — не закрытый ключ PEM");
    return null;
  }
  const validTo = new Date(x509.validTo);
  const names = String(x509.subjectAltName || "").split(",").map(n => n.trim().replace(/^(DNS|IP Address):/, "")).filter(Boolean);
  return {key, cert, certificate: {subject: x509.subject.replace(/\n/g, ", "), names, validTo: validTo.toISOString(),
    daysLeft: Math.floor((validTo.getTime() - Date.now()) / 86400000)}};
}

const int = (value, fallback, min, max, label, problems) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) { problems.push(label + " — целое число от " + min + " до " + max); return fallback; }
  return value;
};

/** Settings of an engine that works in its folder (src/folder): the program, the sign-in, the network, the limits. */
function folderEngine(id, raw, config, base, problems) {
  const label = "engines." + id;
  const engine = {enabled: true, kind: raw.kind, mode: "folder", id: raw.id ?? (raw.kind === "claude" ? (raw.profile ? "claude-" + raw.profile : null) : id)};
  if (!config.workspaces) problems.push(label + ".mode «folder» требует раздел workspaces: движок работает в рабочей папке чата");
  if (raw.kind === "claude" && !/^[a-z0-9]{1,24}$/.test(String(raw.profile ?? ""))) problems.push(label + ".profile — имя профиля Claude (строчные латинские буквы и цифры)");
  if (raw.ssh !== undefined) problems.push(label + ".ssh не используется в режиме folder: программа движка запускается на машине исполнителя");
  if (raw.bin !== undefined) {
    if (typeof raw.bin !== "string" || !raw.bin) problems.push(label + ".bin — программа движка");
    else engine.bin = /[\\/]/.test(raw.bin) ? expand(raw.bin, base) : raw.bin;
  }
  for (const name of ["binArgs", "tools"]) {
    if (raw[name] === undefined) continue;
    if (!Array.isArray(raw[name]) || raw[name].some(v => typeof v !== "string")) problems.push(label + "." + name + " — список строк");
    else engine[name] = raw[name];
  }
  for (const name of ["defaultModel", "agent", "ownSandbox"]) if (typeof raw[name] === "string" && raw[name]) engine[name] = raw[name];
  if (raw.ownSandbox !== undefined && !["off", "workspace-write", "read-only"].includes(raw.ownSandbox)) problems.push(label + ".ownSandbox — off, workspace-write или read-only");
  if (raw.env !== undefined) {
    if (!raw.env || typeof raw.env !== "object" || Array.isArray(raw.env) || Object.entries(raw.env).some(([k, v]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || typeof v !== "string")) problems.push(label + ".env — объект «переменная → строка» (без ключей и токенов)");
    else if (Object.keys(raw.env).some(k => /KEY|TOKEN|SECRET|PASSWORD/i.test(k))) problems.push(label + ".env: ключи и токены не задаются в настройках — вход по подписке (auth.dir) или шлюз ключей (auth.provider)");
    else engine.env = raw.env;
  }
  if (raw.config !== undefined) {
    if (!raw.config || typeof raw.config !== "object" || Array.isArray(raw.config)) problems.push(label + ".config — объект настроек программы движка");
    else engine.config = raw.config;
  }
  const auth = raw.auth ?? {type: "none"};
  if (auth?.type === "remote") {
    const shared = config.sandbox.gateway.providers[auth.gateway];
    if (!["codex", "antigravity"].includes(id) || !shared?.gateway || !shared.baseUrl.startsWith("https://") ||
        config.sandbox.mode !== "linux" || raw.ownerUserIds?.length !== 1 || !raw.defaultModel) {
      problems.push(label + ".auth.remote — нужен личный профиль codex или antigravity, Linux, defaultModel и общий HTTPS-шлюз");
    } else engine.auth = {type: "remote", url: new URL("/v1/subscription/" + id, shared.baseUrl).href, keyFile: shared.keyFile};
    if (auth.execServer !== undefined && engine.auth) {
      if (id !== "codex" || typeof auth.execServer !== "string" || !auth.execServer.startsWith("/") || auth.execServer.includes("..") ||
          !config.sandbox.linux.readOnlyPaths.some(root => auth.execServer.startsWith(root + "/"))) {
        problems.push(label + ".auth.execServer — абсолютный путь к программе Codex в readOnlyPaths закрытой среды");
      } else engine.auth.execServer = auth.execServer;
    }
  } else if (!auth || typeof auth !== "object" || !["none", "subscription", "gateway"].includes(auth.type)) problems.push(label + ".auth.type — none, subscription, remote или gateway");
  else if (auth.type === "subscription") {
    if (typeof auth.dir !== "string" || !auth.dir) problems.push(label + ".auth.dir — папка входа движка на этой машине (в ней выполнен вход в аккаунт)");
    engine.auth = {type: "subscription", dir: expand(auth.dir, base)};
  } else if (auth.type === "gateway") {
    if (typeof auth.provider !== "string" || !config.sandbox.gateway.providers[auth.provider]) problems.push(label + ".auth.provider — имя поставщика из sandbox.gateway.providers");
    engine.auth = {type: "gateway", provider: auth.provider};
    if (auth.personalPlan === true) {
      const shared = config.sandbox.gateway.providers[auth.provider];
      if (id !== "codex" || config.sandbox.mode !== "linux" || !shared?.gateway || !shared.baseUrl.startsWith("https://") ||
          !shared.baseUrl.endsWith("/v1/executor/codex-plan") || shared.spare?.length || raw.ownerUserIds?.length !== 1 || !raw.defaultModel)
        problems.push(label + " — личная подписка Codex требует одного владельца, Linux, defaultModel и отдельного HTTPS-маршрута без резерва");
      else engine.auth.plan = {baseUrl:shared.baseUrl,keyFile:shared.keyFile};
    }
  } else engine.auth = {type: "none"};
  // The program's own cost figure is its price list (Claude Code counts by the prices of Claude): true only for a program
  // that talks to its own provider at that provider's prices. Through the gateway of another provider or by a subscription
  // it is wrong — the service then counts by its model catalog or shows no cost.
  if (raw.programCost !== undefined && typeof raw.programCost !== "boolean") problems.push(label + ".programCost — true или false (принимать ли цену, которую считает сама программа движка)");
  engine.programCost = typeof raw.programCost === "boolean" ? raw.programCost : engine.auth?.type === "none";
  if (raw.network === false) engine.network = false;
  else {
    const allow = raw.network?.allow ?? [];
    if (!Array.isArray(allow) || allow.some(host => typeof host !== "string" || !hostRule(host))) problems.push(label + ".network.allow — узлы поставщика модели с полным доступом, например api.example.com");
    else engine.network = {allow};
  }
  // Who may use the engine: the chat's owner in the main service or in `ownerService` (executor.mjs, engineFor).
  if (raw.ownerUserIds !== undefined) {
    if (!Array.isArray(raw.ownerUserIds) || raw.ownerUserIds.some(user => !Number.isSafeInteger(user) || user < 1)) problems.push(label + ".ownerUserIds — список номеров сотрудников");
    else engine.ownerUserIds = raw.ownerUserIds;
    // An empty list is «everybody with the right», of every service.
    if (engine.ownerUserIds?.length) engine.ownerService = raw.ownerService ?? config.service.id;
    if (engine.ownerService && !config.services.some(s => s.id === engine.ownerService)) problems.push(label + ".ownerService — имя сервиса из services");
  }
  if (raw.kind === "antigravity" && auth?.type !== "remote") {
    // A personal plan is one person's (the publisher's terms): without its owner's number the engine does not start at all.
    if (engine.auth?.type !== "subscription") problems.push(label + ".auth.type — только subscription: вход владельца подписки");
    if (engine.ownerUserIds?.length !== 1) problems.push(label + ".ownerUserIds — ровно один номер: личной подпиской пользуется только её владелец");
  }
  engine.context = normalizeContext(raw.context, label + ".context", problems);
  engine.blind = normalizeBlind(raw.blind, label + ".blind", problems);
  engine.idleSeconds = int(raw.idleSeconds, 1200, 5, 7200, label + ".idleSeconds", problems);
  if (raw.limits !== undefined) {
    if (!raw.limits || typeof raw.limits !== "object" || Array.isArray(raw.limits)) problems.push(label + ".limits — пределы запуска (memoryMb, cpuPercent, tasks, diskMb, fileMb)");
    else engine.limits = Object.fromEntries(Object.entries(raw.limits).filter(([k, v]) => ["memoryMb", "cpuPercent", "tasks", "diskMb", "fileMb", "tmpMb"].includes(k) && Number.isInteger(v) && v > 0));
  }
  return engine;
}

/**
 * The services SkeekS AI this executor works for (README «Несколько сервисов»): `service` (one, the old form; its name
 * is «main» unless given) and/or `services: [{id, url, bridgeKeyFile, allowedTargets, sites, maxConcurrent}]`. Where a
 * service's folders are depends on its name only, never on the order: «main» — workspaces.root, as they always were;
 * any other — <root>/services/<id>. A request is the service's whose bridge key it carries, so two services never share
 * a key, a key file or a target.
 */
const SERVICE_ID = /^[a-z][a-z0-9-]{0,23}$/;

function normalizeServices(raw, config, base, problems) {
  const items = [];
  if (raw.service !== undefined) items.push({raw: raw.service, label: "service"});
  if (raw.services !== undefined) {
    if (!Array.isArray(raw.services)) problems.push("services — список сервисов [{id, url, bridgeKeyFile, allowedTargets, maxConcurrent}]");
    else raw.services.forEach((item, index) => items.push({raw: item, label: "services[" + index + "]"}));
  }
  // Nothing at all: the old messages, every missing field named.
  if (!items.length) items.push({raw: {}, label: "service"});
  const services = [];
  for (const {raw: s, label} of items) {
    if (!s || typeof s !== "object" || Array.isArray(s)) { problems.push(label + " — объект {id, url, bridgeKeyFile, allowedTargets}"); continue; }
    const id = s.id === undefined && label === "service" ? "main" : String(s.id ?? "");
    if (!SERVICE_ID.test(id)) problems.push(label + ".id — имя сервиса: строчные латинские буквы, цифры и дефис, с буквы (например, stand; «main» — папки в самом workspaces.root)");
    const main = id === "main";
    const service = {id, main, url: "", origin: "", bridgeKeyFile: expand(s.bridgeKeyFile, base), allowedTargets: [],
      // Sites of the platform a run of this service may work with (targets.mjs).
      sites: normalizeSites(s.sites, label + ".sites", problems),
      maxConcurrent: int(s.maxConcurrent, config.runs.maxConcurrent, 1, config.runs.maxConcurrent, label + ".maxConcurrent (не больше runs.maxConcurrent)", problems),
      // «main» (the old single service) keeps the folders where they always were: nothing to move on the machine.
      root: !config.workspaces ? null : main ? config.workspaces.root : join(config.workspaces.root, "services", id)};
    try {
      const url = new URL(s.url);
      if (!["http:", "https:"].includes(url.protocol)) throw Error();
      service.url = service.origin = url.origin;
    } catch {
      problems.push(label + ".url — адрес CRM (сервиса SkeekS AI), например https://skeeks.com");
    }
    for (const target of [s.url, ...(Array.isArray(s.allowedTargets) ? s.allowedTargets : [])]) {
      try { const origin = new URL(target).origin; if (!service.allowedTargets.includes(origin)) service.allowedTargets.push(origin); } catch {}
    }
    if (s.allowedTargets !== undefined && !Array.isArray(s.allowedTargets)) problems.push(label + ".allowedTargets — список адресов");
    if (!service.bridgeKeyFile) problems.push(label + ".bridgeKeyFile — путь к файлу ключа связи с сервисом");
    else service.bridgeKey = secretFile(service.bridgeKeyFile, label + ".bridgeKeyFile", problems);
    services.push(service);
  }
  // A request is told apart by its key: the same key (or file, or target) for two services would mix them up.
  for (const [i, a] of services.entries()) {
    for (const b of services.slice(i + 1)) {
      const pair = "сервисы «" + a.id + "» и «" + b.id + "»";
      if (a.id === b.id) problems.push(pair + ": одно имя — у каждого сервиса своё (id)");
      if (a.bridgeKeyFile && a.bridgeKeyFile === b.bridgeKeyFile) problems.push(pair + ": один файл ключа связи " + a.bridgeKeyFile + " — у каждого сервиса свой ключ");
      else if (a.bridgeKey && a.bridgeKey === b.bridgeKey) problems.push(pair + ": одинаковый ключ связи в файлах " + a.bridgeKeyFile + " и " + b.bridgeKeyFile + " — у каждого сервиса свой ключ");
      const shared = a.allowedTargets.filter(t => b.allowedTargets.includes(t));
      if (shared.length) problems.push(pair + ": общая цель поручений " + shared.join(", ") + " — у каждой CRM свой сервис");
    }
  }
  // A CRM on the platform's domain would be taken for a site: the short key of a site must never be aimed at it.
  for (const a of services) for (const b of services) for (const target of b.allowedTargets) {
    const url = new URL(target);
    if (siteHost(a.sites, url.hostname, url.port ? Number(url.port) : null)) problems.push("сервис «" + a.id + "»: адрес CRM " + target + " подходит под образец sites.hosts — у сайтов платформы свой домен");
  }
  return services;
}

export function normalize(raw, base = process.cwd()) {
  const problems = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError(["файл настроек должен содержать объект JSON"]);
  const listen = raw.listen ?? {};
  const runs = raw.runs ?? {};
  const config = {
    listen: {
      host: typeof listen.host === "string" && listen.host ? listen.host : "127.0.0.1",
      port: int(listen.port, 18764, 1, 65535, "listen.port", problems),
      // Addresses allowed to call the service; empty — any that reach the listening address (keep it local then).
      allowFrom: Array.isArray(listen.allowFrom) ? listen.allowFrom.filter(a => typeof a === "string" && a.trim()).map(a => a.trim()) : [],
      // A second listener over HTTPS for the CRM on another machine (README «Связь с боевой CRM»); null — none.
      tls: null,
    },
    runs: {
      maxConcurrent: int(runs.maxConcurrent, 2, 1, 64, "runs.maxConcurrent", problems),
      heartbeatSeconds: int(runs.heartbeatSeconds, 20, 1, 300, "runs.heartbeatSeconds", problems),
      contactTimeoutSeconds: int(runs.contactTimeoutSeconds, 120, 3, 1800, "runs.contactTimeoutSeconds", problems),
      maxSteps: int(runs.maxSteps, 24, 1, 200, "runs.maxSteps", problems),
      stepTimeoutSeconds: int(runs.stepTimeoutSeconds, 600, 1, 3600, "runs.stepTimeoutSeconds", problems),
      drainSeconds: int(runs.drainSeconds, 90, 0, 3600, "runs.drainSeconds", problems),
      // An engine that has given its answer (`last`, src/folder/index.mjs) and still does not end is ended after this time.
      engineEndSeconds: int(runs.engineEndSeconds, 30, 1, 600, "runs.engineEndSeconds", problems),
      // Pauses before the repeats of an answer the service did not take (agentFinish): the run is never done again for it.
      finishRetrySeconds: finishRetries(runs.finishRetrySeconds, problems),
      // A change of a site whose answer was lost is taken for «not made» only after this time (acts.mjs).
      settleSeconds: int(runs.settleSeconds, 65, 1, 600, "runs.settleSeconds", problems),
      // The prompt by parts (prompt.mjs): a continued session of an engine gets only what changed; false — the full text every
      // run, as before. The full text comes again at least every promptFullEvery runs of a session.
      promptParts: runs.promptParts === undefined ? true : runs.promptParts === true,
      promptFullEvery: int(runs.promptFullEvery, 8, 1, 100, "runs.promptFullEvery", problems),
    },
    engines: {},
    browser: {enabled: raw.browser?.enabled !== false, playwright: raw.browser?.playwright ? expand(raw.browser.playwright, base) : "playwright",
      channel: typeof raw.browser?.channel === "string" ? raw.browser.channel : "",
      // A look at public sites (web-view.mjs): the limits of a view and of a run.
      web: normalizeWeb(raw.browser?.web, problems),
      // The check of the project's site by a program (site-check.mjs) and the number of looks of a run.
      check: normalizeCheck(raw.browser?.check, problems)},
    attachments: {python: typeof raw.attachments?.python === "string" && raw.attachments.python ? raw.attachments.python : (process.platform === "win32" ? "python" : "python3")},
    log: {level: ["debug", "info", "warn", "error"].includes(raw.log?.level) ? raw.log.level : "info"},
    // Working folders of projects and chats (src/executor/workspace); null — runs work without a folder.
    workspaces: normalizeWorkspaces(raw.workspaces, value => expand(value, base), problems),
    // The launch environment of engine commands: sandbox/config.mjs, README «Среда запуска».
    sandbox: normalizeSandbox(raw.sandbox, base, problems),
  };
  // Backups of the working folders with restic (backup.mjs): the commands backup and backup-check.
  config.backup = normalizeBackup(raw.backup, value => expand(value, base), problems, secretFile);
  if (config.backup && !config.workspaces) problems.push("backup требует раздел workspaces: копируются рабочие папки");
  config.listen.tls = normalizeTls(listen.tls, base, problems);
  if (config.listen.tls && !LOCAL_HOSTS.includes(config.listen.tls.host) && !config.listen.allowFrom.length) {
    problems.push("listen.tls.host " + config.listen.tls.host + " не локальный: задайте listen.allowFrom — адреса CRM, которым разрешено обращаться к службе");
  }
  if (listen.allowFrom !== undefined && !Array.isArray(listen.allowFrom)) problems.push("listen.allowFrom — список адресов, которым разрешено обращаться к службе");
  if (!LOCAL_HOSTS.includes(config.listen.host) && !config.listen.allowFrom.length) {
    problems.push("listen.host " + config.listen.host + " не локальный: задайте listen.allowFrom — адреса CRM, которым разрешено обращаться к службе");
  }
  if (runs.promptParts !== undefined && typeof runs.promptParts !== "boolean") problems.push("runs.promptParts — true или false (указания движку по частям)");
  if (config.runs.heartbeatSeconds * 2 > config.runs.contactTimeoutSeconds) {
    problems.push("runs.contactTimeoutSeconds должен быть не меньше двух runs.heartbeatSeconds");
  }
  config.services = normalizeServices(raw, config, base, problems);
  // The main service under its old name (the first one when none is «main»): the settings of one service keep working unchanged.
  config.service = config.services.find(s => s.main) ?? config.services[0] ?? {url: "", origin: "", bridgeKeyFile: "", allowedTargets: []};

  const engines = raw.engines ?? {};
  for (const [id, value] of Object.entries(engines)) {
    // A key is a kind or «<kind>-<profile>»: a second engine of the kind (another sign-in, a compatible provider).
    const key = /^(codex|claude|opencode|antigravity|test)(?:-([a-z0-9]{1,24}))?$/.exec(id);
    if (!key) { problems.push("engines." + id + " — неизвестный движок (codex, claude, opencode, antigravity, test или «<движок>-<профиль>»)"); continue; }
    if (!value || typeof value !== "object" || value.enabled !== true) continue;
    const engine = {...value, kind: key[1]};
    if (value.mode !== undefined && !["steps", "folder"].includes(value.mode)) problems.push("engines." + id + ".mode — steps (пошаговый) или folder (движок работает в папке)");
    if (engine.kind === "antigravity" && engine.mode !== "folder") problems.push("engines." + id + ".mode — движок antigravity работает только в папке (folder)");
    if (key[2]) { engine.id = id; if (key[1] === "claude" && engine.profile === undefined) engine.profile = key[2]; }
    if (engine.mode === "folder") {
      config.engines[id] = folderEngine(id, engine, config, base, problems);
      continue;
    }
    if (engine.ssh) engine.ssh = {...engine.ssh, identityFile: expand(engine.ssh.identityFile, base)};
    if (key[1] === "opencode") {
      engine.home = expand(engine.home, base) || undefined;
      if (typeof engine.bin === "string" && /[\\/]/.test(engine.bin)) engine.bin = expand(engine.bin, base);
    }
    if (key[1] === "claude") {
      engine.ownerUserIds = Array.isArray(engine.ownerUserIds) ? engine.ownerUserIds.filter(Number.isSafeInteger) : [];
    }
    if (engine.stepTimeoutSeconds !== undefined) engine.stepTimeoutSeconds = int(engine.stepTimeoutSeconds, undefined, 1, 3600, "engines." + id + ".stepTimeoutSeconds", problems);
    config.engines[id] = engine;
  }
  // The shared picture generator of every engine (images.mjs, the image_generate tool); null — the tool refuses.
  config.images = normalizeImages(raw.images, config.engines, value => expand(value, base), problems, secretFile);
  // Drawing for the executors of the studio that have no subscription of their own (draw.mjs); null — nobody.
  config.draw = normalizeDraw(raw.draw, config, value => expand(value, base), problems, secretFile);
  // A talk with a guest without an engine (talk.mjs); null — POST /talk answers 404, as an executor that does not know it.
  config.talk = normalizeTalk(raw.talk, config.sandbox.gateway.providers, problems);
  if (!Object.keys(config.engines).length) problems.push("engines — не включён ни один движок (enabled: true)");
  const ids = Object.entries(config.engines).map(([id, engine]) => engine.id ?? (engine.kind === "claude" ? "claude-" + engine.profile : id));
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) problems.push("engines — два движка с одним именем профиля «" + id + "»");
  if (problems.length) throw new ConfigError(problems);
  return config;
}

/** runs.finishRetrySeconds: up to 10 pauses of 0–600 s (default 5, 15, 30, 60 — under the default contact limit of 120 s). */
function finishRetries(value, problems) {
  if (value === undefined) return [5, 15, 30, 60];
  if (!Array.isArray(value) || value.length > 10 || !value.every(v => typeof v === "number" && v >= 0 && v <= 600)) {
    problems.push("runs.finishRetrySeconds — список до 10 пауз от 0 до 600 с");
    return [5, 15, 30, 60];
  }
  return value;
}
