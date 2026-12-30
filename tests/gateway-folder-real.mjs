// Test only: short-lived signed studio pass on stdin. No project, CRM or site.
import {loadConfig} from "../src/executor/config.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {createMcpServer} from "../src/executor/mcp.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";
import {mkdtemp, mkdir, rm, readFile, writeFile} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createInterface} from "node:readline";
import assert from "node:assert/strict";

const config = loadConfig(process.argv[2]);
const sandbox = createSandbox(config.sandbox);
assert.ok(sandbox.isolated);
assert.deepEqual((await sandbox.check()).problems,[]);
let pass = ""; for await(const part of process.stdin) pass+=part; pass=pass.trim();
for (const provider of ["deepseek","kimi"]) {
  const options = config.engines["claude-"+provider];
  const engine = await createFolderEngine("claude",options);
  const root = await mkdtemp(join(tmpdir(),"skai-files-"));
  const draftDir=join(root,"work"),engineDir=join(root,"engine"),home=join(engineDir,"claude");
  try {
    await mkdir(draftDir);await mkdir(home,{recursive:true});
    const value=randomBytes(6).toString("hex");
    await writeFile(join(draftDir,"source.txt"),value);
    const mcp=createMcpServer({tools:[]});
    let built;
    const launch=await sandbox.run({draftDir,engineDir,pass,runId:"files",projectId:1,services:[mcp.service],limits:{timeoutSeconds:90},
      network:false,setup:async ctx=>{
        built=engine.launch({ctx,home:"/engine/claude",model:engine.defaultModel,
          prompt:"Copy source.txt to result.txt in your current folder. Reply OK only.",
          mcp:{url:ctx.services.mcp.url+"/mcp",token:mcp.token},gateway:{url:ctx.gateway.url+"/"+provider,token:ctx.gateway.token}});
        for(const [name,text] of Object.entries(built.files)) await writeFile(join(home,name),text,{mode:0o600});
      },command:()=>built.command,args:()=>built.args,env:()=>built.env});
    launch.stdin.on("error",()=>{});launch.stdin.end(built.stdin);launch.stderr.resume();
    const reader=engine.reader({model:engine.defaultModel});
    let calls=0;
    for await(const line of createInterface({input:launch.stdout})) for(const e of reader.push(line)) if(e.type==="tool") calls++;
    const done=await launch.done;
    const file=await readFile(join(draftDir,"result.txt"),"utf8").catch(()=>"");
    console.log(provider,{exit:done.code,tools:calls,file:file===value});
    if(!done.ok || file!==value) process.exitCode=1;
  } finally {await rm(root,{recursive:true,force:true});}
}
