import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {GroupStore,decodeGroup,restoreGroup} from "../dist/group.mjs";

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
test("personal vote receipt follows proposal identity and never appears in anonymous views",()=>{
 const g=new GroupStore(),p=make(g);
 assert.equal(g.snapshot("m01").myVote,null);
 vote(g,p,"m03","no");vote(g,p,"m01","yes");
 assert.deepEqual(g.snapshot("m03").myVote,{proposalId:p,choice:"no"});
 assert.deepEqual(g.snapshot("m01").myVote,{proposalId:p,choice:"yes"});
 assert.equal(g.snapshot("m02").myVote,null);
 assert.equal(g.snapshot().myVote,undefined);
 run(g,"conflict",{slotId:"thu"});
 assert.equal(g.snapshot("m01").proposal.status,"stale");
 assert.equal(g.snapshot("m01").myVote.proposalId,p);
 const fresh=make(g,"fri");
 assert.notEqual(fresh,p);
 assert.equal(g.snapshot("m03").myVote,null);
 vote(g,fresh,"m01","no");
 assert.equal(g.snapshot("m01").proposal.status,"declined");
 assert.deepEqual(g.snapshot("m01").myVote,{proposalId:fresh,choice:"no"});
});
test("aggregate round summary uses the replay clock and never includes individual details",()=>{
 const g=new GroupStore();
 assert.equal(g.snapshot().roundSummary,null);
 const p=make(g);
 run(g,"simulate");run(g,"simulate");vote(g,p,"m01");vote(g,p,"m02");
 assert.equal(g.snapshot().roundSummary.simulatedMinutesToConfirmation,null);
 run(g,"advance");run(g,"reminders",{proposalId:p});
 const confirmed=run(g,"confirm",{proposalId:p});
 assert.deepEqual(confirmed.roundSummary,{
  schemaVersion:1,clock:"simulated",status:"confirmed",participants:30,
  responses:{yes:22,no:0,pending:8},minimumYes:18,requiredApprovalsMissing:0,
  dummyRemindersPrepared:8,replacementAtOriginalTime:false,simulatedMinutesToConfirmation:1440
 });
 run(g,"advance");
 const cancelled=run(g,"cancel",{proposalId:p});
 assert.equal(cancelled.roundSummary.simulatedMinutesToConfirmation,1440);
 assert.equal(cancelled.roundSummary.status,"cancelled");
 assert.equal(run(g,"reset").roundSummary,null);
});
test("owner slate rejects DST transitions and uses Lisbon time for valid candidates",()=>{
 const g=new GroupStore();
 run(g,"create-event",{ownerId:"m02",details:g.snapshot().event});
 const good=["2027-07-08T19:00","2027-01-19T20:30"];
 for(const invalid of ["2027-03-28T01:30","2027-10-31T01:30"]){
   assert.throws(()=>run(g,"candidate-times",{starts:[good[0],invalid]}),/skipped or repeated/);
 }
 assert.throws(()=>run(g,"candidate-times",{starts:[good[0],good[0]]}),/distinct/);
 assert.throws(()=>run(g,"candidate-times",{starts:[good[0],"2027-02-30T12:00"]}),/valid calendar date/);
 assert.throws(()=>run(g,"candidate-times",{starts:[good[0],"2027-01-10T12:00"]}),/full voting window/);
 const saved=run(g,"candidate-times",{starts:good});
 assert.deepEqual(saved.candidateTimes,[...good].sort());
 assert.deepEqual(saved.slots.map(s=>s.start),["2027-01-19T20:30:00.000Z","2027-07-08T18:00:00.000Z"]);
 const first=saved.slots[0].id;
 run(g,"availability",{memberId:"m03",slotId:first,available:false});
 const revision=g.snapshot().revision;
 assert.equal(run(g,"candidate-times",{starts:good}).revision,revision);
 const next=run(g,"candidate-times",{starts:[good[0],"2027-01-20T19:00"]});
 assert(next.slots.every(s=>s.id!==first&&s.available===30));
 make(g,next.slots[0].id);
 assert.throws(()=>run(g,"candidate-times",{starts:good}),/before voting/);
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


test("custom candidate preferences change projected fairness, stay private and only charge approving members",()=>{
 const g=new GroupStore(),commands=[];
 const step=(type,body={})=>{
   const revision=g.snapshot().revision,command=decodeGroup({type,revision,...body});
   const result=g.dispatch(command);
   if(result.revision>revision)commands.push(command);
   return result;
 };
 const own=(member,slotId)=>g.snapshot(member).myAvailability.find(s=>s.slotId===slotId);
 assert.throws(()=>step("inconvenience",{memberId:"m01",slotId:"tue",inconvenient:true}),/member-created/);
 step("create-event",{ownerId:"m02",details:g.snapshot().event});
 const starts=["2027-01-19T19:00","2027-01-21T19:00"];
 const slate=step("candidate-times",{starts});
 let [early,late]=slate.slots.map(s=>s.id);
 assert.equal(slate.recommendation,early);
 const firstMark={memberId:"m01",slotId:early,inconvenient:true};
 const marked=step("inconvenience",firstMark);
 assert.equal(marked.first,early);assert.equal(marked.recommendation,late);
 assert.deepEqual(marked.slots.find(s=>s.id===early),{id:early,start:"2027-01-19T19:00:00.000Z",available:30,peak:4,added:1});
 assert.equal(own("m01",early).inconvenient,true);
 assert.equal(own("m02",early).inconvenient,false);
 assert.equal(g.snapshot().myAvailability,undefined);
 assert.equal(step("inconvenience",firstMark).revision,marked.revision);
 step("availability",{memberId:"m01",slotId:early,available:false});
 assert.equal(own("m01",early).inconvenient,false);
 assert.throws(()=>step("inconvenience",firstMark),/Mark the time available/);
 step("availability",{memberId:"m01",slotId:early,available:true});
 assert.equal(g.snapshot().recommendation,early);
 step("inconvenience",firstMark);
 step("calendar-sync",{memberId:"m01",busySlots:[early]});
 assert.equal(own("m01",early).inconvenient,false);
 step("calendar-sync",{memberId:"m01",busySlots:null});
 step("inconvenience",firstMark);
 const newSlate=step("candidate-times",{starts:[starts[0],"2027-01-22T19:00"]});
 [early,late]=newSlate.slots.map(s=>s.id);
 assert.equal(own("m01",early).inconvenient,false);
 assert.equal(newSlate.recommendation,early);
 step("inconvenience",{memberId:"m01",slotId:early,inconvenient:true});
 step("inconvenience",{memberId:"m03",slotId:early,inconvenient:true});
 assert.equal(g.snapshot().recommendation,late);
 const opened=step("propose",{slotId:early}).proposal;
 assert.throws(()=>step("inconvenience",{memberId:"m01",slotId:early,inconvenient:false}),/locked/);
 for(const memberId of ["m01","m02",...Array.from({length:16},(_,i)=>"m"+String(i+4).padStart(2,"0"))])
   step("vote",{proposalId:opened.id,memberId,vote:"yes"});
 step("confirm",{proposalId:opened.id});
 assert.equal(g.state.members.find(m=>m.id==="m01").burden,4);
 assert.equal(g.state.members.find(m=>m.id==="m03").burden,0,"The nonvoter is not charged");
 assert.throws(()=>step("inconvenience",{memberId:"m03",slotId:early,inconvenient:false}),/locked/);
 step("cancel",{proposalId:opened.id});
 assert.equal(g.state.members.find(m=>m.id==="m01").burden,3);
 assert.equal(g.state.members.find(m=>m.id==="m03").burden,0);
 const replay=restoreGroup(commands);
 assert.deepEqual(replay.snapshot("m01"),g.snapshot("m01"));
 assert.deepEqual(replay.snapshot("m02"),g.snapshot("m02"));
 assert.throws(()=>decodeGroup({type:"inconvenience",revision:0,memberId:"m01",slotId:early,inconvenient:"yes"}),/Invalid inconvenience/);
});

test("availability reviews track explicit responses, support concurrent independent members and invalidate changed inputs",()=>{
 const g=new GroupStore();
 assert.equal(g.snapshot("m01").myAvailabilityReview,null);
 run(g,"create-event",{ownerId:"m02",details:{...g.snapshot().event,title:"Review rehearsal"}});
 const dates=["2027-01-19T19:00","2027-01-21T19:00"];
 const draft=run(g,"candidate-times",{starts:dates});
 assert.deepEqual(draft.availabilityReview,{reviewed:0,pending:30,total:30});
 const ids=Array.from({length:30},(_,i)=>"m"+String(i+1).padStart(2,"0"));
 const requests=ids.map(memberId=>({type:"availability-review",revision:draft.revision,memberId,reviewKey:g.snapshot(memberId).myAvailabilityReview.key}));
 const before=g.snapshot().slots;
 requests.forEach(c=>g.dispatch(decodeGroup(c)));
 const reviewed=g.snapshot();
 assert.deepEqual(reviewed.availabilityReview,{reviewed:30,pending:0,total:30});
 assert.equal(reviewed.proposal,null);
 assert.deepEqual(reviewed.slots,before,"Reviews must not change ranking or availability");
 assert.equal(reviewed.myAvailabilityReview,undefined);
 assert(g.snapshot("m01").myAvailabilityReview.reviewed);
 assert.equal(g.dispatch(decodeGroup(requests[0])).revision,reviewed.revision);
 run(g,"availability",{memberId:"m01",slotId:draft.slots[0].id,available:false});
 assert.equal(g.snapshot().availabilityReview.reviewed,29);
 assert(!g.snapshot("m01").myAvailabilityReview.reviewed);
 assert(g.snapshot("m02").myAvailabilityReview.reviewed);
 assert.throws(()=>g.dispatch(decodeGroup(requests[0])),/changed/);
 run(g,"availability-review",{memberId:"m01",reviewKey:g.snapshot("m01").myAvailabilityReview.key});
 assert.equal(g.snapshot().availabilityReview.reviewed,30);
 run(g,"inconvenience",{memberId:"m02",slotId:draft.slots[1].id,inconvenient:true});
 assert.equal(g.snapshot().availabilityReview.reviewed,29);
 run(g,"calendar-sync",{memberId:"m03",busySlots:[draft.slots[1].id]});
 assert.equal(g.snapshot().availabilityReview.reviewed,28);
 run(g,"details",{details:{...g.snapshot().event,location:"Changed rehearsal venue"}});
 assert.equal(g.snapshot().availabilityReview.reviewed,0);
 assert.throws(()=>g.dispatch(decodeGroup(requests[2])),/changed/);
 const key=g.snapshot("m01").myAvailabilityReview.key;
 run(g,"candidate-times",{starts:[dates[0],"2027-01-22T19:00"]});
 assert.notEqual(g.snapshot("m01").myAvailabilityReview.key,key);
 assert.throws(()=>run(g,"availability-review",{memberId:"m01",reviewKey:key}),/changed/);
 const p=make(g,g.snapshot().recommendation);
 assert.equal(g.snapshot().proposal.yes,0,"Availability review is never a vote");
 assert.throws(()=>run(g,"availability-review",{memberId:"m01",reviewKey:g.snapshot("m01").myAvailabilityReview.key}),/before voting/);
 run(g,"cancel",{proposalId:p});
 run(g,"close-event");
 assert.equal(g.snapshot().availabilityReview,null);
 assert.equal(g.snapshot("m01").myAvailabilityReview,null);
});
test("event history replays closed events and replaced cancellations without sharing private choices",()=>{
 const g=new GroupStore(),events=[];
 const doIt=(type,body={})=>{
   const cmd=decodeGroup({type,revision:g.snapshot().revision,...body});
   const before=g.snapshot().revision,r=g.dispatch(cmd);
   if(r.revision>before)events.push(cmd);
   return r;
 };
 const details={title:"Group workshop",location:"Original hall",city:"Lisbon",description:"Shared description",priceCents:600,replacementSearch:{service:"Workshop",area:"Lisbon"}};
 // Sample appointments are not persisted into member history.
 let p=doIt("propose",{slotId:"thu"}).proposal.id;
 doIt("cancel",{proposalId:p});doIt("close-event");
 assert.equal(g.snapshot("m01").historyCount,0);
 doIt("create-event",{ownerId:"m02",details});
 const saved=doIt("candidate-times",{starts:["2027-01-19T19:00","2027-01-21T19:00"]});
 doIt("inconvenience",{slotId:saved.slots[0].id,memberId:"m03",inconvenient:true});
 p=doIt("propose",{slotId:saved.slots[0].id}).proposal.id;
 assert.throws(()=>doIt("close-event"),/Cancel the open/);
 doIt("vote",{proposalId:p,memberId:"m03",vote:"no"});
 doIt("cancel",{proposalId:p});
 const replacement=doIt("replacement-propose",{proposalId:p,details:{...details,location:"Replacement hall",priceCents:500},check:{available:true,capacity:30,budgetCents:600}});
 const beforeClose=g.snapshot("m01");
 assert.equal(beforeClose.historyCount,1);
 assert.equal(beforeClose.history[0].reason,"replacement");
 assert.equal(beforeClose.history[0].status,"cancelled");
 assert.equal(beforeClose.history[0].details.location,"Original hall");
 assert.equal(beforeClose.history[0].details.replacementSearch,undefined);
 assert.deepEqual(beforeClose.history[0].votes,{yes:0,no:1,pending:29,minimum:18});
 assert.equal(replacement.proposal.yes,0);
 p=replacement.proposal.id;
 doIt("simulate");doIt("simulate");doIt("vote",{proposalId:p,memberId:"m01",vote:"yes"});doIt("vote",{proposalId:p,memberId:"m02",vote:"yes"});
 doIt("confirm",{proposalId:p});
 const closeRevision=g.snapshot().revision;
 doIt("close-event");
 const archived=g.snapshot("m01");
 assert.equal(archived.historyCount,2);
 assert.equal(archived.history[0].status,"confirmed");
 assert.equal(archived.history[0].reason,"closed");
 assert.equal(archived.history[0].ownerId,"m02");
 assert.equal(archived.history[0].details.location,"Replacement hall");
 assert.equal(archived.history[0].start,"2027-01-19T19:00:00.000Z");
 assert.equal(archived.history[0].clock,"simulated");
 assert.equal(archived.history[0].votes.yes,22);
 assert.equal(archived.proposal,null);
 assert.equal(archived.eventOwnerId,null);
 assert.equal(g.snapshot().history,undefined,"Planner/sandbox anonymous snapshots contain no event history");
 assert.deepEqual(g.snapshot("m02").history,archived.history);
 assert.throws(()=>g.dispatch(decodeGroup({type:"close-event",revision:closeRevision})),/changed/);
 assert.equal(g.snapshot("m01").historyCount,2);
 doIt("create-event",{ownerId:"m01",details:{...details,title:"Next event"}});
 assert.equal(g.snapshot("m01").historyCount,2);
 assert.deepEqual(restoreGroup(events).snapshot("m01").history,archived.history);
 archived.history[0].details.title="tampered";
 assert.equal(g.snapshot("m01").history[0].details.title,"Group workshop");
 const fields=Object.keys(g.snapshot("m01").history[0]).sort();
 assert.deepEqual(fields,["archivedAt","clock","details","durationMinutes","eventId","id","ownerId","proposalId","reason","start","status","votes"]);
});

test("event archive response is bounded, counts all records, and practice reset clears only practice state",()=>{
 const g=new GroupStore();
 for(let i=1;i<=53;i++){
  run(g,"create-event",{ownerId:"m02",details:{...g.snapshot().event,title:"Draft "+i}});
  run(g,"close-event");
 }
 const view=g.snapshot("m02");
 assert.equal(view.historyCount,53);
 assert.equal(view.history.length,50);
 assert.equal(view.history[0].details.title,"Draft 53");
 assert.equal(view.history.at(-1).details.title,"Draft 4");
 assert.equal(view.history[0].status,"draft");
 assert.equal(view.history[0].start,null);
 assert.equal(view.history[0].votes,null);
 run(g,"reset");
 assert.equal(g.snapshot("m02").historyCount,0);
});
test("event ID and owner duration survive legacy replay, stale votes and archive",()=>{
 const g=new GroupStore(),commands=[];
 const step=(type,body={})=>{
  const c=decodeGroup({type,revision:g.snapshot().revision,...body}),before=g.snapshot().revision;
  const r=g.dispatch(c);if(r.revision>before)commands.push(c);return r;
 };
 const created=step("create-event",{ownerId:"m02",details:g.snapshot().event});
 assert.equal(created.eventId,"event-1");assert.equal(created.durationMinutes,45);
 assert.equal(restoreGroup(commands).snapshot().eventId,"event-1");
 const draft=step("candidate-times",{eventId:created.eventId,starts:["2027-01-19T19:00","2027-01-21T19:00"]});
 const key=g.snapshot("m01").myAvailabilityReview.key;
 step("availability-review",{eventId:created.eventId,memberId:"m01",reviewKey:key});
 step("calendar-sync",{memberId:"m01",busySlots:[]});
 assert.throws(()=>step("event-duration",{eventId:created.eventId,durationMinutes:90}),/Disconnect imported/);
 step("calendar-sync",{memberId:"m01",busySlots:null});
 const opened=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 step("vote",{eventId:created.eventId,proposalId:opened.id,memberId:"m01",vote:"yes"});
 assert.throws(()=>step("event-duration",{eventId:"event-999",durationMinutes:90}),/event changed/);
 assert.throws(()=>step("event-duration",{eventId:created.eventId,durationMinutes:14}),/duration/);
 const revised=step("event-duration",{eventId:created.eventId,durationMinutes:90});
 assert.equal(revised.proposal.status,"stale");assert.equal(revised.proposal.durationMinutes,45);assert.equal(revised.durationMinutes,90);assert.equal(revised.eventId,created.eventId);
 assert.equal(g.snapshot("m01").myAvailabilityReview.reviewed,false);
 assert.throws(()=>step("confirm",{eventId:created.eventId,proposalId:opened.id}),/closed/);
 const fresh=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 assert.notEqual(fresh.id,opened.id);assert.equal(fresh.yes,0);
 step("simulate");step("simulate");step("vote",{proposalId:fresh.id,memberId:"m01",vote:"yes"});step("vote",{proposalId:fresh.id,memberId:"m02",vote:"yes"});
 step("confirm",{proposalId:fresh.id});
 assert.throws(()=>step("event-duration",{eventId:created.eventId,durationMinutes:60}),/resolved/);
 step("close-event",{eventId:created.eventId});
 const archived=g.snapshot("m01").history[0];
 assert.equal(archived.eventId,created.eventId);assert.equal(archived.durationMinutes,90);
 const next=step("create-event",{ownerId:"m01",details:g.snapshot().event,durationMinutes:120});
 assert.notEqual(next.eventId,created.eventId);assert.equal(next.durationMinutes,120);
 assert.throws(()=>step("event-duration",{eventId:created.eventId,durationMinutes:60}),/event changed/);
 assert.deepEqual(restoreGroup(commands).snapshot("m01"),g.snapshot("m01"));
});

test("event attendance rules are optional and independent while legacy defaults replay unchanged",()=>{
 const g=new GroupStore(),events=[];
 const step=(type,body={})=>{
  const cmd=decodeGroup({type,revision:g.snapshot().revision,...body}),before=g.snapshot().revision;
  const r=g.dispatch(cmd);if(r.revision>before)events.push(cmd);return r;
 };
 const created=step("create-event",{ownerId:"m02",details:g.snapshot().event,rules:{minimum:null,required:[]}});
 assert.deepEqual(created.eventRules,{minimum:null,required:[]});assert.equal(created.config.minimum,0);
 const draft=step("candidate-times",{eventId:created.eventId,starts:["2027-01-19T19:00","2027-01-21T19:00"]});
 let p=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.minimum,0);assert.equal(p.requiredCount,0);assert.equal(p.ready,true);
 const changed=step("event-rules",{eventId:created.eventId,rules:{minimum:null,required:["m02","m03"]}});
 assert.equal(changed.proposal.status,"stale");assert.equal(changed.proposal.requiredCount,0);
 p=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.minimum,0);assert.equal(p.requiredCount,2);assert.equal(p.ready,false);
 step("vote",{eventId:created.eventId,proposalId:p.id,memberId:"m02",vote:"yes"});
 assert.throws(()=>step("confirm",{eventId:created.eventId,proposalId:p.id}),/required attendee/);
 step("vote",{eventId:created.eventId,proposalId:p.id,memberId:"m03",vote:"yes"});
 assert.equal(g.snapshot().proposal.ready,true);
 // Minimum and required attendees are independent. Changing either forces a new vote.
 step("event-rules",{eventId:created.eventId,rules:{minimum:3,required:[]}});
 p=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.minimum,3);assert.equal(p.requiredCount,0);assert.equal(p.yes,0);
 assert.throws(()=>step("confirm",{eventId:created.eventId,proposalId:p.id}),/minimum/);
 step("event-rules",{eventId:created.eventId,rules:{minimum:null,required:[]}});
 p=step("propose",{eventId:created.eventId,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.ready,true);assert.equal(p.yes,0);
 assert.equal(step("confirm",{eventId:created.eventId,proposalId:p.id}).proposal.status,"confirmed");
 assert.throws(()=>step("event-rules",{eventId:created.eventId,rules:{minimum:3,required:[]}}),/resolved/);
 step("close-event",{eventId:created.eventId});
 const legacy=step("create-event",{ownerId:"m01",details:g.snapshot().event});
 assert.equal(legacy.config.minimum,18);assert.deepEqual(legacy.eventRules,{minimum:18,required:["m01","m02"]});
 assert.deepEqual(restoreGroup(events).snapshot("m01"),g.snapshot("m01"));
});
test("group defaults allow no minimum independently of required participants",()=>{
 const g=new GroupStore();
 const view=run(g,"configure",{config:{count:20,minimum:0,required:["m01","m02"],hours:48}});
 assert.equal(view.config.minimum,0);
 assert.deepEqual(view.config.required,["m01","m02"]);
 assert(!view.slots.some(s=>s.id==="wed"));
 const p=make(g,"thu");assert.equal(g.snapshot().proposal.ready,false);
 vote(g,p,"m01");vote(g,p,"m02");
 assert.equal(g.snapshot().proposal.ready,true);
});

