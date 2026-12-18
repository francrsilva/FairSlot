import assert from "node:assert/strict";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
process.env.FAIRSLOT_TEST="1";
const {createApp,GooglePlacesSearch}=await import("../dist/server.mjs");
const files=await Promise.all(["demo-invitation.ics","demo-cancel.ics"].map(f=>readFile(new URL("../examples/calendar-notices/"+f,import.meta.url),"utf8")));

async function rehearse(count){
 let lookups=0;
 const plainNotice=count===25,service=plainNotice?"workshop venue":"restaurant";
 const provider=new GooglePlacesSearch("synthetic-key",async(_,request)=>{
  assert.deepEqual(JSON.parse(request.body),{textQuery:service+" near Lisbon",pageSize:5});
  lookups++;return Response.json({places:[{id:"syntheticAlternative"}]});
 });
 const app=createApp(undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,provider);
 app.listen(0,"127.0.0.1");await once(app,"listening");
 const root="http://127.0.0.1:"+app.address().port,base="/api/v1/group";
 async function call(path="",body,expected=200){
  const r=await fetch(root+base+path,{signal:AbortSignal.timeout(6000),
   ...(body?{method:"POST",headers:{Origin:root,"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  assert.equal(r.status,expected,body?.type??body?.action??path);
  return r.json();
 }
 async function cmd(type,fields={},expected=200){
  return call("",{type,revision:(await call()).revision,...fields},expected);
 }
 try{
  const min=count===30?18:12,required=["m01","m02"],optedOut="m"+count;
  await cmd("configure",{config:{count,minimum:min,required,hours:48}});
  const init=await call();
  const details={...init.event,title:plainNotice?"Dummy workshop":"Dummy dinner",replacementSearch:{service,area:"Lisbon"}};
  await cmd("details",{details});
  const opened=await cmd("propose",{slotId:"thu"}),proposalId=opened.proposal.id;
  assert.equal(opened.pending??opened.proposal.pending,count);
  assert.equal((await cmd("reminders",{proposalId})).outbox.length,0);
  await cmd("preference",{enabled:false,memberId:optedOut});
  await cmd("vote",{proposalId,memberId:"m10",vote:"no"});
  await cmd("simulate");
  if(count===30)await cmd("simulate");
  else await cmd("vote",{proposalId,memberId:"m14",vote:"yes"});
  const voted=await cmd("vote",{proposalId,memberId:"m01",vote:"yes"});
  assert(voted.proposal.yes>=min,"Fixture must meet minimum before required attendee responds");
  assert.equal(voted.proposal.ready,false);
  await cmd("confirm",{proposalId},409);
  await cmd("advance");
  const due=await cmd("reminders",{proposalId});
  assert.equal(due.outbox.length,count-due.proposal.yes-due.proposal.no-1);
  assert(due.outbox.some(x=>x.to==="m02@example.invalid"));
  assert(!due.outbox.some(x=>x.to===optedOut+"@example.invalid"||x.to==="m10@example.invalid"));
  assert(due.outbox.every(x=>/^m\d\d@example\.invalid$/.test(x.to)));
  const repeated=await cmd("reminders",{proposalId});
  assert.equal(repeated.revision,due.revision);
  assert.equal(new Set(repeated.outbox.map(x=>x.id)).size,due.outbox.length);
  assert.equal((await cmd("vote",{proposalId,memberId:"m02",vote:"yes"})).proposal.ready,true);
  const confirmed=await cmd("confirm",{proposalId});
  assert.equal(confirmed.proposal.status,"confirmed");

  if(plainNotice){
   assert.equal(confirmed.noticeLinked,false);
   assert.equal((await cmd("cancel",{proposalId})).proposal.status,"cancelled");
  }else{
   const notice=(fields,expected)=>call("/calendar-notice",{proposalId,...fields},expected);
   assert.equal((await notice({action:"link",notice:files[0]})).noticeLinked,true);
   const {code}=await notice({action:"preview",notice:files[1]});
   assert.equal(lookups,0);
   assert.equal((await call()).proposal.status,"confirmed");
   assert.equal((await notice({action:"apply",code,confirmed:true})).proposal.status,"cancelled");
   await notice({action:"apply",code,confirmed:true},409);
  }
  await cmd("reminders",{proposalId},409);
  const completed=await call("/cancellation-search?proposal="+proposalId);
  assert.equal(completed.state,"review");
  assert.equal(lookups,1);

  let next;
  if(plainNotice){
   const details={...confirmed.event,location:"Demo workshop alternative",priceCents:600};
   const check={available:true,capacity:25,budgetCents:600};
   const small=await cmd("replacement-propose",{proposalId,details,check:{...check,capacity:18}},409);
   assert.match(small.error,/all 25/);
   const noQuote=await cmd("replacement-propose",{proposalId,details:{...details,priceCents:null},check},409);
   assert.match(noQuote.error,/verify the price/i);
   assert.equal((await call()).proposal.status,"cancelled");
   assert.equal((await call()).event.location,confirmed.event.location);
   next=await cmd("replacement-propose",{proposalId,details,check});
   assert.equal(next.proposal.replaces,proposalId);
   assert.equal(next.proposal.start,confirmed.proposal.start);
  }else{
   const draft=await cmd("replacement-details",{proposalId,details:{title:"Verified dummy replacement",location:"Demo venue",city:"Lisbon",description:"Organizer-reviewed mock replacement",priceCents:1400}});
   assert.equal(draft.proposal,null);
   assert.equal(draft.noticeLinked,false);
   assert.equal(draft.event.priceCents,1400);
   next=await cmd("propose",{slotId:"fri"});
  }
  assert.notEqual(next.proposal.id,proposalId);
  assert.equal(next.proposal.yes,0);
  assert.equal(next.proposal.pending,count);
  assert.equal(next.proposal.reminderCount,0);
  return {members:count,originalApprovals:confirmed.proposal.yes,dummyReminders:due.outbox.length,
   mockSearches:lookups,replacementApprovals:next.proposal.yes};
 }finally{await new Promise(r=>{app.close(r);app.closeAllConnections();});}
}
const results=[];
for(const count of [20,25,30])results.push(await rehearse(count));
console.log(JSON.stringify({scenarios:results,realEmailSent:false,liveSearches:0},null,2));
