import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import {PassThrough, Readable} from "node:stream";
import {createInterface} from "node:readline";
import {runExecServer} from "./codex-exec.mjs";

// The gateway runs an official agent, never a provider-compatible API. The only calls
// coming back are MCP requests of this launch. The existing MCP dispatcher owns rights.
export function remoteAdapter(auth) {
  return {
    personal: true, commands: auth.execServer ? "native" : "apart", remote: (mcp, sandbox) => ({
      async run(spec) {
        if (!sandbox.isolated || !spec.pass) throw Object.assign(Error("Для подписки нужна закрытая среда и метка CRM."), {engineFailure: true});
        const ctx = {mode: "remote", isolated: true, workDir: "/work", engineDir: "/engine", tmpDir: "/tmp",
          projectDir: spec.projectDir ? "/project" : null, git: !!spec.gitDir, services: {mcp: {url: ""}}};
        await spec.setup(ctx);
        const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
        const started = Date.now(), controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, spec.signal, AbortSignal.timeout(spec.limits.timeoutSeconds * 1000)]);
        const done = (async () => {
          let code = 1, connected = false, project;
          try {
            const headers = {"content-type": "application/json", authorization: "Bearer " + (await readFile(auth.keyFile, "utf8")).trim(),
              "x-skeeks-ai-pass": spec.pass, "x-skeeks-ai-request": randomBytes(16).toString("hex")};
            const post = (suffix, body) => fetch(auth.url + suffix, {method: "POST", redirect: "error", headers, body, signal});
            let body = "";
            stdin.setEncoding("utf8");
            for await (const chunk of stdin) body += chunk;
            if (signal.aborted) throw Error("cancelled");
            const response = await post("", body);
            if (!response.ok) {
              await response.body?.cancel();
              throw Error("status");
            }
            connected = true;
            if (auth.execServer) project = await runExecServer({sandbox, spec, signal, command: auth.execServer, post, controller});
            const lines = createInterface({input: Readable.fromWeb(response.body), crlfDelay: Infinity});
            lines.on("error", () => lines.close());
            let finished = false;
            for await (const line of lines) {
              if (finished) throw Error("trailing data");
              const item = JSON.parse(line);
              if (item.done) { code = item.ok && (!project || project.used) ? 0 : 1; finished = true; continue; }
              if (typeof item.exec === "string") {
                if (!project) throw Error("unexpected exec-server");
                await project.write(item.exec);
                continue;
              }
              if (item.rpc) {
                // Let the MCP dispatcher answer unsupported discovery requests
                // with JSON-RPC Method not found, just as on its local transport.
                const result = await mcp.rpc(item.rpc);
                const reply = await post("/reply", JSON.stringify({seq: item.seq, result}));
                await reply.body?.cancel();
                if (!reply.ok) throw Error("reply");
              } else if (item.event) stdout.write(JSON.stringify(item.event) + "\n");
            }
          } catch {
            code = 1;
            if (!signal.aborted) stdout.write(JSON.stringify({type: "error", message: "Шлюз подписки не принял поручение или связь прервалась."}) + "\n");
          } finally {
            await project?.close();
            stdout.end(); stderr.end(); mcp.stop();
          }
          const reason = spec.signal.aborted ? "aborted" : signal.aborted ? "timeout" : "exit";
          controller.abort();
          return {ok: code === 0, code, started: connected, reason, seconds: (Date.now() - started) / 1000};
        })();
        return {ctx, stdin, stdout, stderr, done, kill: () => controller.abort()};
      },
    }),
    launch({prompt, model, effort, session, mcp}) {
      return {model, stdin: JSON.stringify({prompt, model, effort, session, tools: mcp.tools, execServer: !!auth.execServer})};
    },
    reader() { return {push: line => [JSON.parse(line)], end: () => []}; },
  };
}
