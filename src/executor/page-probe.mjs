/**
 * What is measured inside a page (site-check.mjs). These functions run in the browser: each is whole by itself, takes and returns
 * plain data. They only look; `openMenu` presses the button of the menu, nothing else is ever pressed or sent.
 */

/** Installs the helpers of the probe into the page. */
export function install() {
  const zoneOf = el => el.closest(".modal,dialog,[role=dialog]") ? "window" : el.closest("header,#js-header,.shop-menu-footer,#sx-menu,.mm-menu") ? "header" : el.closest("footer") ? "footer"
    : el.closest("[class*=cookie],[class*=legal],[id*=cookie]") ? "common" : "page";
  const words = (el, size = 70) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, size);
  const name = el => { const cls = [...el.classList].filter(c => !/^(g-|col|d-|ng-|js-)/.test(c)).slice(0, 2); return el.localName + (el.id ? "#" + el.id : "") + cls.map(c => "." + c).join(""); };
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.checkVisibility({visibilityProperty: true}); };
  const opacity = el => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  const fixed = el => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true; return false; };
  window.__skai = {zoneOf, words, name, shown, opacity, fixed, seen: new Map()};
}

/** The first screen as a visitor gets it: is the heading under a fixed header? */
export function heading() {
  const {name, shown, words} = window.__skai, h1 = [...document.querySelectorAll("h1")].find(shown);
  if (!h1) return null;
  const r = h1.getBoundingClientRect();
  if (r.top >= innerHeight || r.bottom <= 0) return null;
  const x = Math.min(innerWidth - 2, Math.max(1, r.left + Math.min(r.width, 200) / 2)), y = Math.max(1, r.top + Math.min(r.height / 2, 14));
  const top = document.elementFromPoint(x, y);
  if (!top || top === h1 || h1.contains(top) || top.contains(h1)) return null;
  for (let e = top; e && e !== document.body; e = e.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(e).position)) return {by: name(e), text: words(h1)};
  return null;
}

/** Walks the page down once: pictures that load on sight load, and of every text the best visibility it ever had is remembered. */
export async function walk(limit) {
  const {opacity, shown, seen} = window.__skai;
  const texts = [...document.querySelectorAll("h1,h2,h3,p,li,blockquote")].filter(el => el.textContent.trim()).slice(0, 600);
  const look = () => { for (const el of texts) { const r = el.getBoundingClientRect(); if (r.bottom > innerHeight * 0.15 && r.top < innerHeight * 0.75 && shown(el)) seen.set(el, Math.max(seen.get(el) ?? 0, opacity(el))); } };
  const end = Math.min(document.documentElement.scrollHeight, limit);
  for (let y = 0; y < end; y += innerHeight * 0.6) { scrollTo(0, y); await new Promise(r => setTimeout(r, 90)); look(); }
  scrollTo(0, document.documentElement.scrollHeight); await new Promise(r => setTimeout(r, 90)); look();
  scrollTo(0, 0); await new Promise(r => setTimeout(r, 90));
}

