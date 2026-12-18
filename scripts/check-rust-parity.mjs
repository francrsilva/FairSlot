import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";

async function makeFixtures(){
 const {GroupStore,decodeGroup}=await import("../dist/group.mjs");
 const fixtures=[];
 const step=(g,type,body={})=>g.dispatch(decodeGroup({type,revision:g.snapshot().revision,...body}));
 function capture(name,g){
  // Use only fresh in-memory demo instances. TS private fields are runtime-visible;
  // this test adapter does not add a production endpoint or export the real ledger.
  const snapshot=g.snapshot(),state=g.state;
  const members=state.members,slots=state.slots;
  for(const s of slots)assert.equal(new Set(s.cost).size,s.cost.length);
  const input={version:1,priorBurden:members.map(m=>m.burden),
   slots:slots.map(s=>({id:s.id,startEpochMs:s.start,feasible:state.valid(s),
    addedBurden:members.map(m=>Number(s.cost.includes(m.id)))}))};
  const expected={version:1,earliestFeasibleId:snapshot.first,
   ranked:snapshot.slots.map(s=>({id:s.id,startEpochMs:Date.parse(s.start),maxResultingBurden:s.peak,totalAddedBurden:s.added}))};
  assert.equal(expected.ranked[0]?.id??null,snapshot.recommendation);
  fixtures.push({name,input,expected});
 }
 const board=new GroupStore();
 capture("initial 30-member board",board);
 const smaller=new GroupStore();
 step(smaller,"configure",{config:{count:20,minimum:12,required:["m01","m02"],hours:48}});
 capture("20-member group",smaller);
 const p=step(board,"propose",{slotId:"thu"}).proposal;
 capture("open proposal",board);
 step(board,"simulate");step(board,"simulate");
 for(const memberId of ["m01","m02"])step(board,"vote",{proposalId:p.id,memberId,vote:"yes"});
 step(board,"confirm",{proposalId:p.id});
 capture("confirmed event with charged burden",board);
 step(board,"cancel",{proposalId:p.id});
 capture("cancelled event with refunded burden",board);
 const conflicts=new GroupStore();
 const pending=step(conflicts,"propose",{slotId:"thu"}).proposal;
 step(conflicts,"calendar-sync",{memberId:"m01",busySlots:["thu"]});
 assert.equal(conflicts.snapshot().proposal?.status,"stale");
 assert.equal(conflicts.snapshot().proposal?.id,pending.id);
 capture("stale proposal after required attendee conflict",conflicts);
 for(let i=0;i<8;i++)step(conflicts,"advance");
 assert.equal(conflicts.snapshot().slots.length,0);
 capture("no eligible slots after deadline",conflicts);

 // Insert candidates out of ID order, with the same UTC start. ASCII order is
 // deliberate: case and separators must not depend on the machine's locale.
 const equalStarts=new GroupStore();
 const start=equalStarts.state.slots[0].start;
 equalStarts.state.slots=[
  {id:"slot_a",start,busy:[],cost:[]},
  {id:"slot-a",start,busy:[],cost:[]},
  {id:"SlotA",start,busy:[],cost:[]},
 ];
 const tied=equalStarts.snapshot();
 assert.deepEqual(tied.slots.map(s=>s.id),["SlotA","slot-a","slot_a"]);
 assert.equal(tied.first,"SlotA");
 capture("same start and burden: ASCII slot ID decides",equalStarts);

 // The baseline and the fairness recommendation must remain distinct.
 equalStarts.state.slots[2].cost=["m01"];
 const unequal=equalStarts.snapshot();
 assert.equal(unequal.first,"SlotA");
 assert.equal(unequal.recommendation,"slot-a");
 capture("same start, different burden: scores precede ID",equalStarts);
 return fixtures;
}

const [mode,source]=process.argv.slice(2);
const fixtures=mode==="--from"?JSON.parse(readFileSync(source,"utf8")):await makeFixtures();
if(mode==="--snapshots"){process.stdout.write(JSON.stringify(fixtures)+"\n");}
else{
 const binary=process.env.FAIRSLOT_RANKER_BIN;
 if(!binary)throw new Error("Set FAIRSLOT_RANKER_BIN to the compiled fairslot-ranking executable.");
 for(const {name,input,expected} of fixtures){
  const child=spawnSync(binary,[],{input:JSON.stringify(input),encoding:"utf8",timeout:5000,maxBuffer:262144});
  assert.ifError(child.error);
  assert.equal(child.status,0,name+": Rust failed: "+child.stderr);
  assert.deepEqual(JSON.parse(child.stdout),expected,name);
  console.log("PASS "+name);
 }
 console.log(fixtures.length+" scenarios matched (eligible order, scores and earliest baseline).");
}
