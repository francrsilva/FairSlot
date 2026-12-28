import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {GroupStore,decodeGroup} from "../dist/group.mjs";

const HOUR=3600000;
const memberIds=count=>Array.from({length:count},(_,i)=>"m"+String(i+1).padStart(2,"0"));
const required=["m01","m02"];
const minFor=count=>Math.ceil(count*.6);
// A portable deterministic PRNG, not a model of real calendar behavior.
function random(seed){
 let x=seed>>>0;
 return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};
}
function generate(count,kind,seed){
 const members=memberIds(count),rng=random(seed);
 return Array.from({length:12},(_,round)=>{
  const candidates=Array.from({length:4},(_,slot)=>{
   const start=new Date(Date.UTC(2027,0,12+round*2,slot*5+4)).toISOString().slice(0,16);
   let busy=[],cost=[],abstain=[];
   if(kind==="concentrated"){
    cost=[slot===0?"m01":members[2+(round+slot-1)%(count-2)]];
   }else if(kind==="cost-tradeoff"){
    cost=slot===0?["m01"]:Array.from({length:4},(_,i)=>members[2+(round*4+i+slot-1)%(count-2)]);
   }else{
    for(const id of members){
     if(rng()<.13)busy.push(id);
     else if(rng()<(slot===0?.34:.24))cost.push(id);
     if(!required.includes(id)&&rng()<.12)abstain.push(id);
    }
    // Explicit no-feasible round and feasible-but-insufficient-yes round.
    if(round===5){busy=[...new Set([...busy,"m01"])];cost=cost.filter(id=>!busy.includes(id));}
    if(round===8){busy=busy.filter(id=>!required.includes(id));abstain=members.filter(id=>!required.includes(id));}
   }
   return {start,busy,cost,abstain};
  });
  return {ownerId:members[round%count],candidates};
 });
}
const statistics=values=>{
 const mean=values.reduce((a,b)=>a+b,0)/values.length;
 return {peak:Math.max(...values),total:values.reduce((a,b)=>a+b,0),
  stddev:Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length),
  affected:values.filter(x=>x>0).length};
};
const getBurden=g=>Object.fromEntries(g.state.members.map(m=>[m.id,m.burden]));
// In-memory only; inspect the same test-only state as tests/group.test.mjs.
// Never add a new API exposing individual preferences or cumulative burdens.
function runPolicy(count,slates,policy){
 const g=new GroupStore(),members=memberIds(count),minimum=minFor(count);
 const step=(type,data={})=>g.dispatch(decodeGroup({type,revision:g.snapshot().revision,...data}));
 step("configure",{config:{count,minimum,required,hours:48}});
 const initial=getBurden(g),expected={...initial},rounds=[];
 assert.deepEqual(Object.values(initial),members.map(id=>id==="m01"?3:id==="m05"?1:0));
 for(const {ownerId,candidates} of slates){
  step("create-event",{ownerId,details:g.snapshot().event});
  const slate=step("candidate-times",{starts:candidates.map(c=>c.start)});
  const fixture=candidates.map(c=>({...c,id:slate.slots.find(s=>s.start===c.start+":00.000Z").id}));
  for(const c of fixture){
   for(const memberId of c.busy)step("availability",{memberId,slotId:c.id,available:false});
   for(const memberId of c.cost)step("inconvenience",{memberId,slotId:c.id,inconvenient:true});
   assert(c.cost.every(id=>!c.busy.includes(id)));
  }
  const view=g.snapshot();
  const possible=fixture.filter(c=>required.every(id=>!c.busy.includes(id))&&count-c.busy.length>=minimum);
  assert.deepEqual(view.slots.map(s=>s.id).sort(),possible.map(c=>c.id).sort());
  for(const slot of view.slots){
   const c=fixture.find(x=>x.id===slot.id);
   assert.equal(slot.peak,Math.max(...members.map(id=>expected[id]+Number(c.cost.includes(id)))));
   assert.equal(slot.added,c.cost.length);
   assert.equal(slot.available,count-c.busy.length);
  }
  assert.equal(view.first,possible[0]?.id??null);
  const fair=[...view.slots].sort((a,b)=>a.peak-b.peak||a.added-b.added||a.start.localeCompare(b.start)||a.id.localeCompare(b.id))[0]?.id??null;
  assert.equal(view.recommendation,fair);
  const choice=policy==="earliest"?view.first:view.recommendation;
  if(choice===null){
   rounds.push({status:"no-feasible-slot",added:0,eventDelayHours:null});
  }else{
   const c=fixture.find(x=>x.id===choice);
   const id=step("propose",{slotId:choice}).proposal.id;
   const yes=members.filter(m=>!c.busy.includes(m)&&!c.abstain.includes(m));
   for(const memberId of yes)step("vote",{proposalId:id,memberId,vote:"yes"});
   const ready=yes.length>=minimum&&required.every(m=>yes.includes(m));
   assert.equal(g.snapshot().proposal.ready,ready);
   if(ready){
    step("confirm",{proposalId:id});
    assert.equal(g.snapshot().proposal.status,"confirmed");
    const charged=c.cost.filter(m=>yes.includes(m));
    for(const m of charged)expected[m]++;
    rounds.push({status:"confirmed",added:charged.length,
      eventDelayHours:(Date.parse(c.start+"Z")-Date.parse(possible[0].start+"Z"))/HOUR});
   }else{
    assert.throws(()=>step("confirm",{proposalId:id}),/minimum|every required/);
    step("cancel",{proposalId:id});
    rounds.push({status:"insufficient-yes",added:0,eventDelayHours:null});
   }
  }
  assert.deepEqual(getBurden(g),expected,"Ledger disagreed with independent charge accounting");
  step("close-event");
  assert.deepEqual(getBurden(g),expected,"Closing must retain accumulated burden");
 }
 const confirmed=rounds.filter(r=>r.status==="confirmed");
 const start=statistics(Object.values(initial)),end=statistics(Object.values(expected));
 const newBurden=statistics(members.map(id=>expected[id]-initial[id]));
 return {initialPeak:start.peak,finalPeak:end.peak,finalStddev:end.stddev,
  newBurdenTotal:newBurden.total,worstNewBurden:newBurden.peak,participantsCharged:newBurden.affected,
  confirmed:confirmed.length,noFeasible:rounds.filter(r=>r.status==="no-feasible-slot").length,
  insufficientYes:rounds.filter(r=>r.status==="insufficient-yes").length,
  meanEventDelayHours:confirmed.length?confirmed.reduce((n,r)=>n+r.eventDelayHours,0)/confirmed.length:null,
  rounds};
}
export function evaluate(){
 const experiments=[];
 for(const count of [20,25,30]){
  for(const [kind,seed] of [["concentrated",0],["cost-tradeoff",0],... [7,42,2027].map(s=>["mixed",s])]){
   const slates=generate(count,kind,seed);
   const earliest=runPolicy(count,slates,"earliest"),fair=runPolicy(count,slates,"fair");
   experiments.push({count,kind,seed,earliest,fair});
  }
 }
 return {schemaVersion:1,synthetic:true,roundsPerPolicy:12,experiments};
}
export function markdown(report){
 const fmt=n=>n===null?"n/a":Number(n).toFixed(2);
 return [
 "# Synthetic multi-round fairness evaluation",
 "",
 "12 rounds per policy; dummy initial burden m01=3, m05=1; all others zero.",
 "Each pair uses identical slates and scripted availability/vote behavior.",
 "",
 "| Group | Scenario | Seed | Confirmed E/F | Peak E/F | New burden E/F | Stddev E/F | Delay F (h) |",
 "|---:|---|---:|---:|---:|---:|---:|---:|",
 ...report.experiments.map(({count,kind,seed,earliest:e,fair:f})=>
  `| ${count} | ${kind} | ${seed} | ${e.confirmed}/${f.confirmed} | ${e.finalPeak}/${f.finalPeak} | ${e.newBurdenTotal}/${f.newBurdenTotal} | ${fmt(e.finalStddev)}/${fmt(f.finalStddev)} | ${fmt(f.meanEventDelayHours)} |`),
 "",
 "E = earliest feasible; F = min-max recommendation. Delay is event time relative to earliest feasible within that round, not time to agreement.",
 "No real participants, predictions of behavior, providers, or claims of causal benefit."
 ].join("\n");
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const report=evaluate();
 console.log(process.argv.includes("--markdown")?markdown(report):JSON.stringify(report,null,2));
}
