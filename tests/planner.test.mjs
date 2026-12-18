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
