import net from "node:net";
import {createInterface} from "node:readline";

// The only exec environment selectable in this app-server is the project.
// The helper just connects its stdio to one socket of the launch, in the
// gateway sandbox. It receives neither an executable nor a path from the job.
export function projectLink(send, abort) {
  let peer;
  const server = net.createServer(socket => {
    if (peer) return socket.destroy();
    peer = socket;
    socket.on("data", chunk => send({exec: chunk.toString("base64")}));
    socket.on("error", abort);
  });
  return {
    service: {
      name: "project",
      listen: path => new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(path, resolve);
      }),
      close() { peer?.destroy(); server.close(); },
    },
    receive(data) {
      if (!peer || peer.destroyed || typeof data !== "string" || data.length > 524288 || peer.writableLength > 8388608)
        return abort();
      peer.write(Buffer.from(data, "base64"));
    },
  };
}

export function prepareApp(built, ctx) {
  const port = Number(new URL(ctx.services.project.url).port);
  const bridge = "const s=require('node:net').connect(" + port + ",'127.0.0.1');process.stdin.pipe(s).pipe(process.stdout);s.on('close',()=>process.exit(0))";
  built.args = ["app-server"];
  built.files["environments.toml"] = [
    "include_local = false", 'default = "project"', "[[environments]]", 'id = "project"',
    "program = " + JSON.stringify(ctx.node), "args = " + JSON.stringify(["-e", bridge]),
    'cwd = "/work"', "",
  ].join("\n");
  built.files["config.toml"] = 'web_search = "disabled"\n' + built.files["config.toml"]
    .replace("[features]", '[shell_environment_policy]\ninherit = "none"\n[features]\nmulti_agent = false\nmulti_agent_v2 = false\ncomputer_use = false\nshell_snapshot = false');
}

// Each app-server owns exactly one turn. Require positive confirmation of
// the remote cwd and absence of the local environment before supplying text.
export async function driveApp(launch, start, report) {
  const {session, model, effort, prompt} = start;
  const environment = {environmentId: "project", cwd: "/work"};
  let threadId, turnId, stage = "initialize", ended = false, calls = 0, last = 0;
  let timer;
  const write = data => launch.stdin.write(JSON.stringify(data) + "\n");
  function ask(id, method, params) {
    clearTimeout(timer);
    timer = setTimeout(() => launch.kill("timeout"), 45000);
    stage = method;
    write({id, method, params});
  }
  function stop(ok) {
    clearTimeout(timer);
    ended = true;
    if (!ok) report({type: "error", message: "Codex не завершил этап " + stage + "."});
    launch.stdin.end();
    timer = setTimeout(() => launch.kill(), 5000);
  }
  const lines = createInterface({input: launch.stdout, crlfDelay: Infinity});
  ask(1, "initialize", {clientInfo: {name: "skeeks_ai_runner", version: "1"}, capabilities: {experimentalApi: true}});
  try {
    for await (const line of lines) {
      if (ended) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id != null && msg.method) {
        // Never grant permission or supply a credential on an unsolicited request.
        write({id: msg.id, error: {code: -32601, message: "Not available in this run"}});
        continue;
      }
      const result = msg.result, p = msg.params;
      if (msg.id != null) {
        if (msg.error) { stop(false); continue; }
        switch (msg.id) {
          case 1:
            write({method: "initialized", params: {}});
            ask(2, "environment/status", {environmentId: "local"});
            break;
          case 2:
            if (result?.status !== "unknown") { stop(false); break; }
            ask(3, "environment/info", {environmentId: "project"});
            break;
          case 3: {
            if (!["file:///work", "/work", "file:///work/"].includes(result?.cwd)) { stop(false); break; }
            // The project process already runs in the executor's Linux sandbox.
            const options = {model, cwd: "/work", approvalPolicy: "never", sandbox: "danger-full-access"};
            if (session) ask(4, "thread/resume", {...options, threadId: session});
            else ask(4, "thread/start", {...options, environments: [environment], allowProviderModelFallback: false});
            break;
          }
          case 4:
            threadId = result?.thread?.id;
            if (!threadId || (session && session !== threadId) || result.model !== model) { stop(false); break; }
            report({type: "session", id: threadId});
            ask(5, "turn/start", {threadId, model, ...(effort ? {effort} : {}), environments: [environment],
              input: [{type: "text", text: prompt, text_elements: []}]});
            break;
          case 5:
            clearTimeout(timer);
            turnId = result?.turn?.id;
            if (!turnId) stop(false);
            break;
          default: stop(false);
        }
        continue;
      }
      if (!threadId || p?.threadId !== threadId || !turnId || (p.turnId && p.turnId !== turnId)) continue;
      if (msg.method === "thread/tokenUsage/updated" && p.tokenUsage?.total) {
        const t = p.tokenUsage.total;
        if (t.inputTokens > last) { last = t.inputTokens; calls++; }
        report({type: "usage", sessionTotals: true, input: t.inputTokens, cached: t.cachedInputTokens,
          output: t.outputTokens, calls});
      }
      if (msg.method === "item/started" || (msg.method === "item/completed" && p.item?.type === "fileChange" && p.item.status === "completed")) {
        const label = {commandExecution: "Выполняю команду", fileChange: msg.method === "item/completed" ? "Файлы изменены" : null, mcpToolCall: "Вызываю инструмент"}[p.item?.type];
        if (label) report({type: "tool", label});
      }
      if (msg.method === "item/completed" && p.item?.type === "agentMessage" && p.item.text)
        report({type: "message", text: p.item.text});
      if (msg.method === "turn/completed" && p.turn?.id === turnId) stop(p.turn.status === "completed");
    }
    if (!ended) report({type: "error", message: "Прервано соединение с Codex на этапе " + stage + "."});
  } finally { clearTimeout(timer); }
}
