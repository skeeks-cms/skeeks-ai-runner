import {spawnSync} from "node:child_process";
import {homeEnv, jsonLines, pathsOf} from "../folder/index.mjs";
import {DISABLED_FEATURES, freshLimits} from "../folder/codex.mjs";
import {limitScope, retryWhen, troubleOf} from "../folder/limits.mjs";
import {ASPECTS} from "./index.mjs";

/**
 * Images by the Codex program (`codex exec`) and its built-in image generation, signed in by a ChatGPT subscription.
 * One launch makes one picture in an empty temporary folder: the prompt asks only to generate and save it; the
 * executor then looks for the file itself (src/executor/images.mjs) — in the folder, else among the images Codex
 * keeps in its home (CODEX_HOME is the generation's own, so every image there is this one's).
 *
 * settings: bin, binArgs, auth.dir (the folder with auth.json after `codex login`), network.allow, model, ownSandbox.
 */
const toml = value => JSON.stringify(String(value));

export function codexImages({bin = "codex", binArgs = [], authDir, network = {allow: []}, model = null, ownSandbox} = {}) {
  return {
    id: "codex", title: "Codex (подписка ChatGPT)",
    home: "codex", loginFiles: ["auth.json"],
    auth: {type: "subscription", dir: authDir},
    network,
    version() {
      const probe = spawnSync(bin, [...binArgs, "--version"], {encoding: "utf8", timeout: 20000, windowsHide: true});
      return probe.error || probe.status !== 0 ? null : String(probe.stdout || probe.stderr).trim().split("\n")[0].slice(0, 60);
    },
    launch({ctx, home, prompt, references, aspect, output}) {
      const mode = ownSandbox ?? (ctx.isolated ? "off" : "workspace-write");
      const config = ["# Written by the SkeekS AI executor for one image generation.", 'approval_policy = "never"',
        ...(mode === "off" ? [] : ["sandbox_mode = " + toml(mode)]), ...(model ? ["model = " + toml(model)] : []),
        // No account plugins and apps (as for the engine); the image generation tool is asked for explicitly.
        "", "[features]", ...DISABLED_FEATURES.map(name => name + " = false"), "image_generation = true"];
      if (mode === "workspace-write") config.push("", "[sandbox_workspace_write]", "network_access = true");
      const lines = [
        "You are the image generator of the SkeekS AI executor. Your only task is to create exactly one image with your built-in image generation tool and save it as a file.",
        "Rules:",
        "- Use only the built-in image generation tool. Do not install programs, do not write code that draws, do not use other websites or services.",
        "- Save the image into the current folder as " + output + ". If the tool saved it elsewhere, copy it here under this name. Create no other files.",
      ];
      if (references.length) lines.push("- Reference images are attached to this message (files " + references.join(", ") + " in the current folder): follow them as the request says.");
      if (aspect && ASPECTS[aspect]) lines.push("- Proportions of the image: " + ASPECTS[aspect] + ".");
      lines.push("- If the image cannot be created (a refusal, a limit), do not look for a workaround: answer with one line «REFUSED: <reason>».",
        "- After saving, answer with one line: " + output + " <width>x<height>.", "", "Image request:", String(prompt));
      const args = [...binArgs, "exec", "--json", "--skip-git-repo-check", "-C", ctx.workDir];
      if (mode === "off") args.push("--dangerously-bypass-approvals-and-sandbox"); else args.push("-s", mode);
      // The prompt from stdin goes before --image: that option takes several values and would swallow what follows.
      args.push("-");
      for (const name of references) args.push("-i", pathsOf(ctx).join(ctx.workDir, name));
      return {command: bin, args, stdin: lines.join("\n") + "\n", files: {"config.toml": config.join("\n") + "\n"}, env: {...homeEnv(ctx, home), CODEX_HOME: home}};
    },
    reader() {
      return jsonLines(event => {
        const item = event.item ?? {};
        switch (event.type) {
          case "item.completed":
            if (item.type === "agent_message" && typeof item.text === "string") return [{type: "message", text: item.text}];
            if (item.type === "error" && typeof item.message === "string") return [{type: "note", text: item.message}];
            return [];
          case "turn.completed": {
            const u = event.usage ?? {};
            // output_tokens already hold the reasoning (total_tokens = input + output), as for the engine (src/folder/codex.mjs).
            return [{type: "usage", input: Number(u.input_tokens) || 0, cached: Number(u.cached_input_tokens) || 0, output: Number(u.output_tokens) || 0}];
          }
          case "turn.failed": return [{type: "error", message: String(event.error?.message ?? "")}];
          case "error": return [{type: "error", message: String(event.message ?? "")}];
          default: return [];
        }
      });
    },
    /** The subscription's limits after a generation: its CODEX_HOME holds this one session only. */
    limits: home => freshLimits(home),
    failure(text, {limitUntil = null, scope = null} = {}) {
      const value = String(text ?? "");
      const kind = /\bimage(?: generation)? limit\b/i.test(value) ? "limit" : troubleOf(value);
      if (kind === "limit") return {text: (scope === "model" || limitScope(value) ? "лимит модели, через которую" : "лимит подключения, через которое") + " создаются картинки, исчерпан. Попробуйте снова " + retryWhen(limitUntil) + "."};
      if (kind === "balance") return {text: "на подключении, через которое создаются картинки, закончились средства или оно не оплачено."};
      if (kind === "rate" || kind === "busy") return {text: "сервис создания картинок сейчас перегружен. Попробуйте через несколько минут."};
      if (/401|unauthorized|not logged in|login required|refresh token|sign in/i.test(value)) {
        return {text: "Codex на машине исполнения не вошёл в аккаунт ChatGPT: нужен вход (codex login) в папке входа инструмента картинок.", login: true};
      }
      return null;
    },
  };
}
