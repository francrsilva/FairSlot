import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {localPool,PgGroupStore} from "../dist/pg-group.mjs";

const url=process.env.FAIRSLOT_TEST_DATABASE_URL;

const firstTime=Date.parse("2027-07-01T10:00:00Z");
const shop={title:"Demo workshop",location:"Demo hall",city:"Lisbon",description:"Lock timing fixture",priceCents:null};
const newEvent={type:"create-event",revision:0,ownerId:"m02",details:shop};
const slate={type:"candidate-times",revision:1,starts:["2027-07-15T19:00","2027-07-16T19:00"],realTiming:true};

test("decision clock is called only after the serialization lock clears",async()=>{
 let sampled=0, release,lockWaiting;
 const blocked=new Promise(resolve=>{release=resolve;});
 const waiting=new Promise(resolve=>{lockWaiting=resolve;});
 const fake={connect:async()=>({release(){},async query(sql,_args){
  if(sql.includes("FOR UPDATE")){lockWaiting();await blocked;return {rows:[{revision:3}]};}
  if(sql.includes("SELECT revision, command"))return {rows:[
   {revision:1,command:newEvent},{revision:2,command:{...slate,clockAt:firstTime}},
   {revision:3,command:{type:"propose",revision:2,slotId:"candidate-2-1",clockAt:firstTime}}
  ]};
  if(sql.includes("INSERT INTO fairslot_group_events"))assert.fail("An expired vote must not be written");
  return {rows:[]};
 }})};
 const store=new PgGroupStore(fake,"dummy");
 const work=store.dispatch({type:"vote",revision:3,proposalId:"round-1",memberId:"m02",vote:"yes"},
  ()=>{sampled++;return firstTime+48*3600000;});
 await waiting;
 try{assert.equal(sampled,0);}finally{release();}
 await assert.rejects(work,/closed/);
 assert.equal(sampled,1);
});

test("Postgres rejects a vote queued before the deadline but serialized at the cutoff",{skip:!url},async t=>{
 const pool=localPool(url),key="clock-race-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
  finally{await pool.end();}});
 const owner=new PgGroupStore(pool,key);
 let wall=firstTime;
 await owner.dispatch(newEvent,()=>wall);
 const draft=await owner.dispatch(slate,()=>wall);
 const opened=await owner.dispatch({type:"propose",revision:2,slotId:draft.slots[0].id},()=>wall);
 const blocker=await pool.connect();
 try{
  await blocker.query("BEGIN");
  await blocker.query("SELECT revision FROM fairslot_group_heads WHERE group_key=$1 FOR UPDATE",[key]);
  let queued;
  const waiting=new Promise(resolve=>{queued=resolve;});
  const observed={connect:async()=>{
   const client=await pool.connect();
   return {release:err=>client.release(err),query:(sql,args)=>{
    const work=client.query(sql,args);
    if(sql.includes("INSERT INTO fairslot_group_heads"))queued();
    return work;
   }};
  }};
  wall=Date.parse(opened.proposal.deadline)-1;
  const work=new PgGroupStore(observed,key).dispatch({type:"vote",revision:opened.revision,
   proposalId:opened.proposal.id,memberId:"m02",vote:"yes"},()=>wall);
  const rejects=assert.rejects(work,/closed/);
  await waiting;
  wall++;
  await blocker.query("COMMIT");
  await rejects;
  const finished=await owner.snapshot(undefined,wall);
  assert.equal(finished.proposal.status,"expired");
  assert.equal(finished.revision,opened.revision);
  assert.equal(finished.proposal.yes,0);
 }finally{await blocker.query("ROLLBACK");blocker.release();}
});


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
 assert.deepEqual((await new PgGroupStore(b,key).snapshot("m01")).myVote,{proposalId,choice:"yes"});
 assert.equal((await new PgGroupStore(b,key).snapshot("m10")).myVote,null);
 assert.equal(latest.myVote,undefined);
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


test("Postgres replays private custom-time preferences and does not append duplicate marks",{skip:!url},async t=>{
 const pool=localPool(url),key="preferences-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
  finally{await pool.end();}});
 const db=new PgGroupStore(pool,key),clock=()=>firstTime;
 await db.dispatch(newEvent,clock);
 const draft=await db.dispatch(slate,clock);
 const mark={type:"inconvenience",revision:draft.revision,slotId:draft.first,memberId:"m01",inconvenient:true};
 const scored=await db.dispatch(mark,clock);
 assert.notEqual(scored.recommendation,scored.first);
 const reopened=new PgGroupStore(pool,key);
 assert.equal((await reopened.snapshot("m01",firstTime)).myAvailability.find(s=>s.slotId===mark.slotId).inconvenient,true);
 assert.equal((await reopened.snapshot("m02",firstTime)).myAvailability.find(s=>s.slotId===mark.slotId).inconvenient,false);
 assert.equal((await reopened.snapshot()).myAvailability,undefined);
 const retry=await reopened.dispatch({...mark,revision:scored.revision},clock);
 assert.equal(retry.revision,scored.revision);
 const rows=await pool.query("SELECT COUNT(*)::int AS count FROM fairslot_group_events WHERE group_key=$1 AND command->>'type'='inconvenience'",[key]);
 assert.equal(rows.rows[0].count,1);
 const conflict=await reopened.dispatch({type:"availability",revision:scored.revision,slotId:mark.slotId,memberId:"m01",available:false},clock);
 assert.equal((await db.snapshot("m01",firstTime)).myAvailability.find(s=>s.slotId===mark.slotId).inconvenient,false);
 assert.equal((await db.snapshot()).revision,conflict.revision);
});

