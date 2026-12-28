import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {resolve} from "node:path";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {evaluate} from "../scripts/planner-eval.mjs";

test("versioned synthetic planner suite matches human-written expected branches",async()=>{
 const result=await evaluate();
 assert.equal(result.total,36);
 assert.deepEqual(result.failures,[]);
});
test("MCP advertises only the read-only tool and returns a structured comparison",async()=>{
 const client=new Client({name:"planner-smoke",version:"0.1.0"});
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve("dist/mcp.mjs")],stderr:"pipe"});
 try{
  await client.connect(transport);
  const items=await client.listTools();
  assert.deepEqual(items.tools.map(t=>t.name),["compare_slots"]);
  assert.equal(items.tools[0].annotations.readOnlyHint,true);
  const r=await client.callTool({name:"compare_slots",arguments:{request:"Earliest, not Tuesday"}});
  assert.equal(r.isError,undefined);
  assert.equal(r.structuredContent.kind,"shortlist");
  assert.equal(r.structuredContent.options[0].id,"thu");
 }finally{await client.close();}
});
test("planner is session-gated for the private group and does not change its source round",async t=>{
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp();t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const before=await (await fetch(root+"/api/v1/group")).json();
 const post=path=>fetch(root+path,{method:"POST",headers:{Origin:root,"Content-Type":"application/json"},
  body:JSON.stringify({request:"Only Tuesday or Thursday"})});
 assert.equal((await post("/api/v1/pilot/plan")).status,401);
 const r=await post("/api/v1/group/plan");assert.equal(r.status,200);
 const result=await r.json();assert.equal(result.kind,"shortlist");
 assert.equal(result.options[0].id,"thu");assert.equal(result.earliestBaseline.id,"tue");
 assert.deepEqual(await (await fetch(root+"/api/v1/group")).json(),before);
});

// Verifies the instrumented HTTP entry point, not just an isolated span helper.
test("sandbox emits a local trace only when enabled and never records raw text",async t=>{
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const saved=process.env.FAIRSLOT_PLANNER_TRACE;
 const stderr=console.error;
 const lines=[];
 console.error=(line)=>lines.push(line);
 t.after(()=>{
   console.error=stderr;
   if(saved===undefined)delete process.env.FAIRSLOT_PLANNER_TRACE;
   else process.env.FAIRSLOT_PLANNER_TRACE=saved;
 });
 async function session(flag,staging=false){
   process.env.FAIRSLOT_PLANNER_TRACE=flag;
   const server=createApp(...Array(12).fill(undefined),staging);
   t.after(()=>{server.closeAllConnections();server.close();});
   server.listen(0,"127.0.0.1");await once(server,"listening");
   const root="http://127.0.0.1:"+server.address().port;
   return (request,path="/api/v1/group/plan")=>fetch(root+path,{
     method:"POST",headers:{Origin:root,"Content-Type":"application/json"},body:JSON.stringify({request})
   });
 }
 const disabled=await session("0");
 assert.equal((await (await disabled("After 7")).json()).kind,"clarify");
 assert.equal(lines.length,0);
 const preview=await session("1");
 assert.equal((await preview("After 7","/api/v1/pilot/plan")).status,401);
 const shortlist=await (await preview("Only Tuesday or Thursday")).json();
 assert.equal(shortlist.options[0].id,"thu");
 assert.equal((await (await preview("After 7")).json()).code,"time");
 const sentinel="private.person@example.invalid";
 assert.equal((await (await preview(sentinel)).json()).code,"unsupported");
 const staging=await session("1",true);
 assert.equal((await (await staging("After 7")).json()).kind,"clarify");
 assert.equal(lines.length,3);
 const observed=lines.map(line=>JSON.parse(line).resourceSpans[0].scopeSpans[0].spans);
 const attrs=s=>Object.fromEntries(s.attributes.map(a=>[a.key,a.value.stringValue??a.value.intValue]));
 assert.deepEqual(observed.map(spans=>spans.map(s=>s.name)),[
   ["fairslot.plan","fairslot.plan.interpret","fairslot.plan.compare"],
   ["fairslot.plan","fairslot.plan.interpret"],
   ["fairslot.plan","fairslot.plan.interpret"]
 ]);
 assert.deepEqual(attrs(observed[0][0]),{"fairslot.policy.version":"planner.v1","fairslot.outcome":"shortlist",
   "fairslot.ranking.mode":"fair","fairslot.candidate.count":"2"});
 assert.deepEqual(attrs(observed[1][0]),{"fairslot.policy.version":"planner.v1","fairslot.outcome":"clarify",
   "fairslot.clarification":"time"});
 assert.equal(new Set(observed.map(x=>x[0].traceId)).size,3);
 for(const [root,...children] of observed){
   assert.match(root.traceId,/^[0-9a-f]{32}$/);
   assert.match(root.spanId,/^[0-9a-f]{16}$/);
   assert.equal(root.parentSpanId,undefined);
   for(const child of children){
     assert.equal(child.traceId,root.traceId);
     assert.equal(child.parentSpanId,root.spanId);
     assert.notEqual(child.spanId,root.spanId);
     assert(BigInt(root.startTimeUnixNano)<=BigInt(child.startTimeUnixNano));
     assert(BigInt(child.startTimeUnixNano)<=BigInt(child.endTimeUnixNano));
     assert(BigInt(child.endTimeUnixNano)<=BigInt(root.endTimeUnixNano));
   }
 }
 assert(!lines.join("\n").includes(sentinel));
 assert(!lines.join("\n").includes("After 7"));
});

test("golden gate catches a test-only guess for 'After 7'",async()=>{
 const {runPlanner}=await import("../dist/planner-trace.mjs");
 const traced=[];
 const good=await evaluate({write:line=>traced.push(line)});
 assert.equal(good.passed,36);
 assert.equal(traced.length,36);
 let badTrace;
 const bad=await evaluate({write:()=>{},decide:(request,source,write)=>{
   if(request==="After 7")return runPlanner("After 07:00",source,line=>{badTrace=JSON.parse(line);});
   return runPlanner(request,source,write);
 }});
 assert.equal(bad.passed,35);
 assert.deepEqual(bad.failures.map(x=>x.id),["ambiguous-hour"]);
 assert.equal(bad.failures[0].actual.kind,"shortlist");
 const [root]=badTrace.resourceSpans[0].scopeSpans[0].spans;
 assert(root.attributes.some(a=>a.key==="fairslot.outcome"&&a.value.stringValue==="shortlist"));
});

test("planner uses current canonical event duration for requested duration and finish limit",async()=>{
 const {plan}=await import("../dist/planner.mjs");
 const {GroupStore,decodeGroup}=await import("../dist/group.mjs");
 const g=new GroupStore(),created=g.dispatch(decodeGroup({type:"create-event",revision:0,ownerId:"m02",details:g.snapshot().event,durationMinutes:90}));
 g.dispatch(decodeGroup({type:"candidate-times",revision:created.revision,eventId:created.eventId,starts:["2027-01-19T19:00","2027-01-21T20:00"]}));
 const view=g.snapshot();
 assert.equal(plan("45 minutes",view).code,"duration");
 assert.equal(plan("90 minutes, finish by 20:00",view).kind,"no_match");
 const result=plan("90 minutes, finish by 20:30",view);
 assert.equal(result.kind,"shortlist");assert.equal(result.options.length,1);assert.equal(result.options[0].start,"2027-01-19T19:00:00.000Z");
});
