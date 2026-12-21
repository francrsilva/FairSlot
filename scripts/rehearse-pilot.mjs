import assert from "node:assert/strict";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
process.env.FAIRSLOT_TEST="1";
// Do not load providers from the caller's shell even if it is configured.
for(const key of ["FAIRSLOT_GOOGLE_CLIENT_ID","FAIRSLOT_GOOGLE_CLIENT_SECRET","FAIRSLOT_MODEL_OPENAI_KEY","FAIRSLOT_MODEL_NAME"])
 delete process.env[key];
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
  const slate=await call();
  const earliest=slate.slots.find(s=>s.id===slate.first);
  const fair=slate.slots.find(s=>s.id===slate.recommendation);
  assert(earliest && fair,"The fixture must offer a fair and an earliest choice");
  assert.equal(earliest.id,"tue");
  assert.equal(fair.id,"thu");
  assert.equal(earliest.peak-fair.peak,1,"Fair choice should lower projected peak in this fixture");
  const opened=await cmd("propose",{slotId:fair.id}),proposalId=opened.proposal.id;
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
  // A conflict must defeat a replacement that already has enough votes.
  const replacementId=next.proposal.id;
  await cmd("simulate");
  if(count===30)await cmd("simulate");
  await cmd("vote",{proposalId:replacementId,memberId:"m01",vote:"yes"});
  const replacementReady=await cmd("vote",{proposalId:replacementId,memberId:"m02",vote:"yes"});
  assert.equal(replacementReady.proposal.ready,true);
  const changed=await cmd("availability",{memberId:"m02",slotId:next.proposal.slotId,available:false});
  assert.equal(changed.proposal.status,"stale");
  assert.equal(changed.proposal.ready,false);
  await cmd("confirm",{proposalId:replacementId},409);
  assert.equal((await call()).proposal.status,"stale");
  const hoursToConfirm=(Date.parse(confirmed.now)-Date.parse(opened.now))/3600000;
  assert.equal(hoursToConfirm,24,"This is fixed by the synthetic clock, not a latency measurement");
  return {members:count,
   comparison:{earliest:{slotId:earliest.id,projectedPeak:earliest.peak},
    fair:{slotId:fair.id,projectedPeak:fair.peak},
    laterByHours:(Date.parse(fair.start)-Date.parse(earliest.start))/3600000},
   original:{minimum:min,approvals:confirmed.proposal.yes,declines:confirmed.proposal.no,
    pending:confirmed.proposal.pending,simulatedHoursToConfirm:hoursToConfirm},
   delivery:{dummyReminders:due.outbox.length,duplicateReminders:repeated.outbox.length-due.outbox.length},
   recovery:{mockSearches:lookups,keptOriginalTime:next.proposal.start===confirmed.proposal.start,
    inheritedVotes:next.proposal.yes+next.proposal.no,lateConflictBlocked:true}};
 }finally{await new Promise(r=>{app.close(r);app.closeAllConnections();});}
}
const args=process.argv.slice(2);
if(args.length>1||(args.length===1&&args[0]!=="--markdown"))
 throw new Error("Usage: node scripts/rehearse-pilot.mjs [--markdown]");
const scenarios=[];
for(const count of [20,25,30])scenarios.push(await rehearse(count));
const report={schemaVersion:1,mode:"synthetic",scenarios,realEmailSent:false,liveSearches:0};
if(!args.length)console.log(JSON.stringify(report,null,2));
else {
 console.log("# FairSlot synthetic pilot evidence\n");
 console.log("| Group | Approved / minimum | Dummy reminder previews | Earliest → fair projected peak | Fair slot delay | Same-time replacement | Inherited votes | Late conflict blocked |");
 console.log("| ---: | ---: | ---: | ---: | ---: | :---: | ---: | :---: |");
 for(const s of scenarios)console.log("| "+[s.members,s.original.approvals+" / "+s.original.minimum,s.delivery.dummyReminders,
  s.comparison.earliest.projectedPeak+" → "+s.comparison.fair.projectedPeak,s.comparison.laterByHours+" h",
  s.recovery.keptOriginalTime?"Yes":"No",s.recovery.inheritedVotes,s.recovery.lateConflictBlocked?"Yes":"No"].join(" | ")+" |");
 console.log("\nProjected peak is the highest accumulated inconvenience score at proposal time. The three groups share the same ranking fixture. The 24-hour time to confirmation is scripted, not measured. No real email, calendar connection, or live search was used.");
}
