import {homedir} from "node:os";
import {isAbsolute, resolve} from "node:path";

/**
 * The `sandbox` section of the executor settings: which launch environment runs engine commands and its
 * limits. Described in README.md, «Среда запуска». No secrets here: gateway keys are named by file paths.
 */
export const MODES = ["none", "linux"];

const expand = (value, base) => {
  if (typeof value !== "string" || value === "") return value;
  if (value === "~" || value.startsWith("~/") || value.startsWith("~\\")) value = homedir() + value.slice(1);
  return isAbsolute(value) ? value : resolve(base, value);
};

const int = (value, fallback, min, max, label, problems) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) { problems.push(label + " — целое число от " + min + " до " + max); return fallback; }
  return value;
};

const strings = (value, label, problems) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some(v => typeof v !== "string" || !v.trim())) { problems.push(label + " — список строк"); return []; }
  return value.map(v => v.trim());
};

/** A host rule: "example.com", "*.example.com", optionally ":port". Returns null for a bad rule. */
export function hostRule(text) {
  const match = /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?$/i.exec(String(text).trim());
  if (!match) return null;
  const port = match[6] ? Number(match[6]) : null;
  if (port !== null && (port < 1 || port > 65535)) return null;
  return {host: match[2].toLowerCase(), subdomains: !!match[1], port};
}

/**
 * Package indexes opened for the engines by name (sandbox.network.packageIndexes): their hosts get full access like
 * sandbox.network.allow. Default — PyPI, so an engine can install Python packages into the draft's .venv (owner's
 * decision 20.12.2026, question З0 closed: no list of allowed services for the trials); `[]` switches it off.
 */
export const DEFAULT_PACKAGE_INDEXES = ["pypi"];
export const PACKAGE_INDEXES = {
  pypi: ["pypi.org", "files.pythonhosted.org"],
  npm: ["registry.npmjs.org"],
};

