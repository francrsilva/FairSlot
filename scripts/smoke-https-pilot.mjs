// Disposable Docker/Postgres HTTPS-mode contract smoke. No provider keys or real records.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {request} from "node:http";
import {setTimeout as delay} from "node:timers/promises";
import {fileURLToPath} from "node:url";
const project="fairslot-https-smoke-"+randomBytes(6).toString("hex");
const port=process.env.FAIRSLOT_HTTPS_SMOKE_PORT||"4194";
if(!/^[1-9][0-9]{3,4}$/.test(port)||Number(port)>65535||[4178,4180,4181,4182,4183,4184].includes(Number(port)))
 throw Error("Use a separate smoke-test port.");
const host="fairslot.example.com",origin="https://"+host,password=randomBytes(32).toString("hex");
const env={...process.env,FAIRSLOT_HTTPS_DB_PASSWORD:password,FAIRSLOT_HTTPS_PORT:port,
 FAIRSLOT_PILOT_ORIGIN:origin,FAIRSLOT_TEST_DATABASE_URL:"postgresql://fairslot:"+password+"@postgres:5432/fairslot"};
const cwd=fileURLToPath(new URL("../",import.meta.url));
const prefix=["compose","--env-file","scripts/compose-empty.env","-p",project,"-f","compose.https-pilot.yaml"];
function docker(args,{visible=false}={}){
 const r=spawnSync("docker",[...prefix,...args],{cwd,env,encoding:"utf8",stdio:visible?"inherit":"pipe",
   maxBuffer:8*1024*1024,timeout:480000});
 if(r.status!==0)throw Error("Disposable HTTPS smoke step failed: "+args[0]+(r.error?" ("+r.error.code+")":""));
 return r.stdout??"";
}
function call(path,{body,cookie,source=origin,expected=200}={}){
 return new Promise((resolve,reject)=>{
  const data=body===undefined?undefined:JSON.stringify(body);
  const headers={Host:host,...(cookie?{Cookie:cookie}:{}),...(data?{"Content-Type":"application/json","Content-Length":Buffer.byteLength(data),Origin:source}:{})};
  const req=request({hostname:"127.0.0.1",port:Number(port),path,method:data?"POST":"GET",headers,timeout:20000},res=>{
   let text="";res.setEncoding("utf8");res.on("data",b=>text+=b);
   res.on("end",()=>{try{assert.equal(res.statusCode,expected,path);resolve({headers:res.headers,text});}catch(e){reject(e);}});
  });
  req.on("timeout",()=>req.destroy(new Error("Local smoke request timed out.")));
  req.on("error",reject);req.end(data);
 });
}
async function ready(){
 for(let i=0;i<30;i++){try{await call("/pilot");return;}catch{await delay(1000);}}
 throw Error("HTTPS pilot app did not become ready.");
}
const api="/api/v1/pilot",cookies=new Map(),passwords=new Map();
const get=async id=>JSON.parse((await call(api,{cookie:cookies.get(id)})).text);
const act=async(id,body,expected=200)=>JSON.parse((await call(api,{body,cookie:cookies.get(id),expected})).text);
async function register(entry,pwd){
 await call("/api/v1/auth/register",{body:{email:entry.address,invite:entry.code,password:pwd},expected:201});
}
async function login(id,email,pwd){
 const r=await call("/api/v1/auth/login",{body:{email,password:pwd}});
 const c=r.headers["set-cookie"][0];
 for(const f of ["Secure","HttpOnly","SameSite=Strict"])assert(c.includes(f));
 assert.equal(r.headers["cache-control"],"no-store");
 cookies.set(id,c.split(";")[0]);
}
const readyEngine=spawnSync("docker",["version","--format","{{.Server.Version}}"],{encoding:"utf8",timeout:15000});
if(readyEngine.status!==0||!readyEngine.stdout?.trim())throw Error("Docker engine is not ready. Start the intended local Docker context first.");
try{
 docker(["up","--build","-d","--wait","--wait-timeout","180"],{visible:true});
 const pgFile=fileURLToPath(new URL("../tests/pg.test.mjs",import.meta.url));
 docker(["run","--rm","--no-deps","-T","-e","FAIRSLOT_TEST_DATABASE_URL","-v",
  pgFile+":/app/tests/pg.test.mjs:ro","app","node","--test","tests/pg.test.mjs"],{visible:true});
 // Issue fresh demo identities while the web process is stopped.
 docker(["stop","app"]);
 const batch='import {Identities} from "./dist/identity.mjs";const ids=new Identities(".fairslot-state/accounts.json");console.log(JSON.stringify(Array.from({length:30},(_,i)=>ids.issue("m"+String(i+1).padStart(2,"0")))));';
 const entries=JSON.parse(docker(["run","--rm","--no-deps","-T","app","node","--input-type=module","-e",batch]).trim());
 assert.equal(entries.length,30);
 docker(["start","app"]);
 await ready();
 await call(api,{expected:401});
 await call(api+"/places",{expected:404});
 for(const entry of entries){
  const id=entry.address.split("@")[0],pwd="Dummy-"+randomBytes(24).toString("base64url");
  passwords.set(id,pwd);await register(entry,pwd);await login(id,entry.address,pwd);
 }
 const member=await get("m02");
 assert.deepEqual(member.members.map(m=>m.id),["m02"]);
 const created=await act("m02",{type:"create-event",revision:member.revision,ownerId:"m01",
  details:{title:"Dummy rehearsal",location:"Dummy hall",city:"Lisbon",description:"No real participant details",priceCents:0}});
 assert.equal(created.eventOwnerId,"m02");
 const date=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10)+"T19:00";
 const slate={type:"candidate-times",revision:created.revision,starts:[date(14),date(15)]};
 await act("m01",slate,403);
 const saved=await act("m02",slate);
 assert.equal(saved.realClock,true);
 await call(api+"/plan",{cookie:cookies.get("m02"),body:{request:"Fairest"}});
 assert.equal((await get("m02")).proposal,null);
 const propose={type:"propose",revision:saved.revision,slotId:saved.slots[0].id};
 await act("m01",propose,403);
 const opened=await act("m02",propose);
 const calendarPath=api+"/calendar-export?proposalId="+opened.proposal.id+"&duration=45";
 await call(calendarPath,{expected:401});
 await call(calendarPath,{cookie:cookies.get("m01"),expected:409});
 const ballot={type:"vote",revision:opened.revision,proposalId:opened.proposal.id,vote:"yes"};
 await act("m03",{...ballot,memberId:"m02"},403);
 await Promise.all([...cookies.keys()].slice(0,29).map(id=>act(id,ballot)));
 const after=await get("m02");
 assert.equal(after.proposal.yes,29);
 assert.equal(after.proposal.ready,true);
 await act("m01",{type:"confirm",revision:after.revision,proposalId:opened.proposal.id},403);
 const confirmed=await act("m02",{type:"confirm",revision:after.revision,proposalId:opened.proposal.id});
 assert.equal(confirmed.proposal.status,"confirmed");
 const exported=await call(calendarPath,{cookie:cookies.get("m01")});
 assert.equal(exported.headers["cache-control"],"no-store");
 assert.match(exported.headers["content-type"],/^text\/calendar/);
 assert.equal(exported.headers["content-disposition"],'attachment; filename="fairslot-event.ics"');
 const uid=ics=>ics.replace(/\r\n[ \t]/g,"").split("\r\n").find(x=>x.startsWith("UID:"));
 assert(uid(exported.text)?.startsWith("UID:"));
 assert(!exported.text.includes("ATTENDEE:"));
 assert.equal((await get("m01")).roundSummary,undefined);
 const priorCookie=cookies.get("m02");
 docker(["stop","app"]);
 const reset='import {Identities} from "./dist/identity.mjs";console.log(JSON.stringify(new Identities(".fairslot-state/accounts.json").resetDummyAccount("m02")));';
 const recovery=JSON.parse(docker(["run","--rm","--no-deps","-T","app","node","--input-type=module","-e",reset]).trim());
 docker(["start","app"]);await ready();
 await call(api,{cookie:priorCookie,expected:401});
 await call("/api/v1/auth/login",{body:{email:recovery.address,password:passwords.get("m02")},expected:401});
 const replacement="Dummy-"+randomBytes(24).toString("base64url");
 await register(recovery,replacement);await login("m02",recovery.address,replacement);
 const preserved=await get("m02");
 assert.equal(preserved.eventOwnerId,"m02");assert.equal(preserved.proposal.status,"confirmed");
 assert.equal(preserved.proposal.yes,29);assert.equal(preserved.revision,confirmed.revision);
 const closed=await act("m02",{type:"close-event",revision:preserved.revision});
 assert.equal(closed.historyCount,1);
 assert.equal(closed.history[0].proposalId,opened.proposal.id);
 // The restart deliberately invalidates every session; sign in the unaffected member again.
 await call(calendarPath,{cookie:cookies.get("m01"),expected:401});
 await login("m01","m01@example.invalid",passwords.get("m01"));
 const archivedExport=await call(calendarPath,{cookie:cookies.get("m01")});
 assert.equal(uid(archivedExport.text),uid(exported.text));
 assert.equal((await get("m02")).revision,closed.revision);
 console.log(JSON.stringify({scope:"disposable-docker-postgres",accounts:30,concurrentVotes:29,ownerConfirmation:true,calendarExport:true,
 authorization:true,credentialRecoveryPreservedOwner:true,postgresTests:true,publicAccess:false,realUsers:false}));
}finally{
 // Only this randomly named test project's containers and disposable volumes.
 assert.match(project,/^fairslot-https-smoke-[a-f0-9]{12}$/);
 docker(["down","-v","--remove-orphans"],{visible:true});
}
