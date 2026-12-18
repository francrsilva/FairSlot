import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
process.env.FAIRSLOT_TEST="1";
const {createApp,GooglePlacesSearch,searchKey}=await import("../dist/server.mjs");

async function app(t,places,{groupFile,cancellationFile}={}){
 const server=createApp(undefined,groupFile,undefined,undefined,undefined,undefined,undefined,undefined,undefined,places,undefined,cancellationFile);
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 const close=()=>new Promise(resolve=>{if(!server.listening)return resolve();server.close(resolve);server.closeAllConnections();});
 t.after(close);
 const base="http://127.0.0.1:"+server.address().port;
 const call=(path,body,origin=base)=>fetch(base+"/api/v1/"+path,body===undefined?undefined:
  {method:"POST",headers:{"Content-Type":"application/json","Origin":origin},body:JSON.stringify(body)});
 return {call,close};
}
const path="group/places";
const fields={service:"bike repair",area:"Lisbon",consent:true};
test("group place finding requests only IDs and returns a Google Maps shortlist",async t=>{
 let sent=0;
 const provider=new GooglePlacesSearch("mock-key",async(url,request)=>{
  assert.equal(url,"https://places.googleapis.com/v1/places:searchText");
  assert.equal(request.headers["X-Goog-Api-Key"],"mock-key");
  assert.equal(request.headers["X-Goog-FieldMask"],"places.id");
  assert.equal(request.redirect,"error");
  assert.deepEqual(JSON.parse(request.body),{textQuery:"bike repair in Lisbon",pageSize:5});
  sent++;
  return Response.json({places:[{id:"ChI_synthetic_one",privateData:"excluded"},{id:"ChI_synthetic_one"},{id:"https://bad.example"},{id:"ChI_synthetic_two"}]});
 });
 const {call}=await app(t,provider);
 assert.deepEqual(await (await call(path)).json(),{enabled:true});
 assert.equal((await call("pilot/places")).status,401);
 assert.equal((await call(path,fields,"https://another.example")).status,403);
 assert.equal((await call(path,{...fields,consent:false})).status,403);
 assert.equal((await call(path,{...fields,area:"name@example.org"})).status,400);
 assert.equal(sent,0);
 const before=await (await call("group")).json();
 const result=await call(path,{...fields,notes:"don't include this",privateCalendarId:"private"});
 assert.equal(result.status,200);
 const links=await result.json(),url=new URL(links.shortlist);
 assert.equal(url.hostname,"www.google.com");
 assert.equal(url.searchParams.get("map_action"),"shortlist");
 assert.equal(url.searchParams.get("place_ids"),"ChI_synthetic_one,ChI_synthetic_two");
 assert.doesNotMatch(JSON.stringify(links),/mock-key|privateData|excluded/);
 assert.equal((await (await call("group")).json()).revision,before.revision);
});
test("no key gives a general Maps link without a provider request",async t=>{
 const {call}=await app(t,new GooglePlacesSearch(undefined,()=>{assert.fail("Unexpected provider call");}));
 const r=await call(path,fields);
 assert.equal(r.status,200);
 const {shortlist,search}=await r.json();
 assert.equal(shortlist,null);
 assert.equal(new URL(search).searchParams.get("query"),"bike repair in Lisbon");
});
test("a provider error is sanitized",async t=>{
 const {call}=await app(t,new GooglePlacesSearch("mock-key",async()=>new Response("provider private error",{status:403})));
 const r=await call(path,fields);
 assert.equal(r.status,502);
 assert.doesNotMatch(await r.text(),/provider private error|mock-key/);
});
test("opt-in live Places smoke test with public terms",{skip:process.env.FAIRSLOT_TEST_PLACES!=="1"},async t=>{
 const key=await searchKey(new URL("../.env",import.meta.url),"GOOGLE_MAPS_API_KEY");
 assert(Boolean(key),"No Google Places key configured");
 const {call}=await app(t,new GooglePlacesSearch(key));
 const r=await call(path,fields);
 assert.equal(r.status,200,"Live search failed: "+await r.clone().text());
 const {shortlist}=await r.json();
 assert(shortlist,"Live search returned no shortlist");
 const link=new URL(shortlist);
 assert.equal(link.origin,"https://www.google.com");
 assert.equal(link.pathname,"/maps/@");
 assert.equal(link.searchParams.get("map_action"),"shortlist");
 const count=link.searchParams.get("place_ids")?.split(",").length??0;
 assert(count>=1&&count<=5);
});


