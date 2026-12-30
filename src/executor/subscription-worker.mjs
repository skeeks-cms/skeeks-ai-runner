import net from "node:net";
import http from "node:http";
import {randomBytes} from "node:crypto";
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {createFolderEngine} from "../folder/index.mjs";
import {loginIn, loginBack} from "./login.mjs";
import {driveApp, prepareApp, projectLink} from "./codex-app.mjs";

// The local program receives a fresh MCP bearer. No keys or addresses from
// the executor are forwarded. Only the run's dispatcher can carry out a tool.
function relay(call) {
  const token = randomBytes(32).toString("hex");
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + token) return res.writeHead(401).end();
    if (req.method !== "POST" || req.url !== "/mcp") return res.writeHead(405, {allow: "POST"}).end();
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4000000) throw Error();
      }
      const rpc = JSON.parse(body);
      if (rpc.id == null) return res.writeHead(202).end();
      const result = await call(rpc);
      res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(result));
    } catch { res.writeHead(502).end(); }
  });
  return {token, service: {name: "mcp",
    listen: path => new Promise((resolve, reject) => { server.once("error", reject); server.listen(path, resolve); }),
    close: () => { server.close(); server.closeAllConnections(); },
  }};
}

export function usageCounter(before = {}) {
  const totals = {input: 0, cached: 0, output: 0, calls: 0};
  return event => {
    for (const k of ["input", "cached", "output"]) {
      const n = Number(event[k]) || 0;
      totals[k] = event.sessionTotals ? Math.max(totals[k], n - (before?.[k] ?? 0)) : totals[k] + n;
    }
    const calls = event.calls ?? 1;
    totals.calls = event.sessionTotals ? Math.max(calls, totals.calls) : totals.calls + calls;
    return {...totals};
  };
}

