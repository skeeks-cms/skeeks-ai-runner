/**
 * A model that does not see pictures (src/folder/sight.mjs; README, «Модель без зрения»): who is one, what it is told, a picture in a result of a tool replaced with words;
 * a model that sees gets everything as before. Beside it — the number of pictures a day a service may give with a run.
 *
 *   node tests/sight-scenarios.mjs [--mode=none|linux]
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {ANSWER_MAX, fitAnswer} from "../src/executor/answer.mjs";
import {pictureText} from "../src/executor/audience.mjs";
import * as bench from "./approval-bench.mjs";
import {BLIND_LINES, BLIND_NOTE, isBlind, normalizeBlind, withoutPictures} from "../src/folder/sight.mjs";

const {ok, order, deliver, ended, call, prompt} = bench;
let error = null;
try {
  ok(isBlind("claude", "deepseek-v4-pro") && isBlind("claude", "deepseek-v4-pro[1m]") && !isBlind("claude", "deepseek-flash") && !isBlind("claude", "k3.1-pro") && !isBlind("codex", "gpt-6.2-sol") && !isBlind("claude", null), "V4 Pro is one by the supplier's own page, the rest are not");
  ok(isBlind("claude", "other", ["other"]) && !isBlind("claude", "deepseek-v4-pro", []), "the settings say it for others and take it back");
  const long = "Пункт договора. ".repeat(2000), cut = fitAnswer(long);
  ok(fitAnswer("Коротко") === "Коротко" && fitAnswer(long.slice(0, ANSWER_MAX)).length === ANSWER_MAX, "an answer that fits is not touched");
  ok(cut.length <= ANSWER_MAX && cut.length > ANSWER_MAX - 300 && /(Пункт|договора\.)\n\nОтвет обрезан/.test(cut) && cut.endsWith("файлом."), "a longer one ends at a word and says so");
  const problems = [];
  ok(normalizeBlind(undefined, "x", problems) === null && normalizeBlind(["a"], "x", problems).length === 1 && !problems.length && ["a", {}, [1], [""]].every(bad => normalizeBlind(bad, "x", problems) === null) && problems.length === 4, "a wrong list is named");
  const [picture, worded, plain] = withoutPictures([{name: "a", call: async () => ({text: "{\"width\":390}", image: "AAAA", isError: false})}, {name: "b", call: async () => ({text: "x", isError: true})}, {name: "c", call: async () => "строка"}]);
  const seen = await picture.call({});
  ok(!("image" in seen) && seen.text.startsWith("{\"width\":390}") && seen.text.includes(BLIND_NOTE) && picture.name === "a", "the measurements stay, the picture is replaced with words");
  ok((await worded.call({})).text === "x" && await plain.call({}) === "строка", "an answer without a picture is not touched");

  bench.pictures();
  await bench.start({engines: {test: {enabled: true, mode: "folder", network: false, blind: ["slepaya"]}}});
  const bytes = readFileSync(join(bench.PACKAGE, "tests", "fixtures", "client", "vyveska.png"));
  const go = async model => {
    const r = order(call("attachment_read", {id: "13"}) + " #promptdump=p.txt", {auto: false, files: [{id: 13, name: "vyveska.png", size: bytes.length, role: "user", base64: bytes.toString("base64")}], start: {model, audience: "client"}});
    if ((await deliver(r)).status !== 202) throw new Error("not delivered");
    return ended(r).then(() => r);
  };
  const [blind, sees] = [await go("slepaya"), await go("zryachaya")];
  ok(blind.finish.text.includes("Самого изображения ты не видишь"), "an attachment opened by the tool: the model is told it has not seen it");
  ok(!sees.finish.text.includes("Самого изображения ты не видишь"), "a model that sees gets the picture");
  ok(prompt(blind).includes(BLIND_LINES[1]) && !prompt(sees).includes(BLIND_LINES[1]), "the prompt says it to the one that does not see, and to nobody else");
  // Pictures a day (agentStart.pictures): the same start of a run says it.
  const draw = async pictures => { const r = order(call("image_generate", {prompt: "кофейня"}), {auto: false, start: {audience: "client", ...pictures}}); await deliver(r); return ended(r).then(() => r); };
  const [none, some, free] = [await draw({pictures: {left: 0, why: "Юнитов на картинку не хватает: одна стоит 100 тыс."}}), await draw({pictures: {left: 2}}), await draw({})];
  ok(none.finish.text.includes("Юнитов на картинку не хватает") && none.status === "succeeded" && !none.finish.usage.images && some.finish.usage.images === 1 && free.finish.usage.images === 1, "no pictures left for today: refused before the generator; with some left or without a number it draws");
  // Several runs of one service draw at once: each picture is asked for (agentPicture).
  const askFor = async (prompts, more) => { const r = order(prompts.map(prompt => call("image_generate", {prompt})).join(" "), {auto: false, start: {audience: "client", pictures: {left: 9, ask: true}}}); Object.assign(r, more); await deliver(r); await ended(r); return r; };
  const [twice, lost, down] = [await askFor(["кофейня", "чашка"], {pictureNo: {after: 1, why: "Предел картинок по вашей услуге на сегодня исчерпан: 5 в сутки. Снова можно завтра в 00:00."}}), await askFor(["FAKE:refused"], {}), await askFor(["кофейня"], {pictureDown: true})];
  ok(twice.pictures.length === 2 && twice.pictures.every(p => /^[0-9a-f]{16}$/.test(p.take)) && twice.finish.usage.images === 1 && twice.finish.text.includes("5 в сутки. Снова можно завтра в 00:00"), "each picture is asked for; the second is refused in the words of the service, the first stays");
  ok(lost.pictures.length === 2 && lost.pictures[1].back === lost.pictures[0].take && !lost.finish.usage.images, "one that has not come out is given back");
  ok(!down.finish.usage.images && down.status === "succeeded" && down.finish.text.includes("Повторите чуть позже"), "the service does not answer: no picture past the bound, the order goes on");
  ok(!some.pictures && !free.pictures, "a service that does not ask for it gets no questions");
  const over = order(call("image_generate", {prompt: "FAKE:limit"}), {auto: false, start: {audience: "client"}});
  await deliver(over);
  await ended(over);
  ok(over.status === "succeeded" && !over.finish.usage.images && /создание картинок сейчас на паузе/.test(over.finish.text) && !/codex|подключени/i.test(over.finish.text), "the limit of the generator is over: said plainly, not counted as a picture, the order itself goes on to its end");
  const title = "Codex (подписка ChatGPT)", bad = /codex|chatgpt|подписк|подключени|модел/i;
  const words = [["refused", "Картинка не создана: лимит подключения, через которое создаются картинки, исчерпан. Попробуйте снова после 18:40 по московскому времени."], ["refused", "Картинка не создана: лимит модели, через которую создаются картинки, исчерпан. Попробуйте снова позже."],
    ["refused", "Картинка не создана: на подключении, через которое создаются картинки, закончились средства или оно не оплачено."], ["timeout", "Картинка не создана: " + title + " не уложился в 300 с."], ["login", "Создание картинок недоступно: нет входа " + title + " на машине исполнения."]].map(([reason, text]) => pictureText(reason, text, title));
  ok(words.every(text => !bad.test(text)) && words[0].includes("18:40") && /300 с/.test(words[3]), "a picture that has failed, in the words of a client: no program and no subscription, the time stays: " + words[0]);
  console.log("OK: " + bench.checks + " checks");
} catch (failure) { error = failure; }
finally { await bench.over(error); }
