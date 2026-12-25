/**
 * One value of the brief changed all over the site with one button (README, «Правка по всему сайту»): the rules of every field, the places, the button, what somebody has
 * changed meanwhile, a break in the middle, the way back. The bench — approval-bench.mjs.
 *
 *   node tests/replace-scenarios.mjs [--mode=none|linux]
 *
 * Writes "OK: N checks" last; exit 1 on a failure.
 */
import {checks, go, sites, mak, MODE, ok, order, deliver, ended, over, press, revert, rosa, start, waitFor} from "./approval-bench.mjs";
import {replaceIn, ruleFor} from "../src/executor/replace.mjs";

const P = "+7 495 111-22-33", Q = "+7 926 555-44-33", H = "С мая по сентябрь, каждый день с 9:00 до 19:00", H2 = "С мая по сентябрь, каждый день с 10:00 до 20:30";
const put = (field, was, now, html, more) => replaceIn(html, ruleFor(field, was, now, more)), same = (...a) => put(...a).text === a[3];
const LD = o => '<script type="application/ld+json">' + JSON.stringify(o) + "</script>";
let failed = null;
try {
  // ---------- phones ----------
  let r = put("contact.phone", P, Q, '<a href="tel:+74951112233">8 (495) 111-22-33</a> +7&nbsp;495&nbsp;111&#8209;22&#8209;33 84951112233 <img alt="Звоните 495 111 22 33">' + LD({telephone: "+7-495-111-22-33"}));
  ok(r.text === '<a href="tel:+79265554433">8 (926) 555-44-33</a> +7&nbsp;926&nbsp;555&#8209;44&#8209;33 89265554433 <img alt="Звоните 926 555 44 33">' + LD({telephone: "+7-926-555-44-33"}), "every writing keeps its look, the link too: " + r.text);
  ok(["ссылка", "текст", "подпись картинки", "разметка для поиска"].every(k => r.kinds.includes(k)) && !r.doubts.length, "what they are, in words: " + r.kinds);
  ok(["+7 495 111-22-34", "+7 499 111-22-33", "+38 495 111 22 33", "1 495 111-22-33 4", "+7 495 111-22-335", '<img src="/84951112233.png">', '<script>a="84951112233"</script>', "<!-- 84951112233 -->", "<style>.a{b:84951112233}</style>"].every(t => same("contact.phone", P, Q, t)), "somebody else's phone, a file, a script and a style are not touched");
  r = put("contact.phone", P, Q, "+7 495 <b>111-22-33</b>");
  ok(r.count === 0 && /разбито разметкой/.test(r.doubts[0]), "written over tags: named, not touched");
  const BOTH = {phone: P, messenger: "WhatsApp " + P}, page = '<a href="https://wa.me/74951112233">WhatsApp</a> <a href="tel:+74951112233">+7 495 111-22-33</a>';
  r = put("contact.phone", P, Q, page, BOTH);
  ok(r.text === '<a href="https://wa.me/74951112233">WhatsApp</a> <a href="tel:+79265554433">+7 926 555-44-33</a>' && /мессенджера с прежним номером/.test(r.doubts[0]), "one number for calls and a chat: the chat is named, not changed");
  ok(put("contact.messenger", BOTH.messenger, "WhatsApp " + Q, page, BOTH).text === '<a href="https://wa.me/79265554433">WhatsApp</a> <a href="tel:+74951112233">+7 495 111-22-33</a>', "and the other way round");
  ok(["+7 495 111-22-33, +7 495 111-22-44", "+375 29 111-22-33", "позвоните"].every(v => ruleFor("contact.phone", P, v).no) && ruleFor("contact.phone", P, "8 (495) 111 22 33").no === undefined, "two phones or a foreign one go the ordinary way");
  // ---------- the rest ----------
  ok(put("contact.email", "a@b.ru", "c@d.ru", '<a href="mailto:A@b.ru?subject=x">a@b.ru</a>, aa@b.ru, a@b.ru.com, a@b.ru.').text === '<a href="mailto:c@d.ru?subject=x">c@d.ru</a>, aa@b.ru, a@b.ru.com, c@d.ru.', "a mail with its link, not a part of another");
  ok(put("contact.messenger", "@mara", "https://t.me/vera", '<a href="https://t.me/mara">@mara</a> @marat x@mara.ru').text === '<a href="https://t.me/vera">@vera</a> @marat x@mara.ru' && ruleFor("contact.messenger", "@mara", "WhatsApp " + P).no, "a name in the messenger; another messenger is another work");
  r = put("contact.hours", H, H2, "<p>с&nbsp;9:00&nbsp;до&nbsp;19:00, 09:00–19:00, с 9 до 19, 9:00–18:00</p>" + LD({openingHours: "Mo-Su 09:00-19:00", x: {opens: "09:00", closes: "19:00"}}));
  ok(r.text === "<p>с&nbsp;10:00&nbsp;до&nbsp;20:30, 10:00–20:30, с 10 до 20:30, 9:00–18:00</p>" + LD({openingHours: "Mo-Su 10:00-20:30", x: {opens: "10:00", closes: "20:30"}}), "hours in every writing, other hours stay: " + r.text);
  r = put("contact.hours", H, H2, "<p>В 9:00 выходим на воду. Детям 9-19 лет</p>");
  ok(r.count === 0 && r.doubts.some(d => /9:00 выходим/.test(d)), "a time alone is of something else: named, not touched: " + r.doubts);
  r = put("contact.hours", H, "Каждый день, кроме среды, с 9:00 до 19:00", "<p>С мая по сентябрь, каждый день с&nbsp;9:00 до 19:00</p><p>9:00–19:00</p>");
  ok(r.text === "<p>Каждый день, кроме среды, с 9:00 до 19:00</p><p>9:00–19:00</p>" && r.doubts.length === 1, "other days: the whole phrase only");
  ok(put("contact.hours", "Пн–Пт 9:00–18:00, Сб 10:00–16:00", "Пн–Пт 9:00–19:00, Сб 10:00–16:00", "<p>Пн-Пт 9:00 - 18:00</p><p>Сб 10:00–16:00</p>").text === "<p>Пн-Пт 9:00 - 19:00</p><p>Сб 10:00–16:00</p>", "two of them: each its own");
  const A = "село Примерное, Мельничная улица, 1", A2 = "село Примерное, Мельничная улица, 5";
  r = put("contact.address", A, A2, "<p>село Примерное, Мельничная улица, 1</p><p>ул. Мельничная, д. 1</p><p>Мельничная улица, 12</p>");
  ok(r.text === "<p>село Примерное, Мельничная улица, 5</p><p>Мельничная улица, 5</p><p>Мельничная улица, 12</p>", "an address whole and by its street, not another house: " + r.text);
  r = put("contact.address", A, A2, '<p>на Мельничной улице</p><a href="https://yandex.ru/maps/?text=' + encodeURIComponent("Мельничная 1") + '">к</a>');
  ok(r.count === 0 && r.doubts.length === 2 && r.doubts.some(d => /ссылка на карту/.test(d)), "in other words, and a link to a map: named");

  // ---------- the site ----------
  await start();
  const coded = v => typeof v === "string" ? v.replace(/[\s"\\]/g, c => String.fromCharCode(0xe000 + c.charCodeAt(0))) : Array.isArray(v) ? v.map(coded) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, coded(x)])) : v;
  const say = (name, args) => "#mcp=" + name + ":" + JSON.stringify(coded(args)).replace(/[\ue000-\ue0ff]/g, c => "\\u" + (c.charCodeAt(0) - 0xe000).toString(16).padStart(4, "0"));
  const all = (...changes) => say("site_replace", {changes: changes.map(([field, value]) => ({field, value}))});
  const field = (value, more) => ({value, from: "said", ...more});
  const brief = more => ({kind: "venue", words: "", fields: {"contact.phone": field(P), "contact.hours": field("каждый день с 9:00 до 19:00"), "contact.address": field(A)}, missing: [], absent: [], mayAsk: [], doNotAsk: [], ready: true, off: [], state: "made", action: "прийти", blocks: "", tone: "", look: null,
    build: null, kinds: ["venue"], personalKinds: [], fieldsAll: ["contact.phone", "contact.hours", "contact.address"], ...more});
  const onBrief = (b, data) => ({...b, fields: {...b.fields, ...Object.fromEntries((data.set ?? []).map(o => [o.field, field(o.value)]))}});
  const install = site => {
    const p = (id, name, path, more) => site.pages.set(id, {id, pid: id === 1 ? null : 1, name, path, active: "Y", is_index: 1, ...more});
    site.pages.clear(); site.writes.length = 0;
    p(1, "Главная", "/", {description_full: '<h1>Река</h1><a href="tel:+74951112233">+7 495 111-22-33</a><p>9:00–19:00</p><img src="/logo.png" alt="Прокат, +7 495 111-22-33">', meta_description: "Прокат. Звоните: +7 495 111-22-33"});
    p(2, "Контакты", "/contacts", {description_full: "<h1>Контакты</h1><p>8 (495) 111-22-33</p><p>В 9:00 выходим на воду</p>"});
    p(3, "Партнёры", "/partners", {description_full: "<h1>Партнёры</h1><p>Лагерь: +7 495 111-22-34, 9:00–18:00</p>"});
    p(4, "Старый каталог", "/catalog", {active: "N", redirect_tree_id: 1, description_full: "<p>+7 495 111-22-33</p>"});
    p(5, "Черновик", "/draft", {active: "N", description_full: "<p>+7 495 111-22-33</p>"});
    site.theme = {id: 1, is_active: 1, code: "unify", config: {css_code: ".a{}/* 84951112233 */", header_custom_html: '<header><a href="tel:84951112233">Позвонить</a></header>', footer_custom_html: "<footer>+7&nbsp;495&nbsp;111-22-33, 9:00&nbsp;–&nbsp;19:00</footer>", slogan: "Река"}};
    site.phones = new Map([[7, {id: 7, value: "+7 495 111-22-33", name: "Прокат", priority: 100}], [8, {id: 8, value: "+7 495 000-00-00", name: "Лагерь", priority: 200}]]);
  };
  const copy = site => JSON.stringify([[...site.pages.values()].map(x => [x.id, x.description_full, x.meta_description ?? null]), site.theme, [...site.phones]]);
  const old = site => (copy(site).match(/495(?:\D|&nbsp;){0,8}111\D{0,3}22\D{0,3}33(?!\d)/g) ?? []).length;
  install(rosa); install(mak);
  const wasRosa = copy(rosa), wasMak = copy(mak), task = "Поменяй телефон на " + Q + " и часы: каждый день с 10:00 до 20:30 ";
  const one = await go(task + all(["contact.phone", Q]), {auto: false, brief: brief({}), onBrief}), p = one.finish.pending;
  ok(p?.tool === "site_replace" && !rosa.writes.length && !one.briefs, "one button, nothing is written before it");
  ok(p.args.places.map(x => x.name).join() === "Контакты сайта,Шапка,Подвал,Главная,Контакты,Черновик (не опубликована)", "all the places by their names, no section that is off, no partner's page: " + p.args.places.map(x => x.name));
  ok(["текст", "ссылка", "подпись картинки", "данные для поиска"].every(k => p.args.places.find(x => x.name === "Главная").what.includes(k)) && p.args.changes[0].was.join() === P && !JSON.stringify(p.args).includes("<h1>"), "with what is there; what it was comes from the brief; no texts of pages in the action");
  const done = await press(one, {brief: brief({}), onBrief});
  ok(done.status === "succeeded" && /^Заменено на сайте: телефон — \+7 926 555-44-33\. Где: /.test(done.finish.text) && !/Не заменено/.test(done.finish.text), "told by the program: " + done.finish.text);
  ok(old(rosa) === 2 && rosa.theme.config.css_code.includes("84951112233") && rosa.pages.get(4).description_full.includes(P), "nothing is left but a comment of the styles and the section that is off");
  ok(rosa.pages.get(1).description_full.includes("tel:+79265554433") && rosa.theme.config.header_custom_html.includes("tel:89265554433") && rosa.phones.get(7).value === Q, "the links and the contacts of the site too");
  ok(rosa.phones.get(8).value === "+7 495 000-00-00" && rosa.pages.get(3).description_full.includes("+7 495 111-22-34"), "somebody else's phones are as they were");
  ok(copy(mak) === wasMak && !mak.writes.length, "another site with the same phone is not touched");
  ok(done.finish.usage === undefined && done.acts.length === 5 && done.acts.every(a => a.state === "done" && a.confirm === p.id), "no model; every record is an action of the journal");
  ok(done.briefs[0].set[0].value === Q && done.briefs[0].placed.join() === "contact.phone" && done.briefs[0].replaced[0].was === P, "the brief takes the new one and what is needed for the way back");
  const back = await revert(done);
  ok(back.status === "succeeded" && copy(rosa) === wasRosa, "«Вернуть как было» once: everything is as it was before");

  // Between the list and the button.
  install(rosa);
  const two = await go(task + all(["contact.phone", Q], ["contact.hours", "каждый день с 10:00 до 20:30"]), {auto: false, brief: brief({}), onBrief});
  ok(two.finish.pending.args.doubts.some(d => d.name === "Контакты" && /9:00 выходим/.test(d.what)), "what the program is not sure of is on the card");
  const mine = "<h1>Контакты</h1><p>Я сам поправил: +7 495 111-22-33</p>";
  rosa.pages.get(2).description_full = mine;
  const half = await press(two, {brief: brief({}), onBrief});
  ok(rosa.pages.get(2).description_full === mine && /Не заменено: «Контакты» — запись изменили после того, как вы увидели список/.test(half.finish.text) && !/Где:[^.]*«Контакты» \(/.test(half.finish.text), "a page changed since is not written over, and is named: " + half.finish.text);
  ok(rosa.pages.get(1).description_full.includes("10:00–20:30") && rosa.pages.get(3).description_full.includes("9:00–18:00") && rosa.theme.config.footer_custom_html.includes("10:00&nbsp;–&nbsp;20:30") && !half.briefs[0].placed.length, "two values in one action; the brief still knows what is left");
  // Changed in the last moment, when the texts are read already.
  install(rosa);
  const three = await go(task + all(["contact.phone", Q]), {auto: false, brief: brief({}), onBrief});
  const late = order("Дальше", {chat: three.chat, auto: false, messageId: three.messageId, brief: brief({}), onBrief, holdActed: 400, confirmed: {...three.finish.pending, target: {kind: "site", record: "quick_site:1", url: "", name: "Сайт"}}});
  late.confirmed.target.url = sites.origin("rosa");
  await deliver(late); await waitFor(() => late.acts.length >= 1, 20000, "the first action"); rosa.pages.get(2).description_full = mine; await ended(late);
  ok(rosa.pages.get(2).description_full === mine && /«Контакты» — запись изменили/.test(late.finish.text), "nor one changed while the others are written");
  // Stopped in the middle, and the same action once more.
  install(rosa);
  const four = await go(task + all(["contact.phone", Q]), {auto: false, brief: brief({}), onBrief});
  const cut = order("Дальше", {chat: four.chat, auto: false, messageId: four.messageId, brief: brief({}), onBrief, holdActed: 1500, confirmed: {...four.finish.pending, target: late.confirmed.target}});
  await deliver(cut); await waitFor(() => cut.acts.length >= 1, 20000, "the first action"); cut.cancel = true; await ended(cut);
  const made = cut.acts.filter(a => a.state === "done").length, count = rosa.writes.length;
  ok(cut.status === "canceled" && made >= 1 && made < 5 && /Заменено на сайте.*работу остановили/.test(cut.finish.text), "stopped: what is done and what is not, plainly: " + cut.finish.text.slice(0, 300));
  const again = await press(four, {brief: brief({}), onBrief});
  ok(old(rosa) === 2 && again.status === "succeeded" && rosa.writes.length - count === 5 - made && /Где: .*«Контакты сайта».*«Черновик/.test(again.finish.text) && again.briefs[0].placed.length === 1, "what is written is known by itself, only the rest is written");
  ok((await revert(four)).status === "succeeded" && copy(rosa) === wasRosa, "both hand-overs go back with one button");

  // ---------- what is refused ----------
  install(rosa);
  const no = async (words, change, b) => (await go(words + " " + all(change), {auto: false, brief: brief(b), onBrief})).finish;
  let f = await no("Поменяй телефон", ["contact.phone", "+7 926 000-11-22"]);
  ok(!f.pending && /человек не говорил/.test(f.text), "a phone nobody has named");
  f = await no("Поменяй телефон на " + Q, ["contact.phone", Q], {fields: {}});
  ok(!f.pending && /прежнего значения в брифе нет.*обычным путём/.test(f.text), "no former value in the brief — the ordinary way");
  f = await no("Поменяй телефон на " + Q, ["contact.phone", Q], {fields: {"contact.phone": field("+7 495 777-77-77")}});
  ok(!f.pending && /не нашла/.test(f.text) && !rosa.writes.length, "it is not on the site");
  const card = await go("Обнови телефон " + all(["contact.phone", Q]), {auto: false, brief: brief({fields: {"contact.phone": field(Q, {was: P})}}), onBrief});
  ok(card.finish.pending?.args.changes[0].was.join() === P, "corrected on the card before: the brief remembers what the site has");
  const talk = await go(task + all(["contact.phone", Q]), {auto: false, brief: brief({state: "talk"}), onBrief});
  ok(!talk.finish.pending, "there is no site yet — no such tool");
  // ---------- «Подтверждать за меня» ----------
  const auto = await go(task + all(["contact.phone", Q]), {brief: brief({}), onBrief});
  ok(!auto.finish.pending && old(rosa) === 2 && auto.acts.length === 5 && /Заменено на сайте/.test(auto.finish.text), "done at once");
  install(rosa);
  const asks = await go(task + all(["contact.phone", Q]), {asks: ["cms_site_phone_update"], brief: brief({}), onBrief});
  ok(asks.finish.pending?.tool === "site_replace" && asks.finish.pending.reason && !rosa.writes.length && asks.finish.pending.args.places.length === 6, "the service asks about the contacts: one button for the whole of it, not for a half");
} catch (error) { failed = error; }
if (!failed) console.log("OK: " + checks + " checks (" + MODE + ")");
await over(failed);
