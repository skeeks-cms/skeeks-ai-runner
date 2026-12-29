/**
 * The place of a company (src/executor/workspace/spaces.mjs), in process on a temporary root: the edge of the limit, several projects of
 * one company, writes at the same time, runs that grow together, a smaller tariff, the trash, room made again — and that everybody the
 * service has not named works as before.
 *
 *   node tests/space-scenarios.mjs      (writes "OK: N checks" last; exit 1 on a failure)
 */
import {promises as fs, existsSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomBytes} from "node:crypto";
import http from "node:http";
import {createWorkspaces, normalizeWorkspaces} from "../src/executor/workspace/store.mjs";
import {spaceRoute, storeRoute} from "../src/executor/workspace/http.mjs";
import {Spaces} from "../src/executor/workspace/spaces.mjs";

const MB = 1048576, dir = mkdtempSync(join(tmpdir(), "skeeks-ai-space-test-"));
let checks = 0;
const ok = (condition, label) => { if (!condition) throw new Error("FAILED: " + label); checks++; console.log("ok " + checks + " — " + label); };
const refusal = async promise => { try { await promise; return null; } catch (error) { return error; } };
const open = (root, extra = {}) => {
  const problems = [], config = normalizeWorkspaces({root, ...extra}, x => x, problems);
  if (problems.length) throw new Error(problems.join("; "));
  return createWorkspaces(config, null);
};
const bytes = mb => randomBytes(Math.round(mb * MB));
const full = error => error?.status === 507 && error.reason === "quota" && error.scope === "space";
const put = async (base, path, content) => { const abs = join(base, ...path.split("/")); await fs.mkdir(join(abs, ".."), {recursive: true}); await fs.writeFile(abs, content); };