/** Everything that is told by the page itself. `width` — of the window, `limit` — of the height looked at. */
export async function facts({width, limit}) {
  const {zoneOf, words, name, shown, opacity, fixed, seen} = window.__skai, html = document.documentElement;
  const out = {title: document.title.trim(), description: document.querySelector("meta[name=description]")?.content?.trim() ?? "", height: html.scrollHeight};

  // Sideways: only what a finger really moves; a page that hides its overflow does not move.
  scrollTo(60, 0);
  const moved = window.scrollX;
  scrollTo(0, 0);
  if (moved > 1) {
    const clipped = el => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).overflowX !== "visible") return true; return false; };
    const wide = [...document.body.querySelectorAll("*")].filter(el => shown(el) && el.getBoundingClientRect().right > width + 1 && !clipped(el));
    const own = wide.filter(el => !wide.some(other => other !== el && el.contains(other)));
    out.sideways = {by: html.scrollWidth - width, who: [...new Map((own.length ? own : wide).slice(0, 3).map(el => [name(el), {what: name(el), text: words(el, 40), zone: zoneOf(el)}])).values()]};
  }

  out.h1 = [...document.querySelectorAll("h1")].filter(el => getComputedStyle(el).display !== "none").map(el => words(el));
  out.images = [...document.images].filter(shown).slice(0, 200).map(img => ({src: img.currentSrc || img.src, broken: img.complete && !img.naturalWidth, alt: img.hasAttribute("alt"), altText: (img.alt || "").slice(0, 120), zone: zoneOf(img)}));
  out.links = [...document.querySelectorAll("a[href]")].slice(0, 400).map(a => {
    const raw = a.getAttribute("href").trim(), helped = a.hasAttribute("data-toggle") || a.hasAttribute("role") || a.hasAttribute("onclick") || a.hasAttribute("aria-controls") || /(^|\s)(sx|js)-/.test(a.className);
    const id = raw.startsWith("#") && raw.length > 1 ? decodeURIComponent(raw.slice(1)) : null;
    return {raw: raw.slice(0, 300), href: a.href.slice(0, 400), text: words(a, 50) || a.getAttribute("aria-label") || "", zone: zoneOf(a), shown: shown(a), helped, lost: id !== null && !document.getElementById(id) && !document.getElementsByName(id).length};
  });
  out.forms = [...document.querySelectorAll("form")].slice(0, 30).map(f => ({action: f.getAttribute("action"), url: f.action && typeof f.action === "string" ? f.action.slice(0, 300) : "", method: (f.getAttribute("method") || "get").toLowerCase(),
    code: f.dataset.form_code ?? null, zone: zoneOf(f), shown: shown(f), fields: f.querySelectorAll("input:not([type=hidden]),textarea,select").length, text: words(f, 50)}));

  // Texts: what a person reads, with the place it is in.
  const texts = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let all = "";
  const covers = [...document.body.querySelectorAll("*")].filter(el => getComputedStyle(el).position === "fixed" && shown(el)).map(el => el.getBoundingClientRect());
  const taken = new Set();
  for (let node; (node = walker.nextNode());) {
    const text = node.textContent.replace(/\s+/g, " ").trim(), el = node.parentElement;
    if (!text || !el || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "OPTION"].includes(el.tagName)) continue;
    if (!shown(el)) continue;
    all += text + "\n";
    if (texts.length >= 400 || text.length < 2 || taken.has(el) || el.closest("[disabled],[aria-disabled=true],svg")) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter(b => b.width > 3 && b.height > 3), r = lines[0], head = el.closest("h1");
    if (!r || r.left < 0 || r.right > width + 1 || r.top < 0 || r.bottom > limit) continue;
    const st = getComputedStyle(el), dim = opacity(el);
    if (dim < 0.1) continue;
    if (!fixed(el) && covers.some(c => c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top)) continue;
    taken.add(el);
    const clip = (st.webkitBackgroundClip || st.backgroundClip || "").includes("text");
    texts.push({x: r.left, y: r.top, w: r.width, h: r.height, color: st.webkitTextFillColor || st.color, clip, dim, size: parseFloat(st.fontSize), bold: Number(st.fontWeight) >= 700, tag: el.localName, what: name(el), text: text.slice(0, 50), zone: zoneOf(el),
      first: r.top < innerHeight, role: head ? "h1" : el.closest("a,button") ? "act" : el.closest("p,li,dd") ? "p" : null});
    // The heading is looked at whole: its second line may lie on another part of the picture.
    if (head) for (const b of lines.slice(1, 6)) if (b.left >= 0 && b.right <= width + 1 && b.bottom <= limit) texts.push({...texts.at(-1), x: b.left, y: b.top, w: b.width, h: b.height});
  }
  out.texts = texts;
  out.text = all.slice(0, 60000);

  // What the page itself tells, block by block: a phrase cut by <b> is whole, a button and a link of a menu are no telling.
  // `aside` — the same of the footer and of what opens after a press: questions, tabs.
  const blocks = new Map(), beside = new Map(), blockOf = el => { for (let e = el; e; e = e.parentElement) if (!/^(inline|contents)$/.test(getComputedStyle(e).display)) return e; return el; };
  const told = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = told.nextNode()) && blocks.size + beside.size < 900;) {
    const el = node.parentElement;
    if (!node.data.trim() || !el || el.closest("script,style,noscript,template,textarea,option,svg,button,nav") || !["page", "footer"].includes(zoneOf(el))) continue;
    const link = el.closest("a"), box = blockOf(el);
    if (link && (link === box || link.contains(box) || link.innerText.trim() === box.innerText.trim())) continue;
    const to = shown(el) && zoneOf(el) === "page" ? blocks : beside;
    to.set(box, (to.get(box) ?? "") + node.data);
  }
  [out.lines, out.aside] = [blocks, beside].map(m => [...m.values()].map(t => t.replace(/\s+/g, " ").trim().slice(0, 600)).filter(Boolean));
  // A frame with nothing in it: a place kept for a photo. A block that only holds the ground of others lies out of the flow or is hidden from readers.
  const line = side => side.width >= 1 && !/^(none|hidden)$/.test(side.style), sides = st => ["Top", "Right", "Bottom", "Left"].map(s => ({width: parseFloat(st["border" + s + "Width"]), style: st["border" + s + "Style"]})).filter(line);
  const drawsIt = (el, st) => st.backgroundImage !== "none" || ["::before", "::after"].some(p => { const x = getComputedStyle(el, p); return x.content !== "none" && x.content !== "normal" && (x.content.length > 2 || x.backgroundImage !== "none" || x.backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(x.borderTopWidth) > 0); });
  out.frames = [...document.querySelectorAll("div,figure,section,aside,span,p,li,article")].filter(el => zoneOf(el) === "page" && shown(el) && !el.innerText.trim() && !el.querySelector("img,svg,video,picture,canvas,iframe,input,textarea,select,object")).map(el => {
    const st = getComputedStyle(el), r = el.getBoundingClientRect(), border = sides(st), dashed = border.some(s => /^(dashed|dotted)$/.test(s.style));
    if (border.length < 3 || r.width < 140 || r.height < 100 || ["absolute", "fixed"].includes(st.position) || (el.closest("[aria-hidden=true]") && !dashed) || [el, ...el.querySelectorAll("*")].some(x => drawsIt(x, getComputedStyle(x)))) return null;
    return {what: name(el), w: Math.round(r.width), h: Math.round(r.height), dashed};
  }).filter(Boolean).slice(0, 4);

  // Shown to nobody: a text that waits for an animation this visitor has switched off.
  out.unseen = [...seen].filter(([el, best]) => best < 0.1 && el.textContent.trim().length > (/^h/.test(el.localName) ? 2 : 40) && zoneOf(el) === "page"
    && (() => { for (let e = el; e && e !== document.body; e = e.parentElement) if (["absolute", "fixed"].includes(getComputedStyle(e).position) || e.getAttribute("aria-hidden") === "true") return false; return true; })())
    .slice(0, 5).map(([el]) => ({what: name(el), text: words(el, 50) || el.textContent.trim().slice(0, 50)}));

  out.small = [...document.querySelectorAll("a[href],button,summary,[role=button],input[type=submit]")].filter(el => shown(el) && !el.closest("p,li,td,label") && zoneOf(el) !== "window")
    .map(el => [el, el.getBoundingClientRect()]).filter(([, r]) => r.height < 40 || r.width < 24).slice(0, 12).map(([el, r]) => ({what: name(el), text: words(el, 30), w: Math.round(r.width), h: Math.round(r.height), zone: zoneOf(el)}));
  out.long = [...document.querySelectorAll("p,li")].filter(el => shown(el) && zoneOf(el) === "page" && el.children.length < 4 && words(el, 400).length > 200).map(el => {
    const lines = el.getBoundingClientRect().height / (parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4);
    return {what: name(el), text: words(el, 40), chars: Math.round(el.innerText.trim().length / Math.max(1, Math.round(lines)))};
  }).filter(p => p.chars > 90).slice(0, 5);
  out.shop = [...document.querySelectorAll('a[href*="/~shop-"],a[href*="/shop/"]')].filter(shown).map(a => words(a, 30) || a.getAttribute("aria-label") || a.getAttribute("href")).slice(0, 6);
  out.logo = [...document.images].some(img => shown(img) && /\/ac7d2eb6c2a42c32c0ae693c2960822d\./.test(img.src));
  out.foreignFonts = [...document.querySelectorAll("link[rel=stylesheet]")].some(l => /fonts\.googleapis\.com/.test(l.href));
  return out;
}

