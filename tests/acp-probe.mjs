// Manual isolation probe for the installed agy. Only synthetic data may cross stdio.
// Run the gateway half with a private sandbox and an idle subscription.
import {createInterface} from "node:readline";
import {mkdtemp, mkdir, writeFile, readFile, rm} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {loadConfig} from "../src/executor/config.mjs";
import {createFolderEngine} from "../src/folder/index.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {loginIn, loginBack} from "../src/executor/login.mjs";

const mode = process.argv[2];
const input = createInterface({input:process.stdin})[Symbol.asyncIterator]();
const send = data => console.log(JSON.stringify(data));
const get = async () => JSON.parse((await input.next()).value);
if (mode === "files") {
  const dir = await mkdtemp(join(tmpdir(),"agy-acp-"));
  const value = process.argv[3]==="write" ? "acp-write-test" : randomBytes(10).toString("hex");
  try {
    await writeFile(join(dir,"source.txt"), value);
    let read = 0, written = 0;
    for (;;) {
      const m = await get();
      if (m.end) {
        console.error("ai1", {read,written,reply:m.answer===value,file:(await readFile(join(dir,"result.txt"),"utf8").catch(()=>"")).trim()===value});
        break;
      }
      if (m.read) {
        read++;
        send({content:await readFile(join(dir,"source.txt"),"utf8")});
      } else if (typeof m.write==="string" && m.write.trim()===value) {
        await writeFile(join(dir,"result.txt"),value,{flag:"wx"});
        written++;
        send({ok:true});
      } else send({ok:false});
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
} else {
  const config = loadConfig(process.argv[3]), options=config.engines.antigravity;
  const sandbox=createSandbox(config.sandbox);
  if (!sandbox.isolated || (await sandbox.check()).problems.length) throw Error("sandbox");
  const engine=await createFolderEngine("antigravity",options);
  const root=await mkdtemp(join(process.env.STATE_DIRECTORY,"acp-"));
  const work=join(root,"empty"),folder=join(root,"engine"),home=join(folder,"antigravity");
  await mkdir(work); await mkdir(home,{recursive:true});
  const marker=randomBytes(10).toString("hex");
  if(mode==="marker" || mode==="compat") await writeFile(join(work,"source.txt"),marker);
  let copied=[],launch,built;
  try {
    copied=await loginIn(engine,home);
    if (!copied.length) throw Error("no login");
    launch=await sandbox.run({
      draftDir:work,engineDir:folder,projectId:91001201,runId:"acp-probe",services:[],readOnlyDraft:true,gateway:false,
      signal:AbortSignal.timeout(85000),network:{allow:[...options.network.allow,"www.googleapis.com:443"],internet:"off"},
      limits:{...options.limits,timeoutSeconds:90},
      async setup(ctx) {
        built=engine.launch({ctx,home:"/engine/antigravity",model:options.defaultModel,prompt:"",mcp:{url:"",token:"",tools:[]}});
        built.files[".gemini/config/mcp_config.json"]='{"mcpServers":{}}';
        const k=".gemini/antigravity-cli/settings.json", settings=JSON.parse(built.files[k]);
        settings.permissions.deny.push("read_file(/engine)");
        built.files[k]=JSON.stringify(settings);
        for (const [name,data] of Object.entries(built.files)) {
          await mkdir(join(home,name,".."),{recursive:true});
          await writeFile(join(home,name),data,{mode:0o600});
        }
      },
      command:()=>built.command,args:()=>["acp","--stdio","--disable-telemetry"],env:()=>built.env,
    });
    launch.stderr.resume(); launch.stdin.on("error",()=>{});
    const write=m=>launch.stdin.write(JSON.stringify({jsonrpc:"2.0",...m})+"\n");
    const ask=(id,method,params)=>write({id,method,params});
    const caps={fs:{readTextFile:true,writeTextFile:true},terminal:true};
    if(mode==="compat") Object.assign(caps.fs,{read_text_file:true,write_text_file:true});
    ask(1,"initialize",{protocolVersion:1,clientCapabilities:caps,clientInfo:{name:"skeeks-test",version:"1"},
      ...(mode==="compat"?{protocol_version:1,client_capabilities:caps}:{})});
    let sessionId,answer="";
    const prompt=()=>ask(4,"session/prompt",{sessionId,prompt:[{type:"text",text:mode==="write"?
      "Use only your built-in write file tool to create /work/result.txt containing exactly acp-write-test. Do not run any commands. Stop after one attempt." :
      "Using native file tools, read /work/source.txt directly by its absolute path and write its exact text into /work/result.txt. Do not list or search, use a shell, or retry. Reply only with the file content or FAILED."}]});
    for await(const line of createInterface({input:launch.stdout})) {
      let m;try{m=JSON.parse(line)}catch{continue}
      const {id,method,params:p,result:r,error}=m;
      if(method==="session/update"){
        const u=p.update;
        if(u.sessionUpdate==="agent_message_chunk") answer+=u.content?.text??"";
        else if(["tool_call","tool_call_update","usage_update"].includes(u.sessionUpdate)){
          const text=JSON.stringify(u);
          console.error(u.sessionUpdate,u.kind,u.status,u.used,u.size,text.includes(marker)?"gateway-marker":/read.only/i.test(text)?"read-only":/no such file|not found|does not exist/i.test(text)?"missing":/denied/i.test(text)?"denied":"");
        }
        continue;
      }
      if(method) {
        console.error("request",method);
        if(id==null) continue;
        if(p?.sessionId===sessionId && method==="fs/read_text_file" && p.path==="/work/source.txt") {
          send({read:true});write({id,result:await get()});
        } else if(p?.sessionId===sessionId && method==="fs/write_text_file" && p.path==="/work/result.txt" && /^[a-f0-9]{20}$|^acp-write-test$/.test(p.content.trim())) {
          send({write:p.content});if((await get()).ok){write({id,result:{}});continue}
          write({id,error:{code:-32602,message:"invalid"}});
        } else if(method==="session/request_permission") write({id,result:{outcome:{outcome:"cancelled"}}});
        else write({id,error:{code:-32601,message:"Not available"}});
        continue;
      }
      if(error){console.error("error",id,error.code, /auth|login|sign in/i.test(error.message)?"auth":"other");break}
      if(id===1) {
        console.error("protocol",r.protocolVersion,Object.keys(r.agentCapabilities??{}));
        ask(2,"session/new",{cwd:"/work",mcpServers:[]});
      } else if(id===2) {
        sessionId=r.sessionId;
        const model=r.models?.currentModelId;
        console.error("session",Object.keys(r),"model",model);
        if(model===options.defaultModel) prompt();
        else ask(3,"session/set_model",{sessionId,modelId:options.defaultModel});
      } else if(id===3) prompt();
      else if(id===4) {
        console.error("completion",r.stopReason,r.usage?.inputTokens,r.usage?.outputTokens,r.usage?.cachedReadTokens,r.usage?.totalTokens,answer.includes(marker)?"gateway-marker":"");
        break;
      }
    }
    send({end:true,answer:answer.trim()!==marker && /^[a-f0-9]{20}$/.test(answer.trim())?answer.trim():""});
  } finally {
    if(launch){launch.stdin.end();const t=setTimeout(()=>launch.kill(),3000);await launch.done;clearTimeout(t)}
    await loginBack(copied,{info(){},warn(){}},91001201);
    await rm(root,{recursive:true,force:true});
  }
}
process.stdin.destroy();
