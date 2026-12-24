import {randomBytes} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";

/**
 * What the browsers of the executor share (README, «Проверка сайта»): the line — one at a time —, the phone a site is shown, the
 * modest launch and the limit of memory. The machine is small and other runs work on it: a page that eats the memory ends its own
 * browser, never the service.
 */
export const VIEWS = {phone: {width: 390, height: 844}, desktop: {width: 1440, height: 900}};
/** Sites choose the header of a phone by the browser's name: without it a «phone» was shown the page of a computer. */
export const phoneAgent = version => "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + (String(version ?? "").split(".")[0].replace(/\D/g, "") || "130") + ".0.0.0 Mobile Safari/537.36";
export const contextOf = (view, version) => ({viewport: VIEWS[view], deviceScaleFactor: 1, ...(view === "phone" ? {userAgent: phoneAgent(version), isMobile: true, hasTouch: true} : {}),
  locale: "ru-RU", serviceWorkers: "block", acceptDownloads: false, reducedMotion: "reduce"});

/** A line of one place: `take(work, room)`; more than `room` waiting — a refusal, null. */
export function createLine() {
  let last = Promise.resolve(), waiting = 0;
  return {
    get busy() { return waiting; },
    async take(work, room = 3) {
      if (waiting > room) return null;
      waiting++;
      const turn = last.then(work);
      last = turn.catch(() => {});
      try { return await turn; } finally { waiting--; }
    },
  };
}

/** The look at a page (browser_check) and the check of the site share one place: two such browsers and a look at another site (web-view.mjs, a line of its own) would not fit into the service's memory. */
export const browserLine = createLine();

const PAGE = 4096;
/**
 * Memory of the processes of the browser started with `mark` in its arguments, MB: every process without what it shares, and the
 * largest shared part once. null — cannot be told (not Linux, no such process yet).
 */
export function memoryOf(mark, proc = "/proc") {
  let names;
  try { names = readdirSync(proc).filter(name => /^\d+$/.test(name)); } catch { return null; }
  const parent = new Map(), roots = [];
  for (const pid of names) {
    try {
      const stat = readFileSync(proc + "/" + pid + "/stat", "utf8");
      parent.set(pid, stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (readFileSync(proc + "/" + pid + "/cmdline", "utf8").includes(mark)) roots.push(pid);
    } catch {}
  }
  if (!roots.length) return null;
  const mine = new Set(roots);
  for (let grown = true; grown;) {
    grown = false;
    for (const [pid, of] of parent) if (!mine.has(pid) && mine.has(of)) { mine.add(pid); grown = true; }
  }
  let own = 0, shared = 0;
  for (const pid of mine) {
    try { const [, resident, common] = readFileSync(proc + "/" + pid + "/statm", "utf8").split(" ").map(Number); own += Math.max(0, resident - common); shared = Math.max(shared, common); } catch {}
  }
  return Math.round((own + shared) * PAGE / 1048576);
}

/**
 * Chromium with its own sandbox, one page process and a watch over its memory. Returns {browser, peak(), over(), close()}: `over` —
 * the limit was passed and the browser has been closed. `measure` is for the checks.
 */
export async function launchGuarded(chromium, {channel, memoryMb, measure = memoryOf, timeout = 30000}) {
  const mark = "--skai-check=" + randomBytes(8).toString("hex");
  const browser = await chromium.launch({channel: channel || undefined, chromiumSandbox: true, timeout,
    args: [mark, "--renderer-process-limit=1", "--js-flags=--max-old-space-size=256", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-gpu", "--mute-audio"]});
  let peak = 0, over = false;
  const watch = setInterval(() => {
    const now = measure(mark);
    if (now === null) return;
    peak = Math.max(peak, now);
    if (now > memoryMb && !over) { over = true; browser.close().catch(() => {}); }
  }, 300);
  watch.unref?.();
  return {browser, peak: () => peak, over: () => over, close: async () => { clearInterval(watch); await browser.close().catch(() => {}); }};
}
