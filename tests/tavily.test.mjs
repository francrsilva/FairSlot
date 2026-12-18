import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

process.env.FAIRSLOT_TEST="1";
const {createApp,TavilySearch,tavilyKey}=await import("../dist/server.mjs");

async function app(t,search){
 const server=createApp(undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,search);
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const base="http://127.0.0.1:"+server.address().port;
 const call=(path,body,origin=base)=>fetch(base+"/api/v1/"+path,body===undefined?undefined:
  {method:"POST",headers:{"Content-Type":"application/json","Origin":origin},body:JSON.stringify(body)});
 const read=async r=>{assert.equal(r.status,200);return r.json();};
 const snapshot=()=>call("group").then(read);
 const command=async(type,body)=>read(await call("group",{type,revision:(await snapshot()).revision,...body}));
 async function cancel(){
  const s=await command("propose",{slotId:"thu"});
  return command("cancel",{proposalId:s.proposal.id});
 }
 return {call,cancel,snapshot};
}
const form=s=>({revision:s.revision,proposalId:s.proposal.id,consent:true,activity:"indoor coffee meetup",city:"Lisbon",budget:1500});
const result=results=>new Response(JSON.stringify({results}),{status:200});
test("explicit cancelled-event search sends only public fields and filters unusable links",async t=>{
 let sent=0;
 const provider=new TavilySearch("test-secret",async(url,request)=>{
  sent++;
  assert.equal(url,"https://api.tavily.com/search");
  assert.equal(request.redirect,"error");
  assert.equal(request.headers.Authorization,"Bearer test-secret");
  const parsed=JSON.parse(request.body);
  assert.match(parsed.query,/indoor coffee meetup in Lisbon for a group of 30.*EUR 15.00/);
  assert.equal(parsed.search_depth,"basic");
  assert.doesNotMatch(request.body,/private note|never-send|proposalId|revision|email|test-secret/);
  return result([
   {title:"Cafe",url:"https://example.org/cafe#one",content:"Public venue lead"},
   {title:"Repeat",url:"https://example.org/cafe#two"},
   {title:"Unsafe",url:"javascript:alert(1)"},
   {title:"With credentials",url:"https://someone@somewhere.example.org/cafe"},
   {title:"Local",url:"https://127.0.0.1/cafe"},
  ]);
 });
 const {call,cancel,snapshot}=await app(t,provider);
 assert.equal((await call("pilot/replacement-search")).status,401);
 const cancelled=await cancel();
 const path="group/replacement-search",fields=form(cancelled);
 assert.equal(sent,0);
 assert.equal((await call(path,{...fields,consent:false})).status,403);
 assert.equal((await call(path,fields,"https://elsewhere.example.org")).status,403);
 assert.equal((await call(path,{...fields,revision:0})).status,409);
 assert.equal((await call(path,{...fields,activity:"someone@example.org"})).status,400);
 assert.equal(sent,0);
 const response=await call(path,{...fields,description:"private note",email:"never-send"});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{leads:[{title:"Cafe",url:"https://example.org/cafe",summary:"Public venue lead"}]});
 assert.equal(sent,1);
 assert.equal((await snapshot()).revision,cancelled.revision);
});
test("disabled provider or upstream failures preserve the local shortlist",async t=>{
 const disabled=await app(t,new TavilySearch());
 const s=await disabled.cancel();
 const path="group/replacement-search";
 assert.deepEqual(await (await disabled.call(path)).json(),{enabled:false});
 assert.equal((await disabled.call(path,form(s))).status,503);
 assert((await disabled.snapshot()).alternatives.length>0);
 const failing=await app(t,new TavilySearch("dummy",async()=>new Response("provider private error",{status:429})));
 const c=await failing.cancel();
 const failed=await failing.call(path,form(c));
 assert.equal(failed.status,429);
 assert.doesNotMatch(await failed.text(),/provider private error|dummy/);
});
test("drops a live response if the organizer changes the board while waiting",async t=>{
 let started,finish;
 const ready=new Promise(r=>{started=r;});
 const wait=new Promise(r=>{finish=r;});
 const {call,cancel}=await app(t,new TavilySearch("dummy",async()=>{started();await wait;return result([]);}));
 const s=await cancel(),running=call("group/replacement-search",form(s));
 await ready;
 const reset=await call("group",{type:"reset",revision:s.revision});
 finish();
 assert.equal(reset.status,200);
 assert.equal((await running).status,409);
});
test("reads only the Tavily setting from local dotenv syntax",async t=>{
 const folder=await mkdtemp(join(tmpdir(),"fairslot-config-test-"));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const file=pathToFileURL(join(folder,".env"));
 const key=process.env.TAVILY_API_KEY;
 try{
  delete process.env.TAVILY_API_KEY;
  await writeFile(file,"\uFEFFTAVILY_API_KEY='fixture-key' # test\nOTHER_SETTING=no\n");
  assert.equal(await tavilyKey(file),"fixture-key");
  assert.equal(process.env.OTHER_SETTING,undefined);
  process.env.TAVILY_API_KEY="process-key";
  assert.equal(await tavilyKey(file),"process-key");
 }finally{if(key===undefined)delete process.env.TAVILY_API_KEY;else process.env.TAVILY_API_KEY=key;}
});
test("opt-in live Tavily smoke test with public dummy event details",{skip:process.env.FAIRSLOT_TEST_TAVILY!=="1"},async t=>{
 const key=await tavilyKey(new URL("../.env",import.meta.url));
 assert(Boolean(key),"No Tavily key configured");
 const {call,cancel}=await app(t,new TavilySearch(key));
 const c=await cancel(),response=await call("group/replacement-search",form(c));
 assert.equal(response.status,200,"Live search failed: "+await response.clone().text());
 const {leads}=await response.json();
 assert(leads.length>0,"Live search returned no usable sources");
 assert(leads.every(l=>l.url.startsWith("https:")));
});
test("an organizer can enter verified replacement details without reusing the cancelled vote",async t=>{
 const {call,cancel}=await app(t,new TavilySearch());
 const round=await cancel();
 const details={title:"Verified coffee meetup",location:"Example Hall",city:"Lisbon",description:"Organizer entered after checking the source",priceCents:1500};
 assert.equal((await call("pilot",{type:"replacement-details",revision:round.revision,proposalId:round.proposal.id,details})).status,401);
 assert.equal((await call("group",{type:"replacement-details",revision:round.revision,proposalId:"old-id",details})).status,409);
 const response=await call("group",{type:"replacement-details",revision:round.revision,proposalId:round.proposal.id,details});
 assert.equal(response.status,200);
 const draft=await response.json();
 assert.deepEqual(draft.event,details);
 assert.equal(draft.proposal,null);
 const next=await (await call("group",{type:"propose",revision:draft.revision,slotId:"thu"})).json();
 assert.notEqual(next.proposal.id,round.proposal.id);
 assert.equal(next.proposal.yes,0);
});