test("Postgres persists 30 independent review receipts without duplicate writes",{skip:!url},async t=>{
 const pool=localPool(url),key="reviews-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
  finally{await pool.end();}});
 const db=new PgGroupStore(pool,key),clock=()=>firstTime;
 await db.dispatch(newEvent,clock);
 const draft=await db.dispatch(slate,clock);
 const ids=Array.from({length:30},(_,i)=>"m"+String(i+1).padStart(2,"0"));
 const commands=await Promise.all(ids.map(async memberId=>({type:"availability-review",memberId,revision:draft.revision,
  reviewKey:(await db.snapshot(memberId,firstTime)).myAvailabilityReview.key})));
 await Promise.all(commands.map(cmd=>db.dispatch(cmd,clock)));
 const reopened=new PgGroupStore(pool,key),latest=await reopened.snapshot(undefined,firstTime);
 assert.deepEqual(latest.availabilityReview,{reviewed:30,pending:0,total:30});
 assert.equal(latest.myAvailabilityReview,undefined);
 assert.equal((await reopened.snapshot("m02",firstTime)).myAvailabilityReview.reviewed,true);
 assert.equal((await reopened.dispatch(commands[1],clock)).revision,latest.revision);
 const rows=await pool.query("SELECT COUNT(*)::int AS count FROM fairslot_group_events WHERE group_key=$1 AND command->>'type'='availability-review'",[key]);
 assert.equal(rows.rows[0].count,30);
 const revised=await reopened.dispatch({type:"availability",revision:latest.revision,memberId:"m02",slotId:draft.slots[0].id,available:false},clock);
 assert.equal(revised.availabilityReview.reviewed,29);
 await assert.rejects(reopened.dispatch(commands[1],clock),/changed/);
});
test("Postgres reconstructs the group event archive on restart without duplicate entries",{skip:!url},async t=>{
 const pool=localPool(url),key="archive-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}
  finally{await pool.end();}});
 const db=new PgGroupStore(pool,key),clock=()=>firstTime;
 await db.dispatch(newEvent,clock);
 const draft=await db.dispatch(slate,clock);
 const adjusted=await db.dispatch({type:"event-duration",eventId:draft.eventId,revision:draft.revision,durationMinutes:90},clock);
 const scoped=await db.dispatch({type:"event-rules",eventId:adjusted.eventId,revision:adjusted.revision,rules:{minimum:null,required:["m02"]}},clock);
 const roster=await db.dispatch({type:"event-participants",eventId:scoped.eventId,revision:scoped.revision,memberIds:["m02","m03"]},clock);
 const suggested=await db.dispatch({type:"participant-suggest",eventId:roster.eventId,revision:roster.revision,memberId:"m03",suggestedMemberId:"m04"},clock);
 const ownerView=await db.snapshot("m02",firstTime);
 const accepted=await db.dispatch({type:"participant-decision",eventId:roster.eventId,revision:suggested.revision,suggestionId:ownerView.participantSuggestions[0].id,approve:true},clock);
 assert.equal(accepted.participantCount,3);assert.equal((await new PgGroupStore(pool,key).snapshot("m02",firstTime)).participantSuggestions[0].status,"approved");
 const opened=await db.dispatch({type:"propose",eventId:scoped.eventId,revision:accepted.revision,slotId:draft.slots[0].id},clock);
 assert.equal(opened.proposal.minimum,0);assert.equal(opened.proposal.requiredCount,1);
 assert.equal((await new PgGroupStore(pool,key).snapshot()).eventRules.minimum,null);
 const cancelled=await db.dispatch({type:"cancel",revision:opened.revision,proposalId:opened.proposal.id},clock);
 const close={type:"close-event",revision:cancelled.revision};
 await db.dispatch(close,clock);
 const reopened=new PgGroupStore(pool,key),view=await reopened.snapshot("m01",firstTime);
 assert.equal(view.historyCount,1);
 assert.equal(view.history[0].status,"cancelled");
 assert.equal(view.history[0].eventId,"event-1");assert.equal(view.history[0].durationMinutes,90);
 assert.equal(view.history[0].clock,"real");
 assert.equal(view.history[0].archivedAt,"2027-07-01T10:00:00.000Z");
 assert.equal(view.history[0].details.title,shop.title);
 assert.equal(view.history[0].start,"2027-07-15T18:00:00.000Z");
 assert.deepEqual((await reopened.snapshot("m02",firstTime)).history,view.history);
 assert.equal((await reopened.snapshot()).history,undefined);
 await assert.rejects(reopened.dispatch(close,clock),/changed/);
 assert.equal((await reopened.snapshot("m01",firstTime)).historyCount,1);
});
test("Postgres replays acknowledged overlapping commitments and preserves archived reservations",{skip:!url},async t=>{
 const pool=localPool(url),key="overlap-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}finally{await pool.end();}});
 const db=new PgGroupStore(pool,key),clock=()=>firstTime;
 async function step(type,body={}){
  return db.dispatch({type,revision:(await db.snapshot()).revision,...body},clock);
 }
 async function board(starts,durationMinutes){
  const created=await step("create-event",{ownerId:"m02",details:shop,durationMinutes,rules:{minimum:null,required:[]}});
  const draft=await step("candidate-times",{eventId:created.eventId,starts,realTiming:true});
  const opened=await step("propose",{eventId:created.eventId,slotId:draft.first});
  return {eventId:created.eventId,proposalId:opened.proposal.id};
 }
 const a=await board(["2027-07-15T19:00","2027-07-16T19:00"],90);
 await step("vote",{...a,memberId:"m03",vote:"yes",warnOverlaps:true});
 await step("confirm",{...a,warnOverlaps:true});await step("close-event",{eventId:a.eventId});
 const b=await board(["2027-07-15T20:00","2027-07-16T20:00"],45);
 const reopened=new PgGroupStore(pool,key),warning=(await reopened.snapshot("m03",firstTime)).myOverlap;
 assert.equal(warning.events.length,1);
 await assert.rejects(step("vote",{...b,memberId:"m03",vote:"yes",warnOverlaps:true}),/Review the warning/);
 await step("vote",{...b,memberId:"m03",vote:"yes",warnOverlaps:true,overlapAck:warning.key});
 const ownerWarning=(await reopened.snapshot("m02",firstTime)).ownerOverlap;
 const confirmed=await step("confirm",{...b,warnOverlaps:true,overlapAck:ownerWarning.key});
 assert.equal(confirmed.proposal.status,"confirmed");
 assert.equal((await new PgGroupStore(pool,key).snapshot("m03",firstTime)).proposal.status,"confirmed");
});

