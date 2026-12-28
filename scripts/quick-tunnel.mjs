// Temporary public edge for a disposable dummy-only FairSlot rehearsal.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
const cwd=fileURLToPath(new URL("../",import.meta.url));
const dir=new URL("../.fairslot-state/",import.meta.url),file=new URL("quick-tunnel.json",dir);
const [action="up",...extra]=process.argv.slice(2);
if(extra.length||!["up","down"].includes(action))throw Error("Use up or down.");
const placeholder="https://fairslot.example.com",port="4195";
const isOrigin=o=>o===placeholder||/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(o);
let state;
if(action==="up"){
 if(existsSync(file))throw Error("A Quick Tunnel state exists. Stop the previous rehearsal first.");
 state={project:"fairslot-quick-"+randomBytes(6).toString("hex"),password:randomBytes(32).toString("hex"),origin:placeholder,port};
 mkdirSync(dir,{recursive:true});
 writeFileSync(file,JSON.stringify(state),{flag:"wx",mode:0o600});
}else{
 if(!existsSync(file)){console.log("No Quick Tunnel rehearsal recorded.");process.exit(0);}
 state=JSON.parse(readFileSync(file,"utf8"));
}
assert.match(state.project,/^fairslot-quick-[0-9a-f]{12}$/);
assert.match(state.password,/^[0-9a-f]{64}$/);assert(isOrigin(state.origin));assert.equal(state.port,port);
const edge=state.project+"-edge";
function command(args,{capture=false,allowFail=false}={}){
 const r=spawnSync("docker",args,{cwd,env:{...process.env,FAIRSLOT_HTTPS_DB_PASSWORD:state.password,FAIRSLOT_HTTPS_PORT:port,FAIRSLOT_PILOT_ORIGIN:state.origin},
  encoding:"utf8",stdio:capture?["ignore","pipe","pipe"]:"inherit",timeout:480000,maxBuffer:8*1024*1024});
 if(r.status!==0&&!allowFail)throw Error("Docker step failed: "+args[0]+(r.error?" ("+r.error.code+")":""));
 return {ok:r.status===0,out:r.stdout??"",err:r.stderr??""};
}
const compose=(args,opts)=>command(["compose","--env-file","scripts/compose-empty.env","-p",state.project,"-f","compose.https-pilot.yaml",...args],opts);
function cleanup(){
 // Stop exposure before removing only our known disposable project.
 const listed=command(["ps","-a","--filter","name=^/"+edge+"$","--format","{{.Names}}"],{capture:true}).out.trim();
 if(listed===edge)command(["rm","-f",edge]);
 else if(listed)throw Error("Unexpected matching edge name.");
 compose(["down","-v","--remove-orphans"]);
 unlinkSync(file);
 console.log("Quick Tunnel and its dummy data removed.");
}
if(action==="down"){cleanup();process.exit(0);}
const api="/api/v1/pilot",cookies=new Map(),passwords=new Map();
async function request(path,{body,cookie,source,expected=200}={}){
 const res=await fetch(state.origin+path,{method:body===undefined?"GET":"POST",redirect:"manual",
  headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{"Content-Type":"application/json",Origin:source??state.origin})},
  body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
 const text=await res.text();
 assert.equal(res.status,expected,path+" returned "+res.status);
 return {headers:res.headers,text};
}
const get=async id=>JSON.parse((await request(api,{cookie:cookies.get(id)})).text);
const act=async(id,body,expected=200)=>JSON.parse((await request(api,{body,cookie:cookies.get(id),expected})).text);
async function register(entry,password){
 await request("/api/v1/auth/register",{body:{email:entry.address,invite:entry.code,password},expected:201});
}
async function login(id,email,password){
 const res=await request("/api/v1/auth/login",{body:{email,password}});
 const c=res.headers.get("set-cookie");
 assert(c);for(const field of ["Secure","HttpOnly","SameSite=Strict"])assert(c.includes(field));
 assert.equal(res.headers.get("cache-control"),"no-store");
 cookies.set(id,c.split(";")[0]);
}
async function ready(){
 for(let i=0;i<35;i++){try{await request("/pilot");return;}catch{await delay(2000);}}
 throw Error("The public HTTPS URL did not become ready.");
}
const engine=command(["version","--format","{{.Server.Version}}"],{capture:true});
if(!engine.out.trim()){unlinkSync(file);throw Error("Start Docker Desktop.");}
try{
 compose(["up","--build","-d","--wait","--wait-timeout","120"]);
 compose(["stop","app"]);
 const batch='import {Identities} from "./dist/identity.mjs";const ids=new Identities(".fairslot-state/accounts.json");console.log(JSON.stringify(Array.from({length:30},(_,i)=>ids.issue("m"+String(i+1).padStart(2,"0")))));';
 const entries=JSON.parse(compose(["run","--rm","--no-deps","-T","app","node","--input-type=module","-e",batch],{capture:true}).out.trim());
 assert.equal(entries.length,30);
 command(["pull","cloudflare/cloudflared:latest"]);
 const image=command(["image","inspect","cloudflare/cloudflared:latest","--format","{{index .RepoDigests 0}}"],{capture:true}).out.trim();
 assert.match(image,/^cloudflare\/cloudflared@sha256:[0-9a-f]{64}$/);
 command(["run","-d","--name",edge,"--network",state.project+"_loopback","--restart=no","--read-only","--cap-drop=ALL","--security-opt","no-new-privileges:true","--log-opt","max-size=2m","--log-opt","max-file=2",image,"tunnel","--no-autoupdate","--protocol","http2","--url","http://app:4178"],{capture:true});
 for(let i=0;i<40;i++){
  const logs=command(["logs","--tail","100",edge],{capture:true});
  const found=(logs.out+logs.err).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if(found){state.origin=found[0];break;}
  if(i===39)throw Error("Cloudflare did not issue a temporary URL.");
  await delay(1500);
 }
 assert(state.origin!==placeholder&&isOrigin(state.origin));
 writeFileSync(file,JSON.stringify(state),{mode:0o600});
 // App now accepts only the generated exact Host/Origin. Database is not on
 // tunnel network; Cloudflare container is only connected to loopback.
 compose(["up","-d","--no-deps","--force-recreate","app"]);
 await ready();
 await request(api,{expected:401});
 await request("/healthz",{expected:404});
 await request("/api/v1/demo",{expected:404});
 await request("/api/v1/pilot/places",{expected:404});
 await request("/api/v1/auth/login",{source:"https://wrong.example",body:{},expected:403});
 for(const entry of entries){
  const id=entry.address.split("@")[0],pwd="Dummy-"+randomBytes(24).toString("base64url");
  passwords.set(id,pwd);await register(entry,pwd);await login(id,entry.address,pwd);
 }
 console.log("All 30 dummy sign-ins passed over the public HTTPS edge.");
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
 await request(api+"/plan",{cookie:cookies.get("m02"),body:{request:"Fairest"}});
 assert.equal((await get("m02")).proposal,null);
 const propose={type:"propose",revision:saved.revision,slotId:saved.slots[0].id};
 await act("m01",propose,403);
 const opened=await act("m02",propose);
 const ballot={type:"vote",revision:opened.revision,proposalId:opened.proposal.id,vote:"yes"};
 await act("m03",{...ballot,memberId:"m02"},403);
 await Promise.all([...cookies.keys()].slice(0,29).map(id=>act(id,ballot)));
 const after=await get("m02");
 assert.equal(after.proposal.yes,29);assert.equal(after.proposal.ready,true);
 await act("m01",{type:"confirm",revision:after.revision,proposalId:opened.proposal.id},403);
 const confirmed=await act("m02",{type:"confirm",revision:after.revision,proposalId:opened.proposal.id});
 assert.equal(confirmed.proposal.status,"confirmed");
 await act("m02",{type:"close-event",revision:confirmed.revision});
 console.log("29 concurrent votes, owner isolation, confirmation and close passed.");
 // Return two fresh dummy invites for a manual preview, not test passwords.
 const priorCookie=cookies.get("m02");
 compose(["stop","app"]);
 const reset='import {Identities} from "./dist/identity.mjs";const ids=new Identities(".fairslot-state/accounts.json");console.log(JSON.stringify(["m01","m02"].map(id=>ids.resetDummyAccount(id))));';
 const handoff=JSON.parse(compose(["run","--rm","--no-deps","-T","app","node","--input-type=module","-e",reset],{capture:true}).out.trim());
 compose(["start","app"]);await ready();
 await request(api,{cookie:priorCookie,expected:401});
 await request("/api/v1/auth/login",{body:{email:handoff[1].address,password:passwords.get("m02")},expected:401});
 // No provider data; only fresh one-time dummy invitations output for handoff.
 console.log(JSON.stringify({origin:state.origin,project:state.project,edge,checks:"30 sign-ins; 29 concurrent votes; owner-only confirm; secure cookie; no-store; blocked routes; recovery",handoff}));
}catch(error){
 try{cleanup();}catch(e){console.error("Cleanup failed; retain state file and run down.",e.message);}
 throw error;
}
