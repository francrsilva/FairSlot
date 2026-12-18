import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

const root=fileURLToPath(new URL("../",import.meta.url));
const mode=process.argv[2]??"up";
if(!["up","down","smoke"].includes(mode)){
 console.error("Usage: node scripts/docker-maps.mjs up|down|smoke");
 process.exit(1);
}
const smoke=mode==="smoke",project=smoke?"fairslot-maps-smoke-"+randomBytes(4).toString("hex"):"fairslot-maps";
const port=smoke?"4182":"4181";
const env={...process.env,FAIRSLOT_DOCKER_PORT:port};
const baseArgs=["compose","--project-name",project,"--env-file",".env.example","-f","compose.container.yaml","-f","compose.maps.yaml"];

function getKey(){
 const config=readFileSync(new URL("../.env",import.meta.url),"utf8");
 for(const line of config.split(/\r?\n/)){
  const m=/^\uFEFF?\s*(?:export\s+)?GOOGLE_MAPS_API_KEY\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))\s*(?:#.*)?$/.exec(line);
  if(!m)continue;
  const key=(m[1]??m[2]??m[3]).trim();
  if(/^[A-Za-z0-9_-]+$/.test(key))return key;
  break;
 }
 throw new Error("Set a non-blank GOOGLE_MAPS_API_KEY in the ignored local .env file.");
}
function docker(...args){
 const result=spawnSync("docker",[...baseArgs,...args],{cwd:root,env,stdio:"inherit"});
 if(result.error||result.status!==0)throw new Error("Docker Compose could not "+args[0]+". Check its output above.");
}

async function verify(){
 docker("exec","-T","app","node","-e",
  "const fs=require('node:fs'); if(!fs.existsSync('/run/secrets/google_maps_api_key')||fs.existsSync('/app/.env')||process.env.GOOGLE_MAPS_API_KEY||process.env.TAVILY_API_KEY) process.exit(1)");
 const origin="http://127.0.0.1:"+port;
 const get=path=>request(path);
 async function request(path,body){
  const r=await fetch(origin+path,{
   signal:AbortSignal.timeout(6000),
   ...(body?{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}:{})
  });
  assert.equal(r.status,200,path+" failed");
  return r.json();
 }
 assert.deepEqual(await get("/healthz"),{ok:true});
 for(const endpoint of ["replacement-search","interpret","reminder-worker"]){
  const status=await get("/api/v1/group/"+endpoint);
  assert.equal(status.enabled,false,endpoint+" should stay disabled");
 }
 assert.equal((await get("/api/v1/group/places")).enabled,true);
 const path="/api/v1/group",initial=await get(path);
 const configured=await request(path,{type:"details",revision:initial.revision,details:{...initial.event,
   replacementSearch:{service:"bike repair",area:"Lisbon"}}});
 const opened=await request(path,{type:"propose",revision:configured.revision,slotId:"thu"});
 const cancelled=await request(path,{type:"cancel",revision:opened.revision,proposalId:opened.proposal.id});
 assert.equal(cancelled.proposal.status,"cancelled");
 const statusPath=path+"/cancellation-search?proposal="+encodeURIComponent(opened.proposal.id);
 let result;
 for(let attempt=0;attempt<25;attempt++){
  result=await get(statusPath);
  if(result.state!=="pending")break;
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 assert.equal(result?.state,"review","Cancellation search did not return a shortlist");
 const link=new URL(result.links.shortlist);
 assert.equal(link.origin,"https://www.google.com");
 assert.equal(link.pathname,"/maps/@");
 const size=link.searchParams.get("place_ids")?.split(",").length??0;
 assert(size>=1&&size<=5);
 assert.equal((await get(path)).revision,cancelled.revision,"Search changed the calendar");
 console.log("Verified: automatic cancellation returned "+size+" places; calendar and other provider settings stayed unchanged.");
}

try{
 if(mode==="down"){
  // Compose may interpolate the secret declaration while resolving the stack.
  // Never reuse credentials to stop a stack.
  env.GOOGLE_MAPS_API_KEY="not-used-during-down";
  docker("down");
 }else{
  env.GOOGLE_MAPS_API_KEY=getKey();
  if(!smoke){
   docker("up","--build","-d","--wait","--wait-timeout","60");
   console.log("Maps-only sandbox: http://127.0.0.1:"+port+"/?group=large");
  }else{
   try{
    docker("up","--build","-d","--wait","--wait-timeout","60");
    await verify();
   }finally{
    env.GOOGLE_MAPS_API_KEY="not-used-during-down";
    docker("down","--volumes");
   }
  }
 }
}catch(error){
 console.error(error instanceof Error?error.message:"Maps-only sandbox failed.");
 process.exitCode=1;
}
