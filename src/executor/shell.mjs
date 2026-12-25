import {brief, homeEnv} from "../folder/index.mjs";
import {WORKSPACE_DIRS} from "../folder/antigravity.mjs";
import {cleanPath, resolveInside} from "./workspace/paths.mjs";

/**
 * Commands of an engine whose program keeps a person's sign-in beside itself (`commands: "apart"` of the adapter, antigravity.mjs): the
 * program's own shell is off, because a command of it reads the sign-in. The tool shell_run starts every command as a launch of its own
 * (sandbox.run) that has the draft, the project read-only and the draft's git, and has no folder of the engine, no key gateway and no
 * service of the executor: the sign-in, the settings and the launch tokens are not hidden there, they do not exist there.
 *
 * What lies in the draft is seen by both. A command must not leave there what the program would then run beside the sign-in: the folders
 * the program loads code from are closed for the time of a command (spec.closed). One command at a time: the closed folders are mount
 * points of one launch. The rest is as for a shell inside the program: the same programs, limits and network rules, less the hosts of the
 * model's provider; what is sent out is counted for the whole run (`sent`), not anew for every command.
 * Only in the closed environment: without isolation a command would reach everything anyway, and there is no tool.
 */
export const COMMAND_SECONDS = 120, COMMAND_MAX_SECONDS = 600;
const OUTPUT = 20000;

export const shellOf = s => s.engine?.commands === "apart" && s.options?.sandbox?.isolated === true && !!s.workspace;

export function shellTool(s, {object, note, refuse, say}) {
  const {run, workspace: ws, engine} = s;
  // Every launch of this run still working: the end of the engine's turn ends them too (folder.mjs).
  const active = new Set();
  let line = Promise.resolve();
  s.sent ??= {bytes: 0};
  s.stopCommands = () => { for (const controller of active) controller.abort(); };

  async function launch(command, dir, seconds) {
    const controller = new AbortController();
    active.add(controller);
    let output = "", dropped = 0;
    const take = chunk => { output += chunk; if (output.length > OUTPUT * 2) { dropped += output.length - OUTPUT; output = output.slice(-OUTPUT); } };
    try {
      const started = await s.options.sandbox.run({
        draftDir: ws.draftDir, projectDir: ws.projectDir, gitDir: ws.gitDir, closed: WORKSPACE_DIRS,
        projectId: run.project.id, runId: "cmd-" + run.id, gateway: false,
        limits: {...engine.limits, ...(ws.limits?.diskMb ? {diskMb: Math.min(ws.limits.diskMb, engine.limits?.diskMb ?? Infinity)} : {}), timeoutSeconds: seconds},
        signal: AbortSignal.any([controller.signal, ...(run.stepAbort?.signal ? [run.stepAbort.signal] : [])]),
        network: engine.network === false ? false : {}, sent: s.sent,
        // The folder is entered inside: whatever its name leads to, it is the environment of the command.
        command: "/bin/bash", args: ["-c", 'cd -- "$1" && exec /bin/bash -c "$0"', command, "/work" + (dir ? "/" + dir : "")],
        env: ctx => homeEnv(ctx, ctx.tmpDir),
      });
      started.stdout.setEncoding("utf8").on("data", take);
      started.stderr.setEncoding("utf8").on("data", take);
      started.stdin.on("error", () => {});
      started.stdin.end();
      const done = await started.done;
      if (output.length > OUTPUT) { dropped += output.length - OUTPUT; output = output.slice(-OUTPUT); }
      return {done, text: (dropped ? "… (начало вывода отброшено: " + dropped + " знаков)\n" : "") + output};
    } finally { active.delete(controller); }
  }

  return {
    name: "shell_run",
    description: "Выполнить команду bash в рабочей папке: python3, node, git (только чтение), ImageMagick и другие обычные программы. Возвращаются код и вывод, у длинного — его конец (" + OUTPUT + " знаков); остановленная команда так и названа. " +
      "Каждая команда — отдельный запуск: между ними остаются только файлы рабочей папки, фоновые процессы гасятся. dir — папка внутри рабочей, где её выполнить; timeout_seconds — срок, по умолчанию " + COMMAND_SECONDS + ".",
    inputSchema: object({command: {type: "string", maxLength: 20000}, dir: {type: "string", maxLength: 1024}, timeout_seconds: {type: "integer", minimum: 1, maximum: COMMAND_MAX_SECONDS}}, ["command"]),
    async call({command, dir = "", timeout_seconds: asked}) {
      if (typeof command !== "string" || !command.trim() || command.length > 20000 || command.includes("\0")) return refuse("command — команда bash до 20000 знаков.");
      const folder = cleanPath(String(dir).replace(/^\.\/|^\/work(?=\/|$)\/?/, ""), {allowRoot: true});
      const {stat} = await resolveInside(ws.draftDir, folder, {mustExist: true});
      if (folder && !stat?.isDirectory()) return refuse("dir — папка внутри рабочей; «" + folder + "» — не папка.");
      const left = Math.floor((run.deadlineAt - Date.now()) / 1000) - 5;
      if (left < 1) return refuse("Срок поручения заканчивается: команда не запущена.");
      const seconds = Math.min(COMMAND_MAX_SECONDS, left, Number.isInteger(asked) && asked > 0 ? asked : COMMAND_SECONDS);
      const mine = line.then(async () => {
        run.checkStop?.();
        note("Выполняю команду: " + brief(command));
        return launch(command, folder, seconds);
      });
      line = mine.catch(() => {});
      const {done, text} = await mine;
      run.log.info("shell.ended", {run: run.id, reason: done.reason, code: done.code, seconds: Math.round(done.seconds)});
      const head = done.reason === "exit" ? "Код " + done.code + "." : (done.reason === "failed" ? "" : "Остановлена. ") + say(done.error ?? "");
      const answer = head + (text.trim() ? "\n" + text : " Вывода нет.");
      return done.ok ? answer : {text: answer, isError: true};
    },
  };
}
