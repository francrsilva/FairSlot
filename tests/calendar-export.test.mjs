import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {GroupStore,decodeGroup} from "../dist/group.mjs";
import {exportCalendar} from "../dist/calendar-export.mjs";
import {Identities} from "../dist/identity.mjs";

const origin="https://fairslot.example.com",now="2027-07-01T10:00:00.000Z";
const unfold=ics=>ics.replace(/\r\n[ \t]/g,"");
const prop=(ics,name)=>unfold(ics).split("\r\n").find(x=>x.startsWith(name+":"))?.slice(name.length+1);
const act=(g,type,body={})=>g.dispatch(decodeGroup({type,revision:g.snapshot().revision,...body}));
const details={title:"Café, games; evening\r\nATTENDEE:mailto:dummy@example.invalid",location:"Dummy Hall, Room 2",city:"Lisbon",
 description:"Long unicode description "+("café 🎲; \\ ".repeat(35))+"\r\nBEGIN:VALARM",priceCents:650,replacementSearch:{service:"Workshop",area:"Lisbon"}};
function open(g,owner="m02",durationMinutes=45){
 act(g,"create-event",{ownerId:owner,details,durationMinutes});
 const s=act(g,"candidate-times",{starts:["2027-07-15T19:00","2027-07-16T19:00"]});
 return act(g,"propose",{slotId:s.slots[0].id}).proposal.id;
}
function confirm(g,p){
 act(g,"simulate");act(g,"simulate");act(g,"vote",{proposalId:p,memberId:"m01",vote:"yes"});
 act(g,"vote",{proposalId:p,memberId:"m02",vote:"yes"});act(g,"confirm",{proposalId:p});
}
test("calendar export escapes text, folds UTF-8, uses UTC, and contains only a manual single appointment",()=>{
 const g=new GroupStore(),p=open(g,"m02",90);
 assert.throws(()=>exportCalendar(g.snapshot("m01"),p,"45",origin,now),/confirmed/);
 confirm(g,p);
 const snapshot=g.snapshot("m01"),a=exportCalendar(snapshot,p,"90",origin,now);
 assert.equal(prop(a,"DTSTART"),"20270715T180000Z","July Lisbon is UTC+1");
 assert.equal(prop(a,"DTEND"),"20270715T193000Z");
 assert.equal(prop(a,"DTSTAMP"),"20270701T100000Z");
 assert.equal(prop(a,"STATUS"),"CONFIRMED");
 assert.equal(prop(a,"SUMMARY"),"Café\\, games\\; evening\\nATTENDEE:mailto:dummy@example.invalid");
 assert.equal(prop(a,"LOCATION"),"Dummy Hall\\, Room 2\\, Lisbon");
 assert.match(prop(a,"DESCRIPTION"),/EUR 6\.50/);
 assert.match(prop(a,"DESCRIPTION"),/manual calendar copy/);
 assert(!unfold(a).split("\r\n").some(l=>/^(ATTENDEE|ORGANIZER|METHOD|RRULE|URL|BEGIN:VALARM)(:|;|$)/.test(l)));
 assert.equal(unfold(a).split("BEGIN:VEVENT").length-1,1);
 assert(a.split("\r\n").every(line=>Buffer.byteLength(line,"utf8")<=75));
 assert(!a.includes("\uFFFD"));
 assert.equal(prop(a,"UID"),prop(exportCalendar(g.snapshot("m02"),p,"90",origin,now),"UID"));
 assert.notEqual(prop(a,"UID"),prop(exportCalendar(snapshot,p,"90","https://other.example.com",now),"UID"));
 assert.deepEqual(g.snapshot("m01"),snapshot,"Export never changes the ledger");
 for(const bad of ["45","0","14","721","45.5","3e2","-30","abc",null])assert.throws(()=>exportCalendar(snapshot,p,bad,origin,now),/duration/);
 act(g,"close-event");
 const archived=exportCalendar(g.snapshot("m02"),p,"90",origin,now);
 assert.equal(prop(archived,"UID"),prop(a,"UID"));
 assert.equal(prop(archived,"DTSTART"),prop(a,"DTSTART"));
 assert.equal(prop(archived,"SUMMARY"),prop(a,"SUMMARY"));
 assert.throws(()=>exportCalendar(g.snapshot(),p,"45",origin,now),/confirmed/);
 const second=open(g,"m01");act(g,"cancel",{proposalId:second});act(g,"close-event");
 assert.throws(()=>exportCalendar(g.snapshot("m02"),second,"45",origin,now),/confirmed/);
});
test("sample and cancelled confirmed appointments cannot be exported",()=>{
 const g=new GroupStore();
 let p=act(g,"propose",{slotId:"thu"}).proposal.id;confirm(g,p);
 assert.throws(()=>exportCalendar(g.snapshot("m01"),p,"45",origin,now),/member-created/);
 act(g,"close-event");p=open(g);confirm(g,p);act(g,"cancel",{proposalId:p});
 assert.throws(()=>exportCalendar(g.snapshot("m01"),p,"45",origin,now),/confirmed/);
 act(g,"close-event");assert.throws(()=>exportCalendar(g.snapshot("m01"),p,"45",origin,now),/confirmed/);
});
test("HTTP calendar downloads are authenticated, no-store, current-state-only and read-only",async t=>{
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const ids=new Identities(),g=new GroupStore(),p=open(g);
 const app=createApp(undefined,undefined,ids,undefined,g);
 t.after(()=>{app.closeAllConnections();app.close();});
 app.listen(0,"127.0.0.1");await once(app,"listening");
 const root="http://127.0.0.1:"+app.address().port,path="/api/v1/pilot/calendar-export";
 const url=p=>root+path+"?proposalId="+p+"&duration=45";
 const get=(url,cookie)=>fetch(url,{headers:cookie?{Cookie:cookie}:{}});
 const login=async memberId=>{
   const invite=ids.issue(memberId);await ids.register(invite.address,invite.code,"dummy-calendar-export!");
   const response=await fetch(root+"/api/v1/auth/login",{method:"POST",headers:{Origin:root,"Content-Type":"application/json"},
     body:JSON.stringify({email:invite.address,password:"dummy-calendar-export!"})});
   return response.headers.get("set-cookie").split(";")[0];
 };
 const [a,b]=await Promise.all([login("m02"),login("m01")]);
 assert.equal((await get(url(p))).status,401);
 assert.equal((await get(url(p),a)).status,409);
 confirm(g,p);
 const before=g.snapshot().revision;
 const response=await get(url(p),a);
 assert.equal(response.status,200);
 assert.equal(response.headers.get("cache-control"),"no-store");
 assert.equal(response.headers.get("content-type"),"text/calendar; charset=utf-8");
 assert.equal(response.headers.get("content-disposition"),'attachment; filename="fairslot-event.ics"');
 const first=await response.text();
 assert.equal(prop(first,"UID"),prop(await (await get(url(p),b)).text(),"UID"));
 assert.equal(g.snapshot().revision,before);
 assert.equal((await get(url(p)+"&duration=60",a)).status,400);
 assert.equal((await get(url(p).replace("duration=45","duration=1"),a)).status,400);
 assert.equal((await get(root+path+"?duration=45",a)).status,400);
 assert.equal((await fetch(url(p),{method:"POST",headers:{Cookie:a,Origin:root}})).status,405);
 act(g,"close-event");
 const archive=await get(url(p),b);assert.equal(archive.status,200);
 assert.equal(prop(await archive.text(),"UID"),prop(first,"UID"));
 const next=open(g);confirm(g,next);act(g,"cancel",{proposalId:next});
 assert.equal((await get(url(next),a)).status,409);
});