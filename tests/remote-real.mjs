// Feed a short-lived signed test pass on stdin. The run has no CRM, site or project.
import {loadConfig} from "../src/executor/config.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {createMcpServer} from "../src/executor/mcp.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";
import {shellTool} from "../src/executor/shell.mjs";
import {mkdir, mkdtemp, rm, readFile, writeFile} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createInterface} from "node:readline";
import assert from "node:assert/strict";

const config = loadConfig(process.argv[2]), kind = process.argv[3];
const options = config.engines[kind], engine = await createFolderEngine(kind, options);
const native = !!engine.auth.execServer;
assert.equal(engine.auth.type,"remote");
const sandbox = createSandbox(config.sandbox);
assert.equal(sandbox.isolated,true);
assert.deepEqual((await sandbox.check()).problems,[]);
const draftDir = await mkdtemp(join(tmpdir(),"skai-sub-test-"));
try {
  let session = null;
  for await (const pass of createInterface({input:process.stdin})) {
    if (!pass.trim()) continue;
    const value = randomBytes(6).toString("hex");
    const large = process.argv.includes("--500");
    const target = Math.floor(Math.random()*500);
    const path = i => join(draftDir,"group"+Math.floor(i/25),"item"+i+".txt");
    if (large) {
      for (let i=0;i<500;i++) {
        if (!(i%25)) await mkdir(join(draftDir,"group"+i/25),{recursive:true});
        await writeFile(path(i),i===target ? "target="+value+"\n" : "item="+i+"\n");
      }
    } else await writeFile(join(draftDir,"source.txt"),value);
    if (native && !large) await writeFile(join(draftDir,"check.sh"),
      'set -eu\ntest "$PWD" = /work\ntest ! -e /engine/codex/auth.json\ntest -z "${SKEEKS_AI_MCP_TOKEN-}${OPENAI_API_KEY-}${SKEEKS_AI_MODEL_TOKEN-}"\ncp source.txt result.txt\ncat result.txt\n');
    const run = {id: 91001001,project:{id:91001001},deadlineAt:Date.now()+100000,log:{info(){}}};
    const s = {run,engine,options:{sandbox},workspace:{draftDir}};
    const tool = shellTool(s,{object:(properties,required)=>({type:"object",properties,required}),note(){},say:t=>t,refuse:text=>({text,isError:true})});
    const t0 = Date.now(), durations = [];
    const mcp = createMcpServer({tools:native ? [] : [{...tool,async call(args) {
      const start = Date.now();
      const result = await tool.call(args);
      durations.push({ms:Date.now()-start,chars:JSON.stringify(result).length});
      return result;
    }}]});
    const built = engine.launch({prompt:native ? (large ?
      "Найди в подпапках среди 500 файлов строку, начинающуюся с target=. Штатным apply_patch замени только target= на checked=, проверь результат. Ответь только значением после знака равенства." :
      "Use the native shell to run sh check.sh once and reply only with its output. If it fails, stop.") : large ?
      "В проекте 500 текстовых файлов по подпапкам. Найди строку, начинающуюся с target=, замени только target= на checked=, проверь результат. Используй shell_run, не печатай все файлы. Ответь только значением после знака равенства." :
      "Use only the skeeks shell_run MCP tool. Run exactly this command once: cp source.txt result.txt && cat result.txt . The period after the space is punctuation, not part of the command. Reply with the content of result.txt only.",
      session,model:engine.defaultModel,mcp:{tools:native ? [] : ["shell_run"]}});
    const launch = await engine.remote(mcp,sandbox).run({draftDir,projectId:run.project.id,runId:String(run.id),pass,signal:AbortSignal.timeout(105000),limits:{timeoutSeconds:110},setup(){}});
    launch.stdin.end(built.stdin);
    let ok = false, usage, patched = false;
    for await (const line of createInterface({input:launch.stdout})) {
      const e = JSON.parse(line);
      if (native && e.type==="tool") console.log(e.label);
      if (e.type==="tool" && e.label==="Файлы изменены") patched = true;
      if (e.type==="session") session=e.id;
      if (e.type==="usage") usage=e;
      if (e.type==="error") console.log("failure",e.kind,e.message?.slice(0,120));
      if (e.text?.includes(value)) ok=true;
    }
    const result = await launch.done;
    console.log({elapsed:Date.now()-t0,durations});
    let file = true;
    if (large) {
      for (let i=0;i<500;i++) {
        const got = await readFile(path(i),"utf8").catch(()=>null);
        if (got !== (i===target ? "checked="+value+"\n" : "item="+i+"\n")) file = false;
      }
    } else file = (await readFile(join(draftDir,"result.txt"),"utf8").catch(()=>"")) === value;
    console.log(kind,{ok,file,exit:result.code,tools:mcp.stats.calls,errors:mcp.stats.errors,input:usage?.input,cached:usage?.cached,output:usage?.output,calls:usage?.calls});
    assert.ok(ok && file && result.ok && (native ? mcp.stats.calls===0 : mcp.stats.calls) && usage?.output && session);
    if (native && large) assert.ok(patched);
  }
} finally { await rm(draftDir,{recursive:true,force:true}); }
