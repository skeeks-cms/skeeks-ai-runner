import {WorkspaceError} from "./paths.mjs";
import {Spaces} from "./spaces.mjs";

/**
 * File operations of the executor for the service (README, «Файловые операции»). The executor's handler
 * has already checked the bridge key; the service checks the employee's rights before it calls. Every
 * answer is JSON except a file (raw bytes) and an archive (ZIP).
 *
 *   POST   /workspaces/{project}                         create the project folder if missing
 *   GET    /workspaces/{project}/index                   all files of the project (main)
 *   GET    /workspaces/{project}/usage[?fresh=1]         how much the project takes, its quota, its chats (storage.mjs)
 *   GET    /workspaces/{project}/files?path=…            a file (bytes) or a folder (JSON) of the project
 *   PUT    /workspaces/{project}/files?path=…            upload into the project (commit to main)
 *   DELETE /workspaces/{project}/files?path=…            delete from the project
 *   GET    /workspaces/{project}/archive?path=…          ZIP of the project or of its folder
 *   …/chats/{chat}/index|files|archive                   the same for the chat's draft
 *   GET    /workspaces/{project}/chats/{chat}/diff[?path=…]  draft against the project
 *   POST   /workspaces/{project}/chats/{chat}/transfer   draft → project {user, resolution?, resolutions?, files?}
 *   POST   /workspaces/{project}/chats/{chat}/refresh    project → draft {user, resolution?, resolutions?}
 *   POST   /workspaces/{project}/chats/{chat}/move       the chat to another project {project, user, attachments: [sha256…]} (move.mjs)
 *   PUT    /store/{project}                              store an attachment (bytes) → {key, sha256, size}
 *   GET    /store/{project}/{sha256}                     the bytes of a stored attachment
 *   POST   /store/{project}/sweep                        cleanup by the CRM's list of live objects {keep: [sha256…]}
 *   DELETE /workspaces/{project}/chats/{chat}            the chat is deleted {objects?: [sha256…]}: its draft, archive and attachments to the chat trash (lifecycle.mjs)
 *   POST   /workspaces/{project}/trash                   the project to the trash {reason?: deleted|site_deleted|site_disabled|service_ended, user?}
 *   POST   /workspaces/{project}/import                  files from the CRM database {files: [{path, base64}], user?, subject?}
 *   GET    /trash[?project=…]                            projects in the trash (id, when, until when, chats, size)
 *   POST   /trash/{id}/restore                           a project back from the trash
 *
 *   PUT    /spaces/{space}                               the place of a company {limit: bytes|null, projects: [number…]} → {used, limit, trash, trashUntil, free} (spaces.mjs)
 *
 * A full quota answers 507 {error, reason: "quota", scope: project|draft|space, used, quota}.
 */
const ROUTE = /^\/workspaces\/([0-9]{1,12})(?:\/chats\/([0-9]{1,12}))?(?:\/(index|usage|files|archive|diff|transfer|refresh|trash|import|move))?$/;
const TRASH = /^\/trash(?:\/([0-9]{1,12}-[0-9]{13})\/(restore))?$/;
const STORE = /^\/store\/([0-9]{1,12})(?:\/([0-9a-f]{64}|sweep))?$/;

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  // Read to the end even when too big, so the caller gets the answer instead of a broken connection.
  if (size > limit) throw new WorkspaceError(413, "Файл слишком большой для проекта.");
  return Buffer.concat(chunks);
}

async function readJson(req, limit = 64000) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString("utf8")); } catch { throw new WorkspaceError(400, "Запрос не в формате JSON."); }
}

const userOf = value => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
};