/** The page without its letters: under them the picture has only the background. */
export function blank() {
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;transition:none!important}";
  document.documentElement.append(style);
}

/** Contrast of every text with the pixels behind it: half of them (`mid`) and the worst part (`low`). */
export async function contrast({image, texts}) {
  const bitmap = await createImageBitmap(await (await fetch("data:image/png;base64," + image)).blob());
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), g = canvas.getContext("2d", {willReadFrequently: true});
  g.drawImage(bitmap, 0, 0);
  const swatch = new OffscreenCanvas(1, 1).getContext("2d", {willReadFrequently: true});
  const rgba = color => { swatch.clearRect(0, 0, 1, 1); swatch.fillStyle = "#000"; swatch.fillStyle = color; swatch.fillRect(0, 0, 1, 1); const [r, gg, b, a] = swatch.getImageData(0, 0, 1, 1).data; return [r, gg, b, a / 255]; };
  const light = ([r, gg, b]) => { const [x, y, z] = [r, gg, b].map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const hex = c => "#" + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  return texts.map(t => {
    const x = Math.max(0, Math.floor(t.x)), y = Math.max(0, Math.floor(t.y)), w = Math.min(bitmap.width - x, Math.ceil(t.w)), h = Math.min(bitmap.height - y, Math.ceil(t.h));
    if (w < 2 || h < 2) return null;
    const data = g.getImageData(x, y, w, h).data, step = Math.max(1, Math.floor(w * h / 240)), ink = rgba(t.color), alpha = ink[3] * t.dim, ratios = [];
    for (let i = 0; i < w * h; i += step) {
      const back = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]], front = back.map((v, n) => ink[n] * alpha + v * (1 - alpha)), a = light(front), b = light(back);
      ratios.push([(Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), back, front]);
    }
    ratios.sort((p, q) => p[0] - q[0]);
    const mid = ratios[ratios.length >> 1], low = ratios[Math.floor(ratios.length * 0.12)];
    return {mid: Math.round(mid[0] * 100) / 100, low: Math.round(low[0] * 100) / 100, ink: hex(mid[2]), back: hex(mid[1])};
  });
}

/**
 * Can a person with a phone get to everything the header offers? Its own links are counted by their full address: «/», «/#menu» and
 * «/contacts» are three places. A header that offers one place or none has nothing to open. Presses the button of the menu when
 * something is out of sight.
 */
export async function openMenu() {
  scrollTo(0, 0);
  const {shown, words, name, opacity} = window.__skai, wait = ms => new Promise(r => setTimeout(r, ms));
  const place = a => a.origin === location.origin && !/^(#|)$/.test(a.getAttribute("href").trim()) ? a.pathname + a.search + a.hash : null;
  const all = () => [...document.querySelectorAll("a[href]")].filter(a => a.closest("header,nav,menu,dialog,[popover],[class*=menu],[id*=menu]") && !a.closest("footer") && place(a) && (a.textContent.trim() || a.getAttribute("aria-label")));
  const seen = () => new Set(all().filter(a => {
    const r = a.getBoundingClientRect();
    return shown(a) && opacity(a) > 0.5 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }).map(place));
  const offered = new Set(all().map(place)), need = offered.size <= 3 ? offered.size : Math.max(3, Math.ceil(offered.size / 2));
  if (offered.size < 2 || seen().size >= need) return {ok: true};
  const buttons = [...document.querySelectorAll('button,summary,[role=button],label[for],a[href^="#"],[popovertarget],[class*=burger],[class*=toggler]')].filter(el => {
    const r = el.getBoundingClientRect();
    return shown(el) && r.top < 180 && r.width >= 14 && !el.closest("form") && !/search|поиск|callback|звон|cookie|принима/i.test(name(el) + " " + words(el) + " " + (el.getAttribute("href") ?? "") + (el.dataset.target ?? ""));
  });
  const top = buttons.filter(el => !buttons.some(other => other !== el && other.contains(el))).sort((a, b) => /menu|меню|burger|toggler/i.test(b.outerHTML.slice(0, 300)) - /menu|меню|burger|toggler/i.test(a.outerHTML.slice(0, 300))).slice(0, 3);
  const before = seen().size;
  let best = before;
  for (const el of top) {
    el.click();
    // Links that were in sight may be covered by the opened menu: what counts is everything a person has seen by now.
    for (let i = 0; i < 8; i++) { await wait(150); const now = seen().size; best = Math.max(best, now); if (now >= need) return {ok: true, by: name(el)}; }
  }
  return {ok: false, by: top[0] ? name(top[0]) : null, seen: best, offered: offered.size};
}

/**
 * Signs of a page put together by habit (site-rules.mjs, «вид»): only of a page made of the kit (`.pg`) — a factory page is not the
 * engine's work. What moves is read from the styles: this visitor has motion switched off.
 */
export function habits() {
  const {shown, words, name, zoneOf} = window.__skai;
  if (!document.querySelector(".pg")) return null;
  const own = el => zoneOf(el) === "page" && el.closest(".pg"), out = {};
  // A short line right above a heading, much smaller than it.
  out.kicker = [...document.querySelectorAll("h1,h2")].filter(h => shown(h) && own(h)).map(h => {
    const up = h.previousElementSibling, text = up && shown(up) ? words(up, 80) : "";
    return text && text.length <= 60 && !up.querySelector("a,img,button") && !/^H[1-6]$/.test(up.tagName) && parseFloat(getComputedStyle(up).fontSize) < parseFloat(getComputedStyle(h).fontSize) * 0.6 ? {text, tag: h.localName} : null;
  }).filter(Boolean).slice(0, 4);
  out.marker = [...document.querySelectorAll("summary")].filter(shown).some(s => { const st = getComputedStyle(s); return st.display === "list-item" && /^disclosure/.test(st.listStyleType) && !getComputedStyle(s, "::marker").content.replace(/normal|none|""/g, ""); });
  // How much of a screen the page has to say, from its first text or picture to the last: a height given to a block fills nothing.
  const said = [...document.querySelectorAll(".pg :is(h1,h2,h3,h4,p,li,dt,dd,a,button,summary,td,label,img,svg,form,address,span)")].filter(el => own(el) && shown(el)).map(el => el.getBoundingClientRect());
  out.short = said.length ? Math.round((Math.max(...said.map(r => r.bottom)) - Math.min(...said.map(r => r.top))) / innerHeight * 100) : null;
  // The first word of the header and the first heading stand on one line, or far apart on purpose.
  const left = el => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; };
  const h1 = [...document.querySelectorAll("h1")].find(el => shown(el) && own(el)), first = [...document.querySelectorAll("header a,header img")].filter(shown).sort((a, b) => left(a) - left(b))[0];
  out.off = h1 && first ? Math.round(Math.abs(left(h1) - (first.localName === "img" ? first.getBoundingClientRect().left : left(first)))) : 0;
  // Three or more neighbours of one size, each with a heading and a line of text.
  out.cards = [...document.querySelectorAll(".pg *")].filter(el => el.children.length >= 3 && own(el)).map(el => [...el.children].filter(shown)).filter(list => list.length >= 3 && list.length <= 4
    && list.every(c => c.querySelector("h2,h3,h4") && !c.querySelector("img[src]") && c.innerText.trim().length < 220 && Math.abs(c.offsetWidth - list[0].offsetWidth) < 3 && Math.abs(c.offsetTop - list[0].offsetTop) < 3 && (getComputedStyle(c).backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(getComputedStyle(c).borderTopWidth) > 0))).slice(0, 1).map(list => name(list[0].parentElement))[0] ?? null;
  const moving = [];
  const walk = rules => { for (const rule of rules) { if (rule.selectorText && rule.style && (rule.style.animationName || rule.style.animation) && !/^(none|)$/.test(rule.style.animationName || rule.style.animation)) moving.push(rule); if (rule.cssRules) try { walk(rule.cssRules); } catch {} } };
  for (const sheet of document.styleSheets) try { walk(sheet.cssRules); } catch {}
  // By the clock, not by the scroll: what a visitor sees in the first seconds without touching anything.
  // The letters a visitor sees: a page made by the program (its marks are in the text) has the fonts of its character.
  const letters = [...document.querySelectorAll(".pg h1,.pg h2,.pg p")].filter(shown).map(el => getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim());
  out.fonts = [...new Set(letters)].filter(f => /^(serif|sans-serif|system-ui|ui-\w+|-apple-system|BlinkMacSystemFont|Segoe UI|Georgia|Times( New Roman)?|Arial( Black| Narrow)?|Helvetica( Neue)?|Verdana|Tahoma|Trebuchet MS|Calibri|Cambria|Palatino( Linotype)?|Book Antiqua|Impact|Courier( New)?|Garamond)$/i.test(f));
  const marks = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  out.made = false;
  for (let n; !out.made && (n = marks.nextNode());) out.made = /^ sx:(hero|services|prices|works|reviews|faq|contacts)\//.test(n.data);
  out.moves = moving.some(rule => {
    const lines = (rule.style.animationTimeline || "auto").split(",").map(t => t.trim());
    if (lines.every(t => t !== "auto")) return false;
    try { return [...document.querySelectorAll(rule.selectorText.replace(/::(before|after)/g, ""))].some(el => own(el) && el.getBoundingClientRect().top + scrollY < innerHeight); } catch { return false; }
  });
  return out;
}

