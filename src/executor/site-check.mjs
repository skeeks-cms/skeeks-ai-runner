import {createRequire} from "node:module";
import {randomBytes} from "node:crypto";
import {Stop} from "./run.mjs";
import {siteFetch} from "./targets.mjs";
import {VIEWS, browserLine, contextOf, launchGuarded, phoneAgent} from "./browser-guard.mjs";
import * as probe from "./page-probe.mjs";
import {DRAWING_LIMITS} from "./drawing.mjs";
import {picturesState, resumePictures} from "./site-pictures.mjs";
import {foreignOn, judge, judgeBrief, judgeBriefSite, judgeSite, leavingLine, merge, pageError, report, verdict} from "./site-rules.mjs";
import {expected, groundTexts, refreshBrief, saidText} from "./brief.mjs";
import {unbounded} from "./passes.mjs";
import {asleep, judgeScripts, liveScripts, resumeScripts, scriptsState, withoutScripts} from "./page-scripts.mjs";
import {CLAIM_LIMITS, claimsOf, grounded, groundOf, keyOf, placeGuess, sentences} from "./claims.mjs";
import {judgeCommon} from "./common.mjs";

/**
 * The check of the project's site by a program (README, «Проверка сайта»; owner's decision 24.12.2026): its pages are opened as a
 * visitor opens them, on a phone and on a computer, and the answer is a list of exact errors in words. What makes the engines
 * equal: a model that cannot look at pictures or forgets to look gets the same list.
 *
 *   the tool site_check     — the engine asks for it, `perRun` times a run;
 *   the check at the end    — a run that has changed the site is checked by the executor itself: the result is a line of the
 *                             answer, and new errors give the engine one more turn (finalCheck, folder.mjs).
 *
 * It only looks: no key is sent, only GET of the project's own site, no form is sent, nothing is pressed but the button of the
 * menu. One check at a time on the machine, with a limit of time and of the browser's memory.
 */
export const CHECK_DEFAULTS = {pages: 12, perRun: 6, looks: 30, timeoutSeconds: 180, memoryMb: 700, maxHeightPx: 6000};
const RANGES = {pages: [1, 30], perRun: [1, 30], looks: [1, 200], timeoutSeconds: [20, 900], memoryMb: [200, 8000], maxHeightPx: [1000, 20000]};

/** Settings `browser.check`; `auto: false` — no check at the end of a run. */
export function normalizeCheck(raw, problems) {
  const check = raw ?? {}, out = {auto: check.auto !== false};
  for (const [key, fallback] of Object.entries(CHECK_DEFAULTS)) {
    const value = check[key], [min, max] = RANGES[key];
    if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) problems.push("browser.check." + key + " — целое число от " + min + " до " + max);
    out[key] = Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  }
  return out;
}