/** The place of a company (spaces.mjs): true when the request was its route. */
export async function spaceRoute(workspaces, req, res, url, send) {
  const match = /^\/spaces\/([0-9]{1,12})$/.exec(url.pathname);
  if (!match || req.method !== "PUT") return false;
  if (!workspaces) { send(503, {error: "Рабочие папки не настроены на этом исполнителе (раздел workspaces).", reason: "no-workspaces"}); return true; }
  try {
    const space = workspaces.spaces.name({...await readJson(req, 1048576), id: Number(match[1])});
    if (!space) return send(200, {limit: null}), true;
    const state = await workspaces.spaces.state(space);
    send(200, {...state, free: Spaces.free(state)});
  } catch (error) {
    if (error instanceof WorkspaceError) send(error.status, failure(error));
    else throw error;
  }
  return true;
}

/** The store of attachments (blobs.mjs): true when the request was its route. */
export async function storeRoute(workspaces, req, res, url, send) {
  if (!url.pathname.startsWith("/store/")) return false;
  const match = STORE.exec(url.pathname);
  if (!match) { send(404, {error: "Не найдено."}); return true; }
  if (!workspaces) { send(503, {error: "Рабочие папки не настроены на этом исполнителе (раздел workspaces).", reason: "no-workspaces"}); return true; }
  const project = Number(match[1]), blobs = workspaces.blobs;
  try {
    if (!match[2] && req.method === "PUT") {
      const content = await readBody(req, blobs.maxBytes);
      return send(200, await blobs.put(project, content)), true;
    }
    if (match[2] === "sweep" && req.method === "POST") {
      const body = await readJson(req, 40 * 1048576);
      return send(200, await workspaces.storage.sweep(project, body.keep)), true;
    }
    if (match[2] && match[2] !== "sweep" && req.method === "GET") {
      const content = await blobs.get(project, project + "/" + match[2]);
      res.writeHead(200, {"content-type": "application/octet-stream", "content-length": content.length, "cache-control": "no-store", "x-content-type-options": "nosniff"});
      res.end(content);
      return true;
    }
    send(404, {error: "Не найдено."});
  } catch (error) {
    if (error instanceof WorkspaceError) send(error.status, failure(error));
    else throw error;
  }
  return true;
}

/** The JSON of a refusal: the text and, for a full quota, what is full. */
const failure = error => ({error: error.message, ...(error.reason ? {reason: error.reason, scope: error.scope, used: error.used, quota: error.quota} : {}),
  ...(error.files ? {files: error.files} : {}), ...(error.sha !== undefined ? {sha: error.sha} : {}),
  ...(error.chats ? {chats: error.chats} : {}), ...(error.trash ? {trash: error.trash} : {})});

/** The project trash (lifecycle.mjs): true when the request was its route. */
export async function trashRoute(workspaces, req, res, url, send) {
  if (url.pathname !== "/trash" && !url.pathname.startsWith("/trash/")) return false;
  const match = TRASH.exec(url.pathname);
  if (!match) { send(404, {error: "Не найдено."}); return true; }
  if (!workspaces) { send(503, {error: "Рабочие папки не настроены на этом исполнителе (раздел workspaces).", reason: "no-workspaces"}); return true; }
  try {
    if (!match[1] && req.method === "GET") {
      const project = url.searchParams.get("project");
      if (project !== null && !/^[0-9]{1,12}$/.test(project)) return send(400, {error: "Некорректный номер проекта."}), true;
      return send(200, {items: await workspaces.lifecycle.trash(project === null ? null : Number(project))}), true;
    }
    if (match[2] === "restore" && req.method === "POST") return send(200, await workspaces.lifecycle.restoreProject(match[1])), true;
    send(404, {error: "Не найдено."});
  } catch (error) {
    if (error instanceof WorkspaceError) send(error.status, failure(error));
    else throw error;
  }
  return true;
}