test("event participant list scopes fairness, reviews, voting, reminders and owner-reviewed suggestions",()=>{
 const g=new GroupStore(),events=[];
 const step=(type,body={})=>{
  const cmd=decodeGroup({type,revision:g.snapshot().revision,...body}),before=g.snapshot().revision;
  const r=g.dispatch(cmd);if(r.revision>before)events.push(cmd);return r;
 };
 const created=step("create-event",{ownerId:"m02",details:g.snapshot().event,rules:{minimum:null,required:[]}});
 const id=created.eventId,draft=step("candidate-times",{eventId:id,starts:["2027-01-19T19:00","2027-01-21T19:00"]});
 assert.throws(()=>step("event-participants",{eventId:id,memberIds:["m03"]}),/owner/);
 const restricted=step("event-participants",{eventId:id,memberIds:["m02","m03","m04"]});
 assert.equal(restricted.participantCount,3);assert.equal(restricted.config.count,30);
 assert.equal(restricted.slots[0].peak,0,"The high-burden excluded member must not affect ranking");
 assert.equal(restricted.availabilityReview.total,3);assert.equal(g.snapshot("m01").myParticipating,false);
 assert.deepEqual(g.snapshot("m01").myAvailability,[]);
 assert.throws(()=>step("availability",{eventId:id,memberId:"m01",slotId:draft.slots[0].id,available:false}),/not a participant/);
 assert.throws(()=>step("event-rules",{eventId:id,rules:{minimum:4,required:[]}}),/current event participants/);
 assert.throws(()=>step("event-rules",{eventId:id,rules:{minimum:null,required:["m01"]}}),/current event participants/);
 let p=step("propose",{eventId:id,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.pending,3);
 assert.throws(()=>step("vote",{eventId:id,proposalId:p.id,memberId:"m01",vote:"yes"}),/not a participant/);
 assert.throws(()=>step("participant-suggest",{eventId:id,memberId:"m01",suggestedMemberId:"m05"}),/not a participant/);
 step("vote",{eventId:id,proposalId:p.id,memberId:"m02",vote:"yes"});
 step("participant-suggest",{eventId:id,memberId:"m03",suggestedMemberId:"m05"});
 assert.equal(g.snapshot("m04").participantSuggestions.length,0);
 assert.equal(g.snapshot("m03").participantSuggestions.length,1);
 const pending=g.snapshot("m02").participantSuggestions[0];assert.equal(pending.status,"pending");
 assert.throws(()=>step("participant-suggest",{eventId:id,memberId:"m04",suggestedMemberId:"m05"}),/already suggested/);
 const expanded=step("participant-decision",{eventId:id,suggestionId:pending.id,approve:true});
 assert.equal(expanded.proposal.status,"stale");assert.equal(expanded.participantCount,4);
 assert.equal(expanded.proposal.pending,2,"Historical tally uses the frozen old participant list");
 assert.equal(g.snapshot("m03").participantSuggestions[0].status,"approved");
 assert.equal(g.snapshot("m05").myParticipating,true);assert.equal(expanded.slots[0].peak,1,"Newly added member's existing burden counts");
 step("participant-suggest",{eventId:id,memberId:"m04",suggestedMemberId:"m06"});
 const declined=g.snapshot("m02").participantSuggestions.find(s=>s.suggestedMemberId==="m06");
 step("participant-decision",{eventId:id,suggestionId:declined.id,approve:false});
 assert.equal(g.snapshot("m06").myParticipating,false);
 p=step("propose",{eventId:id,slotId:draft.slots[0].id}).proposal;
 assert.equal(p.yes,0);assert.equal(p.pending,4);
 step("vote",{eventId:id,proposalId:p.id,memberId:"m02",vote:"yes"});
 step("advance");step("reminders",{eventId:id,proposalId:p.id});
 assert.deepEqual(g.snapshot().outbox.map(x=>x.to).sort(),["m03@example.invalid","m04@example.invalid","m05@example.invalid"]);
 step("confirm",{eventId:id,proposalId:p.id});
 assert.throws(()=>step("event-participants",{eventId:id,memberIds:["m02"]}),/resolved/);
 assert.deepEqual(restoreGroup(events).snapshot("m02"),g.snapshot("m02"));
});

test("confirmed overlaps are permitted only after acknowledging current warning; archived commitments remain",()=>{
 const g=new GroupStore(),events=[];
 const step=(type,body={})=>{
  const cmd=decodeGroup({type,revision:g.snapshot().revision,...body}),before=g.snapshot().revision;
  const r=g.dispatch(cmd);if(r.revision>before)events.push(cmd);return r;
 };
 function open(title,starts,durationMinutes=45){
  const created=step("create-event",{ownerId:"m01",details:{...g.snapshot().event,title},durationMinutes,rules:{minimum:null,required:[]}});
  const slate=step("candidate-times",{eventId:created.eventId,starts});
  const p=step("propose",{eventId:created.eventId,slotId:slate.first}).proposal;
  return {eventId:created.eventId,proposalId:p.id};
 }
 const a=open("First appointment",["2027-01-19T19:00","2027-01-21T19:00"],90);
 step("vote",{...a,memberId:"m02",vote:"yes",warnOverlaps:true});
 step("vote",{...a,memberId:"m03",vote:"no",warnOverlaps:true});
 step("confirm",{...a,warnOverlaps:true});
 step("close-event",{eventId:a.eventId});
 const b=open("Second appointment",["2027-01-19T20:00","2027-01-21T20:00"]);
 const member=g.snapshot("m02"),other=g.snapshot("m03");
 assert.equal(member.myOverlap.events[0].title,"First appointment");assert.equal(member.myOverlap.events[0].end,"2027-01-19T20:30:00.000Z");
 assert.equal(other.myOverlap,null);assert.equal(g.snapshot().myOverlap,undefined);
 assert.equal(member.ownerOverlap,null);
 const vote={...b,memberId:"m02",vote:"yes",warnOverlaps:true};
 assert.throws(()=>step("vote",vote),/Review the warning/);
 assert.throws(()=>step("vote",{...vote,overlapAck:"0".repeat(64)}),/Review the warning/);
 assert.equal(step("vote",{...vote,overlapAck:member.myOverlap.key}).proposal.yes,1);
 const warning=g.snapshot("m01").ownerOverlap;
 assert.equal(warning.affectedCount,1);assert.deepEqual(Object.keys(warning).sort(),["affectedCount","key"]);
 assert.equal(g.snapshot("m03").ownerOverlap,null);
 assert.throws(()=>step("confirm",{...b,warnOverlaps:true}),/Review the warning/);
 assert.equal(step("confirm",{...b,warnOverlaps:true,overlapAck:warning.key}).proposal.status,"confirmed","Overlap is explicitly allowed, not rejected");
 step("cancel",b);step("close-event",{eventId:b.eventId});
 const c=open("Back-to-back appointment",["2027-01-19T20:30","2027-01-21T20:30"]);
 assert.equal(g.snapshot("m02").myOverlap,null,"Cancelled B no longer blocks; A's end equals C's start");
 step("vote",{...c,memberId:"m02",vote:"yes",warnOverlaps:true});
 step("confirm",{...c,warnOverlaps:true});
 assert.deepEqual(restoreGroup(events).snapshot("m02"),g.snapshot("m02"));
});

test("parallel boards are independently selectable; tentative overlaps and group-wide fairness survive replay",()=>{
 const g=new GroupStore(),events=[];
 const step=(type,body={})=>{
  const cmd=decodeGroup({type,revision:g.snapshot().revision,...body}),before=g.snapshot().revision;
  const r=g.dispatch(cmd);if(r.revision>before)events.push(cmd);return r;
 };
 const get=(id,actor)=>g.snapshot(actor,undefined,id);
 function board(owner,title,starts,members,durationMinutes){
  const created=step("create-event",{parallel:true,ownerId:owner,details:{...g.snapshot().event,title},durationMinutes,rules:{minimum:null,required:[]}});
  const eventId=created.eventId;const slate=step("candidate-times",{eventId,starts});
  step("event-participants",{eventId,memberIds:members});return {eventId,slotId:slate.first};
 }
 const a=board("m02","First event",["2027-01-19T19:00","2027-01-21T19:00"],["m02","m03"],90);
 step("inconvenience",{eventId:a.eventId,memberId:"m03",slotId:a.slotId,inconvenient:true});
 const b=board("m04","Second event",["2027-01-19T19:30","2027-01-21T19:30"],["m03","m04"],45);
 assert.notEqual(a.eventId,b.eventId);assert.equal(g.snapshot().activeEvents.length,2);
 assert.equal(get(a.eventId).event.title,"First event");assert.equal(get(b.eventId).event.title,"Second event");
 assert.equal(g.snapshot().eventId,b.eventId,"Reading another event does not change the default board");
 assert.throws(()=>step("propose",{slotId:b.slotId}),/Choose the event/);
 const pa=step("propose",a).proposal,pb=step("propose",b).proposal;
 assert.notEqual(pa.id,pb.id);assert.equal(get(a.eventId).proposal.status,"open");assert.equal(get(b.eventId).proposal.status,"open");
 step("vote",{eventId:a.eventId,proposalId:pa.id,memberId:"m03",vote:"yes",warnOverlaps:true});
 step("vote",{eventId:b.eventId,proposalId:pb.id,memberId:"m03",vote:"yes",warnOverlaps:true});
 assert.equal(get(a.eventId,"m03").myVote.choice,"yes");assert.equal(get(b.eventId,"m03").myVote.choice,"yes");
 assert.equal(get(b.eventId,"m03").myOverlap,null);
 const confirmedA=step("confirm",{eventId:a.eventId,proposalId:pa.id,warnOverlaps:true});
 assert.equal(confirmedA.proposal.status,"confirmed");
 assert.equal(get(b.eventId).proposal.status,"open","Other open event must not automatically become stale");
 assert.equal(get(b.eventId).slots[0].peak,1,"Shared burden changed on a different board");
 assert.throws(()=>step("close-event",{eventId:a.eventId}),/confirmed future/);
 const warning=get(b.eventId,"m04").ownerOverlap;assert.equal(warning.affectedCount,1);
 assert.throws(()=>step("confirm",{eventId:b.eventId,proposalId:pb.id,warnOverlaps:true}),/Review the warning/);
 step("confirm",{eventId:b.eventId,proposalId:pb.id,warnOverlaps:true,overlapAck:warning.key});
 assert.equal(get(a.eventId).proposal.status,"confirmed");assert.equal(get(b.eventId).proposal.status,"confirmed");
 const restored=restoreGroup(events);
 assert.deepEqual(restored.snapshot("m03",undefined,a.eventId),get(a.eventId,"m03"));
 assert.deepEqual(restored.snapshot("m03",undefined,b.eventId),get(b.eventId,"m03"));
 step("cancel",{eventId:a.eventId,proposalId:pa.id});
 assert.equal(get(b.eventId).proposal.status,"confirmed");assert.equal(get(b.eventId).slots[0].peak,0,"Cancellation refunds shared burden exactly once");
 step("close-event",{eventId:a.eventId});assert.equal(g.snapshot().activeEvents.length,1);assert.equal(g.snapshot().eventId,b.eventId);
 assert.throws(()=>get(a.eventId),/no longer active/);
 assert.equal(g.snapshot("m03").history[0].eventId,a.eventId);
 assert.deepEqual(restoreGroup(events).snapshot("m03"),g.snapshot("m03"));
});
