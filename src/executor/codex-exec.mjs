import {homeEnv} from "../folder/index.mjs";

// Project half of Codex. There is no listener. The only inherited data are
// the draft, its read-only mounts and the network policy of this launch.
export async function runExecServer({sandbox, spec, signal, command, post, controller}) {
  if (!sandbox.isolated || !spec.draftDir || !spec.projectId || !spec.runId) throw Error("missing project");
  const child = await sandbox.run({
    draftDir: spec.draftDir, projectDir: spec.projectDir, gitDir: spec.gitDir,
    projectId: spec.projectId, runId: "exec-" + spec.runId, signal, gateway: false,
    limits: spec.limits, sent: spec.sent, network: spec.network === false ? false : {},
    command, args: ["exec-server", "--listen", "stdio", "--concurrent-requests", "8"],
    env: ctx => ({...homeEnv(ctx, ctx.tmpDir), CODEX_HOME: "/tmp/codex"}),
  });
  let closing = false, index = 0, used = false;
  const fail = () => { if (!closing) controller.abort(); };
  child.stderr.resume();
  child.stdin.on("error", fail);
  child.done.then(fail, fail);
  const pumping = (async () => {
    for await (const chunk of child.stdout) {
      for (let i = 0; i < chunk.length && !closing; i += 262144) {
        const exec = chunk.subarray(i, i + 262144).toString("base64");
        const response = await post("/reply", JSON.stringify({index: ++index, exec}));
        await response.body?.cancel();
        if (!response.ok) throw Error("exec transport");
        used = true;
      }
    }
  })().catch(fail);
  return {
    get used() { return used; },
    write(data) {
      if (!data || data.length > 524288 || signal.aborted) throw Error("exec input");
      return new Promise((resolve, reject) => child.stdin.write(Buffer.from(data, "base64"), err => err ? reject(err) : resolve()));
    },
    async close() {
      closing = true;
      controller.abort();
      child.stdin.end();
      child.kill();
      await child.done;
      await pumping;
    },
  };
}