/** Returns true when the request was a workspace route (answered here), false otherwise. */
export async function workspaceRoute(workspaces, req, res, url, send) {
  if (!url.pathname.startsWith("/workspaces/")) return false;
  const match = ROUTE.exec(url.pathname);
  if (!match) { send(404, {error: "Не найдено."}); return true; }
  if (!workspaces) { send(503, {error: "Рабочие папки не настроены на этом исполнителе (раздел workspaces).", reason: "no-workspaces"}); return true; }
  const project = Number(match[1]), chat = match[2] ? Number(match[2]) : null, op = match[3] ?? null;
  const path = url.searchParams.get("path") ?? "";
  try {
    if (!op && !chat && req.method === "POST") return send(200, await workspaces.ensure(project)), true;
    if (!op && chat && req.method === "DELETE") return send(200, await workspaces.lifecycle.deleteChat(project, chat, (await readJson(req, 1048576)).objects ?? [])), true;
    if (op === "trash" && !chat && req.method === "POST") {
      const body = await readJson(req);
      return send(200, await workspaces.lifecycle.trashProject(project, {reason: body.reason, user: userOf(body.user) ?? null})), true;
    }
    if (op === "import" && !chat && req.method === "POST") {
      const body = await readJson(req, Math.ceil(workspaces.config.maxArchiveBytes * 1.4) + 65536);
      const files = Array.isArray(body.files) ? body.files.map(f => ({path: f?.path, content: typeof f?.base64 === "string" ? Buffer.from(f.base64, "base64") : null})) : null;
      return send(200, await workspaces.lifecycle.importFiles(project, {files, user: userOf(body.user), subject: typeof body.subject === "string" ? body.subject.slice(0, 200) : undefined})), true;
    }
    if (op === "index" && req.method === "GET") return send(200, await workspaces.index(project, chat)), true;
    if (op === "usage" && !chat && req.method === "GET") {
      const usage = await workspaces.storage.usage(project, {fresh: url.searchParams.get("fresh") === "1"});
      return send(200, {...usage, disk: workspaces.storage.disk ?? undefined, backup: await workspaces.storage.backupState()}), true;
    }
    if (op === "files" && req.method === "GET") {
      const item = await workspaces.read(project, chat, path);
      if (item.type === "dir") return send(200, item), true;
      res.writeHead(200, {"content-type": "application/octet-stream", "content-length": item.content.length, "cache-control": "no-store",
        "x-content-type-options": "nosniff", "x-skeeks-ai-sha": item.sha, "x-skeeks-ai-kind": item.kind, "x-skeeks-ai-scope": item.scope});
      res.end(item.content);
      return true;
    }
    if (op === "files" && req.method === "PUT") {
      const content = await readBody(req, workspaces.config.maxFileBytes);
      const expect = req.headers["x-skeeks-ai-expect"];
      const result = await workspaces.write(project, chat, path, content, {user: userOf(req.headers["x-skeeks-ai-user"]),
        expect: expect === undefined ? undefined : expect === "none" ? "" : String(expect)});
      return send(200, result), true;
    }
    if (op === "files" && req.method === "DELETE") return send(200, await workspaces.remove(project, chat, path, {user: userOf(req.headers["x-skeeks-ai-user"])})), true;
    if (op === "archive" && req.method === "GET") {
      const child = await workspaces.archive(project, chat, path);
      res.writeHead(200, {"content-type": "application/zip", "cache-control": "no-store", "x-content-type-options": "nosniff"});
      child.stdout.pipe(res);
      child.on("close", code => { if (code !== 0) res.destroy(); });
      return true;
    }
    if (chat && op === "diff" && req.method === "GET") return send(200, await workspaces.diff(project, chat, url.searchParams.has("path") ? {path} : {})), true;
    if (chat && op === "move" && req.method === "POST") {
      const body = await readJson(req, 1048576);
      return send(200, await workspaces.moves.move(project, chat, {to: body.project, user: userOf(body.user), attachments: body.attachments ?? []})), true;
    }
    if (chat && (op === "transfer" || op === "refresh") && req.method === "POST") {
      const body = await readJson(req);
      const result = await workspaces[op](project, chat, {user: userOf(body.user), resolution: body.resolution ?? undefined,
        resolutions: body.resolutions ?? undefined, ...(op === "transfer" ? {files: body.files ?? undefined} : {})});
      return send(200, result), true;
    }
    send(404, {error: "Не найдено."});
  } catch (error) {
    if (error instanceof WorkspaceError) send(error.status, failure(error));
    else throw error;
  }
  return true;
}
