import http from "node:http";
import {randomBytes} from "node:crypto";
import {capturePreview, probeBrowser} from "./browser-worker.mjs";
import {extractFile} from "./attachment.mjs";
import {attachmentFile} from "./agent.mjs";
import {cleanPath, resolveInside, openFile} from "./workspace/paths.mjs";
import {mkdir, writeFile} from "node:fs/promises";
import {dirname} from "node:path";
import {human} from "./workspace/storage.mjs";
import {ImageFailure} from "./images.mjs";
import {ASPECTS, EXTENSIONS, imageInfo} from "../images/index.mjs";
import {brief} from "../folder/index.mjs";
import {catalogGroups, groupTitle, knowledge, previewTree, random, stepLabel, styleTool, templateExamples, templatesTool} from "./agent.mjs";

/**
 * Tools of the executor's MCP server for an engine that works in its folder (technical project, section 5.2).
 *
 * The engine reads and edits files and runs programs by itself; through these tools it reaches what lies
 * outside its environment. Every CRM call is a REST call with the token of the run's employee, so the
 * service checks the rights; a write is never executed here — it becomes the run's pending confirmation
 * (the employee presses the button, a new run claims the write once: agentClaimWrite).
 *
 * attach_to_answer copies a file of the draft into the executor's store: the service gets its key with the answer.
 * project_transfer_propose only records a proposal: the employee sees it in the chat and confirms it with the
 * transfer button, the service checks the right and asks the executor to transfer — the engine never moves
 * anything into the project by itself.
 * image_generate makes a picture with the executor's shared generator (images.mjs) into the draft: every engine gets the
 * same means instead of installing drawing programs or sending prompts to public sites.
 * site_publish rests on a step not done yet (the short site key, З6–З7) and answers with a clear refusal.
 */
const MAX_FILES = 4;
const MAX_REFERENCES = 4;
const TEXT_LIMIT = 30000;
const SECRET = /password|secret|credential|access_token|refresh_token|check_token|api_key|private_key/i;

function shrink(data, limit = TEXT_LIMIT) {
  const text = JSON.stringify(data, (key, value) => SECRET.test(key) ? "[скрыто]" : typeof value === "string" && value.length > 6000 ? value.slice(0, 6000) + "…" : value);
  return text.length > limit ? text.slice(0, limit) + "… (результат обрезан: уточни запрос, возьми меньше записей)" : text;
}

const object = (properties, required = []) => ({type: "object", additionalProperties: false, properties, required});