try {
  const root = join(dir, "main"), ws = await open(root);
  const A = 1000001, B = 1000002, C = 1000003, OTHER = 1000009, STUDIO = 6;
  const space = (limit, projects = [A, B, C]) => ws.spaces.name({id: 1761, limit: Math.round(limit * MB), projects});
  const state = async () => ws.spaces.state(ws.spaces.items.get(1761));

  // ---------- the edge, two projects ----------
  space(10);
  await ws.blobs.put(A, bytes(4));
  await ws.blobs.put(B, bytes(4));
  let now = await state();
  ok(now.used >= 8 * MB && now.used < 8.5 * MB && now.limit === 10 * MB && now.trash === 0, "the place of a company is the sum of its projects");
  let error = await refusal(ws.blobs.put(A, bytes(3)));
  ok(full(error) && /^Не хватает места, нужно ещё 3 МБ: занято .* из 10 МБ на все проекты\..*Открывать и скачивать файлы можно\.$/.test(error.message), "one project far from its own bound, the company over: 507 with what is full and what to do: " + error?.message);
  ok(error.message.length <= 300, "the refusal fits the service's answer (300)");
  await ws.blobs.put(A, bytes(1.5));
  ok((await state()).used <= 10 * MB, "what still fits is taken");
  ok(full(await refusal(ws.write(C, null, "a.bin", bytes(1)))), "a third project, an empty one, gets no file either");
  ok(full(await refusal(ws.lifecycle.importFiles(C, {files: [{path: "x", content: bytes(1)}]}))), "nor by an import");

  // ---------- others ----------
  await ws.blobs.put(OTHER, bytes(12)); await ws.blobs.put(STUDIO, bytes(12));
  ok(true, "a project nobody has named (the studio, an older service) has no bound but its own");

  // ---------- reading and deleting in a full company ----------
  space(4);
  now = await state();
  ok(now.used > now.limit && Spaces.free(now) === 0, "a smaller tariff: more is used than allowed, nothing is removed");
  const key = (await ws.blobs.put(OTHER, bytes(0.1))).key;
  ok((await ws.blobs.get(OTHER, key)).length > 0, "the neighbour works");
  error = await refusal(ws.blobs.put(B, Buffer.from("x")));
  ok(full(error) && /^Место закончилось: занято .* из 4 МБ/.test(error.message), "not a byte more is added");
  error = await refusal(ws.prepare({project: C, chat: 7, run: 1, user: 5}));
  ok(full(error) && !ws.busy(7), "a run does not begin, its chat is free again");
  ok((await ws.index(A, null)).files.length >= 0 && (await ws.storage.usage(A, {fresh: true})).used > 0, "files are listed as before");

  // ---------- writes at the same time ----------
  const D = 1000011, E = 1000012;
  ws.spaces.name({id: 2, limit: 5 * MB, projects: [D, E]});
  const both = await Promise.all([refusal(ws.blobs.put(D, bytes(3))), refusal(ws.blobs.put(E, bytes(3)))]);
  ok(both.filter(full).length === 1 && both.filter(e => e === null).length === 1, "two files at once into two projects: the last place is given once");
  const sum = (await ws.storage.usage(D, {fresh: true})).used + (await ws.storage.usage(E, {fresh: true})).used;
  ok(sum <= 5 * MB, "and what lies on the disk is within the limit");
  const conflict = await refusal(ws.write(D, null, "same.txt", bytes(0.2), {expect: "0".repeat(40)}));
  const after = await ws.spaces.state(ws.spaces.items.get(2));
  ok(conflict?.status === 409 && after.used < sum + 0.2 * MB, "a write that failed gives its place back");

  // ---------- runs that grow together ----------
  const F = 1000021, G = 1000022, H = 1000023;
  ws.spaces.name({id: 3, limit: 12 * MB, projects: [F, G, H]});
  const one = await ws.prepare({project: F, chat: 21, run: 1, user: 5}), two = await ws.prepare({project: G, chat: 22, run: 2, user: 5}), three = await ws.prepare({project: H, chat: 23, run: 3, user: 5});
  ok(one.descriptor.limits.diskMb <= 12 && two.descriptor.limits.diskMb <= 12, "a draft may take no more than is left to the company, whatever draftMb says");
  ok(await one.descriptor.overrun() === null, "nothing added — nothing said");
  await put(one.descriptor.draftDir, "a.bin", bytes(7));
  ok(await one.descriptor.overrun() === null && await two.descriptor.overrun() === null, "one draft of 7 MB of 12: both go on");
  await put(two.descriptor.draftDir, "b.bin", bytes(7));
  ok(full(await one.descriptor.overrun()) && full(await two.descriptor.overrun()), "14 MB in two drafts, each within its own bound: the company is over, both are told, by a measurement made now");
  ok(await three.descriptor.overrun() === null, "the run that has added nothing goes on");
  ok(full(await refusal(ws.blobs.put(H, bytes(0.5)))), "a file into a third project is refused while they work");
  for (const run of [one, two, three]) await run.finish({message: "Поручение"});
  ok((await ws.index(F, 21)).files.some(f => f.path === "a.bin"), "what was made stays in the draft and is readable");
  ok(full(await refusal(ws.transfer(F, 21, {user: 5}))), "a transfer into the project adds too: refused");

  // ---------- room made again ----------
  ok((await ws.lifecycle.deleteChat(G, 22)).deleted, "a chat is deleted in a full company");
  now = await ws.spaces.state(ws.spaces.items.get(3));
  ok(now.trash > 7 * MB && now.trashUntil > Date.now(), "its draft is in the trash, apart from what is used");
  error = await refusal(ws.blobs.put(H, bytes(0.2)));
  const used = now.used;
  ws.spaces.name({id: 3, limit: Math.ceil(used + 2 * MB), projects: [F, G, H]});
  ok((await ws.blobs.put(H, bytes(0.5))).size > 0, "with room again a file is taken at once, no nightly work needed");

  // ---------- what a person deletes is free at once ----------
  const P = 1000061, Q = 1000062, limit5 = () => ws.spaces.name({id: 7, limit: 10 * MB, projects: [P, Q]}), used7 = async () => (await ws.spaces.state(limit5())).used / MB;
  limit5();
  await ws.write(P, null, "photo.bin", bytes(3), {user: 5});
  ok(Math.abs(await used7() - 3) < 0.2, "a file of 3 MB takes 3, not 6: its copy in the history is not counted");
  await ws.write(P, null, "photo.bin", bytes(3), {user: 5});
  ok(Math.abs(await used7() - 3) < 0.2, "written over: still 3");
  await ws.remove(P, null, "photo.bin", {user: 5});
  now = await ws.spaces.state(limit5());
  ok(now.used < 0.2 * MB && now.hidden > 5.5 * MB, "deleted: free at once, the history stays on the disk and is known (hidden)");
  const own = (await ws.blobs.put(P, bytes(2))).key.split("/")[1], both2 = (await ws.blobs.put(P, bytes(1))).key.split("/")[1], fresh = (await ws.blobs.put(P, bytes(0.5))).key.split("/")[1];
  const talk = await ws.prepare({project: P, chat: 61, run: 61, user: 5}); await put(talk.descriptor.draftDir, "picture.png", bytes(1)); await talk.finish({message: "Картинка"});
  const old = new Date(Date.now() - 3600000); for (const s of [own, both2]) await fs.utimes(ws.blobs.path(P, s), old, old);
  const before = await used7(), gone = await ws.lifecycle.deleteChat(P, 61, [own, fresh]);
  ok(gone.attachments === 1 && before - await used7() > 2.9 && existsSync(ws.blobs.path(P, both2)) && !existsSync(ws.blobs.path(P, own)), "a deleted chat takes its draft and its attachments at once; one another chat has stays");
  ok(existsSync(ws.blobs.path(P, fresh)), "an attachment stored just now stays for the nightly cleanup: a message with the same bytes may be on its way");
  ok((await ws.lifecycle.deleteChat(P, 62, [both2.replace(/./g, "0")])).attachments === 0 && (await refusal(ws.lifecycle.deleteChat(P, 63, ["../x"])))?.status === 400, "an unknown object is passed by, a bad list refused");
  await ws.blobs.put(Q, bytes(1)); await ws.lifecycle.trashProject(Q, {reason: "service_ended"});
  ok((await ws.lifecycle.trash(Q))[0].reason === "service_ended", "a project of a service that is over goes to the trash with its reason");

  // ---------- the trash ----------
  const T = 1000031, U = 1000032;
  const third = () => ws.spaces.name({id: 4, limit: 6 * MB, projects: [T, U]});
  third();
  await ws.ensure(T); await ws.blobs.put(T, bytes(4.5));
  const trashed = await ws.lifecycle.trashProject(T, {user: 5});
  now = await ws.spaces.state(third());
  ok(now.used < 0.1 * MB && now.trash > 4.5 * MB, "a deleted project does not count as used");
  await ws.ensure(U); await ws.blobs.put(U, bytes(4.5));
  ok(full(await refusal(ws.lifecycle.restoreProject(trashed.trash.id))) && existsSync(join(root, "trash", "projects", trashed.trash.id, "state.json")), "back it does not fit: refused, it stays in the trash");
  await ws.lifecycle.trashProject(U, {user: 5});
  for (let i = 0; i < 3; i++) { await ws.blobs.put(T, bytes(5.5)); await ws.lifecycle.trashProject(T, {user: 5}); }
  await ws.blobs.put(T, bytes(4));
  error = await refusal(ws.blobs.put(T, bytes(1.5)));
  ok(full(error), "filled, thrown away and filled again: with the trash a service holds no more than five limits");
  ok(full(error) && /корзина и история изменений занимают .* Корзина начнёт освобождаться \d+ /.test(error.message), "and the refusal names the trash and when it empties: " + error?.message);
  await ws.lifecycle.housekeeping(Date.now() + 40 * 86400000);
  ok((await ws.spaces.state(third())).trash === 0 && (await ws.blobs.put(T, bytes(0.5))).size > 0, "the trash emptied by its term gives the place back");

  // ---------- a chat between two projects of a full company ----------
  const X = 1000041, Y = 1000042;
  ws.spaces.name({id: 5, limit: 30 * MB, projects: [X, Y]});
  const run = await ws.prepare({project: X, chat: 41, run: 9, user: 5});
  await put(run.descriptor.draftDir, "c.bin", bytes(3)); await run.finish({message: "Поручение"});
  ws.spaces.name({id: 5, limit: 1 * MB, projects: [X, Y]});
  ok((await ws.moves.move(X, 41, {to: Y, user: 5})).state === "moved", "a chat moves inside a full company: its place stays the same");
  ws.spaces.name({id: 5, limit: null, projects: [X, Y]});
  ok(ws.spaces.of(X) === null && (await ws.blobs.put(X, bytes(2))).size > 0, "limit null: the bound is taken away");

  // ---------- the route ----------
  const server = http.createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, {"content-type": "application/json"}); res.end(JSON.stringify(data)); };
    const url = new URL(req.url, "http://x");
    if (!(await spaceRoute(ws, req, res, url, send)) && !(await storeRoute(ws, req, res, url, send))) send(404, {});
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const ask = async (path, body, method = "PUT") => { const r = await fetch("http://127.0.0.1:" + server.address().port + path, {method, body}); return {status: r.status, data: await r.json()}; };
  const named = await ask("/spaces/6", JSON.stringify({limit: MB, projects: [1000051]}));
  ok(named.status === 200 && named.data.used === 0 && named.data.free === MB && named.data.limit === MB, "PUT /spaces/<id>: the bound is named and the state answered");
  const refused = await ask("/store/1000051", bytes(2));
  ok(refused.status === 507 && refused.data.scope === "space" && refused.data.quota === MB && /Не хватает места/.test(refused.data.error), "a write over it: 507 with scope space");
  ok((await ask("/spaces/6", JSON.stringify({limit: -1, projects: []}))).status === 400 && (await ask("/spaces/6", JSON.stringify({limit: 5, projects: ["x"]}))).status === 400
    && (await ask("/spaces/6", JSON.stringify({limit: null, projects: []}))).data.limit === null, "bad descriptions: 400; null takes the bound away");
  server.close();
  console.log("OK: " + checks + " checks");
} catch (error) {
  console.error(error); process.exitCode = 1;
} finally {
  rmSync(dir, {recursive: true, force: true});
}
