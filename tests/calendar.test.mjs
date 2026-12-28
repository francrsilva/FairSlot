import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {GoogleCalendar,FREE_BUSY_SCOPE,projectBusy} from "../dist/calendar.mjs";
import {Identities} from "../dist/identity.mjs";
import {GroupStore} from "../dist/group.mjs";

const windows=[{slotId:"thu",start:"2027-01-14T19:00:00Z",durationMinutes:45}];
test("free/busy uses half-open UTC overlap and never returns provider metadata",()=>{
 const timeline={calendars:{primary:{busy:[
   {start:"2027-01-14T18:15:00Z",end:"2027-01-14T19:00:00Z",summary:"must not be copied"},
   {start:"2027-01-14T20:45:00+01:00",end:"2027-01-14T21:15:00+01:00"},
 ]}}};
 assert.deepEqual(projectBusy(timeline,windows),[]);
 timeline.calendars.primary.busy.push({start:"2027-01-14T19:44:00Z",end:"2027-01-14T20:00:00Z"});
 assert.deepEqual(projectBusy(timeline,windows),["thu"]);
 assert.throws(()=>projectBusy({calendars:{primary:{errors:[{reason:"notFound"}],busy:[]}}},windows),/could not be verified/);
});
test("OAuth requests only free/busy, enforces PKCE/session ownership, and clears time-limited state",async()=>{
 const cfg={id:"dummy-client",secret:"dummy-secret",redirect:"http://127.0.0.1:4178/api/v1/calendar/callback"};
 let now=Date.now(),exchanges=0;
 const provider=async(url,init)=>{
   assert.equal(url,"https://oauth2.googleapis.com/token");
   assert(init.body.get("code_verifier"));
   exchanges++;
   return Response.json({access_token:"dummy-access",scope:FREE_BUSY_SCOPE,expires_in:3600});
 };
 const g=new GoogleCalendar(cfg,provider,()=>now);
 const u=new URL(g.begin("m01","session-a","http://127.0.0.1:4178"));
 const state=u.searchParams.get("state");
 assert.equal(u.searchParams.get("scope"),FREE_BUSY_SCOPE);
 assert.equal(u.searchParams.get("code_challenge_method"),"S256");
 assert.equal(u.searchParams.get("access_type"),"online");
 await assert.rejects(g.complete("m01","session-b",state,"valid-code"),/does not match/);
 await g.complete("m01","session-a",state,"valid-code");
 await assert.rejects(g.complete("m01","session-a",state,"valid-code"),/expired/);
 assert.equal(exchanges,1);
 assert.equal(g.status("m01").linked,true);
 now+=3600001;assert.equal(g.status("m01").linked,false);
});
test("calendar routes protect imports and recheck a signed-in proposal before confirmation",async t=>{
 const identities=new Identities(),member=identities.issue("m02"),owner=identities.issue("m01");
 const pilot=new GroupStore();
 pilot.dispatch({type:"create-event",revision:0,ownerId:"m01",details:pilot.snapshot().event,durationMinutes:90});
 let googleBusy=[],providerCalls=0,lastWindow;
 const cfg={id:"dummy",secret:"dummy",redirect:""};
 const calendar=new GoogleCalendar(cfg,async(url,opts)=>{
   if(url==="https://oauth2.googleapis.com/token")
     return Response.json({access_token:"local-mock-token",expires_in:3600,scope:FREE_BUSY_SCOPE});
   assert.equal(url,"https://www.googleapis.com/calendar/v3/freeBusy");
   assert.equal(opts.headers.Authorization,"Bearer local-mock-token");
   assert.deepEqual(JSON.parse(opts.body).items,[{id:"primary"}]);
   providerCalls++;lastWindow=JSON.parse(opts.body);
   return Response.json({calendars:{primary:{busy:googleBusy}}});
 });
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp(undefined,undefined,identities,undefined,pilot,calendar);
 t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 cfg.redirect=root+"/api/v1/calendar/callback";
 const get=(path,cookie)=>fetch(root+path,{headers:cookie?{Cookie:cookie}:{}});
 const post=(path,b,cookie)=>fetch(root+path,{method:"POST",
   headers:{"Content-Type":"application/json",Origin:root,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(b)});
 const cookies=[];
 for(const a of [member,owner]){
  const body={email:a.address,invite:a.code,password:"throw-away-dummy-2027"};
  assert.equal((await post("/api/v1/auth/register",body)).status,201);
  const auth=await post("/api/v1/auth/login",body);
  cookies.push(auth.headers.get("set-cookie").split(";")[0]);
 }
 const [guest,staff]=cookies;
 assert.equal((await get("/api/v1/calendar/status")).status,401);
 const started=await (await post("/api/v1/calendar/start",{},guest)).json();
 const state=new URL(started.url).searchParams.get("state");
 const callback=await fetch(cfg.redirect+"?state="+state+"&code=only-a-mock-code",{redirect:"manual"});
 assert.equal(callback.status,303);
 assert.match(callback.headers.get("location"),/^\/pilot#calendar=returned/);
 assert.equal((await post("/api/v1/calendar/complete",{state,code:"only-a-mock-code"},staff)).status,400);
 assert.equal((await post("/api/v1/calendar/complete",{state,code:"only-a-mock-code"},guest)).status,200);
 const imported=await (await post("/api/v1/calendar/import",{},guest)).json();
 assert(imported.imported);
 assert.equal(providerCalls,1);
 const first=pilot.dispatch({type:"propose",slotId:"thu",revision:pilot.snapshot().revision});
 for(let i=0;i<2;i++)pilot.dispatch({type:"simulate",revision:pilot.snapshot().revision});
 for(const memberId of ["m01","m02"])pilot.dispatch({type:"vote",proposalId:first.proposal.id,memberId,vote:"yes",revision:pilot.snapshot().revision});
 const before=await (await get("/api/v1/pilot",staff)).json();
 assert(before.proposal.ready);
 assert(!("calendarImports" in before));
 googleBusy=[{start:"2027-01-14T20:00:00Z",end:"2027-01-14T20:10:00Z",summary:"discard me"}];
 const denied=await post("/api/v1/pilot",{type:"confirm",proposalId:first.proposal.id,revision:before.revision},staff);
 assert.equal(denied.status,409);
 assert.equal(providerCalls,2);
 assert.equal(Date.parse(lastWindow.timeMax)-Date.parse(lastWindow.timeMin),90*60000);
 const after=await (await get("/api/v1/pilot",staff)).json();
 assert.equal(after.proposal.status,"stale");
 assert(!JSON.stringify(after).includes("discard me"));
 assert.equal(after.myAvailability.find(x=>x.slotId==="thu").calendarBusy,false);
 const removed=await (await post("/api/v1/calendar/disconnect",{},guest)).json();
 assert(!removed.imported&&!removed.linked);
});

