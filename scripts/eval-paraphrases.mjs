import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {ModelInterpreter} from "../dist/model-interpreter.mjs";
import {interpret} from "../dist/planner.mjs";

const fixture=JSON.parse(await readFile(new URL("../eval/paraphrase.v1.json",import.meta.url),"utf8"));
const config={key:"fixture-only",model:"offline-fixture"};
const defaultIntent={mode:"fair",include:[],exclude:[],prefer:[],minAvailable:0,
 earliest:null,latestStart:null,finishBy:null};
const normalize=intent=>({
 mode:intent.mode,include:[...intent.include].sort(),exclude:[...intent.exclude].sort(),
 prefer:[...intent.prefer].sort(),minAvailable:intent.minAvailable,
 earliest:intent.earliest??null,latestStart:intent.latestStart??null,finishBy:intent.finishBy??null
});

async function evaluateReply(c,wording){
 let requests=0;
 const model=new ModelInterpreter(config,async()=>{
   requests++;
   const answer=wording===null?{decision:"clarify",wording:""}:{decision:"rewrite",wording};
   return Response.json({status:"completed",output:[{type:"message",role:"assistant",
     content:[{type:"output_text",text:JSON.stringify(answer)}]}]});
 });
 const result=await model.draft(c.input,fixture.groupSize);
 assert.equal(requests,1,c.id+": fixture must exercise the model adapter");
 if(result.kind==="local_question"){
   return {id:c.id,kind:"clarify",changedFields:[],pass:c.expected===null};
 }
 const parsed=interpret(result.wording,fixture.groupSize);
 assert.equal(parsed.kind,"intent",c.id+": draft must be parseable");
 const got=normalize(parsed.intent);
 const wanted=c.expected===null?null:normalize({...defaultIntent,...c.expected});
 const changedFields=wanted===null?[]:Object.keys(defaultIntent).filter(key=>JSON.stringify(got[key])!==JSON.stringify(wanted[key]));
 return {id:c.id,kind:"draft",changedFields,pass:wanted!==null&&changedFields.length===0};
}

const references=[],negatives=[];
assert.equal(new Set(fixture.cases.map(c=>c.id)).size,fixture.cases.length);
for(const c of fixture.cases){
 references.push(await evaluateReply(c,c.referenceReply));
 negatives.push({...await evaluateReply(c,c.negativeReply),failure:c.failure});
}
const missed=negatives.filter(r=>r.pass);
const expectedDrafts=negatives.filter(r=>r.kind==="draft");
console.log(JSON.stringify({version:fixture.version,mode:"mock-transport",
 reference:{total:references.length,passed:references.filter(r=>r.pass).length,failures:references.filter(r=>!r.pass)},
 negative:{total:negatives.length,caught:negatives.length-missed.length,
   acceptedByRuntimeAsDraft:expectedDrafts.length,results:negatives},
 liveProviderCalls:0},null,2));
process.exitCode=references.some(r=>!r.pass)||missed.length?1:0;
