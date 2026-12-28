/**
 * A model that does not see pictures (src/folder/sight.mjs; README, «Модель без зрения»): who is one, what it is told, a picture in a result of a tool replaced with words;
 * a model that sees gets everything as before. Beside it — the number of pictures a day a service may give with a run.
 *
 *   node tests/sight-scenarios.mjs [--mode=none|linux]
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import * as bench from "./approval-bench.mjs";
import {BLIND_LINES, BLIND_NOTE, isBlind, normalizeBlind, withoutPictures} from "../src/folder/sight.mjs";

const {ok, order, deliver, ended, call, prompt} = bench;
let error = null;
try {
  ok(isBlind("claude", "deepseek-v4-pro") && isBlind("claude", "deepseek-v4-pro[1m]") && !isBlind("claude", "deepseek-flash") && !isBlind("claude", "k3.1-pro") && !isBlind("codex", "gpt-6.2-sol") && !isBlind("claude", null), "V4 Pro is one by the supplier's own page, the rest are not");
  ok(isBlind("claude", "other", ["other"]) && !isBlind("claude", "deepseek-v4-pro", []), "the settings say it for others and take it back");
  const problems = [];
  ok(normalizeBlind(undefined, "x", problems) === null && normalizeBlind(["a"], "x", problems).length === 1 && !problems.length && ["a", {}, [1], [""]].every(bad => normalizeBlind(bad, "x", problems) === null) && problems.length === 4, "a wrong list is named");
  const [picture, words, plain] = withoutPictures([{name: "a", call: async () => ({text: "{\"width\":390}", image: "AAAA", isError: false})}, {name: "b", call: async () => ({text: "x", isError: true})}, {name: "c", call: async () => "строка"}]);
  const seen = await picture.call({});
  ok(!("image" in seen) && seen.text.startsWith("{\"width\":390}") && seen.text.includes(BLIND_NOTE) && picture.name === "a", "the measurements stay, the picture is replaced with words");
  ok((await words.call({})).text === "x" && await plain.call({}) === "строка", "an answer without a picture is not touched");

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
  const [none, some, free] = [await draw({pictures: {left: 0}}), await draw({pictures: {left: 2}}), await draw({})];
  ok(none.finish.text.includes("закончились") && !none.finish.usage.images && some.finish.usage.images === 1 && free.finish.usage.images === 1, "no pictures left for today: refused before the generator; with some left or without a number it draws");
  console.log("OK: " + bench.checks + " checks");
} catch (failure) { error = failure; }
finally { await bench.over(error); }