/** Pages of a build of the studio looked at in one check. */
const MOST = 60;
const HEAVY = 400 * 1024, MAX_HTML = 5 * 1048576, KEEP_HTML = 1048576, LINKS = 80;
const headers = view => ({"x-skeeks-site-preview": "1", ...(view === "phone" ? {"user-agent": phoneAgent("")} : {})});
const stand = s => s.run.service.sites?.stand === true;
export const pathGiven = path => typeof path === "string" && /^\/(?!\/)[^\s\\#]{0,500}$/.test(path);

/** A path of the project's own site for an address on it — the technical one or the one for people —, null for any other. */
export function ownPath(s) {
  const origin = s.run.targets.site.origin, hosts = new Set();
  for (const url of [origin, s.site?.url]) try { hosts.add(new URL(url).host.replace(/^www\./, "")); } catch {}
  return address => { try { const url = new URL(address, origin); return /^https?:$/.test(url.protocol) && hosts.has(url.host.replace(/^www\./, "")) ? url.pathname + url.search : null; } catch { return null; } };
}

export async function html(s, path, view) {
  const response = await siteFetch(new URL(path, s.run.targets.site.origin), {timeoutMs: 20000, maxBytes: MAX_HTML, stand: stand(s), headers: headers(view)});
  if (!response.ok) return {status: response.status};
  if (!/^text\/html\b/i.test(response.headers.get("content-type") ?? "text/html")) return {status: response.status, file: true};
  return {status: response.status, html: await response.text()};
}

// ---------- what the run has changed ----------

/** Before a change (acts.mjs): the pages as they were, for telling the errors of this run from the former ones. Costs two requests a page. */
export async function rememberPages(s, paths) {
  if (!s.options?.browser?.check?.auto) return;
  const kept = s.siteFormer ??= new Map();
  await Promise.all([...new Set(["/", ...paths].filter(Boolean))].filter(path => !kept.has(path) && kept.size < 40).map(async path => {
    kept.set(path, null);
    const [phone, desktop] = await Promise.all(["phone", "desktop"].map(view => html(s, path, view).catch(() => null)));
    if (phone?.html && desktop?.html && phone.html.length < KEEP_HTML && desktop.html.length < KEEP_HTML) kept.set(path, {phone: phone.html, desktop: desktop.html});
  }));
}

/** After a change that was made: which pages it concerns. `former` — the pages that opened before it. */
export function pageChanged(s, {tool, path, former = []}) {
  s.siteRev = (s.siteRev ?? 0) + 1;
  const changed = s.siteChanged ??= new Map();
  if (/^cms_(tree|content_element)_(create|update)$/.test(tool)) {
    if (path && !changed.has(path)) changed.set(path, {created: /_create$/.test(tool), was: former[0] ?? path});
  } else if (/^cms_(theme|site_\w+)_/.test(tool)) for (const page of former) if (!changed.has(page)) changed.set(page, {created: false, was: page});
}

/** For the checkpoint: a run that goes on after a restart knows what it has changed, though not how it looked. */
export const checkState = s => s.siteChanged?.size || s.siteChecks || s.siteContinued || s.building || s.sectionsOff || scriptsState(s) ? {building: !!s.building, scripts: scriptsState(s), off: s.sectionsOff ?? undefined, pictures: picturesState(s), colour: s.pictureColour, changed: [...(s.siteChanged ?? [])].slice(0, 60), claims: s.claimsTold || undefined, common: s.common?.length ? s.common.slice(0, 40) : undefined, grounds: s.grounds?.size ? [...s.grounds].slice(0, 40) : undefined, checks: s.siteChecks ?? 0, continued: s.siteContinued | 0} : undefined;
export function resumeCheck(s, state) {
  if (!state || typeof state !== "object") return;
  s.siteChanged = new Map((Array.isArray(state.changed) ? state.changed : []).filter(item => Array.isArray(item) && pathGiven(item[0])).map(([path, info]) => [path, {created: info?.created === true, was: pathGiven(info?.was) ? info.was : path}]));
  s.siteChecks = Number(state.checks) | 0;
  s.siteContinued = Number(state.continued) | 0;
  s.claimsTold = state.claims === true;
  if (Array.isArray(state.common)) s.common = state.common.filter(c => c && typeof c.id === "string" && typeof c.question === "string");
  resumeScripts(s, state.scripts);
  if (Array.isArray(state.grounds)) s.grounds = new Set(state.grounds.map(String).slice(0, 40));
  s.building = state.building === true && !!s.brief;
  resumePictures(s, state.pictures);
  if (["full", "accent"].includes(state.colour)) s.pictureColour = state.colour;
  if (Array.isArray(state.off?.ids) && state.off.ids.every(id => Number.isSafeInteger(id) && id > 0)) s.sectionsOff = {ids: state.off.ids.slice(0, 20), names: (state.off.names ?? []).map(String).slice(0, 20), paths: (state.off.paths ?? []).filter(pathGiven)};
}

// ---------- the browser ----------

/** A file of the site is asked for once a check: every page has the same styles and scripts. `local` — a page of the draft. */
export function assetsOf(s, local = null) {
  const assets = new Map();
  return path => {
    if (!assets.has(path)) assets.set(path, (async () => {
      if (local) return local.read(path);
      const url = new URL(path, s.run.targets.site.origin);
      let response = null;
      for (let attempt = 0; attempt < 2 && !response; attempt++) response = await siteFetch(url, {timeoutMs: 10000, stand: stand(s), headers: {"x-skeeks-site-preview": "1"}}).catch(error => error.redirect ? {ok: false, status: 0} : null);
      if (!response) return {status: 0};
      return {status: response.status, type: response.ok ? response.headers.get("content-type") : null, body: response.ok ? Buffer.from(await response.arrayBuffer()) : null};
    })());
    return assets.get(path);
  };
}

/**
 * Opens pages one by one and judges them. `jobs`: [{path, view, html?, status?}] — `html` given is a page as it was. `local` — a page
 * of the draft: {origin, url, read}. `refs`, `gone` of a job — site-compose.mjs, referencesOf. Returns {findings, missed: Map(path → why), names, peak}.
 */
async function look(s, jobs, {site, signal, until, local = null}) {
  const {options} = s, check = options.browser.check, origin = local?.origin ?? s.run.targets.site.origin, own = local ? address => { try { const u = new URL(address); return u.origin === origin ? u.pathname : null; } catch { return null; } } : ownPath(s);
  const findings = [], missed = new Map(), names = new Map(), sizes = new Map();
  const {chromium} = createRequire(import.meta.url)(options.browser.playwright || "playwright");
  let guard = null, falls = 0, peak = 0;
  const close = () => guard?.browser.close().catch(() => {});
  signal?.addEventListener("abort", close, {once: true});
  const asset = assetsOf(s, local);
  try {
    for (const job of jobs) {
      if (signal?.aborted) throw signal.reason;
      if (Date.now() > until - 3000) { missed.set(job.path, "не хватило времени"); continue; }
      if (missed.has(job.path)) continue;
      let page = job;
      if (job.html === undefined && !local) {
        try { page = {...job, ...await html(s, job.path, job.view)}; }
        catch (error) { missed.set(job.path, error.redirect ? "страница ведёт на другой адрес" : error.message.replace(/\.$/, "")); continue; }
        if (page.status === 404 && !job.must) { missed.set(job.path, "посетителю не открывается (404)"); continue; }
        if (page.file) { missed.set(job.path, "это файл, а не страница"); continue; }
        if (!page.html && job.leaving) continue;
        if (!page.html) { findings.push(pageError(job.path, job.view, "ошибка " + page.status)); continue; }
      }
      try {
        if (!guard?.browser.isConnected()) { peak = Math.max(peak, guard?.peak() ?? 0); await guard?.close(); guard = await launchGuarded(chromium, {channel: options.browser.channel, memoryMb: check.memoryMb, measure: options.browser.measure}); if (signal?.aborted) close(); }
        const facts = await onePage(guard.browser, {...page, url: local?.url ?? new URL(job.path, origin).href, origin, own, asset, sizes, limit: check.maxHeightPx, menu: job.view === "phone" && site.menu !== false && !local, until, families: site.brief ? [...new Set([site.brief.fonts?.heading, site.brief.fonts?.text].filter(Boolean))] : null, drawn: !!site.brief && job.path === "/" && !job.leaving, press: !!site.controls && !job.leaving, made: site.brief?.made ?? null});
        if (facts.drawing?.first) site.drawn = true;
        if (facts.title || facts.h1[0]) names.set(job.path, facts.h1[0] || facts.title);
        if (job.leaving) { if (facts.brief && foreignOn(site.brief, facts, facts.brief, {page: job.path, view: job.view})) site.foreign.add(job.path); continue; }
        site.controls?.push(...(facts.controls ?? []).map(c => ({...c, key: job.path + "|" + job.view + "|" + c.key})));
        if (job.view === "phone" && !job.leaving) {
          // The same page for one whose script has not come: it must be read and lead to the contacts.
          if (liveScripts(page.html).size) findings.push(...judgeScripts(facts, await onePage(guard.browser, {html: withoutScripts(page.html), view: job.view, url: local?.url ?? new URL(job.path, origin).href, origin, own, asset, sizes, limit: check.maxHeightPx, menu: false, until}), {page: job.path, view: job.view}));
          findings.push(...asleep(page.html, {page: job.path, view: job.view}));
        }
        facts.gone = job.gone ?? [];
        findings.push(...judge(facts, {page: job.path, view: job.view, site: {...site, own}, file: !!local}));
        if (facts.brief) { findings.push(...judgeBrief(site.brief, facts, facts.brief, {page: job.path, view: job.view})); site.texts?.push(facts.text + "\n" + facts.links.map(l => l.raw).join("\n")); if (job.view === "desktop") { site.scenes?.push(...facts.brief.scenes); site.pressed?.push(...facts.brief.pressed ?? []); site.common?.push(...facts.common.map(c => ({...c, page: job.path, name: site.names?.get(job.path) ?? facts.h1[0] ?? job.path}))); site.told?.push({page: job.path, name: site.names?.get(job.path) ?? facts.h1[0] ?? job.path, lines: [...facts.lines, ...facts.aside], shown: facts.lines}); } }
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        const heavy = guard?.over();
        s.run.log.warn("site.check.page", {run: s.run.id, path: job.path, heavy: heavy || undefined, error: String(error?.message ?? error).slice(0, 300)});
        missed.set(job.path, heavy ? "страница слишком тяжёлая, просмотр остановлен по пределу памяти" : /Timeout|timeout/.test(String(error?.message)) ? "страница не загрузилась вовремя" : "браузер не смог показать страницу");
        // A browser that does not start or falls again and again: no more of it.
        if (++falls >= 3) { for (const rest of jobs.slice(jobs.indexOf(job) + 1)) if (!missed.has(rest.path)) missed.set(rest.path, "браузер остановлен"); break; }
      }
    }
    return {findings: findings.filter(f => !missed.has(f.page)), missed, names, peak: Math.max(peak, guard?.peak() ?? 0)};
  } finally {
    signal?.removeEventListener("abort", close);
    await guard?.close();
  }
}

const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; worker-src 'none'";
/** Files a page may load: of the site itself only, by GET, of the kinds a page is made of; scripts — the published ones of the site. */
const allowed = (type, path, live) => type === "script" ? live.has(path) || /^\/assets\/[a-zA-Z0-9_./-]+\.js(\?|$)/.test(path) : ["stylesheet", "font", "image"].includes(type) && /\.(css|woff2?|ttf|otf|png|jpe?g|webp|gif|ico|svg|avif)(\?|$)/i.test(path);

/**
 * How much of the first screen its motion changes for the eye, in percent: a sixth of the way beside the end. Not the very first moment: a flash from one dark tone to
 * another is over before anybody sees it. Then the page stands still as before.
 */
export async function motionOf(page, context, time) {
  await page.evaluate(() => scrollTo(0, 0));
  await page.emulateMedia({reducedMotion: "no-preference"});
  try {
    const shots = [];
    // The first two seconds, no more: what begins later nobody waits for.
    for (const share of [0.15, 1]) { if (!await page.evaluate(probe.hold, {share, within: 2000})) return 0; shots.push((await page.screenshot({type: "png", timeout: time()})).toString("base64")); }
    const paper = await context.newPage(), part = await paper.evaluate(probe.cells, {withIt: shots[0], without: shots[1], size: DRAWING_LIMITS.cell, over: 24});
    await paper.close();
    return part;
  } finally { await page.emulateMedia({reducedMotion: "reduce"}); }
}

/** A page of the site as a visitor gets it: only its own files, no scripts but the published ones, nothing sent. `work(page, {context, time, lost, scripts})`. */
export async function openedPage(browser, {html: body, view, url, own, asset, sizes = new Map(), until}, work) {
  const context = await browser.newContext(contextOf(view, browser.version()));
  const time = () => Math.max(1000, Math.min(25000, until - Date.now()));
  context.setDefaultTimeout(time());
  const lost = new Map(), scripts = [], live = liveScripts(body);
  let served = false;
  try {
    await context.route("**/*", async route => {
      const request = route.request(), type = request.resourceType();
      if (!served && type === "document" && request.url() === url) { served = true; return route.fulfill({contentType: "text/html; charset=utf-8", body, headers: {"content-security-policy": POLICY, "referrer-policy": "no-referrer"}}); }
      const path = request.method() === "GET" ? own(request.url()) : null;
      if (path === null || !allowed(type, path, live)) return route.abort().catch(() => {});
      const file = await asset(path).catch(() => ({status: 0}));
      if (!file.body) { if (file.status >= 400) lost.set(path, file.status); return route.abort().catch(() => {}); }
      if (type === "image") sizes.set(path, file.body.length);
      return route.fulfill({body: file.body, contentType: file.type || "application/octet-stream"}).catch(() => {});
    });
    const page = await context.newPage();
    page.on("dialog", dialog => dialog.dismiss().catch(() => {}));
    page.on("pageerror", error => { if (scripts.length < 5) scripts.push({text: String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200), own: !/\/assets\//.test(String(error?.stack ?? ""))}); });
    await page.goto(url, {waitUntil: "load", timeout: time()});
    return await work(page, {context, time, lost, scripts});
  } finally { await context.close().catch(() => {}); }
}

async function onePage(browser, {html: body, view, url, origin, own, asset, sizes, limit, menu, until, refs, families = null, drawn = false, made = null, press = false}) {
  return openedPage(browser, {html: body, view, url, own, asset, sizes, until}, async (page, {context, time, lost, scripts}) => {
    await page.evaluate(() => Promise.race([document.fonts.ready.then(() => true), new Promise(r => setTimeout(r, 3000))]));
    await page.evaluate(probe.install);
    const covered = await page.evaluate(probe.heading);
    await page.evaluate(probe.walk, limit);
    const facts = await page.evaluate(probe.facts, {width: VIEWS[view].width, limit});
    facts.habits = await page.evaluate(probe.habits);
    facts.brief = families ? await page.evaluate(probe.brief, {families}) : null;
    facts.common = families ? await page.evaluate(probe.commonParts) : [];
    facts.pictures = made ? await page.evaluate(probe.pictures, made) : null;
    for (const picture of facts.pictures?.images ?? []) picture.bytes = sizes.get(own(picture.src)) ?? 0;
    facts.drawing = drawn ? await page.evaluate(probe.drawing) : null;
    if (facts.drawing?.first && view === "desktop") {
      // The part of the first screen it takes: a picture with it and one without.
      const shot = async () => (await page.screenshot({type: "png", timeout: time()})).toString("base64"), withIt = await shot();
      const style = await page.addStyleTag({content: "svg.drawing,.drawing svg{opacity:0!important;transition:none!important}"});
      const without = await shot(), paper = await context.newPage();
      await style.evaluate(el => el.remove());
      facts.drawing.cells = await paper.evaluate(probe.cells, {withIt, without, size: DRAWING_LIMITS.cell});
      await paper.close();
    }
    if (drawn && view === "desktop" && facts.brief?.moves) facts.brief.motion = await motionOf(page, context, time);
    facts.changed = view === "desktop" && refs?.length ? await page.evaluate(probe.compare, refs) : [];
    if (facts.texts.length) {
      await page.evaluate(probe.blank);
      const height = Math.min(facts.height, limit);
      const image = await page.screenshot({type: "png", fullPage: true, clip: {x: 0, y: 0, width: VIEWS[view].width, height}, timeout: time()});
      const paper = await context.newPage();
      const ratios = await paper.evaluate(probe.contrast, {image: image.toString("base64"), texts: facts.texts.map(({x, y, w, h, color, dim}) => ({x, y, w, h, color, dim}))});
      facts.texts.forEach((text, i) => { text.contrast = ratios[i]; });
      await paper.close();
    }
    const opened = menu ? await page.evaluate(probe.openMenu) : null, controls = press ? await page.evaluate(probe.controls).catch(() => []) : [];
    return {...facts, controls, covered, lost: [...lost], scripts, heavy: [...sizes].filter(([path, bytes]) => bytes > HEAVY && facts.images.some(i => own(i.src) === path)), menu: opened};
  });
}

// ---------- the site ----------

/** What is known of the site besides the page: its menu, whether there is a catalog, its phones, dead links, the answer to a wrong address. */
async function surroundings(s) {
  const read = async (tool, args) => { try { return (await s.run.call(s.run.targets.site, "/tools/" + tool, args)).data?.items ?? null; } catch (error) { if (error instanceof Stop) throw error; return null; } };
  const [pages, phones] = await Promise.all([read("cms_tree_list", {active: "Y", limit: 100}), read("cms_site_phone_list", {limit: 50})]);
  const menu = [], names = new Map();
  for (const item of pages ?? []) {
    if (item.redirect_tree_id || item.redirect || item.active === "N" || item.published === false || typeof item.url !== "string") continue;
    try { const path = new URL(item.url, "https://site.invalid").pathname; if (!menu.includes(path)) { menu.push(path); names.set(path, String(item.name ?? path)); } } catch {}
  }
  return {menu, names, known: pages !== null, shop: pages === null ? undefined : pages.some(p => p.code === "catalog" || /\/catalog$/.test(p.url ?? "")),
    phones: (phones ?? []).map(p => String(p.value ?? "").replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7")).filter(Boolean)};
}

/** Which of the site's own links lead nowhere. Service addresses («/~login») and links with parameters are not asked: they may do something. */
async function deadLinks(s, pages, own, signal) {
  const paths = new Set();
  for (const {html: text} of pages) for (const [, , href] of String(text).matchAll(/<a\b[^>]*?\shref=(["'])(.*?)\1/gi)) {
    const path = own(href.replace(/&amp;/g, "&"));
    if (path && !/^\/(~|cms\/)|\?/.test(path)) paths.add(path);
  }
  const broken = new Map(), queue = [...paths].slice(0, LINKS);
  await Promise.all(Array.from({length: 4}, async () => {
    for (let path; (path = queue.shift()) !== undefined && !signal?.aborted;) {
      const status = await siteFetch(new URL(path, s.run.targets.site.origin), {timeoutMs: 10000, stand: stand(s), headers: headers("desktop")}).then(r => r.status, error => error.redirect || !/слишком большой/.test(error.message) ? 0 : 200);
      if (status === 404 || status === 410 || status >= 500) broken.set(path, status === 404 || status === 410 ? "404" : "ошибка " + status);
    }
  }));
  return broken;
}

/**
 * Sections about to be taken off: named for the button of this run (site_sections_off), or in the brief of a site that is being made (pages.drop).
 * Once the button is proposed the brief forgets them (brief-turn.mjs): the person says no — the next check looks at them as at any page.
 */
function leavingOf(s, around) {
  const plain = text => String(text ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim(), drop = s.building ? (s.brief?.fields?.["pages.drop"]?.value ?? []).map(plain).filter(Boolean) : [];
  const asked = new Set(s.sectionsOff?.paths ?? []);
  return new Map([...around.names].filter(([path, name]) => path !== "/" && (asked.has(path) || drop.includes(plain(name)) || drop.includes(plain(path)))));
}

/** A page is asked for its HTML once for the links and once more by the browser's turn: the first answer is used for both. */
async function run(s, paths, {signal, must = [], menuWanted = true, compare = null}) {
  const check = s.options.browser.check, started = Date.now(), own = ownPath(s);
  await refreshBrief(s);
  const around = await surroundings(s);
  const leaving = leavingOf(s, around);
  const chosen = [...new Set([...paths, ...(menuWanted ? ["/", ...around.menu] : [])])].filter(path => !leaving.has(path)), most = unbounded(s) ? Math.max(check.pages, MOST) : check.pages, pages = chosen.slice(0, most), missed = new Map(chosen.slice(most).map(path => [path, "больше " + most + " страниц за раз"]));
  // The time grows with the site, the memory does not: pages are opened one by one.
  const until = Math.min(started + check.timeoutSeconds * 1000 * Math.max(1, Math.ceil(pages.length / check.pages)), s.run.deadlineAt - 5000);
  const jobs = [];
  for (const view of ["phone", "desktop"]) for (const path of pages) jobs.push({path, view, must: must.includes(path)});
  // Of a section that leaves only one thing is asked: whether it shows somebody else's contacts meanwhile. One window is enough.
  if (expected(s)) for (const path of leaving.keys()) jobs.push({path, view: "desktop", leaving: true});
  const texts = [], queue = [...jobs];
  await Promise.all(Array.from({length: 4}, async () => {
    for (let job; (job = queue.shift()) && !signal?.aborted;) try { const got = await html(s, job.path, job.view); if (got.html) { job.html = got.html; texts.push(got); } } catch {}
  }));
  // Blocks of the kit changed by hand are looked at beside their samples; blocks this run has made and that are gone are named.
  if (compare) for (const job of jobs) if (job.view === "desktop" && job.html) Object.assign(job, await compare(job.html, job.path).catch(error => { if (error instanceof Stop) throw error; return {}; }));
  if (signal?.aborted) throw signal.reason;
  const [broken, unknown] = await Promise.all([deadLinks(s, texts, own, signal), siteFetch(new URL("/net-takoi-stranitsy-" + randomBytes(5).toString("hex"), s.run.targets.site.origin), {timeoutMs: 15000, stand: stand(s), headers: headers("desktop")}).then(r => r.status, () => null)]);
  const want = expected(s), site = {broken, shop: around.shop, phones: around.phones, menu: true, brief: want, texts: want ? [] : null, scenes: want ? [] : null, pressed: want ? [] : null, foreign: new Set(), said: saidText(s), told: [], common: [], names: around.names, controls: s.building && s.confirmAll && menuWanted ? [] : null};
  const seen = await look(s, jobs, {site, signal, until});
  for (const [path, why] of seen.missed) if (!leaving.has(path)) missed.set(path, why);
  s.run.log.info("site.check", {run: s.run.id, pages: pages.length, missed: missed.size || undefined, seconds: Math.round((Date.now() - started) / 100) / 10, memoryMb: seen.peak || undefined});
  // Whether something is missing on the whole site is told only when the whole site was looked at.
  const lacking = want && menuWanted && !missed.size ? judgeBriefSite(want, site.texts, site.scenes, site.pressed) : [];
  const whole = want?.building && menuWanted && !missed.size, ground = want?.building ? await groundTexts(s) : [], known = want?.building ? judgeCommon(site.common, s.passes?.plan, ground) : {parts: [], keys: new Set(), findings: []};
  const said = groundOf(ground);
  const claims = whole ? claimsOf(site.told.map(page => ({...page, lines: page.lines.flatMap(line => !known.keys.has(keyOf(line)) ? [line] : sentences(line).filter(one => placeGuess(one, said)))})), ground, [want.thought]) : null;
  if (whole) s.common = known.parts.map(({id, question, page, name}) => ({id, question, page, name}));
  if (claims) s.claims = claims.filter(c => c.kind === "promise" || !s.grounds?.has(keyOf(c.text)));
  // An edit of a site already made: an edit is his own order and is not judged, but a guess of this run about his place is told.
  if (want && !want.building && s.siteChanged?.size) {
    const former = new Map([...s.siteChanged].map(([path, info]) => [path, info.created ? "" : s.siteFormer?.get(info.was)?.desktop ?? null])), old = path => keyOf(String(former.get(path)).replace(/<(style|script)\b[\s\S]*?<\/\1\s*>|<[^>]*>|&[a-z0-9#]+;/gi, " "));
    const fresh = (site.told ?? []).filter(page => typeof former.get(page.page) === "string").map(page => { const was = old(page.page); return {...page, lines: page.lines.flatMap(sentences).filter(one => !was.includes(keyOf(one)))}; });
    if (fresh.length) s.guesses = claimsOf(fresh, await groundTexts(s)).filter(c => c.place && !s.grounds?.has(keyOf(c.text)));
  }
  return {findings: [...seen.findings, ...lacking, ...promised(s, claims ?? []), ...known.findings, ...judgeSite({unknown})], pages: pages.filter(p => !missed.has(p)), missed, names: seen.names, site, until, leaving, foreign: [...site.foreign].map(path => ({path, name: leaving.get(path)}))};
}

/** A promise he has not given is an error: a visitor comes and asks for it. With its ground named by the engine it is an error no more, the person is still told of it. */
const promised = (s, claims) => claims.filter(c => c.kind === "promise" && !s.grounds?.has(keyOf(c.text))).slice(0, CLAIM_LIMITS.errors).map(c => ({id: "promise " + keyOf(c.text), level: "error", rule: PROMISE, page: c.page, view: null, common: false, brief: true,
  what: "обещание, которого человек не давал: «" + c.text.slice(0, 200) + "»", fix: "убери обещание или скажи только то, что он сказал сам; если он это говорил другими словами — site_check с grounds: [{text, quote — его дословный отрывок}]"}));
const PROMISE = "бриф: обещание";
/** Everything else he has not said, for the engine: once a build, and never an error — the program cannot tell a paraphrase from an invention. */
export function unsaid(s) {
  const list = s.claimsTold ? [] : (s.building ? (s.claims ?? []).filter(c => c.kind !== "promise") : s.guesses ?? []).slice(0, CLAIM_LIMITS.given);
  if (list.length) s.claimsTold = true;
  return list.map(c => ({page: c.name, text: c.text.slice(0, 200)}));
}
export const UNSAID = "Этого нет в словах человека. Выдуманное о нём и его деле убери, а не перепиши другими словами; пересказ его слов оставь. Фраза стоит там, где посетитель нажимает или двигает, — элемент не убирай, скрипт их считает: поставь на её место слова человека или общеизвестное. Второй раз не назову, а что останется — покажу человеку.";
/** The line of the answer: up to five sentences word for word, with the page. */
export function claimsLine(s) {
  const all = (s.building ? s.claims : s.guesses) ?? [], list = all.filter((c, i) => !c.place || all.findIndex(one => one.place && one.word.slice(0, 5) === c.word.slice(0, 5)) === i), page = c => " (" + (c.page === "/" ? "главная страница" : "страница «" + String(c.name).slice(0, 40) + "»") + ")";
  if (!list.length) return null;
  return "Проверьте на сайте: этого не было в ваших сообщениях — " + list.slice(0, CLAIM_LIMITS.told).map(c => "«" + (c.text.length > 130 ? c.text.slice(0, 127).trimEnd() + "…" : c.text) + "»" + page(c)).join("; ") + (list.length > CLAIM_LIMITS.told ? "; и ещё " + (list.length - CLAIM_LIMITS.told) : "") + "."
    + (s.claimsButton === "now" ? " Убрать их можно кнопкой ниже." : s.claimsButton === "after" ? " Кнопка «Убрать с сайта» появится после снятия старых разделов." : "");
}
/** Grounds named by the engine: [what was not taken]. */
async function groundsGiven(s, grounds) {
  const texts = await groundTexts(s), no = [], all = [...s.claims ?? [], ...s.guesses ?? []];
  for (const {text, quote} of grounds) {
    const claim = all.find(c => keyOf(c.text) === keyOf(text)) ?? all.find(c => keyOf(text).length > 20 && keyOf(c.text).startsWith(keyOf(text).slice(0, 180)));
    if (claim && grounded(claim, quote, texts)) (s.grounds ??= new Set()).add(keyOf(claim.text)); else no.push("«" + String(text).slice(0, 80) + "»: " + (claim ? "такого отрывка об этом в словах человека нет" : "этой фразы среди названных нет"));
  }
  return no;
}

/** One check at a time on the machine. null — too many are waiting. */
export const inLine = (s, work) => browserLine.take(async () => { s.run.checkStop(); return work(); }, 5);
const told = missed => [...missed].map(([path, why]) => path + " — " + why);

/**
 * What belongs to the whole site and stays after two checks is out of the engine's reach or not worth its turns (the factory footer,
 * the site's name): from the third check it is a remark to tell the person, and the check can end with no errors.
 */
function tired(s, merged) {
  const told = s.siteTold ??= new Map();
  return merged.map(f => {
    if (f.level !== "error" || !f.common) return f;
    const times = told.get(f.id) ?? 0;
    told.set(f.id, times + 1);
    return times < 2 ? f : {...f, level: "note", fix: "называлось уже дважды: если исправить нельзя, больше не пробуй и скажи человеку"};
  });
}

/** The tool: {pages?: [paths], path?: an HTML file of the draft}. Returns {text} or {refused}. `local` serves the file (tools.mjs). */
export async function siteCheck(s, {pages, local, compare = null, grounds = []}) {
  const check = s.options.browser.check;
  const free = unbounded(s);
  if (!free && (s.siteChecks ?? 0) >= check.perRun) return {refused: "За одно поручение можно проверить сайт не больше " + check.perRun + " раз. Закончи работу и честно скажи, какие ошибки остались: последнюю проверку сделает программа."};
  s.siteChecks = (s.siteChecks ?? 0) + 1;
  const signal = s.run.stepAbort?.signal, left = free ? 99 : check.perRun - s.siteChecks, rev = s.siteRev ?? 0;
  const refusedGrounds = grounds.length ? await groundsGiven(s, grounds) : [];
  const done = await inLine(s, async () => {
    if (!local) return run(s, pages?.length ? pages : [...(s.siteChanged?.keys() ?? [])], {signal, must: pages ?? [], menuWanted: !pages?.length, compare});
    const seen = await look(s, ["phone", "desktop"].map(view => ({path: local.name, view, html: local.html})), {site: {menu: false, said: saidText(s)}, signal, until: Date.now() + check.timeoutSeconds * 1000, local});
    return {...seen, pages: seen.missed.size ? [] : [local.name]};
  });
  if (!done) { s.siteChecks--; return {refused: "Проверка сайта сейчас занята другими поручениями: повтори через минуту."}; }
  if (!local) s.siteLast = {rev, ...done};
  const {remarks, ...rest} = report(tired(s, merge(s.passes ? done.findings.filter(f => !/^вид: (надпись|одинаковые|первый|пустой)/.test(f.rule)) : done.findings)), {pages: done.pages, missed: told(done.missed), left}), going = leavingLine((done.foreign ?? []).map(f => f.name));
  const news = local ? [] : unsaid(s);
  return {text: JSON.stringify({...rest, ...(news.length ? {unsaid: {about: UNSAID, list: news}} : {}), ...(refusedGrounds.length ? {groundsNotTaken: refusedGrounds} : {}), remarks: [...remarks, ...(going ? [{rule: "старые разделы", where: done.foreign.map(f => f.name).join(", "), what: "на разделах, которые пора снять, чужие сведения", fix: "не правь их: предложи снять через site_sections_off"}] : [])]})};
}

/**
 * The check after the work: {line — for the answer, fresh — errors this run has made}, or null when the run has changed no page.
 * What was wrong before is told from the pages as they were (rememberPages): they are looked at only when there are errors at all,
 * so a clean edit costs one look. `leaving` — sections about to be taken off that show somebody else's contacts: told by whoever knows whether they are off by then (leavingLeft).
 * Unknown how it was (a restart) — an error is told but never taken for a new one.
 */
export async function finalCheck(s, {unavailable = null} = {}) {
  const browser = s.options.browser;
  if (!browser?.check?.auto || !s.siteChanged?.size) return null;
  // A step of a build where every change is asked for: the site is not whole yet, it is looked at with the last one.
  if (s.building && s.pending) return null;
  if (unavailable) return {line: verdict({failed: "браузер сейчас не работает"}), fresh: []};
  if (s.run.deadlineAt - Date.now() < 45000) return {line: verdict({failed: "заканчивается срок поручения"}), fresh: []};
  const every = [...s.siteChanged.keys()], signal = s.run.stepAbort?.signal;
  s.run.event("Проверяю изменённые страницы сайта на телефоне и компьютере", "tool");
  try {
    const result = await inLine(s, async () => {
      // A site just made by its brief is looked at whole: a factory «Контакты» with somebody's hours is its fault too.
      const last = !s.building && s.siteLast?.rev === (s.siteRev ?? 0) && every.every(path => s.siteLast.pages.includes(path) || s.siteLast.leaving?.has(path)) ? s.siteLast : null;
      const now = last ?? await run(s, every, {signal, menuWanted: !!s.building}), changed = every.filter(path => !now.leaving?.has(path)), leaving = now.foreign ?? [];
      s.siteLast = {...now, rev: s.siteRev ?? 0};
      const errors = now.findings.filter(f => f.level === "error" && (changed.includes(f.page) || !f.page || (f.brief && s.building)));
      const jobs = new Map(), formerOf = path => s.siteFormer?.get(s.siteChanged.get(path)?.was) ?? null;
      const want = (path, view, kept) => { if (kept) jobs.set(path + "|" + view, {path, view, html: kept[view]}); };
      for (const f of errors) if (f.page && !(f.brief && s.building)) { const info = s.siteChanged.get(f.page), kept = info.created ? f.common ? s.siteFormer?.get("/") : null : formerOf(f.page); want(info.created ? "/" : info.was, f.view, kept); }
      const before = jobs.size ? await look(s, [...jobs.values()], {site: {...now.site, texts: null, scenes: null, pressed: null}, signal, until: Math.min(Date.now() + browser.check.timeoutSeconds * 1000, s.run.deadlineAt - 5000)}) : {findings: [], missed: new Map()};
      const had = (path, id) => before.findings.some(b => b.page === path && b.id === id), fresh = [], old = [];
      for (const f of errors) {
        const info = f.page ? s.siteChanged.get(f.page) : null, base = info?.created ? "/" : info?.was;
        // Of a new page everything of its own is new; of the header and the footer — what the main page did not have.
        const isNew = f.brief && s.building ? true : !info ? false : info.created && !f.common ? true : !!s.siteFormer?.get(base) && !before.missed.has(base) && !had(base, f.id);
        (isNew ? fresh : old).push(f);
      }
      const label = page => { const name = now.names.get(page); return name ? "«" + name.slice(0, 40) + "»" : page; };
      const missed = changed.filter(path => now.missed.has(path)), told = {fresh: merge(fresh, label), old: merge(old.filter(f => !fresh.some(n => n.id === f.id)), label)};
      if (!changed.length && !now.pages.length) return {line: null, leaving, fresh: []};
      const mine = told.fresh.filter(f => f.rule !== PROMISE);
      return {line: verdict({...told, fresh: mine, aside: told.fresh.length - mine.length, pages: s.building ? now.pages.length : now.pages.filter(p => changed.includes(p)).length, missed, failed: missed.length && missed.length === changed.length ? now.missed.get(missed[0]) : null}), leaving, fresh: told.fresh, engine: merge(fresh), errors: errors.map(f => f.id + "|" + f.page), controls: now.site.controls ?? [], unsaid: s.building ? unsaid(s) : []};
    });
    return result ?? {line: verdict({failed: "сейчас проверяются другие сайты"}), fresh: []};
  } catch (error) {
    if (error instanceof Stop) throw error;
    s.run.log.warn("site.check.failed", {run: s.run.id, error});
    return {line: verdict({failed: "проверка прервалась"}), fresh: []};
  }
}

/** The line about them after the end of the work: what the program has taken off itself meanwhile (brief-turn.mjs, sectionsOff) is no remark any more. */
export const leavingLeft = (s, leaving) => leavingLine((leaving ?? []).filter(f => !s.takenOff?.has(f.path) && !s.takenOff?.has(f.name)).map(f => f.name));

/** Errors as they are now, for the passes of a build (passes.mjs): of these pages, or of the whole site (`pages` null). Not counted among the checks of the engine. {errors, missed} or null — it could not be looked at. */
export async function errorsNow(s, pages = null) {
  const done = await inLine(s, () => run(s, pages ?? [...(s.siteChanged?.keys() ?? [])], {signal: s.run.stepAbort?.signal, must: pages ?? [], menuWanted: !pages}));
  if (!done) return null;
  if (!pages) s.siteLast = {rev: s.siteRev ?? 0, ...done};
  return {errors: merge(done.findings.filter(f => f.level === "error" && !done.leaving?.has(f.page))), missed: told(new Map([...done.missed].filter(([path]) => !done.leaving?.has(path))))};
}

/** The order of the one more turn. */
export const continuation = (found, last = true, news = []) => "## Проверка сайта после твоей работы\n" + (found.length ? "Программа проверила страницы, которые ты изменил, и нашла ошибки, которых до этого поручения не было:\n" : "Ошибок программа не нашла.") +
  found.slice(0, 12).map(f => "- " + f.where + ": " + f.what + ". Как исправить: " + f.fix + ".").join("\n") +
  (news.length ? "\n\n" + UNSAID + "\n" + news.map(c => "- " + c.page + ": «" + c.text + "»").join("\n") + "\n" : "") +
  "\nИсправь только " + (found.length ? "эти ошибки" + (news.length ? " и эти фразы" : "") : "эти фразы") + ", остальное не меняй. " + (last ? "Это последний заход: после него программа проверит страницы ещё раз и сама напишет человеку, что осталось." : "После этого программа проверит страницы ещё раз.") + " Не исправить — скажи почему. Закончи итогом по всему поручению; о самой проверке не пиши.";
