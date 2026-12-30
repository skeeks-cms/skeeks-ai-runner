import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import {ASPECTS, imageInfo} from "./index.mjs";

// A signed image request has no agent, shell, workspace or sign-in file.
export function responseImage({plan, model}) {
  return {
    id: "codex", title: "Codex через шлюз",
    check: () => ({ok:true, version:model}),
    async draw({pass, prompt, references, aspect, maxBytes, limitSeconds, signal, fail}) {
      if (!pass) throw fail("Для рисования нужна подключённая подписка владельца.", "login");
      const started = Date.now(), timeout = AbortSignal.timeout(limitSeconds * 1000);
      const content = [{type:"input_text", text:prompt + (ASPECTS[aspect] ? "\nAspect: " + ASPECTS[aspect] : "")}];
      for (const ref of references) {
        const format = imageInfo(ref.content)?.format;
        if (!format) throw fail("Неизвестный формат образца.", "request");
        content.push({type:"input_image", image_url:"data:image/" + format + ";base64," + ref.content.toString("base64")});
      }
      let picture, usage, complete = false;
      try {
        const answer = await fetch(plan.baseUrl + "/responses", {
          method:"POST", redirect:"error", signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
          headers:{"content-type":"application/json", "x-skeeks-ai-request":randomBytes(16).toString("hex"),
            "x-skeeks-ai-pass":pass, authorization:"Bearer " + (await readFile(plan.keyFile,"utf8")).trim()},
          body:JSON.stringify({model, store:false, stream:true, instructions:"Use the image_generation tool to make one image.",
            input:[{role:"user", content}], tools:[{type:"image_generation",output_format:"png"}], tool_choice:"auto"}),
        });
        if (!answer.ok) { await answer.body?.cancel(); throw Error(); }
        let pending = "";
        for await (const chunk of answer.body.pipeThrough(new TextDecoderStream())) {
          pending += chunk;
          if (pending.length > maxBytes * 2 + 1048576) throw Error();
          const lines = pending.split("\n");
          pending = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data: {")) continue;
            const event = JSON.parse(line.slice(6));
            if (event.type === "response.output_item.done" && event.item?.type === "image_generation_call" && event.item.result)
              picture = Buffer.from(event.item.result,"base64");
            if (event.type === "response.completed") {
              complete = true;
              const u = event.response?.usage;
              if (u) usage = {input:u.input_tokens, cached:u.input_tokens_details?.cached_tokens ?? 0, output:u.output_tokens};
            }
          }
        }
      } catch {
        signal?.throwIfAborted();
        throw fail("Шлюз не завершил создание картинки.", timeout.aborted ? "timeout" : "network");
      }
      const info = complete && picture && picture.length <= maxBytes && imageInfo(picture);
      if (!info) throw fail("Модель не вернула готовую картинку.", "no-file", {usage});
      return {...info,content:picture,usage,seconds:Math.round((Date.now()-started)/1000)};
    },
  };
}
