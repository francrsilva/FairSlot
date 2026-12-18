import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
process.env.FAIRSLOT_TEST="1";
const {createApp,GooglePlacesSearch}=await import("../dist/server.mjs");
const files=await Promise.all(["demo-invitation.ics","demo-cancel.ics"].map(f=>readFile(new URL("../examples/calendar-notices/"+f,import.meta.url),"utf8")));
async function sandbox(t,provider){
 const folder=await mkdtemp(join(tmpdir(),"fairslot-notices-"));
 const ledger=join(folder,"group.json");
 const app=createApp(undefined,ledger,undefined,undefined,undefined,undefined,undefined,undefined,undefined,provider);
 app.listen(0,"127.0.0.1");await once(app,"listening");
 t.after(async()=>{await new Promise(r=>{app.close(r);app.closeAllConnections();});await rm(folder,{recursive:true,force:true});});
 const root="http://127.0.0.1:"+app.address().port,base="/api/v1/group";
 const get=(path="")=>fetch(root+base+path).then(r=>r.json());
 const post=(path,b,origin=root)=>fetch(root+path,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(b)});
 async function cmd(type,fields={}){
  const r=await post(base,{type,revision:(await get()).revision,...fields});
  assert.equal(r.status,200,await r.clone().text());
  return r.json();
 }
 async function confirmed(){
  const initial=await get();
  await cmd("details",{details:{...initial.event,replacementSearch:{service:"restaurant",area:"Lisbon"}}});
  const p=(await cmd("propose",{slotId:"thu"})).proposal;
  await cmd("simulate");await cmd("simulate");
  for(const memberId of ["m01","m02"])await cmd("vote",{proposalId:p.id,memberId,vote:"yes"});
  return (await cmd("confirm",{proposalId:p.id})).proposal.id;
 }
 return {get,post,cmd,confirmed,ledger,notice:(body,origin)=>post(base+"/calendar-notice",body,origin)};
}
test("a confirmed event is cancelled only after reviewing a matching .ics notice",async t=>{
 let searches=0;
 const provider=new GooglePlacesSearch("mock",async(_,r)=>{
  assert.deepEqual(JSON.parse(r.body),{textQuery:"restaurant near Lisbon",pageSize:5});
  searches++;return Response.json({places:[{id:"syntheticAlternative"}]});
 });
 const {confirmed,notice,get,post,ledger}=await sandbox(t,provider);
 const proposalId=await confirmed(),[invitation,cancellation]=files;
 const link={action:"link",proposalId,notice:invitation};
 assert.equal((await post("/api/v1/pilot/calendar-notice",link)).status,401);
 assert.equal((await notice(link,"https://outside.example")).status,403);
 assert.equal((await notice(link)).status,200);
 const linked=await get();assert.equal(linked.noticeLinked,true);assert(!Object.hasOwn(linked,"noticeRef"));
 const review={action:"preview",proposalId,notice:cancellation};
 const r=await notice(review);assert.equal(r.status,200,await r.clone().text());
 const summary=await r.json();assert.equal(summary.willSearch,true);
 assert.equal(summary.start,"2027-01-14T19:00:00.000Z");
 assert.equal((await get()).proposal.status,"confirmed");
 assert.equal(searches,0);
 assert.equal((await notice({action:"apply",proposalId,code:summary.code})).status,403);
 assert.equal((await notice({action:"apply",proposalId,code:"wrong",confirmed:true})).status,409);
 const submit={action:"apply",proposalId,code:summary.code,confirmed:true};
 const applied=await notice(submit);assert.equal(applied.status,200,await applied.clone().text());
 assert.equal((await applied.json()).proposal.status,"cancelled");
 assert.equal(searches,1);
 assert.equal((await notice(submit)).status,409);
 assert.equal(searches,1);
 const saved=await readFile(ledger,"utf8");
 assert.doesNotMatch(saved,/venue@example\.invalid|fairslot-demo-dinner|BEGIN:VCALENDAR|SUMMARY:/);
});
test("rejects older, ambiguous, recurring and mismatched cancellation notices",async t=>{
 const {confirmed,notice,get,cmd}=await sandbox(t,new GooglePlacesSearch("mock",()=>{assert.fail("Unexpected search");}));
 const proposalId=await confirmed(),[invitation,cancellation]=files;
 const invalidInvite=invitation.replace("DTSTART:20270114","DTSTART:20270115");
 assert.equal((await notice({action:"link",proposalId,notice:invalidInvite})).status,409);
 assert.equal((await notice({action:"link",proposalId,notice:invitation})).status,200);
 const check=(noticeFile)=>notice({action:"preview",proposalId,notice:noticeFile});
 assert.equal((await check(invitation)).status,400);
 assert.equal((await check(cancellation.replace("SEQUENCE:3","SEQUENCE:2"))).status,409);
 assert.equal((await check(cancellation.replace("venue@example.invalid","someone@example.invalid"))).status,409);
 assert.equal((await check(cancellation.replace("DTSTART:20270114","DTSTART:20270115"))).status,409);
 assert.equal((await check(cancellation.replace("END:VEVENT","RRULE:FREQ=WEEKLY\nEND:VEVENT"))).status,400);
 assert.equal((await check(cancellation.replace("END:VEVENT","END:VEVENT\nBEGIN:VEVENT\nEND:VEVENT"))).status,400);
 assert.equal((await check(cancellation.replace("SEQUENCE:3","SEQUENCE:3\nSEQUENCE:4"))).status,400);
 const one=await check(cancellation.replace("DTSTART:20270114T190000Z\n",""));
 assert.equal(one.status,200);
 const {code}=await one.json();
 await cmd("preference",{memberId:"m01",enabled:false});
 assert.equal((await notice({action:"apply",proposalId,code,confirmed:true})).status,409);
 assert.equal((await get()).proposal.status,"confirmed");
});
