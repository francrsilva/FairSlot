import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {FairSlot} from "../dist/domain.mjs";
const members=["alex","jo","mika","rui"];
function proposal(g,slot="thu"){const a=g.suggest(slot,g.snapshot().revision);assert(a.proposal);return a.proposal.id;}
test("fair pick differs from first free slot; hard-busy is excluded; snapshot is redacted",()=>{
 const a=new FairSlot().snapshot();
 assert.equal(a.baselineId,"tue");assert.equal(a.fairnessId,"thu");
 assert(!a.slots.some(s=>s.id==="wed"));
 assert(!JSON.stringify(a).match(/"busy"|"burden"|"reason"/));
});
test("a decline excludes the slot and the next proposal starts without inherited votes",()=>{
 const g=new FairSlot();const id=proposal(g);
 g.recordVote(id,"alex","yes",1);
 const declined=g.recordVote(id,"jo","no",2);
 assert.equal(declined.proposal.status,"declined");
 assert.equal(declined.fairnessId,"fri");
 const fresh=g.suggest("fri",declined.revision);
 assert.equal(fresh.proposal.yes,0);
});
test("an availability change invalidates every vote on the old proposal",()=>{
 const g=new FairSlot();const id=proposal(g);
 for(const m of members)g.recordVote(id,m,"yes",g.snapshot().revision);
 const a=g.disrupt("thu",g.snapshot().revision);
 assert.equal(a.proposal.status,"stale");
 assert.throws(()=>g.confirm(id,a.revision),/stale/);
 assert.equal(g.snapshot().booking,null);
});
test("confirmation needs all votes and retries do not apply inconvenience twice",()=>{
 const g=new FairSlot();const id=proposal(g);
 assert.throws(()=>g.confirm(id,g.snapshot().revision),/must approve/);
 for(const m of members)g.recordVote(id,m,"yes",g.snapshot().revision);
 const a=g.confirm(id,g.snapshot().revision);
 assert.equal(a.booking.slotId,"thu");
 assert.deepEqual(g.confirm(id,0),a);
});
test("stale clients and duplicate votes are rejected",()=>{
 const g=new FairSlot();const id=proposal(g);
 assert.throws(()=>g.recordVote(id,"alex","yes",0),/changed/);
 g.recordVote(id,"alex","yes",1);
 assert.throws(()=>g.recordVote(id,"alex","yes",2),/already voted/);
});
test("API serves the UI and is revision-aware across requests",async t=>{
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp();t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const get=path=>fetch(root+path);
 const post=(path,b)=>fetch(root+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});
 assert.match(await (await get("/")).text(),/FairSlot/);
 assert.equal((await get("/app.js")).status,200);
 const snapshot=await (await get("/api/v1/demo")).json();
 const route="/api/v1/demo/propose";
 assert.equal((await post(route,{slotId:"thu",revision:snapshot.revision})).status,200);
 assert.equal((await post(route,{slotId:"tue",revision:snapshot.revision})).status,409);
});

test("persistent API recovers votes after restart and records one confirmation per proposal",async t=>{
 const {mkdtemp,readFile,rm}=await import("node:fs/promises");
 const {join}=await import("node:path");
 const directory=await mkdtemp(join(process.cwd(),"node_modules","fairslot-persistence-"));
 const file=join(directory,"round.json");
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 let server;
 async function close(){
   if(server?.listening){const closing=once(server,"close");server.closeAllConnections();server.close();await closing;}
 }
 t.after(async()=>{await close();await rm(directory,{recursive:true,force:true});});
 async function start(){
   server=createApp(file);server.listen(0,"127.0.0.1");await once(server,"listening");
   const url="http://127.0.0.1:"+server.address().port+"/api/v1/demo";
   return {
     async get(){return (await fetch(url)).json();},
     async post(name,body){
       const r=await fetch(url+"/"+name,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
       return [r.status,await r.json()];
     },
   };
 }
 let api=await start();
 let [status,a]=await api.post("propose",{slotId:"thu",revision:0});
 assert.equal(status,200);
 const proposalId=a.proposal.id;
 [status,a]=await api.post("vote",{memberId:"alex",vote:"yes",proposalId,revision:a.revision});
 assert.equal(status,200);
 const before=a;
 await close();api=await start();
 assert.deepEqual(await api.get(),before);
 assert.equal((await api.post("confirm",{proposalId,revision:0}))[0],409);
 for(const memberId of ["jo","mika","rui"]){
   [status,a]=await api.post("vote",{memberId,vote:"yes",proposalId,revision:a.revision});
   assert.equal(status,200);
 }
 [status,a]=await api.post("confirm",{proposalId,revision:a.revision});
 assert.equal(status,200);assert.equal(a.booking.slotId,"thu");
 await close();api=await start();
 assert.deepEqual(await api.get(),a);
 assert.deepEqual(await api.post("confirm",{proposalId,revision:0}),[200,a]);
 const raw=JSON.parse(await readFile(file,"utf8"));
 assert.equal(raw.events.filter(c=>c.kind==="confirm").length,1);
});

