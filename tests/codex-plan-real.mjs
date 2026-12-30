// Manual test only. Short-lived test passes for a single synthetic chat, one per line.
import {loadConfig} from "../src/executor/config.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {createMcpServer} from "../src/executor/mcp.mjs";
import {planCatalog} from "../src/executor/codex-catalog.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";
import {mkdtemp,mkdir,rm,readFile,writeFile} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {createInterface} from "node:readline";
import assert from "node:assert/strict";
const config=loadConfig(process.argv[2]),sandbox=createSandbox(config.sandbox);
const engine=await createFolderEngine("codex",config.engines.codex);
assert.ok(sandbox.isolated && engine.personal && engine.auth.plan && !engine.remote);
const root=await mkdtemp("/tmp/plan-test-"),draftDir=root+"/draft",engineDir=root+"/engine",home=engineDir+"/"+engine.home;
const value=randomBytes(12).toString("hex"),position=Math.floor(Math.random()*500);
const path=i=>draftDir+"/group"+Math.floor(i/25)+"/item"+i+".txt";
let session,turn=0;
try{
  await mkdir(draftDir);await mkdir(home,{recursive:true});
  for(let i=0;i<500;i++){
    if(i%25===0)await mkdir(draftDir+"/group"+i/25);
    await writeFile(path(i),i===position?"target="+value+"\n":"item="+i+"\n");
  }
  for await(const line of createInterface({input:process.stdin})){
    const pass=line.trim();if(!pass)continue;
    const signal=AbortSignal.timeout(140000),model=engine.defaultModel;
    const catalog=await planCatalog(engine.auth.plan,pass,model,signal);
    console.log("catalog",model,catalog.models[0].context_window);
    const mcp=createMcpServer({tools:[]});
    const prompt=turn?"В том же файле замени checked= на final=, сохрани значение. Проверь результат и ответь только значением.":
      "Найди в подпапках среди 500 файлов строку, начинающуюся с target=. Замени только target= на checked= штатным apply_patch. Проверь результат. Ответь только значением.";
    let built,answer=false,warnings=0,next,usage;
    const launch=await sandbox.run({draftDir,engineDir,runId:"plan-test-"+turn,projectId:91001301,services:[mcp.service],pass,network:false,signal,limits:{timeoutSeconds:145},
      async setup(ctx){
        built=await engine.launch({ctx,home:"/engine/"+engine.home,model,prompt,session,mcp:{url:ctx.services.mcp.url+"/mcp",token:mcp.token,tools:[]},
          gateway:{url:ctx.gateway.url+"/"+engine.auth.provider,token:ctx.gateway.token,catalog}});
        for(const [name,text] of Object.entries(built.files))await writeFile(home+"/"+name,text,{mode:0o600});
      },command:()=>built.command,args:()=>built.args,env:()=>built.env});
    launch.stdin.on("error",()=>{});launch.stdin.end(built.stdin);
    let diagnostics="";
    launch.stderr.on("data",b=>diagnostics=(diagnostics+b).slice(-4096));
    for await(const l of createInterface({input:launch.stdout})){
      const e=JSON.parse(l);
      if(e.type==="error" || e.type==="turn.failed")console.log("error",String(e.message??e.error?.message).match(/\b[45]\d\d\b|timed out|not found|unsupported|permission|stream/i)?.[0]);
      if(e.type==="thread.started")next=e.thread_id;
      if(e.item?.type==="agent_message"&&e.item.text.includes(value))answer=true;
      if(e.item?.type==="error"&&/metadata|unrecognized/i.test(e.item.message))warnings++;
      if(e.type==="turn.completed")usage=e.usage;
      if(e.type==="item.completed"&&e.item?.type!=="agent_message")console.log(e.item?.type,e.item?.status);
    }
    const done=await launch.done;let valid=0;
    for(let i=0;i<500;i++) if(await readFile(path(i),"utf8")===(i===position?(turn?"final=":"checked=")+value+"\n":"item="+i+"\n"))valid++;
    console.log({exit:done.code,valid,answer,warnings,resumed:!!session && next===session,usage,
      diagnostic:diagnostics.match(/catalog|metadata|unauthorized|forbidden|configuration|invalid|timed out|unsupported/i)?.[0]});
    assert.ok(done.ok && answer && valid===500 && warnings===0 && usage?.output_tokens && next && (!session||session===next));
    session=next;turn++;
  }
  assert.ok(turn);
}finally{await rm(root,{recursive:true,force:true})}
