import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {GroupStore,decodeGroup} from "../dist/group.mjs";

const run=(g,type,rest={})=>g.dispatch(decodeGroup({type,revision:g.snapshot().revision,...rest}));
const make=(g,slot="thu")=>run(g,"propose",{slotId:slot}).proposal.id;
const vote=(g,proposalId,memberId,v="yes")=>run(g,"vote",{proposalId,memberId,vote:v});

test("one 30-person group: required attendees and 18 yeses independently gate confirmation",()=>{
 const g=new GroupStore();
 assert.equal(g.snapshot().members.length,30);
 assert.equal(g.snapshot().recommendation,"thu");
 assert(!g.snapshot().slots.some(x=>x.id==="wed"));
 const p=make(g);
 run(g,"simulate");run(g,"simulate");
 assert.equal(g.snapshot().proposal.yes,20);
 assert.equal(g.snapshot().proposal.requiredPending,2);
 assert.throws(()=>run(g,"confirm",{proposalId:p}),/every required/);
 vote(g,p,"m01");vote(g,p,"m02");
 assert.equal(run(g,"confirm",{proposalId:p}).proposal.status,"confirmed");
 assert.equal(g.snapshot().proposal.pending,8);
});
test("required approval is not enough without the minimum and members cannot approve a busy slot",()=>{
 const g=new GroupStore(),p=make(g);
 vote(g,p,"m01");vote(g,p,"m02");
 assert.throws(()=>vote(g,p,"m10"),/conflict/);
 vote(g,p,"m03","no");
 assert.equal(g.snapshot().proposal.status,"open");
 assert.throws(()=>run(g,"confirm",{proposalId:p}),/minimum/);
 assert.throws(()=>vote(g,p,"m01","no"),/already voted/);
});
test("required decline closes a proposal, and a new one has no carried votes",()=>{
 const g=new GroupStore(),p=make(g);
 vote(g,p,"m01","no");assert.equal(g.snapshot().proposal.status,"declined");
 make(g,"fri");assert.equal(g.snapshot().proposal.yes,0);
});
test("reminders only in the last 24 hours, no opt-outs or voters, retry is a no-op",()=>{
 const g=new GroupStore(),p=make(g);
 assert.equal(run(g,"reminders",{proposalId:p}).outbox.length,0);
 run(g,"preference",{memberId:"m30",enabled:false});
 vote(g,p,"m02","no"); // a required decline invalidates all reminders
 assert.throws(()=>run(g,"reminders",{proposalId:p}),/closed/);
 const fresh=make(g,"fri");
 vote(g,fresh,"m03","no");
 run(g,"advance");
 vote(g,fresh,"m04","yes");
 const a=run(g,"reminders",{proposalId:fresh});
 assert.equal(a.outbox.length,27);
 assert(a.outbox.every(mail=>mail.to.endsWith("@example.invalid")&&mail.proposalId===fresh));
 assert(!a.outbox.some(mail=>/m03@|m04@|m30@/.test(mail.to)));
 assert.deepEqual(run(g,"reminders",{proposalId:fresh}),a);
 assert.equal(new Set(a.outbox.map(x=>x.id)).size,27);
 run(g,"advance");
 assert.equal(g.snapshot().proposal.status,"expired");
 assert.throws(()=>run(g,"reminders",{proposalId:fresh}),/closed/);
 assert.throws(()=>run(g,"confirm",{proposalId:fresh}),/closed/);
});
test("late conflict invalidates old approvals and reminder requests",()=>{
 const g=new GroupStore(),p=make(g);
 run(g,"simulate");run(g,"simulate");vote(g,p,"m01");vote(g,p,"m02");
 assert.equal(g.snapshot().proposal.ready,true);
 run(g,"conflict",{slotId:"thu"});
 assert.equal(g.snapshot().proposal.status,"stale");
 assert.throws(()=>run(g,"confirm",{proposalId:p}),/closed/);
 assert.throws(()=>run(g,"reminders",{proposalId:p}),/closed/);
 assert.equal(g.snapshot().outbox.length,0);
});
test("supports a 20-person round and validates the decision rules",()=>{
 const g=new GroupStore();
 assert.throws(()=>run(g,"configure",{config:{count:31,minimum:18,hours:48,required:[]}}),/20/);
 run(g,"configure",{config:{count:20,minimum:12,hours:30,required:["m20"]}});
 assert.equal(g.snapshot().members.length,20);
 make(g);
 assert.equal(g.snapshot().proposal.minimum,12);
});
test("dummy reminder idempotency survives restarting the group service",async t=>{
 const {mkdtemp,rm}=await import("node:fs/promises");
 const {join}=await import("node:path");
 const directory=await mkdtemp(join(process.cwd(),"node_modules","fairslot-group-"));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const file=join(directory,"group.json");
 let g=new GroupStore(file);
 const p=make(g);
 run(g,"advance");
 const a=run(g,"reminders",{proposalId:p});
 assert.equal(a.outbox.length,30);
 g=new GroupStore(file);
 assert.deepEqual(g.snapshot(),a);
 assert.deepEqual(run(g,"reminders",{proposalId:p}),a);
});
test("large-group HTTP entry point is independent from legacy demo",async t=>{
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp();t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const before=await (await fetch(root+"/api/v1/demo")).json();
 const group=await (await fetch(root+"/api/v1/group")).json();
 assert.equal(before.members.length,4);assert.equal(group.members.length,30);
 const proposed=await fetch(root+"/api/v1/group",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({type:"propose",revision:group.revision,slotId:"thu"})});
 assert.equal(proposed.status,200);
 assert.equal((await proposed.json()).proposal.status,"open");
 assert.deepEqual(await (await fetch(root+"/api/v1/demo")).json(),before);
});