/**
 * Blocks changed by hand beside their samples with the same data (site-compose.mjs, referencesOf): both are measured in one window, one
 * after the other, in the same place of the page. `refs`: [{name, html}]. Returns [{name, lost: [words]}].
 */
export async function compare(refs) {
  const {shown} = window.__skai, wait = () => new Promise(r => setTimeout(r, 60)), out = [];
  const between = name => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    for (let n; (n = walk.nextNode());) if (n.data.startsWith(" sx:" + name + " ")) {
      const nodes = [];
      for (let e = n.nextSibling; e; e = e.nextSibling) { if (e.nodeType === 8 && e.data.trim() === "/sx:" + name) return {open: n, nodes, close: e}; nodes.push(e); }
    }
    return null;
  };
  const moving = root => {
    let found = false;
    const walk = rules => { for (const rule of rules) { if (found) return; if (rule.selectorText && rule.style && !/^(none|)$/.test(rule.style.animationName || rule.style.animation)) try { const s = rule.selectorText.replace(/::(before|after)/g, ""); found ||= root.matches(s) || !!root.querySelector(s); } catch {} if (rule.cssRules) try { walk(rule.cssRules); } catch {} } };
    for (const sheet of document.styleSheets) try { walk(sheet.cssRules); } catch {}
    return found;
  };
  const measure = nodes => {
    const roots = nodes.filter(n => n.nodeType === 1 && n.localName !== "style" && shown(n));
    if (!roots.length) return null;
    const box = roots.map(r => r.getBoundingClientRect()), height = Math.max(1, Math.max(...box.map(b => b.bottom)) - Math.min(...box.map(b => b.top)));
    const paper = getComputedStyle(roots[0].closest(".pg") ?? document.body).backgroundColor, inside = roots.flatMap(r => [r, ...r.querySelectorAll("*")]).filter(shown);
    const painted = el => { const s = getComputedStyle(el), c = s.backgroundColor; return c !== "rgba(0, 0, 0, 0)" && c !== paper; };
let field = 0, color = "";
    for (const el of inside.filter(painted)) { const b = el.getBoundingClientRect(), part = Math.min(b.width, innerWidth) * Math.min(b.height, height) / innerWidth / height; if (part > field) [field, color] = [part, getComputedStyle(el).backgroundColor]; }
    const heads = inside.filter(el => /^(H[1-3]|LEGEND)$/.test(el.tagName)), head = heads.sort((a, b) => parseFloat(getComputedStyle(b).fontSize) - parseFloat(getComputedStyle(a).fontSize))[0];
    return {field, color, photo: Math.max(0, ...inside.filter(el => el.localName === "img").map(el => el.getBoundingClientRect().width)) / innerWidth, size: head ? parseFloat(getComputedStyle(head).fontSize) : 0, font: head ? getComputedStyle(head).fontFamily.split(",")[0].replace(/["']/g, "").trim() : "", moves: roots.some(moving)};
  };
  const percent = n => Math.round(n * 100) + " %";
  for (const {name, html} of refs) {
    const place = between(name);
    if (!place) continue;
    const now = measure(place.nodes), box = document.createElement("template");
    box.innerHTML = html;
    const copy = [...box.content.childNodes];
    place.nodes.forEach(n => n.remove()); place.close.before(...copy);
    await wait();
    const was = measure(copy);
    copy.forEach(n => n.remove()); place.close.before(...place.nodes);
    if (!was) continue;
    const lost = [];
    if (!now) lost.push("блок не виден");
    else {
      if (was.field > 0.45 && now.field < was.field * 0.6) lost.push("цветное поле было " + percent(was.field) + " блока, стало " + percent(now.field));
      else if (was.field > 0.45 && was.color !== now.color) lost.push("цвет поля был " + was.color + ", стал " + now.color);
      if (was.photo > 0.3 && now.photo < was.photo * 0.7) lost.push("фото было " + percent(was.photo) + " ширины экрана, стало " + percent(now.photo));
      if (was.size && now.size < was.size * 0.75) lost.push("заголовок был " + Math.round(was.size) + " px, стал " + Math.round(now.size));
      if (was.font && now.font && was.font !== now.font) lost.push("шрифт заголовка был " + was.font + ", стал " + now.font);
      if (was.moves && !now.moves) lost.push("пропало движение");
    }
    if (lost.length) out.push({name, lost});
  }
  return out;
}

/**
 * The drawing of the main page (drawing.mjs): svg.drawing or an svg in a .drawing. `first` — some of it is on the first screen, `covers` — what it lies over,
 * `pushed` — what would be on the first screen without it, `words` — everything written in it, `texts` — what is seen of that and how large,
 * `lost` — what is hidden here and is not said beside it. Leaves the page as it was.
 */
export function drawing() {
  scrollTo(0, 0);
  const {shown, zoneOf} = window.__skai, H = innerHeight, W = innerWidth, squeeze = text => text.replace(/\s+/g, " ").trim();
  const all = [...document.querySelectorAll("svg.drawing,.drawing svg")].filter(el => zoneOf(el) === "page" && !el.parentElement.closest("svg"));
  const seen = all.filter(shown), first = seen.filter(el => { const r = el.getBoundingClientRect(); return r.top < H && r.bottom > 0; });
  const out = {count: seen.length, first: first.length > 0, html: all.map(el => el.outerHTML.slice(0, 60000)), covers: [], pushed: [], lost: [], texts: [], words: [], cells: null};
  const inside = selector => all.flatMap(el => [...el.querySelectorAll(selector)]);
  const shapes = inside("path,rect,circle,ellipse,line,polyline,polygon,text,use");
  out.shapes = shapes.length;
  out.bytes = Math.max(0, ...all.map(el => new TextEncoder().encode(el.outerHTML).length));
  out.uses = inside("use").length;
  out.pattern = inside("pattern").length > 0;
  const drawn = shapes.filter(el => !/^(text|use)$/.test(el.localName) && !el.closest("clipPath,mask")), paint = el => getComputedStyle(el);
  out.filled = drawn.filter(el => paint(el).fill !== "none").length;
  out.stroked = drawn.filter(el => paint(el).stroke !== "none").length;
  out.wide = Math.round(Math.max(0, ...first.map(el => { const r = el.getBoundingClientRect(); return Math.min(W, r.right) - Math.max(0, r.left); })) / W * 100);
  const body = squeeze(document.body.innerText).toLowerCase().replace(/ё/g, "е");
  for (const el of inside("text,tspan,textPath")) {
    const text = squeeze([...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(" "));
    if (!text) continue;
    out.words.push(text);
    const m = el.getScreenCTM();
    if (shown(el) && m) out.texts.push({text, px: Math.round(parseFloat(getComputedStyle(el).fontSize) * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * 10) / 10});
    else if (!body.includes(text.toLowerCase().replace(/ё/g, "е"))) out.lost.push(text);
  }
  const root = first[0] ?? seen[0] ?? all[0];
  if (!root) return out;
  const named = root.closest("[aria-label],[aria-labelledby]"), title = [...root.children].find(el => el.localName === "title");
  out.hidden = !!root.closest("[aria-hidden=true],[role=presentation],[role=none]");
  out.label = squeeze(root.getAttribute("aria-label") || (named && named !== root && named.querySelectorAll("a,button,h1,p").length === 0 ? named.getAttribute("aria-label") : "") || (root.getAttribute("aria-labelledby") ?? "").split(/\s+/).map(id => id && document.getElementById(id)?.textContent || "").join(" ") || title?.textContent || "") || null;
  const h1 = [...document.querySelectorAll("h1")].find(shown);
  if (!h1) return out;
  // The button of the first screen: a link or a button after the heading, whichever it is.
  const acts = () => [...document.querySelectorAll("a[href],button")].filter(el => shown(el) && zoneOf(el) === "page" && h1.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const whole = el => { const r = el.getBoundingClientRect(); return r.top >= -1 && r.bottom <= H + 1; };
  const style = document.createElement("style");
  document.documentElement.append(style);
  // Hit by the shapes themselves, though the page lets the pointer through.
  style.textContent = "svg.drawing,.drawing svg,svg.drawing *,.drawing svg *{pointer-events:visiblePainted!important}";
  const range = document.createRange(); range.selectNodeContents(h1);
  const over = rects => { const points = rects.filter(r => r.width > 4 && r.height > 4).flatMap(r => [0.1, 0.3, 0.5, 0.7, 0.9].map(x => [r.left + r.width * x, r.top + r.height / 2])).filter(([x, y]) => x > 0 && x < W && y > 0 && y < H); return points.length > 0 && points.filter(([x, y]) => all.some(el => el.contains(document.elementFromPoint(x, y)))).length > points.length * 0.15; };
  if (over([...range.getClientRects()])) out.covers.push("заголовок");
  if (acts().filter(whole).some(el => over([el.getBoundingClientRect()]))) out.covers.push("кнопку");
  const now = [whole(h1), acts().some(whole)];
  style.textContent = "svg.drawing,.drawing:not(:has(h1,h2,p,a,button)),.drawing svg{display:none!important}";
  const without = [whole(h1), acts().some(whole)];
  style.remove();
  if (without[0] && !now[0]) out.pushed.push("заголовок");
  if (without[1] && !now[1]) out.pushed.push("главную кнопку");
  return out;
}

/**
 * Pictures of the page as they are shown: `first` — on the first screen, `far` — well below it, `crop` — what part of the picture is seen, in shares of it: [left, right, top,
 * bottom]. `made` — [{url, width, height}], for pictures of styles, whose size the page does not tell.
 */
export function pictures(made) {
  scrollTo(0, 0);
  const {shown, zoneOf} = window.__skai, W = innerWidth, H = innerHeight, out = {images: []};
  const share = (at, room) => { const n = parseFloat(at); return Number.isNaN(n) ? 0.5 : /%$/.test(at) ? n / 100 : room ? Math.max(0, Math.min(1, n / room)) : 0.5; };
  /** The seen part of a picture nw by nh that covers a box, whose sides may go beyond the window. */
  const crop = (r, nw, nh, fit, position) => {
    if (!nw || !nh || !r.width || !r.height) return null;
    let x = [0, 1], y = [0, 1];
    if (fit === "cover") {
      const k = Math.max(r.width / nw, r.height / nh), sw = r.width / (nw * k), sh = r.height / (nh * k), [px, py = "50%"] = position.split(" ");
      const left = share(px, r.width - nw * k) * (1 - sw), top = share(py, r.height - nh * k) * (1 - sh);
      x = [left, left + sw]; y = [top, top + sh];
    }
    const a = Math.max(0, -r.left) / r.width, b = Math.max(0, r.right - W) / r.width;
    return [x[0] + (x[1] - x[0]) * a, x[1] - (x[1] - x[0]) * b, ...y].map(v => Math.round(v * 1000) / 1000);
  };
  const push = (el, src, more) => { const r = el.getBoundingClientRect(); out.images.push({src: src.slice(0, 400), first: r.top < H && r.bottom > 0, far: r.top > H * 1.2, large: r.width * r.height > W * H * 0.04, ...more(r)}); };
  for (const img of [...document.images].filter(el => shown(el) && zoneOf(el) === "page").slice(0, 80)) {
    const s = getComputedStyle(img);
    push(img, img.currentSrc || img.src, r => ({tag: true, lazy: img.loading === "lazy", alt: img.getAttribute("alt")?.trim() ?? null, hidden: !!img.closest("[aria-hidden=true],[role=presentation],[role=none]"), crop: crop(r, img.naturalWidth, img.naturalHeight, s.objectFit, s.objectPosition)}));
  }
  for (const el of [...document.querySelectorAll("body *")].slice(0, 4000)) for (const pseudo of [null, "::before", "::after"]) {
    const s = getComputedStyle(el, pseudo), src = /url\("?([^")]+)/.exec(s.backgroundImage)?.[1];
    if (!src || /^data:/.test(src) || !shown(el) || zoneOf(el) !== "page") continue;
    const known = made.find(m => src.endsWith(m.url));
    push(el, src, r => ({tag: false, crop: known ? crop(r, known.width, known.height, s.backgroundSize, s.backgroundPosition) : null}));
  }
  return out;
}

/** Every motion by the clock held at one share of its time, `within` ms at most: 0 — the first moment, 1 — all of it. Returns the length, 0 — nothing moves. */
export function hold({share, within = 10000}) {
  const list = document.getAnimations().filter(a => a.timeline === document.timeline && a.effect);
  const ends = list.map(a => a.effect.getComputedTiming()).map(t => Number.isFinite(t.endTime) ? t.endTime : t.delay + t.duration), all = Math.min(within, Math.max(0, ...ends));
  for (const a of list) { a.pause(); a.currentTime = share >= 1 ? all : Math.max(1, all * share); }
  return all;
}

/**
 * What part of the window the drawing touches, in percent: two pictures, with it and without, cells of 24 px from the upper left corner. By cells, not by
 * paint: a line takes 2 % of the paint and holds a third of the screen.
 */
export async function cells({withIt, without, size, over = 12}) {
  const read = async data => { const b = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob()), g = new OffscreenCanvas(b.width, b.height).getContext("2d", {willReadFrequently: true}); g.drawImage(b, 0, 0); return {w: b.width, h: b.height, d: g.getImageData(0, 0, b.width, b.height).data}; };
  const a = await read(withIt), b = await read(without), across = Math.floor(a.w / size), down = Math.floor(a.h / size), touched = new Uint8Array(across * down);
  for (let y = 0; y < down * size; y++) for (let x = 0; x < across * size; x++) {
    const i = (y * a.w + x) * 4;
    if (0.299 * Math.abs(a.d[i] - b.d[i]) + 0.587 * Math.abs(a.d[i + 1] - b.d[i + 1]) + 0.114 * Math.abs(a.d[i + 2] - b.d[i + 2]) > over) touched[Math.floor(y / size) * across + Math.floor(x / size)] = 1;
  }
  return Math.round(touched.reduce((n, v) => n + v, 0) / touched.length * 1000) / 10;
}

/**
 * What of the page is compared with the brief of the site (site-rules.mjs, judgeBrief). `families` — [of headings, of the text]. This visitor
 * has motion switched off, so whatever still runs by the clock was not stopped. `shape` — where the main picture of the first screen is
 * about the heading; null — it cannot be told for sure.
 */
/**
 * Sections of common knowledge (common.mjs): [{id, question, lines}], as they are read — and all that waits for a press in them, block by block, as facts() takes it: of three captions a script shows one,
 * and the other two are of the same section (proba-28).
 */
export function commonParts() {
  const blockOf = el => { for (let e = el; e; e = e.parentElement) if (!/^(inline|contents)$/.test(getComputedStyle(e).display) || /^(P|LI|DIV|H[1-6]|DD|DT|FIGCAPTION|BLOCKQUOTE)$/.test(e.tagName)) return e; return el; };
  const flat = t => t.replace(/\s+/g, " ").trim().slice(0, 600), all = root => {
    const blocks = new Map(), walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()) && blocks.size < 300;) { const el = node.parentElement; if (node.data.trim() && el && !el.closest("script,style,noscript,template,textarea,option,svg,button,nav")) { const box = blockOf(el); blocks.set(box, (blocks.get(box) ?? "") + node.data); } }
    return [...blocks.values()];
  };
  return [...document.querySelectorAll("[data-common]")].slice(0, 40).map(el => ({id: (el.dataset.part ?? "").slice(0, 40), question: el.dataset.common.slice(0, 200), lines: [...new Set([...el.innerText.split("\n"), ...all(el)].map(flat).filter(Boolean))]}));
}

