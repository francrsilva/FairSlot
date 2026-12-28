import test from "node:test";
import assert from "node:assert/strict";
import {evaluate,markdown} from "../scripts/eval-fairness.mjs";

test("paired multi-round scenarios expose fairness benefits, tradeoffs and unsuccessful rounds",()=>{
 const report=evaluate();
 assert.equal(report.experiments.length,15);
 assert.equal(report.roundsPerPolicy,12);
 for(const {kind,earliest:e,fair:f} of report.experiments){
  for(const p of [e,f]){
   assert.equal(p.confirmed+p.noFeasible+p.insufficientYes,12);
   assert.equal(p.newBurdenTotal,p.rounds.reduce((n,r)=>n+r.added,0));
   assert(p.finalPeak>=p.initialPeak);
  }
  assert.equal(e.meanEventDelayHours,0);
  assert(f.meanEventDelayHours>=0);
  if(kind==="concentrated"){
   assert.equal(e.confirmed,12);assert.equal(f.confirmed,12);
   assert.equal(e.finalPeak,15);assert(f.finalPeak<e.finalPeak);
   assert.equal(e.newBurdenTotal,f.newBurdenTotal);
  }
  if(kind==="cost-tradeoff"){
   assert(f.finalPeak<e.finalPeak);
   assert(f.newBurdenTotal>e.newBurdenTotal);
  }
  if(kind==="mixed"){
   assert(e.noFeasible>=1);assert(f.noFeasible>=1);
   assert(e.insufficientYes>=1);assert(f.insufficientYes>=1);
  }
 }
 assert.match(markdown(report),/not time to agreement/);
 assert.deepEqual(evaluate(),report,"Seeded evaluation must be reproducible");
});
