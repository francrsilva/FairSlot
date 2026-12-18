import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {GroupStore} from "../dist/group.mjs";
import {ReminderWorker,Mailpit} from "../dist/reminder-worker.mjs";

const run=(g,type,extra={})=>g.dispatch({type,revision:g.snapshot().revision,...extra});
const make=()=>{const g=new GroupStore();run(g,"propose",{slotId:"thu"});return g;};
const vote=(g,id,v="yes")=>run(g,"vote",{memberId:id,vote:v,proposalId:g.snapshot().proposal.id});

test("automatic pass creates reminders only when due and rechecks each recipient after the health check",async()=>{
 const group=make(),messages=[];
 const worker=new ReminderWorker(group,{
   async healthy(){vote(group,"m03");run(group,"preference",{memberId:"m04",enabled:false});return true;},
   async capture(m){messages.push(m.to);},
 });
 await worker.tick();assert.equal(group.snapshot().outbox.length,0);
 run(group,"advance");
 await worker.tick();
 assert.equal(messages.length,10);
 assert(messages.every(x=>x.endsWith("@example.invalid")));
 assert(!messages.includes("m03@example.invalid")&&!messages.includes("m04@example.invalid"));
 const next=new ReminderWorker(group,{async healthy(){return true;},async capture(){throw new Error("Uncertain");}});
 const status=await next.tick();assert(status.review>0);
});
test("capture log survives worker restart; unknown outcomes do not get resent",async t=>{
 const directory=await mkdtemp(join(process.cwd(),"node_modules","fairslot-mail-"));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const file=join(directory,"captures.json");
 const group=make(); run(group,"advance");
 const captures=[];
 const sink={async healthy(){return true;},async capture(m){captures.push(m.id);if(m.to.startsWith("m02@"))throw new Error("Response lost");}};
 let w=new ReminderWorker(group,sink,file);
 const a=await w.tick();assert.equal(a.captured,9);assert.equal(a.review,1);
 w=new ReminderWorker(group,sink,file);
 await w.tick();await w.tick();await w.tick();
 assert.equal(captures.length,30);
 assert.equal(new Set(captures).size,30);
 assert.equal(w.status().captured,29);
 assert.equal(w.status().review,1);
});
test("sink outage does not consume delivery attempts; expiry prevents later delivery",async()=>{
 const group=make();run(group,"advance");
 let healthy=false,sends=0;
 const w=new ReminderWorker(group,{async healthy(){return healthy;},async capture(){sends++;}});
 assert.equal((await w.tick()).state,"sink_unavailable");assert.equal(w.status().review,0);
 run(group,"advance");healthy=true;await w.tick();
 assert.equal(sends,0);assert.equal(group.snapshot().proposal.status,"expired");
});
test("Mailpit transport refuses non-dummy addresses before making a request",async()=>{
 let called=false;
 const m=new Mailpit(async()=>{called=true;return new Response(null,{status:200});});
 await assert.rejects(m.capture({to:"someone@example.com"}),/Only dummy/);
 assert.equal(called,false);
});
test("live Mailpit captures one dummy reminder without a duplicate",{skip:process.env.FAIRSLOT_TEST_MAILPIT!=="1"},async()=>{
 const m=new Mailpit();assert.equal(await m.healthy(),true);
 const read=async()=>await (await fetch("http://127.0.0.1:58025/api/v1/messages?limit=1")).json();
 const before=await read();
 const group=make();
 for(let i=1;i<=29;i++)vote(group,"m"+String(i).padStart(2,"0"),i===10?"no":"yes");
 run(group,"advance");
 const w=new ReminderWorker(group,m);
 assert.equal((await w.tick()).captured,1);
 await w.tick();
 const after=await read();
 assert.equal(after.total,before.total+1);
 assert.equal(after.messages[0].To[0].Address,"m30@example.invalid");
});