/**
 * What a visitor presses, moves and chooses on the page, and whether anything comes of it: [{key — the section, the kind, the words, works}]. Looked at last: the page is not the same afterwards.
 * A judgement is only in the comparison of two such lists (confirm-all.mjs): a button that does nothing may be meant so.
 */
export async function controls() {
  const {shown, words, zoneOf} = window.__skai, out = [], seen = el => shown(el) ? el : [...el.labels ?? []].find(shown);
  const list = [...document.querySelectorAll("button,select,summary,input[type=range],input[type=radio],input[type=checkbox],[role=button],[role=tab]")].filter(el => seen(el) && zoneOf(el) === "page" && !el.closest("form,a[href]")).slice(0, 30);
  for (const el of list) {
    const place = el.closest("[data-part],section,article") ?? document.body, sign = () => place.outerHTML + "\n" + place.innerText + "\n" + [...place.querySelectorAll("input,select")].map(i => i.value + i.checked).join();
    const key = [place.dataset?.part ?? place.id ?? "", el.localName, el.type ?? "", (words(seen(el), 40) || el.getAttribute("aria-label") || "").trim()].join("|"), was = sign();
    try {
      if (el.localName === "select") { el.selectedIndex = (el.selectedIndex + 1) % Math.max(1, el.options.length); el.dispatchEvent(new Event("change", {bubbles: true})); }
      else if (el.type === "range") { el.value = el.value === el.max ? el.min : el.max || "100"; for (const e of ["input", "change"]) el.dispatchEvent(new Event(e, {bubbles: true})); }
      else el.click();
    } catch {}
    await new Promise(r => setTimeout(r, 60));
    out.push({key, works: sign() !== was});
  }
  return out;
}