export function normalizeSandbox(raw, base, problems) {
  const s = raw ?? {};
  if (typeof s !== "object" || Array.isArray(s)) { problems.push("sandbox — объект настроек среды запуска"); return normalizeSandbox({}, base, []); }
  const mode = s.mode === undefined ? "none" : s.mode;
  if (!MODES.includes(mode)) problems.push("sandbox.mode — одна из сред: " + MODES.join(", "));
  const requireIsolation = s.requireIsolation === true;
  if (requireIsolation && mode === "none") {
    problems.push("sandbox.mode «none» запрещён настройкой sandbox.requireIsolation: на рабочей установке команды движков запускаются только в закрытой среде (sandbox.mode: linux)");
  }
  const limits = s.limits ?? {};
  const network = s.network ?? {};
  const linux = s.linux ?? {};
  const gateway = s.gateway ?? {};
  const rules = (list, label) => strings(list, label, problems).map(text => {
    const rule = hostRule(text);
    if (!rule) problems.push(label + ": «" + text + "» — имя узла, например example.com, *.example.com или example.com:8443");
    return rule;
  }).filter(Boolean);
  if (network.internet !== undefined && !["read", "off"].includes(network.internet)) problems.push("sandbox.network.internet — read или off");
  const indexes = network.packageIndexes === undefined ? DEFAULT_PACKAGE_INDEXES : strings(network.packageIndexes, "sandbox.network.packageIndexes", problems);
  for (const name of indexes) if (!PACKAGE_INDEXES[name]) problems.push("sandbox.network.packageIndexes: «" + name + "» — одно из " + Object.keys(PACKAGE_INDEXES).join(", "));

  const config = {
    mode: MODES.includes(mode) ? mode : "none",
    requireIsolation,
    // Defaults of one launch; a caller may lower them, never raise above these.
    limits: {
      timeoutSeconds: int(limits.timeoutSeconds, 3600, 1, 7200, "sandbox.limits.timeoutSeconds", problems),
      memoryMb: int(limits.memoryMb, 3072, 16, 1048576, "sandbox.limits.memoryMb", problems),
      cpuPercent: int(limits.cpuPercent, 200, 1, 6400, "sandbox.limits.cpuPercent", problems),
      tasks: int(limits.tasks, 256, 4, 65536, "sandbox.limits.tasks", problems),
      // Size of the draft folder: checked while the command runs (the machine has no per-project disk quota).
      diskMb: int(limits.diskMb, 2048, 1, 1048576, "sandbox.limits.diskMb", problems),
      fileMb: int(limits.fileMb, 50, 1, 1048576, "sandbox.limits.fileMb", problems),
      tmpMb: int(limits.tmpMb, 256, 1, 65536, "sandbox.limits.tmpMb", problems),
      diskCheckSeconds: int(limits.diskCheckSeconds, 5, 1, 600, "sandbox.limits.diskCheckSeconds", problems),
    },
    network: {
      // Hosts with full access (sending allowed): model providers reached without the gateway, package registries.
      allow: [...rules(network.allow, "sandbox.network.allow"), ...indexes.flatMap(name => PACKAGE_INDEXES[name] ?? []).map(hostRule)],
      packageIndexes: indexes.filter(name => PACKAGE_INDEXES[name]),
      // Hosts never reachable, whatever the run asks (the CRM, internal names).
      deny: rules(network.deny, "sandbox.network.deny"),
      // Other hosts: "read" — reading only (owner decision 19.12.2026, item 7), "off" — unreachable.
      internet: network.internet === "off" ? "off" : "read",
      // Ports of HTTPS tunnels to hosts open for reading only.
      readPorts: Array.isArray(network.readPorts) && network.readPorts.every(p => Number.isInteger(p) && p > 0 && p < 65536) ? network.readPorts : [443],
      readUrlLength: int(network.readUrlLength, 2048, 64, 65536, "sandbox.network.readUrlLength", problems),
      readUploadBytesPerConnection: int(network.readUploadBytesPerConnection, 65536, 4096, 1073741824, "sandbox.network.readUploadBytesPerConnection", problems),
      readUploadBytesPerRun: int(network.readUploadBytesPerRun, 2097152, 4096, 1073741824, "sandbox.network.readUploadBytesPerRun", problems),
      // Private and local addresses are refused unless named here ("127.0.0.1:8080"); for tests and local stands only.
      allowPrivate: strings(network.allowPrivate, "sandbox.network.allowPrivate", problems),
    },
    gateway: {providers: {}},
    linux: {
      bwrap: typeof linux.bwrap === "string" && linux.bwrap ? linux.bwrap : "/usr/bin/bwrap",
      systemdRun: typeof linux.systemdRun === "string" && linux.systemdRun ? linux.systemdRun : "systemd-run",
      systemctl: typeof linux.systemctl === "string" && linux.systemctl ? linux.systemctl : "systemctl",
      // "user" — units of the executor user's own systemd manager, every project under the executor user.
      // "system" — units of the system manager started by the root helper under the project's own user.
      manager: linux.manager === "system" ? "system" : "user",
      helper: strings(linux.helper, "sandbox.linux.helper", problems),
      slice: typeof linux.slice === "string" && /^[a-z0-9-]{1,40}$/.test(linux.slice) ? linux.slice : "skai",
      runtimeDir: linux.runtimeDir ? expand(linux.runtimeDir, base) : "",
      readOnlyPaths: strings(linux.readOnlyPaths, "sandbox.linux.readOnlyPaths", problems).map(p => expand(p, base)),
      etcPaths: linux.etcPaths === undefined ? null : strings(linux.etcPaths, "sandbox.linux.etcPaths", problems),
      path: typeof linux.path === "string" && linux.path ? linux.path : "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      protectGit: linux.protectGit !== false,
      nestedUserNamespaces: linux.nestedUserNamespaces === true,
    },
  };
  if (linux.manager !== undefined && !["user", "system"].includes(linux.manager)) problems.push("sandbox.linux.manager — user или system");
  if (config.mode === "linux" && config.linux.manager === "system" && !config.linux.helper.length) {
    problems.push("sandbox.linux.manager «system» требует sandbox.linux.helper — команду привилегированного помощника (ops/sandbox/skeeks-ai-sandbox-helper.sh)");
  }
  if (gateway.providers !== undefined && (typeof gateway.providers !== "object" || Array.isArray(gateway.providers) || !gateway.providers)) {
    problems.push("sandbox.gateway.providers — объект «имя поставщика → настройки»");
  } else {
    for (const [name, value] of Object.entries(gateway.providers ?? {})) {
      const label = "sandbox.gateway.providers." + name;
      if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) { problems.push(label + " — имя из строчных латинских букв, цифр и дефиса"); continue; }
      let baseUrl = null;
      try {
        const url = new URL(value?.baseUrl);
        if (!["http:", "https:"].includes(url.protocol)) throw Error();
        baseUrl = url.href.replace(/\/+$/, "");
      } catch { problems.push(label + ".baseUrl — адрес поставщика модели"); }
      const auth = value?.auth ?? "bearer";
      if (!["bearer", "x-api-key"].includes(auth)) problems.push(label + ".auth — bearer или x-api-key");
      if (typeof value?.keyFile !== "string" || !value.keyFile) problems.push(label + ".keyFile — путь к файлу ключа поставщика");
      // Where the supplier tells what is left on the account (limits-check.mjs): DeepSeek documents it, another one is named here; false — not asked.
      let balanceUrl = null;
      if (value?.balanceUrl === undefined) balanceUrl = baseUrl && new URL(baseUrl).origin === "https://api.deepseek.com" ? "https://api.deepseek.com/user/balance" : null;
      else if (value.balanceUrl !== false) {
        try { const url = new URL(value.balanceUrl); if (baseUrl && url.origin === new URL(baseUrl).origin && !url.username && !url.password) balanceUrl = url.href; } catch {}
        if (!balanceUrl) problems.push(label + ".balanceUrl — адрес остатка на счёте на том же узле, что baseUrl (ключ не уходит на другой адрес), или false");
      }
      // `gateway: true` — not a supplier but the studio's own gateway (skeeks-ai-gateway): the key is this machine's, every request carries the pass of its run and a
      // number of its own; `spare` — other gateways of the same kind, asked when the first one is away.
      const shared = value?.gateway === true, spare = [];
      if (value?.gateway !== undefined && typeof value.gateway !== "boolean") problems.push(label + ".gateway — true, если baseUrl указывает на шлюз студии (skeeks-ai-gateway)");
      if (value?.spare !== undefined && (!shared || !Array.isArray(value.spare) || value.spare.length > 3)) problems.push(label + ".spare — до трёх адресов запасных шлюзов, только вместе с gateway: true");
      else for (const address of value?.spare ?? []) {
        try { const url = new URL(address); if (!["http:", "https:"].includes(url.protocol)) throw Error(); spare.push(url.href.replace(/\/+$/, "")); } catch { problems.push(label + ".spare — адреса вида https://узел:порт/v1/executor/<поставщик>"); }
      }
      if (shared) {
        for (const address of [baseUrl, ...spare].filter(Boolean)) {
          const url = new URL(address);
          if (url.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) problems.push(label + ": ключ шлюза между машинами уходит только по https");
        }
        if (baseUrl && value.balanceUrl === undefined) balanceUrl = baseUrl + "/balance";
      }
      if (baseUrl && typeof value?.keyFile === "string" && value.keyFile) {
        config.gateway.providers[name] = {baseUrl, auth, keyFile: expand(value.keyFile, base), ...(balanceUrl ? {balanceUrl} : {}), ...(shared ? {gateway: true, spare} : {})};
      }
    }
  }
  return config;
}
