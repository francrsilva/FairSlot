import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {Identities} from "../dist/identity.mjs";

const pwd="Local-test-password!";

test("invitations are bound to a member, expire and cannot be reused; secrets are hashed on disk",async t=>{
 const directory=await mkdtemp(join(process.cwd(),"node_modules","fairslot-auth-"));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const file=join(directory,"accounts.json");
 let now=Date.now();
 let accounts=new Identities(file,()=>now);
 const a=accounts.issue("m01"),b=accounts.issue("m02");
 await assert.rejects(accounts.register(a.address,b.code,pwd),/invalid/);
 await accounts.register(a.address,a.code,pwd);
 await assert.rejects(accounts.register(a.address,a.code,pwd),/already used/);
 now+=25*3600000;
 await assert.rejects(accounts.register(b.address,b.code,pwd),/expired/);
 const saved=await readFile(file,"utf8");
 for(const secret of [a.code,b.code,pwd])assert(!saved.includes(secret));
 accounts=new Identities(file,()=>now);
 const signIn=await accounts.login(a.address,pwd);
 assert.equal(accounts.session(signIn.token).role,"organizer");
 now+=8*3600000;
 assert.equal(accounts.session(signIn.token),null);
});

test("signed-in members can only vote for themselves and organizers alone can open proposals",async t=>{
 const identities=new Identities();
 const admin=identities.issue("m01"),member=identities.issue("m02");
 process.env.FAIRSLOT_TEST="1";
 const {createApp}=await import("../dist/server.mjs");
 const server=createApp(undefined,undefined,identities);
 t.after(()=>{server.closeAllConnections();server.close();});
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const root="http://127.0.0.1:"+server.address().port;
 const get=(path,cookie)=>fetch(root+path,{headers:cookie?{Cookie:cookie}:{}});
 const post=(path,b,cookie,origin=root)=>fetch(root+path,{method:"POST",
   headers:{"Content-Type":"application/json",Origin:origin,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(b)});
 for(const path of ["/login","/register","/pilot"])assert.equal((await get(path)).status,200);
 assert.equal((await get("/api/v1/pilot")).status,401);
 let cookies=[];
 for(const a of [admin,member]){
   assert.equal((await post("/api/v1/auth/register",{email:a.address,invite:a.code,password:pwd})).status,201);
   const r=await post("/api/v1/auth/login",{email:a.address,password:pwd});
   assert.equal(r.status,200);
   const header=r.headers.get("set-cookie");
   assert.match(header,/HttpOnly/);assert.match(header,/SameSite=Strict/);
   cookies.push(header.split(";")[0]);
 }
 const [owner,guest]=cookies;
 const path="/api/v1/pilot";
 const current=await (await get(path,guest)).json();
 assert.deepEqual(current.members.map(m=>m.id),["m02"]);
 assert.deepEqual(current.outbox,[]);
 assert.equal(current.myAvailability.find(s=>s.slotId==="wed").available,false);
 assert.equal((await post(path,{type:"propose",slotId:"thu",revision:0},guest)).status,403);
 assert.equal((await post(path,{type:"propose",slotId:"thu",revision:0},owner,"http://example.invalid")).status,403);
 const open=await post(path,{type:"propose",slotId:"thu",revision:0},owner);
 assert.equal(open.status,200);
 const snapshot=await open.json();
 const vote={type:"vote",proposalId:snapshot.proposal.id,vote:"yes",revision:snapshot.revision};
 assert.equal((await post(path,{...vote,memberId:"m01"},guest)).status,403);
 const voted=await post(path,vote,guest);
 assert.equal(voted.status,200);
 const afterVote=await voted.json();
 assert.equal(afterVote.proposal.requiredPending,1);
 const availability={type:"availability",slotId:"thu",available:false,revision:afterVote.revision};
 assert.equal((await post(path,{...availability,memberId:"m01"},guest)).status,403);
 const changed=await post(path,availability,guest);
 assert.equal(changed.status,200);
 const updated=await changed.json();
 assert.equal(updated.proposal.status,"stale");
 assert.equal(updated.myAvailability.find(s=>s.slotId==="thu").available,false);
 const ownerView=await (await get(path,owner)).json();
 assert.equal(ownerView.myAvailability.find(s=>s.slotId==="thu").available,true);
 const next=await (await post(path,{type:"propose",slotId:"fri",revision:ownerView.revision},owner)).json();
 const cancelled=await (await post(path,{type:"cancel",proposalId:next.proposal.id,revision:next.revision},owner)).json();
 const checked={type:"replacement-propose",revision:cancelled.revision,proposalId:cancelled.proposal.id,
  details:{...cancelled.event,location:"Demo alternative",priceCents:500},check:{available:true,capacity:30,budgetCents:600}};
 assert.equal((await post(path,checked,guest)).status,403);
 const reopened=await post(path,checked,owner);
 assert.equal(reopened.status,200);
 assert.equal((await reopened.json()).proposal.replaces,cancelled.proposal.id);
 assert.equal((await post("/api/v1/auth/logout",{},guest)).status,200);
 assert.equal((await get(path,guest)).status,401);
 const demo=await (await get("/api/v1/group")).json();
 assert.equal(demo.proposal,null);
});

