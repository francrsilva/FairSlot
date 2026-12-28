import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {request} from "node:http";
import {Identities} from "../dist/identity.mjs";

test("HTTPS edge mode isolates the invite-only pilot and enforces the configured origin",async t=>{
 const origin="https://fairslot.example.com",host="fairslot.example.com";
 process.env.FAIRSLOT_TEST="1";
 process.env.FAIRSLOT_PILOT_ORIGIN=origin;
 t.after(()=>delete process.env.FAIRSLOT_PILOT_ORIGIN);
 const {createApp}=await import("../dist/server.mjs");
 const ids=new Identities(), entry=ids.issue("m02"), organizer=ids.issue("m01");
 let now=Date.parse("2027-07-01T10:00:00Z");
 const app=createApp(undefined,undefined,ids,undefined,undefined,undefined,undefined,undefined,undefined,undefined,
  undefined,undefined,false,()=>now,true);
 t.after(()=>{app.closeAllConnections();app.close();});
 app.listen(0,"127.0.0.1");await once(app,"listening");
 function call(path,{body,headers={}}={}){
  return new Promise((resolve,reject)=>{
   const req=request({hostname:"127.0.0.1",port:app.address().port,path,method:body?"POST":"GET",
     headers:{Host:host,...(body?{"Content-Type":"application/json"}:{}),...headers}},res=>{
    let text="";res.setEncoding("utf8");res.on("data",b=>text+=b);
    res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text}));
   });req.on("error",reject);req.end(body?JSON.stringify(body):undefined);
  });
 }
 assert.equal((await call("/")).headers.location,"/pilot");
 const shell=await call("/pilot");
 assert.equal(shell.status,200);
 assert.equal(shell.headers["cache-control"],"no-store");
 assert.match(shell.headers["strict-transport-security"],/max-age/);
 assert.equal((await call("/app.js")).headers["cache-control"],"no-store");
 assert.match(shell.text,/rel="manifest" href="\/manifest.webmanifest"/);
 assert.match(shell.text,/rel="apple-touch-icon" href="\/fairslot-180.png"/);
 const manifest=await call("/manifest.webmanifest");
 assert.equal(manifest.status,200);
 assert.equal(manifest.headers["content-type"],"application/manifest+json");
 assert.equal(manifest.headers["cache-control"],"no-store");
 const parsed=JSON.parse(manifest.text);
 assert.equal(parsed.start_url,"/pilot");
 assert.equal(parsed.display,"standalone");
 for(const icon of [...parsed.icons,{src:"/fairslot-180.png"}]){
   const served=await call(icon.src);
   assert.equal(served.status,200);
   assert.equal(served.headers["content-type"],"image/png");
   assert.equal(served.headers["cache-control"],"no-store");
 }
 assert.equal((await call("/service-worker.js")).status,404,"No worker caching authenticated data");
 for(const path of ["/healthz","/api/v1/group","/api/v1/demo","/api/v1/calendar/status","/api/v1/pilot/places","/api/v1/pilot/calendar-notice","/api/v1/pilot/cancellation-search","/api/v1/pilot/replacement-search","/api/v1/group/interpret","/api/v1/auth/reset","/api/v1/auth/revoke"])
  assert.equal((await call(path)).status,404,path);
 assert.equal((await call("/healthz",{headers:{Host:"localhost"}})).status,200);
 assert.equal((await call("/pilot",{headers:{Host:"localhost"}})).status,403);
 assert.equal((await call("/pilot",{headers:{Host:"outside.example","X-Forwarded-Host":host}})).status,403);
 assert.equal((await call("/api/v1/pilot")).status,401);assert.equal((await call("/api/v1/pilot/calendar-export?proposalId=round-1&duration=45")).status,401);
 const body={email:entry.address,invite:entry.code,password:"Dummy-pilot-test!1234"};
 const bad=await call("/api/v1/auth/register",{body,headers:{Origin:"http://"+host,"X-Forwarded-Proto":"https"}});
 assert.equal(bad.status,403);
 assert.equal((await call("/api/v1/auth/register",{body,headers:{"X-Forwarded-Proto":"https","X-Forwarded-Host":host}})).status,403);
 assert.equal((await call("/api/v1/auth/register",{body:{...body,invite:"bad"},headers:{Origin:origin}})).status,400);
 assert.equal((await call("/api/v1/auth/register",{body:{...body,invite:"a".repeat(43)},headers:{Origin:origin}})).status,403);
 assert.equal((await call("/api/v1/auth/register",{body,headers:{Origin:origin}})).status,201);
 assert.equal((await call("/api/v1/auth/register",{body,headers:{Origin:origin}})).status,403);
 const login=await call("/api/v1/auth/login",{body,headers:{Origin:origin}});
 assert.equal(login.status,200);
 assert.equal(login.headers["cache-control"],"no-store");
 const session=login.headers["set-cookie"][0];
 for(const flag of ["Secure","HttpOnly","SameSite=Strict"])assert(session.includes(flag));
 const cookie=session.split(";")[0];
 const board=await call("/api/v1/pilot",{headers:{Cookie:cookie}});
 assert.equal(board.status,200);
 assert.equal(board.headers["cache-control"],"no-store");
 const memberBoard=JSON.parse(board.text);
 assert.equal(memberBoard.pilotHttps,true);
 assert.deepEqual(memberBoard.members.map(m=>m.id),["m02"]);
 assert.deepEqual(memberBoard.alternatives,[]);
 assert.equal((await call("/api/v1/pilot",{headers:{Cookie:cookie+"; "+cookie}})).status,401);
 assert.equal((await call("/api/v1/pilot/plan",{body:{request:"Prefer Thursday, not Friday"},headers:{Cookie:cookie,Origin:origin}})).status,200);
 assert.equal((await call("/api/v1/pilot")).status,401);assert.equal((await call("/api/v1/pilot/calendar-export?proposalId=round-1&duration=45")).status,401);
 const adminBody={email:organizer.address,invite:organizer.code,password:"Different-dummy-test!4567"};
 assert.equal((await call("/api/v1/auth/register",{body:adminBody,headers:{Origin:origin}})).status,201);
 const adminLogin=await call("/api/v1/auth/login",{body:adminBody,headers:{Origin:origin}});
 assert.equal(adminLogin.status,200);
 const adminCookie=adminLogin.headers["set-cookie"][0].split(";")[0];
 const get=async c=>JSON.parse((await call("/api/v1/pilot",{headers:{Cookie:c}})).text);
 const act=(c,body,headers={})=>call("/api/v1/pilot",{body,headers:{Cookie:c,Origin:origin,...headers}});
 const actOK=async(c,body)=>{const r=await act(c,body);assert.equal(r.status,200,r.text);return JSON.parse(r.text);};
 const adminBoard=await get(adminCookie);
 assert.deepEqual(adminBoard.members.map(m=>m.id),["m01"]);
 const details={title:"Dummy member-led workshop",location:"Dummy venue",city:"Lisbon",description:"Rehearsal only",priceCents:0};
 assert.equal((await act(cookie,{type:"create-event",revision:memberBoard.revision,details:{...details,replacementSearch:{service:"workshop",area:"Lisbon"}}})).status,403);
 const created=await actOK(cookie,{type:"create-event",revision:memberBoard.revision,ownerId:"m01",details});
 assert.equal(created.eventOwnerId,"m02");
 const starts=["2027-07-15T19:00","2027-07-16T19:00"];
 const slate={type:"candidate-times",revision:created.revision,starts};
 assert.equal((await act(adminCookie,slate)).status,403);
 const saved=await actOK(cookie,slate);
 assert.equal(saved.realClock,true);
 const soft={type:"inconvenience",revision:saved.revision,slotId:saved.slots[0].id,inconvenient:true};
 assert.equal((await act(cookie,{...soft,memberId:"m01"})).status,403);
 assert.equal((await act(adminCookie,soft,{Origin:"https://other.example.com"})).status,403);
 const marked=await actOK(adminCookie,soft);
 assert.equal(marked.myAvailability.find(s=>s.slotId===soft.slotId).inconvenient,true);
 assert.equal((await get(cookie)).myAvailability.find(s=>s.slotId===soft.slotId).inconvenient,false);
 assert.equal(marked.first,soft.slotId);
 assert.notEqual(marked.recommendation,marked.first);
 const proposal={type:"propose",revision:marked.revision,slotId:marked.recommendation};
 assert.equal((await act(adminCookie,proposal)).status,403);
 assert.equal((await act(cookie,proposal,{Origin:"https://other.example.com"})).status,403);
 const opened=await actOK(cookie,proposal);
 assert.equal((await act(adminCookie,{...soft,revision:opened.revision,inconvenient:false})).status,409);
 assert.equal(opened.roundSummary.clock,"real");
 assert.equal((await get(adminCookie)).roundSummary,undefined);
 const vote={type:"vote",revision:opened.revision,proposalId:opened.proposal.id,vote:"yes"};
 assert.equal((await act(adminCookie,{...vote,memberId:"m02"})).status,403);
 const voted=await actOK(adminCookie,vote);
 assert.equal(voted.proposal.yes,1);
 assert.deepEqual(voted.myVote,{proposalId:opened.proposal.id,choice:"yes"});
 assert.deepEqual((await get(adminCookie)).myVote,voted.myVote);
 assert.equal((await get(cookie)).myVote,null);
 assert.equal((await act(cookie,{type:"confirm",revision:voted.revision,proposalId:opened.proposal.id})).status,409);
 now=Date.parse(opened.proposal.deadline);
 assert.equal((await act(cookie,{...vote,revision:voted.revision})).status,409);
 const expired=await get(cookie);
 assert.equal(expired.proposal.status,"expired");
 assert.equal((await act(adminCookie,{type:"close-event",revision:expired.revision})).status,403);
 const closed=await actOK(cookie,{type:"close-event",revision:expired.revision});
 assert.equal(closed.eventOwnerId,null);
 const logout=await call("/api/v1/auth/logout",{body:{},headers:{Cookie:cookie,Origin:origin}});
 assert(logout.headers["set-cookie"][0].includes("Secure"));
 assert.equal((await call("/api/v1/pilot",{headers:{Cookie:cookie}})).status,401);
 assert.equal((await call("/api/v1/pilot",{headers:{Cookie:adminCookie}})).status,200);
});

test("HTTPS pilot configuration fails closed for noncanonical or malformed origins",async t=>{
 process.env.FAIRSLOT_TEST="1";
 t.after(()=>delete process.env.FAIRSLOT_PILOT_ORIGIN);
 const {createApp}=await import("../dist/server.mjs");
 for(const bad of ["http://fairslot.example.com","https://fairslot.example.com/",
  "https://fairslot.example.com:8443","https://user@fairslot.example.com",
  "https://pilot..example.com","https://-pilot.example.com","https://127.0.0.1"]){
  process.env.FAIRSLOT_PILOT_ORIGIN=bad;
  assert.throws(()=>createApp(),/exact HTTPS hostname/);
 }
});