test("recording a cancellation triggers one scoped search with saved public criteria",async t=>{
 let sent=0,resolve;
 const pending=new Promise(r=>{resolve=r;});
 const provider=new GooglePlacesSearch("mock",async(_,request)=>{
  assert.deepEqual(JSON.parse(request.body),{textQuery:"restaurant near Campo de Ourique",pageSize:5});
  sent++;
  return pending;
 });
 const {call}=await app(t,provider);
 const initial=await (await call("group")).json();
 const details={...initial.event,description:"Private reservation notes should never go upstream",
   replacementSearch:{service:"restaurant",area:"Campo de Ourique"}};
 let r=await call("group",{type:"details",revision:initial.revision,details});
 assert.equal(r.status,200);
 let snapshot=await r.json();
 r=await call("group",{type:"propose",revision:snapshot.revision,slotId:"thu"});
 assert.equal(r.status,200);
 snapshot=await r.json();
 assert.equal(sent,0);
 const cancel={type:"cancel",revision:snapshot.revision,proposalId:snapshot.proposal.id};
 r=await call("group",cancel);
 assert.equal(r.status,200);
 const cancelled=await r.json();
 assert.equal(cancelled.proposal.status,"cancelled");
 assert.equal(sent,1);
 const status="group/cancellation-search?proposal="+cancel.proposalId;
 assert.deepEqual(await (await call(status)).json(),{state:"pending"});
 assert.equal((await call("pilot/cancellation-search?proposal="+cancel.proposalId)).status,401);
 assert.equal((await call("group",{...cancel,revision:cancelled.revision})).status,409);
 resolve(Response.json({places:[{id:"syntheticAlternative"}]}));
 const result=await (await call(status)).json();
 assert.equal(result.state,"review");
 assert.match(result.links.shortlist,/syntheticAlternative/);
 assert.equal(sent,1);
 const after=await (await call("group")).json();
 assert.equal(after.revision,cancelled.revision);
 assert.equal(after.proposal.status,"cancelled");
 assert(!Object.hasOwn(after.event,"links"));
});
test("no automatic provider call without opt-in",async t=>{
 const {call}=await app(t,new GooglePlacesSearch("mock",()=>{assert.fail("Unexpected provider call");}));
 const r=await call("group",{type:"propose",revision:0,slotId:"thu"});
 const {revision,proposal}=await r.json();
 assert.equal((await call("group",{type:"cancel",revision,proposalId:proposal.id})).status,200);
 assert.deepEqual(await (await call("group/cancellation-search?proposal="+proposal.id)).json(),{state:"not-requested"});
});
test("provider failure safely leaves the cancelled appointment unchanged",async t=>{
 const {call}=await app(t,new GooglePlacesSearch("mock",async()=>new Response("provider denied",{status:403})));
 const initial=await (await call("group")).json();
 const details={...initial.event,replacementSearch:{service:"bike repair",area:"Lisbon"}};
 const updated=await (await call("group",{type:"details",revision:initial.revision,details})).json();
 const opened=await (await call("group",{type:"propose",revision:updated.revision,slotId:"thu"})).json();
 const r=await call("group",{type:"cancel",revision:opened.revision,proposalId:opened.proposal.id});
 assert.equal(r.status,200);
 assert.equal((await r.json()).proposal.status,"cancelled");
 let outcome;
 for(let i=0;i<10;i++){
  outcome=await (await call("group/cancellation-search?proposal="+opened.proposal.id)).json();
  if(outcome.state!=="pending")break;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.deepEqual(outcome,{state:"unavailable",canRetry:true});
});


async function restartFiles(t){
 const dir=await mkdtemp(join(tmpdir(),"fairslot-cancel-restart-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return {groupFile:join(dir,"round.json"),cancellationFile:join(dir,"attempts.json")};
}
async function configureCancellation(instance){
 const initial=await (await instance.call("group")).json();
 const details={...initial.event,replacementSearch:{service:"bike repair",area:"Lisbon"}};
 const updated=await (await instance.call("group",{type:"details",revision:initial.revision,details})).json();
 const opened=await (await instance.call("group",{type:"propose",revision:updated.revision,slotId:"thu"})).json();
 const r=await instance.call("group",{type:"cancel",revision:opened.revision,proposalId:opened.proposal.id});
 assert.equal(r.status,200);
 return "group/cancellation-search?proposal="+opened.proposal.id;
}
async function settled(instance,path){
 for(let i=0;i<20;i++){
  const r=await instance.call(path);
  assert.equal(r.status,200);
  const state=await r.json();
  if(state.state!=="pending")return state;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.fail("Search did not settle");
}
test("a restart reports an interrupted search without automatically consuming another request",async t=>{
 const files=await restartFiles(t);
 const first=await app(t,new GooglePlacesSearch("mock",()=>new Promise(()=>{})),files);
 const status=await configureCancellation(first);
 assert.deepEqual(await (await first.call(status)).json(),{state:"pending"});
 assert.match(await readFile(files.cancellationFile,"utf8"),/"state":"pending"/);
 await first.close();
 let requests=0;
 const second=await app(t,new GooglePlacesSearch("mock",async()=>{
  requests++;
  return Response.json({places:[{id:"synthetic_restart_place"}]});
 }),files);
 assert.deepEqual(await (await second.call(status)).json(),{state:"interrupted",canRetry:true});
 assert.equal(requests,0);
 assert.equal((await second.call(status,{consent:true},"https://example.org")).status,403);
 assert.equal((await second.call(status,{consent:false})).status,403);
 assert.equal(requests,0);
 assert.equal((await second.call(status,{consent:true})).status,202);
 assert.equal((await second.call(status,{consent:true})).status,409);
 assert.equal((await settled(second,status)).state,"review");
 assert.equal(requests,1);
 const journal=await readFile(files.cancellationFile,"utf8");
 assert.match(journal,/"attempts":2/);
 assert.doesNotMatch(journal,/synthetic_restart_place|Lisbon|bike repair|mock|google.com/);
 await second.close();
 const third=await app(t,new GooglePlacesSearch("mock",()=>{assert.fail("Unexpected restart request");}),files);
 assert.deepEqual(await (await third.call(status)).json(),{state:"result-expired",canRetry:true});
});
test("retry limit survives restart and never makes a fourth provider call",async t=>{
 const files=await restartFiles(t);
 let requests=0;
 const provider=()=>new GooglePlacesSearch("mock",async()=>{requests++;return new Response(null,{status:503});});
 const first=await app(t,provider(),files);
 const status=await configureCancellation(first);
 assert.deepEqual(await settled(first,status),{state:"unavailable",canRetry:true});
 assert.equal((await first.call(status,{consent:true})).status,202);
 await settled(first,status);
 await first.close();
 const second=await app(t,provider(),files);
 assert.equal((await second.call(status,{consent:true})).status,202);
 assert.deepEqual(await settled(second,status),{state:"unavailable"});
 assert.equal((await second.call(status,{consent:true})).status,409);
 assert.equal(requests,3);
});
