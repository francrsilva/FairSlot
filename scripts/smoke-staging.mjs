import {get} from "node:http";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
const project="fairslot-staging-smoke-"+randomBytes(4).toString("hex");
const port=process.env.FAIRSLOT_STAGING_SMOKE_PORT??"4183";
if(!/^[0-9]{4,5}$/.test(port)||Number(port)>65535||port==="4182")throw Error("Choose a separate smoke-test port.");
const root="http://127.0.0.1:"+port;
const pass=randomBytes(24).toString("base64url");
const env={...process.env,FAIRSLOT_STAGING_DB_PASSWORD:randomBytes(32).toString("hex"),FAIRSLOT_STAGING_PORT:port};
const prefix=["compose","--env-file","scripts/compose-empty.env","-p",project,"-f","compose.staging.yaml"];
function docker(args,inherit=false){
 const r=spawnSync("docker",[...prefix,...args],{cwd:fileURLToPath(new URL("../",import.meta.url)),
   env,encoding:"utf8",stdio:inherit?"inherit":"pipe",maxBuffer:1048576});
 if(r.status!==0)throw Error("Staging Docker step failed: "+args[0]+(r.error?" ("+r.error.code+")":""));
 return r.stdout;
}
async function request(path,{body,cookie,origin=root,status=200,headers}={}){
 const r=await fetch(root+path,{signal:AbortSignal.timeout(6000),
   headers:{...headers,...(cookie?{Cookie:cookie}:{}),...(body?{Origin:origin,"Content-Type":"application/json"}:{})},
   ...(body?{method:"POST",body:JSON.stringify(body)}:{})});
 assert.equal(r.status,status,path);
 return r;
}
async function health(){
 for(let i=0;i<30;i++){
  try{return await request("/healthz");}catch{await delay(1000);}
 }
 throw Error("Staging did not become ready.");
}
const cookies=new Map();
async function login(email){
 const r=await request("/api/v1/auth/login",{body:{email,password:pass}});
 const raw=r.headers.get("set-cookie");
 assert.match(raw,/HttpOnly/);
 assert.match(raw,/SameSite=Strict/);
 assert.match(r.headers.get("x-request-id"),/^[a-f0-9-]{36}$/);
 const cookie=raw.split(";")[0];cookies.set(email,cookie);
 return cookie;
}
try{
 docker(["up","--no-build","-d","--wait","--wait-timeout","120"],true);
 await health();
 // Fetch can replace Host on newer Node versions, so check the actual wire header.
 const forbiddenHost=await new Promise((resolve,reject)=>{
  const req=get(root+"/healthz",{headers:{Host:"not-loopback.invalid"},timeout:6000},res=>{
   res.resume();resolve(res.statusCode);
  });
  req.on("error",reject);
  req.on("timeout",()=>req.destroy(new Error("Host check timed out.")));
 });
 assert.equal(forbiddenHost,403,"Non-loopback Host is rejected");
 await request("/api/v1/pilot",{status:401});
 const creds=[];
 for(const id of ["m01","m02"]){
  const output=docker(["exec","-T","app","node","dist/issue-invite.mjs",id]);
  const invite=output.match(/One-time invite code: ([A-Za-z0-9_-]{43})/)?.[1];
  assert.ok(invite);
  creds.push({email:id+"@example.invalid",invite,password:pass});
 }
 docker(["restart","app"]);
 await health();
 const auth="/api/v1/auth/register", path="/api/v1/pilot";
 await request(auth,{body:{...creds[0],email:"outsider@example.com"},status:400});
 for(const entry of creds){
  await request(auth,{body:entry,status:201});
  await login(entry.email);
 }
 await request(auth,{body:creds[0],status:403});
 const [owner,member]=cookies.values();
 const calendar=await (await request("/api/v1/calendar/status",{cookie:owner})).json();
 assert.equal(calendar.configured,false);
 const places=await (await request("/api/v1/pilot/places",{cookie:owner})).json();
 assert.equal(places.enabled,false);
 const tavily=await (await request("/api/v1/pilot/replacement-search",{cookie:owner})).json();
 assert.equal(tavily.enabled,false);
 const initial=await (await request(path,{cookie:owner})).json();
 const proposal={type:"propose",revision:initial.revision,slotId:"thu"};
 await request(path,{cookie:owner,body:proposal,origin:"http://not-loopback.invalid",status:403});
 await request(path,{cookie:member,body:proposal,status:403});
 const open=await (await request(path,{cookie:owner,body:proposal})).json();
 const voted=await (await request(path,{cookie:member,body:{type:"vote",revision:open.revision,proposalId:open.proposal.id,vote:"yes"}})).json();
 assert.equal(voted.proposal.yes,1);
 docker(["restart","app"]);
 await health();
 await request(path,{cookie:owner,status:401});
 const ownerAgain=await login(creds[0].email);
 const persisted=await (await request(path,{cookie:ownerAgain})).json();
 assert.equal(persisted.proposal.id,open.proposal.id);
 assert.equal(persisted.proposal.yes,1);
 const logs=docker(["logs","--no-color","--tail","100","app"]);
 for(const forbidden of [pass,env.FAIRSLOT_STAGING_DB_PASSWORD,owner,ownerAgain,...creds.flatMap(x=>[x.invite,x.email])])assert(!logs.includes(forbidden),"Logs must not include account credentials or addresses.");
 assert.match(logs,/"event":"http_response"/);
 assert.match(logs,/"durationMs":\d+/);
 console.log("PASS private staging: host/origin checks, dummy-only registration, organizer permissions, Postgres restart persistence, session invalidation, disabled providers, and redacted request logs.");
}finally{
 // This command targets only the randomly named, disposable smoke-test project.
 docker(["down","--volumes"],true);
}