export function runTools(s) {
  const run = s.run;
  let loaded = null;
  /** The catalog of REST operations available to the employee, with the executor's own site operations. */
  const catalog = () => loaded ??= (async () => {
    const list = (await run.api("/tools/index")).tools;
    if (list.some(t => t.name === "cms_tree_update")) list.push(styleTool);
    if (list.some(t => t.name === "cms_tree_list")) list.unshift(templatesTool);
    return {list, names: new Map(list.map(t => [t.name, t])), groups: catalogGroups(list)};
  })().catch(error => { loaded = null; throw error; });
  const isWrite = tool => !tool.required_scope?.endsWith(".read");
  const own = tool => tool === styleTool || tool === templatesTool;
  const schemaOf = async tool => own(tool) ? tool : (await run.api("/tools/" + tool.name)).tool;
  const note = (label, type = "tool") => { s.labels.push(label); run.event(label, type); };
  const refuse = text => ({text, isError: true});
  const skills = knowledge(s.knowledge).skills;

  const tools = [
    {
      name: "crm_catalog",
      description: "Каталог операций CRM и сайта, доступных сотруднику. Без параметров — разделы; section — операции раздела; search — поиск по названию и описанию.",
      inputSchema: object({section: {type: "string"}, search: {type: "string"}}),
      async call({section, search}) {
        const {list, groups} = await catalog();
        const brief = t => ({name: t.name, description: (t.description || "").slice(0, 300), write: isWrite(t) || undefined});
        if (typeof search === "string" && search.trim()) {
          const needle = search.trim().toLowerCase();
          return shrink({operations: list.filter(t => (t.name + " " + (t.description || "")).toLowerCase().includes(needle)).slice(0, 40).map(brief)});
        }
        if (typeof section === "string" && section) {
          const found = groups.get(section);
          if (!found) return refuse("Такого раздела нет. Разделы: " + [...groups.keys()].join(", "));
          note("Смотрю раздел «" + groupTitle(section) + "»", "thinking");
          return shrink({section, title: groupTitle(section), operations: found.map(brief)});
        }
        return shrink({sections: [...groups].map(([key, found]) => ({section: key, title: groupTitle(key), operations: found.length})),
          next: "Вызови crm_catalog с section, затем crm_schema нужной операции и crm_call."});
      },
    },
    {
      name: "crm_schema",
      description: "Схема параметров операции CRM по её точному имени из crm_catalog.",
      inputSchema: object({name: {type: "string"}}, ["name"]),
      async call({name}) {
        const tool = (await catalog()).names.get(name);
        if (!tool) return refuse("Такой операции нет в каталоге. Найди точное имя через crm_catalog.");
        return shrink({schema: await schemaOf(tool), write: isWrite(tool) || undefined});
      },
    },
    {
      name: "crm_call",
      description: "Выполнить операцию CRM или сайта от имени сотрудника. Чтение выполняется сразу. Запись НЕ выполняется: она ставится на подтверждение сотрудником — после такого ответа заверши работу и сообщи, что ждёт подтверждения.",
      inputSchema: object({name: {type: "string"}, arguments: {type: "object"}}, ["name"]),
      async call({name, arguments: args = {}}) {
        const tool = (await catalog()).names.get(name);
        if (!tool) return refuse("Такой операции нет в каталоге. Найди точное имя через crm_catalog.");
        if (!args || typeof args !== "object" || Array.isArray(args)) return refuse("arguments — объект параметров операции.");
        if (tool === templatesTool) {
          note("Сравниваю шаблоны опубликованных страниц");
          return shrink(await templateExamples(s, args.parent_id));
        }
        if (isWrite(tool)) {
          // A write never runs inside this run: it waits for the employee's confirmation (a new run claims it once).
          if (s.pending) return refuse("Подтверждения сотрудника уже ждёт действие «" + s.pending.tool + "». Заверши ответ: второе действие можно предложить после него.");
          if (tool.name === "cms_ai_task_create") args.request_key = randomBytes(16).toString("hex");
          s.pending = {id: random(), tool: tool.name, args, messageId: s.messageId};
          note("Готовлю действие на подтверждение: " + tool.name);
          return "Действие «" + tool.name + "» поставлено на подтверждение сотрудником и ещё НЕ выполнено. Заверши работу сейчас: коротко ответь, что сделано и какое действие ждёт подтверждения. После подтверждения поручение продолжится с результатом действия.";
        }
        note(stepLabel(tool.name));
        if (s.usage) s.usage.tools++;
        try {
          return shrink((await run.api("/tools/" + tool.name, args)).data);
        } catch (error) {
          if (![400, 404, 422].includes(error.status)) throw error;
          return {text: shrink({error: error.treeMissing ? "Раздел не найден." : error.message, schema: await schemaOf(tool).catch(() => null)}), isError: true};
        }
      },
    },
    {
      name: "skill_read",
      description: "Полный текст навыка SkeekS или проекта по имени из списка навыков поручения.",
      inputSchema: object({name: {type: "string"}}, ["name"]),
      async call({name}) {
        const skill = skills.get(name) ?? skills.get("skeeks/" + name) ?? skills.get("site/" + name);
        if (!skill) return refuse("Навык недоступен. Навыки: " + [...skills.keys()].join(", "));
        note("Применяю навык «" + String(name).replace(/^(skeeks|site)\//, "") + "»");
        return skill.body;
      },
    },
    {
      name: "attachment_read",
      description: "Прочитать файл, приложенный сотрудником к сообщению чата (id из списка вложений поручения): текст документа или изображение.",
      inputSchema: object({id: {type: "string"}}, ["id"]),
      async call({id}) {
        const selected = (s.files ?? []).find(f => String(f.id) === String(id));
        if (!selected) return refuse("Файл отсутствует в этом чате.");
        note("Читаю файл «" + selected.name + "»");
        const parsed = await extractFile(await attachmentFile(s, selected.id), s.options.python);
        return parsed.image ? {text: "Изображение «" + selected.name + "».", image: parsed.image} : shrink({attachment: selected.name, ...parsed});
      },
    },
    {
      name: "browser_check",
      description: "Открыть страницу в браузере исполнителя на телефоне или компьютере, проверить текст, нажать кнопку и приложить снимок к ответу. tree_id — раздел сайта (опубликованный или черновик); path — HTML-файл из рабочей папки (только статика: стили, шрифты и картинки из той же папки).",
      inputSchema: object({tree_id: {type: "integer", minimum: 1}, path: {type: "string"}, viewport: {enum: ["phone", "desktop"]},
        expected_text: {type: "string", maxLength: 160}, click_button: {type: "string"}, selector: {type: "string"}}, ["viewport"]),
      async call(args) {
        if (!s.options.browser) return refuse("Браузер на исполнителе не настроен (раздел browser настроек): проверить страницу сейчас нельзя. Опиши в ответе, что проверка в браузере не выполнена.");
        const unavailable = await browserUnavailable(s.options.browser);
        if (unavailable) return refuse("Браузер на исполнителе не запускается (" + unavailable + "): проверить страницу сейчас нельзя. Опиши в ответе, что проверка в браузере не выполнена.");
        const {path, ...rest} = args;
        let shot;
        if (typeof path === "string" && path) {
          if (args.tree_id !== undefined) return refuse("Укажи одно: tree_id или path.");
          shot = await folderPage(s, cleanPath(path), rest);
        } else shot = await previewTree(s, rest);
        if (!shot.base64) return shrink(shot.evidence);
        if (s.screenshots.size >= 4 && !s.screenshots.has(shot.name)) return refuse("К одному ответу прикладывается не больше 4 снимков; этот не приложен. Результат проверки: " + shrink(shot.evidence, 6000));
        s.screenshots.set(shot.name, {name: shot.name, base64: shot.base64});
        return {text: shrink({attachment: shot.name, ...shot.evidence}), image: shot.base64};
      },
    },
    {
      name: "image_generate",
      description: "Создать картинку (иллюстрацию, фон, интерьер, баннер) общим генератором исполнителя и положить её файлом в рабочую папку. prompt — подробное описание; references — до " + MAX_REFERENCES + " образцов: пути картинок в рабочей папке или id вложений сообщения; aspect — пропорции; path — имя файла результата (по умолчанию images/…). Картинки делай только этим инструментом. Готовый файл покажи сотруднику через attach_to_answer.",
      inputSchema: object({prompt: {type: "string", minLength: 3, maxLength: 4000}, references: {type: "array", items: {type: "string"}, maxItems: MAX_REFERENCES},
        aspect: {enum: Object.keys(ASPECTS)}, path: {type: "string"}}, ["prompt"]),
      async call({prompt, references = [], aspect, path}) {
        const images = s.options.images;
        if (!images) return refuse("Создание картинок на исполнителе не настроено. Не ставь программы для рисования и не отправляй описание на сторонние сайты: скажи сотруднику, что картинку сейчас создать нельзя, и опиши, какой она должна быть.");
        const unavailable = images.unavailable();
        if (unavailable) return refuse("Создание картинок сейчас недоступно (" + unavailable + "). Не ищи обходных путей: скажи сотруднику, что картинку создать не удалось.");
        if (!s.workspace) return refuse("У поручения нет рабочей папки: картинку некуда положить.");
        const text = String(prompt ?? "").trim();
        if (text.length < 3) return refuse("Опиши картинку в prompt.");
        if (aspect !== undefined && !ASPECTS[aspect]) return refuse("aspect — одно из: " + Object.keys(ASPECTS).join(", "));
        if (!Array.isArray(references) || references.length > MAX_REFERENCES) return refuse("references — до " + MAX_REFERENCES + " образцов.");
        const samples = [];
        for (const ref of references) {
          const sample = await referenceOf(s, String(ref), images.config.maxMb);
          if (typeof sample === "string") return refuse(sample);
          samples.push(sample);
        }
        let target = cleanPath(typeof path === "string" && path.trim() ? path : "images/image-" + new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-") + ".png");
        if (target.startsWith(".attachments/")) return refuse("В папку .attachments картинку не положить: выбери другое имя.");
        note("Создаю картинку: " + brief(text, 120));
        const started = Date.now();
        let made;
        try {
          made = await images.generate({prompt: text, references: samples, aspect, tmpRoot: s.workspace.tmpDir, projectId: run.project.id, runId: run.id, signal: run.stepAbort?.signal,
            onQueue: ahead => run.event("Жду очереди на создание картинки (впереди " + ahead + ")", "thinking")});
        } catch (error) {
          if (!(error instanceof ImageFailure)) throw error;
          const seconds = error.seconds ?? Math.round((Date.now() - started) / 1000);
          run.event("Картинка не создана за " + seconds + " с: " + brief(error.message, 300), "tool");
          return refuse(error.message + " Не ищи обходных путей (программы для рисования, сторонние сайты): скажи сотруднику, что картинка не создана и почему.");
        }
        // The generation is done and paid: counted now, before the file is written — first in the run's marker (it outlives
        // a crash of the executor: README «Договор с сервисом»), then in the usage. A crash after the marker counts a picture
        // whose file may be missing (paid all the same); only a crash between the generator's answer and the marker's write
        // loses one. A refusal above is not a picture and is not counted.
        try { await s.imageMade?.(); } catch (error) { run.log.warn("image.counted", {run: run.id, error}); }
        if (s.usage) s.usage.images = (Number(s.usage.images) | 0) + 1;
        // The file's name follows its real format; an existing file is never overwritten.
        target = target.replace(/(\.[A-Za-z0-9]{1,5})?$/, "." + EXTENSIONS[made.format]);
        const free = await freeName(s.workspace.draftDir, target);
        const {abs} = await resolveInside(s.workspace.draftDir, free);
        await mkdir(dirname(abs), {recursive: true});
        await resolveInside(s.workspace.draftDir, free);
        await writeFile(abs, made.content, {flag: "wx"});
        const tokens = made.usage ? "; токены генератора: " + made.usage.input + " вх. (из кеша " + (made.usage.cached ?? 0) + ") / " + made.usage.output + " вых." : "";
        run.event("Картинка готова за " + made.seconds + " с: " + free + " · " + made.width + "×" + made.height + " · " + human(made.bytes) + tokens, "tool");
        if (s.usage) s.usage.tools++;
        return shrink({path: free, format: made.format, width: made.width, height: made.height, bytes: made.bytes, seconds: made.seconds,
          next: "Файл в рабочей папке. Посмотри его, если нужно; чтобы сотрудник увидел картинку в чате — attach_to_answer с этим path."});
      },
    },
    {
      name: "attach_to_answer",
      description: "Приложить файл из рабочей папки (путь относительно неё) к ответу: сотрудник скачает его из чата. До " + MAX_FILES + " файлов на ответ.",
      inputSchema: object({path: {type: "string"}}, ["path"]),
      async call({path}) {
        const rel = cleanPath(path);
        if (!s.blobs) return refuse("Хранилище вложений на исполнителе не настроено: приложить файл нельзя. Назови его путь в ответе — он остаётся в черновике чата.");
        const {abs, stat} = await resolveInside(s.workspace.draftDir, rel, {mustExist: true});
        if (!stat?.isFile()) return refuse("Это не файл рабочей папки.");
        if (stat.size > s.blobs.maxBytes) return refuse("Файл больше " + Math.round(s.blobs.maxBytes / 1048576) + " МБ — к ответу его не приложить. Он остаётся в черновике чата.");
        const others = s.attachments.filter(item => item.path !== rel);
        if (others.length >= MAX_FILES) return refuse("К одному ответу прикладывается не больше " + MAX_FILES + " файлов; этот не приложен.");
        const {handle} = await openFile(abs);
        let content;
        try { content = await handle.readFile(); } finally { await handle.close(); }
        const name = rel.split("/").pop();
        let stored;
        try { stored = await s.blobs.put(run.project.id, content); }
        catch (error) { if (error?.status === 507) return refuse(error.message + " Файл остаётся в черновике чата."); throw error; }
        s.attachments = [...others, {name, kind: "file", path: rel, ...stored}];
        note("Прикладываю к ответу файл «" + name + "»");
        return "Файл «" + name + "» приложен к ответу: сотрудник скачает его из чата.";
      },
    },
    {
      name: "site_publish",
      description: "Отправить файл или страницу из рабочей папки на сайт проекта.",
      inputSchema: object({path: {type: "string"}, tree_id: {type: "integer", minimum: 1}, draft: {type: "boolean"}}, ["path"]),
      // The place to connect: the short key of one site and the target «site» of a run (steps З6–З7).
      call: async () => refuse("Публикация из рабочей папки на сайт пока не подключена. Изменить страницу можно операциями CRM (crm_call: cms_tree_update и другие) — запись подтвердит сотрудник."),
    },
    {
      name: "project_transfer_propose",
      description: "Предложить сотруднику перенести готовые файлы из черновика чата в общую папку проекта. Перенос выполнится только после подтверждения сотрудником кнопкой в чате. files — пути относительно рабочей папки (пусто — все изменения черновика), note — коротко, что и зачем.",
      inputSchema: object({files: {type: "array", items: {type: "string"}, maxItems: 200}, note: {type: "string", maxLength: 500}}),
      async call({files = [], note: text = ""}) {
        if (!Array.isArray(files)) return refuse("files — список путей.");
        const list = [...new Set(files.map(f => cleanPath(f)))];
        s.transferProposal = {files: list, note: String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 500)};
        note(list.length ? "Предлагаю перенести в проект: " + list.slice(0, 5).join(", ") + (list.length > 5 ? " и ещё " + (list.length - 5) : "") : "Предлагаю перенести изменения черновика в проект");
        return "Предложение переноса показано сотруднику вместе с ответом. Сам перенос выполнит сотрудник кнопкой — до этого проект не меняется. Закончи ответ и назови файлы, которые готовы.";
      },
    },
  ];
  return tools;
}

/**
 * A reference of image_generate: an attachment of the chat by its id, or an image file of the draft. A text for the
 * engine when it does not fit (not found, not a PNG/JPEG/WebP, too large).
 */
async function referenceOf(s, ref, maxMb) {
  const attached = (s.files ?? []).find(f => String(f.id) === ref);
  let content, name = ref;
  if (attached) {
    name = attached.name;
    const file = await attachmentFile(s, attached.id);
    content = Buffer.from(file.base64 ?? "", "base64");
  } else {
    let rel;
    try { rel = cleanPath(ref); } catch { return "Образец «" + brief(ref, 80) + "» — не путь в рабочей папке и не id вложения."; }
    const {abs, stat} = await resolveInside(s.workspace.draftDir, rel).catch(() => ({}));
    if (!stat?.isFile()) return "Образец «" + rel + "» не найден в рабочей папке.";
    if (stat.size > maxMb * 1048576) return "Образец «" + rel + "» больше " + maxMb + " МБ.";
    const {handle} = await openFile(abs);
    try { content = await handle.readFile(); } finally { await handle.close(); }
  }
  if (content.length > maxMb * 1048576) return "Образец «" + name + "» больше " + maxMb + " МБ.";
  if (!imageInfo(content)) return "Образец «" + name + "» — не картинка PNG, JPEG или WebP.";
  return {name, content};
}

/** `rel`, or `name-2.ext`, `name-3.ext`… when a file of that name is already in the draft. */
async function freeName(root, rel) {
  const dot = rel.lastIndexOf(".");
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? rel : rel.slice(0, dot) + "-" + n + rel.slice(dot);
    const {stat} = await resolveInside(root, candidate);
    if (!stat) return candidate;
  }
  throw new Error("Не найдено свободное имя файла для картинки.");
}

/**
 * The reason the executor's browser does not start, or null. A failed trial launch (at the start of the service) is
 * tried again at most once a minute: a machine fixed meanwhile does not need a restart of the service.
 */
export async function browserUnavailable(browser) {
  if (!browser.state) return null;
  if (!browser.state.ok && Date.now() - (browser.state.at ?? 0) > 60000) browser.state = {...await probeBrowser(browser), at: Date.now()};
  return browser.state.ok ? null : browser.state.problem;
}

/** Serves the chat's draft read-only on loopback for one capture and opens `rel` in the executor's browser. */
let pageNumber = 0;
async function folderPage(s, rel, args) {
  const root = s.workspace.draftDir;
  const read = async path => {
    const {abs} = await resolveInside(root, path, {mustExist: true});
    const {handle, stat} = await openFile(abs);
    try {
      if (stat.size > 20 * 1048576) throw new Error("Файл слишком большой для проверки в браузере.");
      return await handle.readFile();
    } finally { await handle.close(); }
  };
  const html = (await read(rel)).toString("utf8");
  const prefix = "/" + randomBytes(12).toString("hex") + "/";
  const types = {css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
    gif: "image/gif", ico: "image/x-icon", avif: "image/avif", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf"};
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://draft");
      if (req.method !== "GET" || !url.pathname.startsWith(prefix)) throw new Error();
      const path = cleanPath(decodeURIComponent(url.pathname.slice(prefix.length)));
      const body = await read(path);
      res.writeHead(200, {"content-type": types[path.split(".").pop().toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store"});
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    s.run.event("Открываю страницу «" + rel + "» из рабочей папки в браузере · " + (args.viewport === "phone" ? "телефон" : "компьютер"), "tool");
    // The capture is named like a section's one: the service accepts only such names until snapshots leave the database.
    return await capturePreview({...args, tree_id: 900000000 + (++pageNumber)}, html, origin, origin + prefix + rel.split("/").map(encodeURIComponent).join("/"), s.options.browser);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}
