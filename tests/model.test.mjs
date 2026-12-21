import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {ModelInterpreter,hasObviousPrivateData} from "../dist/model-interpreter.mjs";

const model={key:"fixture-not-a-credential",model:"offline-fixture"};
const sample="Thursday would suit me best";
function result(wording){
 return Response.json({status:"completed",output:[{type:"message",role:"assistant",
   content:[{type:"output_text",text:JSON.stringify({decision:"rewrite",wording})}]}],
   usage:{input_tokens:50,output_tokens:12}});
}
test("optional adapter sends only opted-in synthetic text and accepts only known local wording",async()=>{
 const asks=[];
 const adapter=new ModelInterpreter(model,async(url,params)=>{
   assert.equal(url,"https://api.openai.com/v1/responses");
   assert.equal(params.redirect,"error");
   const q=JSON.parse(params.body);asks.push(q);
   assert.equal(q.store,false);assert.equal(q.max_output_tokens,300);
   assert.equal(q.text.format.type,"json_schema");assert.equal(q.text.format.strict,true);
   assert.equal(q.input,sample);assert(!("tools" in q));assert(!("messages" in q));
   return result("Prefer Thursday");
 });
 assert.equal((await adapter.draft("After 7",30)).kind,"local_question");
 assert.equal((await adapter.draft("Book a slot Thursday",30)).kind,"local_question");
 assert.equal((await adapter.draft("Thursday? me@example.invalid",30)).kind,"local_question");
 assert.equal(asks.length,0);
 const draft=await adapter.draft(sample,30);
 assert.equal(asks.length,1);assert.equal(draft.kind,"draft");assert.equal(draft.wording,"Prefer Thursday");
 assert.equal(draft.usage.inputTokens,50);assert.equal(draft.usage.outputTokens,12);
 assert.deepEqual(draft.intent,{include:[],exclude:[],prefer:["thu"],minAvailable:0,mode:"fair"});
 assert(!("options" in draft));
 assert(hasObviousPrivateData("password: sample-only"));
});
test("unsafe rewrites and failures do not touch the deterministic planner or expose provider responses",async()=>{
 const unsafe=new ModelInterpreter(model,async()=>result("Book Thursday"));
 assert.equal((await unsafe.draft(sample,30)).kind,"local_question");
 const failed=new ModelInterpreter(model,async()=>new Response("private raw provider error",{status:500}));
 await assert.rejects(failed.draft(sample,30),e=>e.status===502&&!e.message.includes("private raw"));
 const capped=new ModelInterpreter(model,async()=>result("Prefer Thursday"),()=>1000);
 for(let i=0;i<12;i++)await capped.draft(sample,30);
 await assert.rejects(capped.draft(sample,30),e=>e.status===429);
});
test("API requires explicit consent and returns a reviewed draft without changing group state",async t=>{
 let sent=0;
 const modelStub=new ModelInterpreter(model,async()=>{sent++;return result("Prefer Thursday");});
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp(undefined,undefined,undefined,undefined,undefined,undefined,modelStub);
 t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const before=await (await fetch(root+"/api/v1/group")).json();
 const post=(path,b,origin=root)=>fetch(root+path,{method:"POST",
   headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify(b)});
 const path="/api/v1/group/interpret";
 assert.equal((await post(path,{request:sample})).status,403);
 assert.equal((await post(path,{request:sample,consent:true},"http://example.invalid")).status,403);
 assert.equal((await post("/api/v1/pilot/interpret",{request:sample,consent:true})).status,404);
 assert.equal((await post(path,{request:"After 7",consent:true})).status,409);
 assert.equal(sent,0);
 const response=await post(path,{request:sample,consent:true});
 assert.equal(response.status,200);
 const draft=await response.json();
 assert.equal(draft.kind,"draft");
 assert.deepEqual(draft.intent,{include:[],exclude:[],prefer:["thu"],minAvailable:0,mode:"fair"});
 assert(!("original" in draft));assert.equal(sent,1);
 assert.deepEqual(await (await fetch(root+"/api/v1/group")).json(),before);
});

