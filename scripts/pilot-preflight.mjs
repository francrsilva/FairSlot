import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const here=new URL("./",import.meta.url);
if(process.argv.length!==2)throw new Error("Usage: npm run pilot:preflight");

function check(name,script){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL(script,here))],{
  cwd:fileURLToPath(new URL("../",here)),encoding:"utf8",timeout:60000,
  env:{...process.env,FAIRSLOT_TEST:"1",FAIRSLOT_PLANNER_TRACE:"0"}
 });
 if(result.error||result.status!==0)throw new Error(name+" failed; rerun node scripts/"+script+" for fixture details.");
 return JSON.parse(result.stdout);
}

const planner=check("Planner golden check","eval.mjs");
assert(planner.total>0&&planner.total===planner.passed,"Planner golden cases must pass");
const paraphrase=check("Paraphrase check","eval-paraphrases.mjs");
assert(paraphrase.mode==="mock-transport"&&paraphrase.liveProviderCalls===0);
assert(paraphrase.reference.total>0&&paraphrase.reference.passed===paraphrase.reference.total);
assert(paraphrase.negative.total>0&&paraphrase.negative.caught===paraphrase.negative.total);
const pilot=check("Group rehearsal","rehearse-pilot.mjs");
assert(pilot.mode==="synthetic"&&pilot.realEmailSent===false&&pilot.liveSearches===0);
assert.deepEqual(pilot.scenarios.map(s=>s.members),[20,25,30]);
for(const {original,delivery,recovery} of pilot.scenarios){
 assert(original.approvals>=original.minimum);
 assert(delivery.dummyReminders>0&&delivery.duplicateReminders===0);
 assert(recovery.inheritedVotes===0&&recovery.lateConflictBlocked===true);
}
assert(pilot.scenarios.some(s=>s.recovery.keptOriginalTime===true));
console.log(JSON.stringify({
 schemaVersion:1,
 scope:"local-synthetic-only",
 planner:{passed:planner.passed,total:planner.total},
 paraphrases:{referencePassed:paraphrase.reference.passed,referenceTotal:paraphrase.reference.total,
   negativeCaught:paraphrase.negative.caught,negativeTotal:paraphrase.negative.total},
 groups:pilot.scenarios.map(({members,delivery,recovery})=>({members,delivery,recovery})),
 notChecked:["docker-postgres-staging","aws-access","live-providers","real-group-use"]
},null,2));