export function brief({families}) {
  scrollTo(0, 0);
  const {shown, words, zoneOf} = window.__skai, W = innerWidth, H = innerHeight, out = {};
  const page = el => zoneOf(el) === "page", family = el => getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim();
  const count = selector => { const seen = {}; for (const el of document.querySelectorAll(selector)) if (shown(el) && page(el) && el.textContent.trim()) seen[family(el)] = (seen[family(el)] ?? 0) + 1; return seen; };
  const most = seen => Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const h1 = [...document.querySelectorAll("h1")].find(shown);
  out.heading = h1 ? words(h1, 300) : "";
  out.headFont = h1 ? family(h1) : null;
  out.textFont = most(count("p,li,dd,td,blockquote"));
  const sheets = [...document.querySelectorAll("link[rel=stylesheet]")].map(l => decodeURIComponent(l.href).replace(/\+/g, " ")).join("\n"), faces = [...document.fonts].map(f => f.family.replace(/["']/g, ""));
  out.unlinked = families.filter(f => !sheets.includes("family=" + f) && !sheets.includes("|" + f) && !faces.includes(f));
  out.running = document.getAnimations().filter(a => a.playState === "running" && a.timeline === document.timeline && a.effect?.getComputedTiming().duration > 20).map(a => a.effect.target).filter(el => el && page(el)).map(el => words(el, 40) || el.localName).slice(0, 3);
  const moving = [];
  const walk = rules => { for (const rule of rules) { const s = rule.style, name = s?.animationName || s?.animation; if (rule.selectorText && name && !/^(none|)$/.test(name)) moving.push(rule); if (rule.cssRules) try { walk(rule.cssRules); } catch {} } };
  for (const sheet of document.styleSheets) try { walk(sheet.cssRules); } catch {}
  // The first screen itself moves — its ground, the heading, a picture —, not a button of it: a button may go, and a visitor does not see it as motion.
  const inFirst = moving.flatMap(rule => {
    const lines = (rule.style.animationTimeline || "auto").split(",").map(t => t.trim());
    if (lines.every(t => t !== "auto")) return [];
    try { return [...document.querySelectorAll(rule.selectorText.replace(/::(before|after)/g, ""))].filter(el => page(el) && el.getBoundingClientRect().top < H && el.getBoundingClientRect().bottom > 0); } catch { return []; }
  });
  const share = el => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(W, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(H, r.bottom) - Math.max(0, r.top)) / W / H; };
  const top = [...document.querySelectorAll("h1")].find(shown), drawn = el => el.ownerSVGElement ?? (el.localName === "svg" ? el : null);
  const large = el => !el.closest("a,button,summary") && (!!top && (top.contains(el) || el.contains(top)) || share(drawn(el) ?? el) >= 0.04);
  out.moves = inFirst.some(large);
  // Once and calmly: what goes round and round on the first screen tires.
  out.endless = inFirst.filter(large).filter(el => /infinite/.test(getComputedStyle(el).animationIterationCount)).length > 0 || moving.some(rule => /infinite/.test(rule.style.animationIterationCount || rule.style.animation || "") && inFirst.some(el => large(el) && el.matches(rule.selectorText.replace(/::(before|after)/g, ""))));
  out.trifle = !out.moves && inFirst.length > 0;
  out.callback = [...document.querySelectorAll('[data-target="#sx-callback"],[href="#sx-callback"],form[data-form_code]')].some(el => shown(el) && zoneOf(el) !== "window");
  // Made by the brief; a page of the template keeps the letters of its theme.
  out.made = [...document.querySelectorAll(".pg")].some(page);
  // How a section is built, in a word: where its picture is about its heading, how the text stands, in how many columns.
  const build = (el, r) => {
    const head = el.querySelector("h1,h2,h3,h4")?.getBoundingClientRect(), pic = [...el.querySelectorAll("img,svg,video,picture")].filter(shown).map(x => x.getBoundingClientRect()).filter(x => x.width * x.height > r.width * r.height * 0.08).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const at = !head ? "" : !pic ? "none" : pic.left <= head.left + 4 && pic.right >= head.right - 4 && pic.top <= head.top && pic.bottom >= head.bottom ? "behind" : pic.left >= head.right - 8 ? "right" : pic.right <= head.left + 8 ? "left" : pic.top >= head.bottom - 8 ? "below" : "above";
    const side = !head ? "" : getComputedStyle(el.querySelector("h1,h2,h3,h4")).textAlign === "center" ? "centre" : head.left > r.left + r.width * 0.4 ? "far" : "near";
    return at + " " + side + " " + new Set([...el.querySelectorAll("p,li,dl,figure,img")].filter(shown).map(x => Math.round(x.getBoundingClientRect().left / W * 6))).size;
  };
  // Sections that name a fact of the person (scene-rules.mjs); sizes — in shares of the window.
  out.scenes = [...document.querySelectorAll("[data-scene]")].filter(el => shown(el) && page(el)).map(el => { const r = el.getBoundingClientRect(), text = el.innerText.replace(/\s+/g, " ").trim(); return {ids: el.dataset.scene.split(/[\s,]+/).filter(Boolean).slice(0, 9), text: text.slice(0, 3000), words: text.split(" ").length, w: r.width / W, h: r.height / H, nested: !!el.querySelector("[data-scene]") || !!el.parentElement.closest("[data-scene]"), look: build(el, r)}; });
  // What is seen only after a press: the inside of a closed question, a window, whatever the styles hide. By places, each a text of its own.
  const closed = el => el.localName === "details" && !el.open, inside = el => (el.localName === "details" ? [...el.childNodes].filter(n => !/^(summary|style|script|template|noscript)$/.test(n.localName)) : [el]).map(n => n.nodeType === 1 ? [...n.querySelectorAll("style,script,template,noscript")].reduce((t, x) => t.replace(x.textContent, " "), n.textContent) : n.nodeType === 3 ? n.data : "").join(" ").replace(/\s+/g, " ").trim();
  out.pressed = [...document.querySelectorAll("body *")].filter(el => !/^(style|script|template|noscript|summary)$/.test(el.localName) && zoneOf(el) !== "common" && (closed(el) ? el.checkVisibility({visibilityProperty: true}) : !el.checkVisibility({visibilityProperty: true}) && el.parentElement.checkVisibility({visibilityProperty: true}) && !closed(el.parentElement)))
    .map(inside).filter(Boolean).slice(0, 60).map(t => t.slice(0, 3000));
  // Everything read on the first screen, whatever tag it is in.
  const letters = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), first = [];
  for (let n; (n = letters.nextNode());) { if (!n.data.trim() || !n.parentElement || !shown(n.parentElement) || !page(n.parentElement)) continue; const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect(); if (r.height && r.top < H - 8 && r.bottom > 0) first.push(n.data); }
  out.firstText = first.join(" ").replace(/\s+/g, " ").slice(0, 3000);
  out.own = [...document.querySelectorAll(".own")].some(el => shown(el) && page(el));
  // A label with nothing beside it: «Телефон» and no phone.
  const LABEL = /^(Телефон|E-?mail|Почта|Адрес|Время работы|Часы работы)(?![а-яё])/i;
  out.empty = [...document.querySelectorAll("h2,h3,h4,h5,dt,b,strong,span,div,p")].filter(el => page(el) && shown(el) && !el.children.length && LABEL.test(el.textContent.trim()) && el.textContent.trim().length <= 14).filter(el => {
    // The biggest box that says nothing but the label, and what stands right after it.
    let box = el;
    while (box.parentElement && box.parentElement !== document.body && box.parentElement.innerText.trim() === el.innerText.trim()) box = box.parentElement;
    const said = node => node.nodeType === 3 ? node.textContent.trim() : node.nodeType === 1 && shown(node) ? node.innerText.trim() : "";
    let next = box.nextSibling;
    while (next && !said(next)) next = next.nextSibling;
    // A neighbour with a label of its own is another entry: a row of columns, the next line of a list.
    return !next || LABEL.test(said(next));
  }).map(el => words(el, 30)).slice(0, 4);
  out.shape = null;
  if (!h1) return out;
  const range = document.createRange(); range.selectNodeContents(h1);
  const lines = [...range.getClientRects()].filter(r => r.width > 2), t = lines.length ? {left: Math.min(...lines.map(r => r.left)), right: Math.max(...lines.map(r => r.right)), top: Math.min(...lines.map(r => r.top)), bottom: Math.max(...lines.map(r => r.bottom))} : h1.getBoundingClientRect();
  const cut = r => ({left: Math.max(0, r.left), right: Math.min(W, r.right), top: Math.max(0, r.top), bottom: Math.min(H, r.bottom)}), area = r => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
  const pictures = [...document.querySelectorAll("body *")].filter(el => shown(el) && page(el) && (/^(IMG|VIDEO|PICTURE)$/.test(el.tagName) || /url\(/.test(getComputedStyle(el).backgroundImage) || ["::before", "::after"].some(p => /url\(/.test(getComputedStyle(el, p).backgroundImage))))
    .map(el => cut(el.getBoundingClientRect())).map(r => ({...r, share: area(r) / W / H})).filter(r => r.share >= 0.04 && r.bottom > r.top).sort((a, b) => b.share - a.share)
    .filter((r, i, all) => !all.slice(0, i).some(o => Math.abs(o.left - r.left) < 4 && Math.abs(o.top - r.top) < 4 && Math.abs(o.right - r.right) < 4));
  const big = pictures[0];
  if (!big || big.share < 0.06) { out.shape = "none"; return out; }
  const cross = area({left: Math.max(big.left, t.left), right: Math.min(big.right, t.right), top: Math.max(big.top, t.top), bottom: Math.min(big.bottom, t.bottom)}) / Math.max(1, area(t));
  const side = pictures.filter(p => Math.min(p.bottom, big.bottom) - Math.max(p.top, big.top) > 0.4 * (p.bottom - p.top) && p.share > big.share * 0.3);
  if (cross >= 0.9 && big.share >= 0.5) out.shape = "cover";
  else if (cross > 0.06) out.shape = "over";
  else if (side.length >= 3) out.shape = "row";
  else if (big.top >= t.bottom - 12) out.shape = "below";
  else if (big.bottom <= t.top + 12) out.shape = "above";
  else if (big.left >= t.right - 12) out.shape = "right";
  else if (big.right <= t.left + 12) out.shape = "left";
  return out;
}
