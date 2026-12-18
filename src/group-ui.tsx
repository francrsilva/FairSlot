import React,{useEffect,useState} from "react";
import type {GroupSnapshot} from "./group";
import type {Actor} from "./identity";
import {EventPanel,SuggestionPanel,VenueRecovery,WebReplacementSearch} from "./event-ui";
import {CalendarTools} from "./calendar-ui";
import {PlannerPanel} from "./planner-ui";
import {PlaceFinder,CancellationAlternatives} from "./places-ui";
import {WeekCalendar} from "./week-ui";
import {CalendarNoticePanel} from "./calendar-notice-ui";

const local=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>local.format(new Date(iso));
async function fetchGroup(api:string,action?:Record<string,unknown>):Promise<GroupSnapshot>{
  const r=await fetch(api,action?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action)}:{});
  const body=await r.json();
  if(!r.ok)throw new Error(typeof body.error==="string"?body.error:"Request failed.");
  return body as GroupSnapshot;
}
export function LargeGroup({account,onSignOut}:{account?:Actor;onSignOut?:()=>void}={}){
 const api=account?"/api/v1/pilot":"/api/v1/group";
 const manages=!account||account.role==="organizer";
 const [s,setState]=useState<GroupSnapshot|null>(null);
 const [settings,setSettings]=useState<GroupSnapshot["config"]|null>(null);
 const [id,setId]=useState(account?.memberId??"m01");
 const [busy,setBusy]=useState(false);
 const [cancelPrompt,setCancelPrompt]=useState(false);
 const [manualFor,setManualFor]=useState<string|null>(null);
 const [error,setError]=useState("");
 useEffect(()=>{fetchGroup(api).then(v=>{setState(v);setSettings(v.config);}).catch((e:unknown)=>setError(String(e)));},[api]);
 async function act(type:string,payload:Record<string,unknown>={}){
   if(!s||busy)return;
   setBusy(true);setError("");
   try{
    const v=await fetchGroup(api,{type,revision:s.revision,...payload});setState(v);setCancelPrompt(false);
    if(type==="reset"||type==="configure"){
      setSettings(v.config); if(!v.members.some(m=>m.id===id))setId("m01");
    }
   }catch(e){setError(e instanceof Error?e.message:String(e));try{setState(await fetchGroup(api));}catch{/* preserve original error */}}
   finally{setBusy(false);}
 }
 if(!s||!settings)return <main className="shell"><h1>FairSlot.</h1><p role="status">{error||"Loading the group…"}</p></main>;
 const p=s.proposal,open=p?.status==="open"?p:null,locked=Boolean(open||p?.status==="confirmed"||p?.status==="cancelled");
 const selected=s.members.find(m=>m.id===id);
 const members=Array.from({length:settings.count},(_,i)=>"m"+String(i+1).padStart(2,"0"));
 return <main className="shell group-shell">
   <nav className="mast"><span className="mast-word">FairSlot<span>.</span></span><a href="/">Home</a>{account?<button className="ghost" onClick={onSignOut}>Sign out</button>:<button className="ghost" onClick={()=>void act("reset")} disabled={busy}>Reset group demo</button>}</nav>
   <header className="hero"><p className="label">{account?"Signed-in sandbox · "+account.memberId.toUpperCase()+" · "+account.role:"Planning sheet № 02 • Private sandbox"}</p><h1>The group round.</h1><p>Keep attendance viable without waiting for every person to vote.</p></header>
   <div className="strap"><strong>{s.config.count} participants</strong><span>MINIMUM {s.config.minimum} YES</span><span>{s.config.required.length} REQUIRED</span><span className="local">Demo clock · {when(s.now)}</span></div>
   {error&&<p className="notice" role="alert">{error}</p>}
   <EventPanel key={JSON.stringify(s.event)} value={s.event} editable={manages&&!locked} busy={busy} save={details=>void act("details",{details})}/>
   <WeekCalendar state={s} canPropose={manages&&!busy&&!locked} onPropose={slotId=>void act("propose",{slotId})}/>
   <div className="layout">
    <section className="board" aria-labelledby="group-slots">
      <p className="label section-no">01 / Find a time</p><h2 id="group-slots">Eligible slots</h2>
      <p>Ranking balances inconvenience after checking required attendees and available headcount. Availability alone is not consent.</p>
      {s.slots.length>0?<ul className="slots">{s.slots.map(slot=><li key={slot.id}><div>
        <strong>{when(slot.start)} {slot.id===s.recommendation&&<span className="small-tag">LEDGER PICK</span>}</strong>
        <small>{slot.available} available · {slot.peak} highest individual total</small>
      </div>{manages&&<button className={slot.id===s.recommendation?"primary":"ghost"} disabled={busy||locked}
        onClick={()=>void act("propose",{slotId:slot.id})} aria-label={"Propose "+slot.id}>Propose</button>}</li>)}</ul>:
      <p role="status">No remaining slot meets the group rules. Reset the demo to start a new round.</p>}
      {!account&&<details className="admin-options"><summary>Group rules</summary>
        <form onSubmit={e=>{e.preventDefault();void act("configure",{config:settings});}}>
         <div className="rule-fields">
           <label>Group size <select value={settings.count} disabled={locked||busy} onChange={e=>{
             const count=Number(e.target.value);
             setSettings({...settings,count,minimum:Math.min(count,settings.minimum),required:settings.required.filter(m=>Number(m.slice(1))<=count)});
           }}>{Array.from({length:11},(_,i)=><option key={i}>{20+i}</option>)}</select></label>
           <label>Minimum yes votes <input type="number" min={Math.max(1,settings.required.length)} max={settings.count} required value={settings.minimum} disabled={locked||busy} onChange={e=>setSettings({...settings,minimum:Number(e.target.value)})}/></label>
           <label>Hours to vote <input type="number" min={6} max={72} required value={settings.hours} disabled={locked||busy} onChange={e=>setSettings({...settings,hours:Number(e.target.value)})}/></label>
         </div>
         <fieldset disabled={locked||busy}><legend>Required attendees</legend><div className="member-checks">
          {members.map(m=><label key={m}><input type="checkbox" checked={settings.required.includes(m)} onChange={e=>
            setSettings({...settings,required:e.target.checked?[...settings.required,m]:settings.required.filter(x=>x!==m)})}/> Member {m.slice(1)}</label>)}</div></fieldset>
         <button disabled={busy||locked}>Save rules</button>
        </form></details>}
    </section>
    <section className="decision" aria-labelledby="group-vote">
       <div className="decision-top"><p className="label section-no">02 / Resolve</p><span className="stamp" data-state={p?.status}>{p?.status==="open"?"proposed":p?.status??"draft"}</span></div>
       <h2 id="group-vote">Decision desk</h2>
       <div className="status" role="status">
         {!p?<><b>No proposal yet</b><span>Pick an eligible slot to open a vote.</span></>:<>
          <b>{p.status==="confirmed"?"Confirmed in sandbox":p.status==="cancelled"?"Event cancelled":when(p.start)}</b>
          {p.replaces&&<span>Replacement venue checked by the organizer; new vote.</span>}
          <span>{p.yes} yes / {p.minimum} required · {p.no} no · {p.pending} pending</span>
          {p.status==="open"&&<span>{p.requiredPending?String(p.requiredPending)+" required attendees still need to approve.":"All required attendees approved."}</span>}
          <span>{p.status==="open"?"Vote by "+when(p.deadline):p.status==="stale"?"Availability changed. Old votes cannot be reused.":p.status==="expired"?"Deadline passed. Start a new proposal.":p.status==="declined"?"A required attendee declined. Pick another time.":p.status==="cancelled"?"Previous approvals and reminders no longer apply.":"No real calendar invitation was created."}</span>
         </>}
       </div>
       {!account&&<label className="member">Simulate a participant <select value={id} onChange={e=>setId(e.target.value)}>{s.members.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>}
       <label className="reminder-choice"><input type="checkbox" checked={selected?.reminders??false} disabled={busy||!selected} onChange={e=>void act("preference",{memberId:id,enabled:e.target.checked})}/> Receive vote reminders (dummy)</label>
       {open&&<><div className="actions">
         <button disabled={busy} onClick={()=>void act("vote",{proposalId:open.id,memberId:id,vote:"yes"})}>Approve</button>
         <button disabled={busy} onClick={()=>void act("vote",{proposalId:open.id,memberId:id,vote:"no"})}>Decline</button>
         {!account&&<button className="ghost" disabled={busy} onClick={()=>void act("simulate")}>Simulate 10 optional yes votes</button>}
       </div><div className="actions confirm-line">
         {manages&&<button className="primary" disabled={busy||!open.ready} onClick={()=>void act("confirm",{proposalId:open.id})}>Confirm slot</button>}
         {!account&&<button className="ghost" disabled={busy} onClick={()=>void act("conflict",{slotId:open.slotId})}>Simulate a late conflict</button>}
       </div></>}
       {manages&&p&&(p.status==="open"||p.status==="confirmed")&&<div className="actions cancel-actions">{cancelPrompt?<><button disabled={busy} onClick={()=>void act("cancel",{proposalId:p.id})}>Yes, cancel event</button><button className="ghost" onClick={()=>setCancelPrompt(false)}>Keep event</button></>:<button className="ghost" onClick={()=>setCancelPrompt(true)}>Cancel event</button>}</div>}
       {account&&<details className="admin-options"><summary>My availability</summary><p className="fine">Only your own settings are shown. Changing availability on an open proposal makes that proposal stale.</p><ul className="slots private-slots">{s.myAvailability?.map(slot=><li key={slot.slotId}><label><input type="checkbox" checked={slot.available} disabled={busy||p?.status==="confirmed"} onChange={e=>void act("availability",{slotId:slot.slotId,available:e.target.checked})}/> {when(slot.start)}{slot.calendarBusy?" · busy on Google":""}</label></li>)}</ul></details>}
       {account&&<CalendarTools disabled={busy||p?.status==="confirmed"} refresh={async()=>setState(await fetchGroup(api))}/>}
       <footer className="fine">{account?"Your vote is tied to your signed-in dummy account. Availability is simulated.":"Synthetic members only. This control is not a sign-in or identity check."}</footer>
    </section>
   </div>
   {p?.status==="confirmed"&&manages&&<CalendarNoticePanel key={p.id} api={api} proposalId={p.id} linked={s.noticeLinked} refresh={setState}/>}
   {p?.status==="cancelled"&&manages&&<CancellationAlternatives key={p.id} api={api} proposalId={p.id}/>}
   {p?.status==="cancelled"&&<SuggestionPanel options={s.alternatives} busy={busy} canPick={manages} pick={candidateId=>void act("alternative",{candidateId})}/>}
   {p?.status==="cancelled"&&manages&&<WebReplacementSearch key={p.id+":"+s.revision} api={api} revision={s.revision} proposalId={p.id} event={s.event} count={s.config.count}/>}
   {p?.status==="cancelled"&&manages&&<VenueRecovery key={p.id} event={s.event} count={s.config.count}
    originalTime={when(p.start)} slotEligible={s.slots.some(slot=>slot.id===p.slotId)} busy={busy}
    propose={(details,check)=>void act("replacement-propose",{proposalId:p.id,details,check})}/>}
   {p?.status==="cancelled"&&manages&&(manualFor===p.id?
    <EventPanel key={p.id} value={{title:"",location:"",city:s.event.city,description:"",priceCents:null}} editable busy={busy} startEditing
      onDiscard={()=>setManualFor(null)} save={details=>{setManualFor(null);void act("replacement-details",{details,proposalId:p.id});}}/>:
    <button className="ghost" disabled={busy} onClick={()=>setManualFor(p.id)}>Start a separate replacement draft</button>)}
   <PlannerPanel signedIn={!!account} revision={s.revision}/>
   {manages&&<PlaceFinder api={api}/>}
   {!account&&<section className="group-outbox" aria-labelledby="outbox-title">
     <p className="label">03 / Reminder outbox</p><h2 id="outbox-title">Dummy email only</h2>
     <CaptureStatus onTick={async()=>{const v=await fetchGroup(api);setState(old=>!old||v.revision>=old.revision?v:old);}}/>
     <p role="status">{open?"Reminder opens "+when(open.reminderAt)+". "+open.eligibleReminders+" currently eligible; "+open.reminderCount+" previewed for this proposal.":"No open proposal is eligible for reminders."}</p>
     <div className="actions">
       <button className="ghost" disabled={busy} onClick={()=>void act("advance")}>Advance demo clock 24h</button>
       <button disabled={busy||!open} onClick={()=>open&&void act("reminders",{proposalId:open.id})}>Run reminder check</button>
     </div>
     <details><summary>Inspect outbox ({s.outbox.length})</summary>
      {!s.outbox.length?<p>No dummy reminders prepared.</p>:<ul className="mail-list">{s.outbox.map(m=><li key={m.id}><strong>{m.to}</strong> · {m.proposalId}<span>{m.subject}</span><small>{m.body}</small></li>)}</ul>}
     </details>
   </section>}
 </main>;
}

function CaptureStatus({onTick}:{onTick:()=>Promise<void>}){
 type Capture={enabled:boolean;state?:string;captured?:number;review?:number};
 const [capture,setCapture]=useState<Capture|null>(null);
 useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>;
   async function load(){
     try{
       const r=await fetch("/api/v1/group/reminder-worker");
       if(!r.ok||!active)return;
       const next=await r.json() as Capture;
       if(!active)return;
       setCapture(next);
       if(next.enabled){void onTick().catch(()=>{});timer=setTimeout(()=>void load(),5000);}
     }catch{/* manual preview remains usable */}
   }
   void load();
   return ()=>{active=false;clearTimeout(timer);};
 // Poll only for this mounted synthetic group view.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 if(!capture?.enabled)return <p className="fine">Preview only. The local capture worker is off.</p>;
 const inbox=capture.state==="sink_unavailable"?"Inbox unreachable; no capture attempt was recorded.":
    capture.state==="review_needed"?"Some attempts need review and won’t be retried automatically.":"Checking for due dummy reminders automatically.";
 return <p className="fine" role="status">{inbox} Captured: {capture.captured??0}. <a href="http://127.0.0.1:58025" target="_blank" rel="noreferrer">Open the local test inbox</a>.</p>;
}

