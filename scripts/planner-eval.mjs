import {readFile} from "node:fs/promises";
import {plan} from "../dist/planner.mjs";
import {GroupStore} from "../dist/group.mjs";
export async function evaluate(){
 const golden=JSON.parse(await readFile(new URL("../eval/planner.v1.json",import.meta.url),"utf8"));
 const source=new GroupStore().snapshot();
 const result=golden.cases.map(c=>{
   const answer=plan(c.request,source);
   const detail=answer.kind==="clarify"?answer.code:answer.kind==="shortlist"?answer.options[0]?.id:undefined;
   return {id:c.id,expected:c.expected,actual:{kind:answer.kind,detail},
     pass:c.expected.kind===answer.kind&&c.expected.detail===detail};
 });
 return {version:golden.version,total:result.length,passed:result.filter(r=>r.pass).length,failures:result.filter(r=>!r.pass)};
}
