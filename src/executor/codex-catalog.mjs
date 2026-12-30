import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";

// Run outside the project. Neither the node key nor the CRM pass goes to the CLI.
export async function planCatalog(plan, pass, model, signal) {
  try {
    if (!pass || !model) throw Error();
    const response = await fetch(plan.baseUrl + "/models", {
      method:"POST", redirect:"error", signal:AbortSignal.any([signal, AbortSignal.timeout(55000)]),
      headers:{"content-type":"application/json", authorization:"Bearer "+(await readFile(plan.keyFile,"utf8")).trim(),
        "x-skeeks-ai-request":randomBytes(16).toString("hex"), "x-skeeks-ai-pass":pass},
      body:JSON.stringify({model}),
    });
    if (!response.ok) { await response.body?.cancel(); throw Error(); }
    const catalog=await response.json();
    if (catalog.models?.length!==1 || catalog.models[0].slug!==model || !catalog.models[0].context_window) throw Error();
    return {models:catalog.models};
  } catch {
    throw Object.assign(Error("Не удалось получить описание модели Codex. Проверьте личный вход и метку поручения."),{engineFailure:true});
  }
}
