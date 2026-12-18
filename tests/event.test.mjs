import test from "node:test";
import assert from "node:assert/strict";
import {rankAlternatives,fixtureAlternatives,initialDetails,eventDetails} from "../dist/alternatives.mjs";
import {GroupStore,decodeGroup} from "../dist/group.mjs";

const run=(g,type,body={})=>g.dispatch(decodeGroup({type,revision:g.snapshot().revision,...body}));
const checkedDetails={...initialDetails(),location:"Demo Replacement Studio",priceCents:600};
const checkedVenue={available:true,capacity:25,budgetCents:600};
function cancelledRound(g){
 run(g,"configure",{config:{count:25,minimum:12,required:["m01","m02"],hours:48}});
 const p=run(g,"propose",{slotId:"thu"}).proposal;
 run(g,"simulate");
 for(const memberId of ["m01","m02"])run(g,"vote",{proposalId:p.id,memberId,vote:"yes"});
 assert.equal(run(g,"confirm",{proposalId:p.id}).proposal.status,"confirmed");
 return run(g,"cancel",{proposalId:p.id});
}
test("checked recovery blocks unverified or insufficient offers without changing the cancelled event",()=>{
 const g=new GroupStore(), before=cancelledRound(g), proposalId=before.proposal.id;
 for(const [details,check,reason] of [
  [checkedDetails,{...checkedVenue,capacity:18},/all 25/],
  [{...checkedDetails,priceCents:null},checkedVenue,/verify the price/i],
  [checkedDetails,{...checkedVenue,available:false},/original time/],
  [checkedDetails,{...checkedVenue,budgetCents:null},/set a maximum/i],
  [{...checkedDetails,priceCents:601},checkedVenue,/above the stated budget/],
  [before.event,checkedVenue,/different venue/],
 ]){
  assert.throws(()=>run(g,"replacement-propose",{proposalId,details,check}),reason);
  assert.deepEqual(g.snapshot(),before);
 }
 const next=run(g,"replacement-propose",{proposalId,details:checkedDetails,check:checkedVenue});
 assert.notEqual(next.proposal.id,proposalId);
 assert.equal(next.proposal.replaces,proposalId);
 assert.equal(next.proposal.start,before.proposal.start);
 assert.equal(next.proposal.yes,0);
 assert.equal(next.proposal.no,0);
 assert.equal(next.proposal.pending,25);
 assert.equal(next.proposal.reminderCount,0);
 assert.equal(next.noticeLinked,false);
 assert.equal(next.event.location,checkedDetails.location);
 assert.throws(()=>run(g,"replacement-propose",{proposalId,details:checkedDetails,check:checkedVenue}),/cancelled proposal changed/);
});
test("checked recovery refuses an expired voting window, a new conflict, and stale review",()=>{
 for(const mode of ["late","conflict"]){
  const g=new GroupStore(), canceled=cancelledRound(g);
  const payload={proposalId:canceled.proposal.id,details:checkedDetails,check:checkedVenue};
  if(mode==="late")for(let i=0;i<4;i++)run(g,"advance");
  else run(g,"availability",{memberId:"m01",slotId:"thu",available:false});
  assert.throws(()=>g.dispatch(decodeGroup({type:"replacement-propose",revision:canceled.revision,...payload})),/Refresh/);
  assert.throws(()=>run(g,"replacement-propose",payload),mode==="late"?/not enough time/:/no longer meets/);
  assert.equal(g.snapshot().proposal.status,"cancelled");
 }
});
test("replacement ranking excludes small, other-city and unrelated listings; shows price difference",()=>{
 const a=fixtureAlternatives(initialDetails(),30);
 assert(a[0].sharedTerms.includes("coffee"));
 assert.equal(a[0].id,"paper-room");
 assert.equal(a[0].priceDeltaCents,50);
 assert(a.every(x=>x.city==="Lisbon"&&x.capacity>=30&&x.source==="fictional-demo"));
 assert.equal(fixtureAlternatives({...initialDetails(),city:"London"},30).length,0);
 assert.equal(rankAlternatives({...initialDetails(),title:"Astronomy",description:"Telescope"},a,30).length,0);
});
test("free and unknown prices are distinct, invalid cents and empty metadata are rejected",()=>{
 assert.equal(eventDetails({...initialDetails(),priceCents:0}).priceCents,0);
 assert.equal(eventDetails({...initialDetails(),priceCents:null}).priceCents,null);
 assert.throws(()=>eventDetails({...initialDetails(),priceCents:1.5}),/euro cents/);
 assert.throws(()=>eventDetails({...initialDetails(),location:" "}),/Location/);
});
test("an organizer can cancel a confirmed event; replacements never inherit approvals",()=>{
 const g=new GroupStore(),details={...initialDetails(),priceCents:550,description:"Quiet indoor coffee catch-up."};
 run(g,"details",{details});
 const original=run(g,"propose",{slotId:"thu"}).proposal;
 assert.throws(()=>run(g,"details",{details:{...details,location:"other"}}),/locked/);
 run(g,"simulate");run(g,"simulate");
 for(const memberId of ["m01","m02"])run(g,"vote",{proposalId:original.id,memberId,vote:"yes"});
 assert.equal(run(g,"confirm",{proposalId:original.id}).proposal.status,"confirmed");
 const canceled=run(g,"cancel",{proposalId:original.id});
 assert.equal(canceled.proposal.status,"cancelled");
 assert.equal(canceled.proposal.ready,false);
 assert.equal(canceled.slots.find(s=>s.id==="thu").added,1);
 assert.throws(()=>run(g,"reminders",{proposalId:original.id}),/closed/);
 assert.throws(()=>run(g,"vote",{proposalId:original.id,memberId:"m30",vote:"yes"}),/closed/);
 assert.throws(()=>run(g,"alternative",{candidateId:"small-cafe"}),/no longer/);
 const picked=canceled.alternatives[0];
 const draft=run(g,"alternative",{candidateId:picked.id});
 assert.equal(draft.event.location,picked.location);
 assert.equal(draft.proposal,null);
 const next=run(g,"propose",{slotId:"thu"}).proposal;
 assert.notEqual(next.id,original.id);
 assert.equal(next.yes,0);
});