export async function turn({sandbox, config, root, start, send, call, signal, link}) {
  const {kind, session, model, effort, prompt, tools, chat, run, server, owner} = start;
  const profile = Object.hasOwn(config.profiles, start.profile) && config.profiles[start.profile];
  if (!profile || profile.engine !== kind || profile.owner !== owner || profile.service !== start.service ||
      profile.server !== server || !/^[a-z][a-z0-9-]{0,23}$/.test(start.profile)) throw Error("profile");
  const options = config.engines[kind];
  const native = start.execServer === true;
  if (native && (kind !== "codex" || profile.execServer !== true || start.service !== null)) throw Error("scope");
  if (!sandbox.isolated || !["codex", "antigravity"].includes(kind) || options?.auth?.type !== "subscription" ||
      !Number.isSafeInteger(chat) || chat < 1 || !Number.isSafeInteger(run) || run < 1 ||
      !/^[a-z][a-z0-9-]{0,23}$/.test(server) || !Number.isSafeInteger(owner) || owner < 1 ||
      (start.service === null && options.ownerUserIds?.length && !options.ownerUserIds.includes(owner)) ||
      (model !== options.defaultModel && !(kind === "antigravity" && typeof model === "string" &&
        /^gemini-[a-z0-9.-]{1,70}$/.test(model) && Array.isArray(profile.models) && profile.models.includes(model))) || (session && !/^[a-zA-Z0-9_-]{1,120}$/.test(session))) throw Error("scope");
  const auth = start.service === null ? options.auth : {type: "subscription", dir: join(root, "accounts", start.profile)};
  const engine = await createFolderEngine(kind, {...options, auth, ownSandbox: "read-only"});
  const folder = join(root, "sessions", start.profile, server, String(owner), String(start.service), String(chat), kind);
  const home = join(folder, kind);
  await mkdir(home, {recursive: true, mode: 0o700});
  const work = await mkdtemp(join(root, "empty-"));
  const mcp = relay(call);
  // The missing unified token and a remaining migration marker make agy skip
  // the source login on the next launch. Treat both as one transient login.
  const clearLogin = async () => {
    const files = [...engine.loginFiles];
    if (kind === "codex") files.push("environments.toml");
    if (kind === "antigravity") files.push(".gemini/antigravity-cli/antigravity-oauth-token-unified-session");
    for (const name of files) await rm(join(home, name), {force: true});
  };
  let current = session, built, copied = [], failed = false, answered = false;
  const journal = () => current && engine.journal ? engine.journal({home, session: current, model}) : null;
  try {
    const before = (await journal())?.usage;
    if (session && engine.journal && !before) throw Error("unknown session");
    const count = usageCounter(before);
    await clearLogin();
    copied = await loginIn(engine, home);
    if (!copied.length) throw Error("login");
    const launch = await sandbox.run({
      draftDir: work, engineDir: folder, projectId: chat, runId: "subscription-" + run,
      services: native ? [mcp.service, link.service] : [mcp.service], signal, readOnlyDraft: true, gateway: false,
      network: {allow: [...options.network.allow, ...(kind === "antigravity" && profile.googleIdentity === true ? ["www.googleapis.com:443"] : [])], internet: "off"},
      limits: {...options.limits, timeoutSeconds: 7200},
      async setup(ctx) {
        built = engine.launch({ctx, home: "/engine/" + kind, session, model, effort,
          prompt: "This agent runs on the authentication host. Its local directory is empty and read-only. " +
            "For ALL project operations including file reads, edits and commands use only the skeeks MCP tools. " +
            "Use shell_run for files and commands in the actual remote workspace. Never inspect local credentials.\n\n" + prompt,
          mcp: {url: ctx.services.mcp.url + "/mcp", token: mcp.token, tools}});
        if (native) prepareApp(built, ctx);
        else if (kind === "codex") {
          built.files["config.toml"] = 'web_search = "disabled"\n' + built.files["config.toml"].replace("[features]",
            "[features]\nshell_tool = false\nunified_exec = false\nmulti_agent = false\nmulti_agent_v2 = false\ncomputer_use = false\nshell_snapshot = false");
        } else {
          const key = ".gemini/antigravity-cli/settings.json";
          const settings = JSON.parse(built.files[key]);
          settings.permissions.allow = ["mcp(skeeks/*)"];
          settings.permissions.deny.push("write_file(/work)", "read_file(/engine)");
          built.files[key] = JSON.stringify(settings);
        }
        for (const [name, content] of Object.entries(built.files)) {
          const path = join(home, name);
          await mkdir(join(path, ".."), {recursive: true, mode: 0o700});
          await writeFile(path, content, {mode: 0o600});
        }
      },
      command: () => built.command, args: () => built.args, env: () => built.env,
    });
    launch.stderr.resume();
    launch.stdin.on("error", () => {});
    if (!native) launch.stdin.end(built.stdin);
    const reader = engine.reader({model, resumed: !!session});
    function report(event) {
      if (event.type === "usage") return send({usage: count(event)});
      if (event.type === "session") current = event.id;
      if (event.type === "error") failed = true;
      if (event.type === "message" || event.type === "result") answered = true;
      if (event.type === "note") return;
      const {detail, last, ...safe} = event;
      send({event: safe});
    }
    if (native) await driveApp(launch, start, report);
    else for await (const line of createInterface({input: launch.stdout})) {
      for (const event of reader.push(line)) report(event);
    }
    const result = await launch.done;
    if (!native) for (const event of reader.end()) report(event);
    if (engine.journal && current) {
      const found = await engine.journal({home, session: current, model, since: before, launchSince: before});
      if (found?.usage) send({usage: count({...found.usage, calls: found.calls})});
    }
    return result.ok && answered && !failed;
  } finally {
    await loginBack(copied, {info() {}, warn() {}}, run);
    await clearLogin();
    await rm(work, {recursive: true, force: true});
  }
}

// systemd owns the Unix socket. There is deliberately no network listener.
export function worker(options) {
  let busy = false;
  return net.createServer(socket => {
    if (busy) return socket.destroy();
    busy = true;
    const controller = new AbortController(), pending = new Map();
    let seq = 0, task;
    const send = msg => { if (!socket.destroyed) socket.write(JSON.stringify(msg) + "\n"); };
    const call = rpc => new Promise((resolve, reject) => {
      if (controller.signal.aborted || pending.size >= 32) return reject(Error("closed"));
      pending.set(++seq, {resolve, reject});
      send({seq, rpc});
    });
    function stop() {
      controller.abort();
      for (const item of pending.values()) item.reject(Error("closed"));
      pending.clear();
    }
    const link = projectLink(send, stop);
    socket.on("error", stop);
    socket.on("close", () => { stop(); if (!task) busy = false; });
    const lines = createInterface({input: socket});
    lines.on("error", stop);
    lines.on("line", line => {
      try {
        const msg = JSON.parse(line);
        if (!task && msg.start) {
          task = turn({...options, start: msg.start, send, call, link, signal: controller.signal})
            .catch(() => false).then(ok => { send({done: true, ok}); socket.end(); busy = false; });
        } else if (msg.cancel) stop();
        else if (msg.exec !== undefined) link.receive(msg.exec);
        else {
          pending.get(msg.seq)?.resolve(msg.result);
          pending.delete(msg.seq);
        }
      } catch { socket.destroy(); }
    });
  });
}
