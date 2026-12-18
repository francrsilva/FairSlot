import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {localPool,PgGroupStore} from "../dist/pg-group.mjs";

const url=process.env.FAIRSLOT_TEST_DATABASE_URL;

test("Postgres serializes simultaneous member votes and rejects invalidated proposals",{skip:!url},async t=>{
 const a=localPool(url),b=localPool(url);
 const key="integration-"+randomUUID();
 t.after(async()=>{
   try{await a.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
   finally{await Promise.all([a.end(),b.end()]);}
 });
 const x=new PgGroupStore(a,key),y=new PgGroupStore(b,key);
 const opened=await x.dispatch({type:"propose",slotId:"thu",revision:0});
 const proposalId=opened.proposal.id;
 const ids=Array.from({length:30},(_,i)=>"m"+String(i+1).padStart(2,"0")).filter(id=>id!=="m10");
 const results=await Promise.all(ids.map((memberId,i)=>(i%2?x:y).dispatch({
   type:"vote",proposalId,memberId,vote:"yes",revision:opened.revision,
 })));
 assert.equal(new Set(results.map(r=>r.revision)).size,29);
 const latest=await y.snapshot();
 assert.equal(latest.proposal.yes,29);
 assert.equal(latest.proposal.ready,true);
 await assert.rejects(x.dispatch({type:"vote",proposalId,memberId:"m01",vote:"yes",revision:1}),/already voted/);
 assert.equal((await y.snapshot()).revision,latest.revision);
 const stale=await x.dispatch({type:"conflict",slotId:"thu",revision:latest.revision});
 await assert.rejects(y.dispatch({type:"confirm",proposalId,revision:stale.revision}),/closed/);
 await assert.rejects(y.dispatch({type:"vote",proposalId,memberId:"m10",vote:"no",revision:opened.revision}),/closed/);
 const fresh=await y.dispatch({type:"propose",slotId:"fri",revision:stale.revision});
 assert.notEqual(fresh.proposal.id,proposalId);
 assert.equal(fresh.proposal.yes,0);
 assert.deepEqual(await x.snapshot(),fresh);
});

test("Postgres confirmation is concurrent-safe and idempotent after reopening the store",{skip:!url},async t=>{
 const a=localPool(url),b=localPool(url);
 const key="integration-"+randomUUID();
 t.after(async()=>{
   try{await a.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
   finally{await Promise.all([a.end(),b.end()]);}
 });
 const x=new PgGroupStore(a,key),y=new PgGroupStore(b,key);
 const opened=await x.dispatch({type:"propose",slotId:"thu",revision:0});
 const proposalId=opened.proposal.id;
 const ids=["m01","m02",...Array.from({length:17},(_,i)=>"m"+String(i+3).padStart(2,"0")).filter(id=>id!=="m10")];
 await Promise.all(ids.map(memberId=>x.dispatch({type:"vote",proposalId,memberId,vote:"yes",revision:1})));
 const ready=await y.snapshot();
 assert.equal(ready.proposal.ready,true);
 const command={type:"confirm",proposalId,revision:ready.revision};
 const result=await Promise.all([x.dispatch(command),y.dispatch(command)]);
 assert.deepEqual(result[0],result[1]);
 assert.equal(result[0].proposal.status,"confirmed");
 assert.deepEqual(await new PgGroupStore(b,key).snapshot(),result[0]);
 const rows=await b.query("SELECT COUNT(*)::int AS count FROM fairslot_group_events WHERE group_key=$1 AND command->>'type'='confirm'",[key]);
 assert.equal(rows.rows[0].count,1);
});


test("Postgres replays event edits, cancellation and replacement as a new draft",{skip:!url},async t=>{
 const pool=localPool(url);
 const key="integration-event-"+randomUUID();
 t.after(async()=>{
   try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
   finally{await pool.end();}
 });
 const db=new PgGroupStore(pool,key);
 const details={title:"Coffee meetup",location:"Demo Courtyard Café",city:"Lisbon",description:"Quiet indoor coffee seating",priceCents:600};
 await db.dispatch({type:"details",details,revision:0});
 const first=await db.dispatch({type:"propose",slotId:"thu",revision:1});
 const canceled=await db.dispatch({type:"cancel",proposalId:first.proposal.id,revision:2});
 assert.equal(canceled.proposal.status,"cancelled");
 const draft=await db.dispatch({type:"alternative",candidateId:"paper-room",revision:3});
 assert.equal(draft.proposal,null);
 assert.equal(draft.event.priceCents,650);
 assert.deepEqual(await new PgGroupStore(pool,key).snapshot(),draft);
 await db.dispatch({type:"availability",slotId:"thu",memberId:"m02",available:false,revision:draft.revision});
 const loaded=new PgGroupStore(pool,key);
 assert.equal((await loaded.snapshot("m02")).myAvailability.find(s=>s.slotId==="thu").available,false);
 assert.equal((await loaded.snapshot("m01")).myAvailability.find(s=>s.slotId==="thu").available,true);
 assert.equal((await loaded.snapshot()).myAvailability,undefined);
});