test("Postgres serializes confirmations on independent overlapping event boards",{skip:!url},async t=>{
 const pool=localPool(url),key="multi-"+randomUUID();
 t.after(async()=>{try{await pool.query("DELETE FROM fairslot_group_heads WHERE group_key=$1",[key]);}finally{await pool.end();}});
 const db=new PgGroupStore(pool,key),clock=()=>firstTime;
 async function step(type,body={}){
  return db.dispatch({type,revision:(await db.snapshot()).revision,...body},clock);
 }
 async function board(owner,starts){
  const created=await step("create-event",{parallel:true,ownerId:owner,details:{...shop,title:"Board "+owner},durationMinutes:90,rules:{minimum:null,required:[]}});
  const draft=await step("candidate-times",{eventId:created.eventId,starts,realTiming:true});
  const opened=await step("propose",{eventId:created.eventId,slotId:draft.first});
  return {eventId:created.eventId,proposalId:opened.proposal.id,owner};
 }
 const a=await board("m02",["2027-07-15T19:00","2027-07-16T19:00"]);
 const b=await board("m04",["2027-07-15T20:00","2027-07-16T20:00"]);
 await step("vote",{eventId:a.eventId,proposalId:a.proposalId,memberId:"m03",vote:"yes",warnOverlaps:true});
 await step("vote",{eventId:b.eventId,proposalId:b.proposalId,memberId:"m03",vote:"yes",warnOverlaps:true});
 const rev=(await db.snapshot()).revision;
 const attempts=await Promise.allSettled([a,b].map(x=>db.dispatch({type:"confirm",revision:rev,eventId:x.eventId,proposalId:x.proposalId,warnOverlaps:true},clock)));
 assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
 const pending=attempts[0].status==="fulfilled"?b:a,done=pending===a?b:a;
 const view=await db.snapshot(pending.owner,firstTime,pending.eventId);assert.equal(view.proposal.status,"open");assert.equal(view.ownerOverlap.affectedCount,1);
 await assert.rejects(step("confirm",{eventId:pending.eventId,proposalId:pending.proposalId,warnOverlaps:true}),/Review the warning/);
 await step("confirm",{eventId:pending.eventId,proposalId:pending.proposalId,warnOverlaps:true,overlapAck:view.ownerOverlap.key});
 const reopened=new PgGroupStore(pool,key);
 assert.equal((await reopened.snapshot(undefined,firstTime,done.eventId)).proposal.status,"confirmed");
 assert.equal((await reopened.snapshot(undefined,firstTime,pending.eventId)).proposal.status,"confirmed");
 assert.equal((await reopened.snapshot()).activeEvents.length,2);
});
