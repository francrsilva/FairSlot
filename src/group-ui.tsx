import React,{useEffect,useState,useRef} from "react";
import type {GroupSnapshot,EventRules,ParticipantSuggestion} from "./group";
import type {Actor} from "./identity";
import {EventPanel,SuggestionPanel,VenueRecovery,WebReplacementSearch} from "./event-ui";
import {CalendarTools} from "./calendar-ui";
import {PlannerPanel} from "./planner-ui";
import {TradeoffComparison,fromBoardSlot} from "./fairness-ui";
import {PlaceFinder,CancellationAlternatives} from "./places-ui";
import {WeekCalendar} from "./week-ui";import {EventHistory} from "./event-history-ui";
import {CalendarNoticePanel} from "./calendar-notice-ui";import {CalendarExport} from "./calendar-export-ui";

const local=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>local.format(new Date(iso));
type BoardSnapshot=GroupSnapshot & {pilotHttps?:true};
async function fetchGroup(api:string,action?:Record<string,unknown>,eventId?:string):Promise<BoardSnapshot>{
  const url=eventId&&!action?api+"?"+new URLSearchParams({eventId}):api;
  const r=await fetch(url,action?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action)}:{});
  const body=await r.json();
  if(!r.ok)throw new Error(typeof body.error==="string"?body.error:"Request failed.");
  return body as BoardSnapshot;
}
type Page="event"|"calendar"|"availability"|"agent"|"tools";
const navItems:{id:Page;label:string;path:string}[]=[
 {id:"event",label:"Events",path:"M3 9l9-6 9 6v11H3z M9 20v-6h6v6"},
 {id:"calendar",label:"Calendar",path:"M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4"},
 {id:"availability",label:"Availability",path:"M5 4h14v16H5z M8 9l2 2 5-5 M8 16h8"},
 {id:"agent",label:"Agent",path:"M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z M19 2v4 M17 4h4"},
 {id:"tools",label:"Tools",path:"M5 3v18 M12 3v18 M19 3v18 M2 8h6 M9 15h6 M16 10h6"}
];
function AppNavigation({page,account,go}:{page:Page;account:boolean;go:(page:Page)=>void}){
 return <nav className="app-nav" aria-label="FairSlot navigation">
   {navItems.filter(x=>account?x.id!=="tools":x.id!=="availability").map(x=>
    <button className="app-nav-button" type="button" key={x.id} aria-current={page===x.id?"page":undefined} onClick={()=>go(x.id)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={x.path}/></svg>
      <span>{x.label}</span>
    </button>)}
 </nav>;
}

function EventAttendanceRules({rules,participantIds,busy,voting,editable,save}:{rules:EventRules;participantIds:string[];busy:boolean;voting:boolean;editable:boolean;save:(rules:EventRules)=>void}){
 const count=participantIds.length;
 const [minimum,setMinimum]=useState(rules.minimum),[required,setRequired]=useState(rules.required);
 const changed=minimum!==rules.minimum||[...required].sort().join("|")!==[...rules.required].sort().join("|");
 return <section className="group-outbox owner-card" aria-label="Attendance rules"><div><p className="label">ATTENDANCE RULES</p><h2>{rules.minimum===null?"No minimum attendance":rules.minimum+" yes votes needed"}</h2><p>{rules.required.length?rules.required.length+" required participant(s)":"No required participants."}</p></div>
 {editable&&<details className="admin-options"><summary>Edit attendance rules</summary>
 <form onSubmit={e=>{e.preventDefault();save({minimum,required:[...required].sort()});}}>
 {voting&&<p className="fine">Changing rules invalidates this vote and requires fresh approvals.</p>}
 <label><input type="checkbox" checked={minimum!==null} onChange={e=>setMinimum(e.target.checked?Math.min(count,18):null)}/> Require a minimum number of yes votes</label>
 {minimum!==null&&<label>Minimum yes votes<input required type="number" min={1} max={count} step={1} value={minimum} onChange={e=>setMinimum(Number(e.target.value))}/></label>}
 <fieldset><legend>Required participants (optional)</legend><div className="member-checks">{participantIds.map(id=><label key={id}><input type="checkbox" checked={required.includes(id)} onChange={e=>setRequired(prior=>e.target.checked?[...prior,id]:prior.filter(m=>m!==id))}/> Member {id.slice(1)}</label>)}</div></fieldset>
 <button type="submit" className="primary" disabled={busy||!changed}>Save attendance rules</button>
 </form></details>}</section>;
}
function OverlapDialog({title,lines,back,proceed}:{title:string;lines:string[];back:()=>void;proceed:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return ()=>{if(dialog?.open)dialog.close();};},[]);
 return <dialog ref={ref} className="overlap-dialog" aria-label="Overlapping reservations" onCancel={e=>{e.preventDefault();back();}}><p className="label">SCHEDULING WARNING</p><h2>{title}</h2>{lines.map((line,i)=><p key={i}>{line}</p>)}<p>You can still proceed. No existing reservation will be cancelled.</p><div className="actions"><button type="button" className="ghost" autoFocus onClick={back}>Go back</button><button type="button" className="primary" onClick={proceed}>Proceed anyway</button></div></dialog>;
}
function EventParticipants({ids,groupIds,ownerId,manages,participating,voting,editable,busy,suggestions,save,suggest,decide}:{
 ids:string[];groupIds:string[];ownerId:string;manages:boolean;participating:boolean;voting:boolean;editable:boolean;busy:boolean;suggestions:ParticipantSuggestion[];
 save:(memberIds:string[])=>void;suggest:(suggestedMemberId:string)=>void;decide:(suggestionId:string,approve:boolean)=>void
}){
 const [draft,setDraft]=useState(ids),[selected,setSelected]=useState("");
 const choices=groupIds.filter(id=>!ids.includes(id)&&!suggestions.some(s=>s.suggestedMemberId===id&&s.status==="pending"));
 const changed=[...draft].sort().join("|")!==[...ids].sort().join("|");
 return <section className="group-outbox owner-card" aria-label="Event participants">
 <div><p className="label">PARTICIPANTS</p><h2>{ids.length} of {groupIds.length} group members invited</h2><p>{participating?"You are included.":"You are not invited to this event. You can view the group schedule, but cannot vote or change its availability."}</p></div>
 {manages&&editable&&<details className="admin-options"><summary>Edit event participants</summary><form onSubmit={e=>{e.preventDefault();save([...draft].sort());}}>
 {voting&&<p className="fine">Changing participants invalidates the current vote and requires fresh approvals.</p>}
 <fieldset><legend>Select participants (the owner stays included)</legend><div className="member-checks">{groupIds.map(id=><label key={id}><input type="checkbox" checked={draft.includes(id)} disabled={id===ownerId||busy} onChange={e=>setDraft(prior=>e.target.checked?[...prior,id]:prior.filter(m=>m!==id))}/> Member {id.slice(1)}{id===ownerId?" (owner)":""}</label>)}</div></fieldset>
 <button type="submit" className="primary" disabled={busy||!changed}>Save participants</button></form></details>}
 {!manages&&participating&&editable&&choices.length>0&&<form className="event-form" onSubmit={e=>{e.preventDefault();if(selected){suggest(selected);setSelected("");}}}><label>Suggest another participant<select required value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Select a group member</option>{choices.map(id=><option key={id} value={id}>Member {id.slice(1)}</option>)}</select></label><button type="submit" className="primary" disabled={busy||!selected}>Send suggestion to owner</button></form>}
 {suggestions.length>0&&<div><h3>{manages?"Participant suggestions":"Your suggestions"}</h3><ul>{suggestions.map(s=><li key={s.id}><strong>Member {s.suggestedMemberId.slice(1)}</strong><span> {s.status}{manages?" (suggested by Member "+s.memberId.slice(1)+")":""}</span>{manages&&editable&&s.status==="pending"&&<div className="actions"><button type="button" className="primary" disabled={busy} onClick={()=>decide(s.id,true)}>Approve Member {s.suggestedMemberId.slice(1)}</button><button type="button" className="ghost" disabled={busy} onClick={()=>decide(s.id,false)}>Decline Member {s.suggestedMemberId.slice(1)}</button></div>}</li>)}</ul></div>}
 </section>;
}
function EventDuration({durationMinutes,editable,voting,busy,save}:{durationMinutes:number;editable:boolean;voting:boolean;busy:boolean;save:(durationMinutes:number)=>void}){
 const [minutes,setMinutes]=useState(String(durationMinutes));
 return <section className="group-outbox owner-card" aria-label="Event duration"><div><p className="label">EVENT DURATION</p><h2>{durationMinutes} minutes</h2>{editable&&voting&&<p>Changing duration invalidates this vote. Members will need to approve again.</p>}</div>{editable&&<form className="event-form" onSubmit={e=>{e.preventDefault();save(Number(minutes));}}><label>Duration (minutes)<input required type="number" min={15} max={720} step={1} value={minutes} onChange={e=>setMinutes(e.target.value)}/></label><button type="submit" className="primary" disabled={busy||Number(minutes)===durationMinutes}>Update duration</button></form>}</section>;
}

export function LargeGroup({account,onSignOut}:{account?:Actor;onSignOut?:()=>void}={}){
 const api=account?"/api/v1/pilot":"/api/v1/group";
 const [page,setPage]=useState<Page>("event");
 const [eventView,setEventView]=useState<"current"|"history">("current");
 const [calendarFocus,setCalendarFocus]=useState<string|null>(null);
 function go(next:Page){setPage(next);if(next==="event")setEventView("current");if(next==="calendar")setCalendarFocus(null);window.scrollTo({top:0,behavior:"instant"});}
 function viewArchiveDate(start:string){go("calendar");setCalendarFocus(start);}
 const [creating,setCreating]=useState(false);
 const [closePrompt,setClosePrompt]=useState(false);
 const [s,setState]=useState<BoardSnapshot|null>(null);
 const [settings,setSettings]=useState<GroupSnapshot["config"]|null>(null);
 const [id,setId]=useState(account?.memberId??"m01");
 const [busy,setBusy]=useState(false);
 const [cancelPrompt,setCancelPrompt]=useState(false);
 const [overlapPrompt,setOverlapPrompt]=useState<{type:"vote"|"confirm";proposalId:string;key:string;title:string;lines:string[]}|null>(null);
 const [manualFor,setManualFor]=useState<string|null>(null);
 const [error,setError]=useState("");
 useEffect(()=>{fetchGroup(api).then(v=>{setState(v);setSettings(v.config);}).catch((e:unknown)=>setError(String(e)));},[api]);
 async function act(type:string,payload:Record<string,unknown>={}){
   if(!s||busy)return;
   setBusy(true);setError("");
   try{
    const v=await fetchGroup(api,{type,revision:s.revision,...(s.eventId&&type!=="create-event"?{eventId:s.eventId}:{}),...payload});setState(v);setCancelPrompt(false);setClosePrompt(false);setCreating(false);
    if(["propose","replacement-propose","reset","close-event"].includes(type))go("event");
    if(type==="close-event"&&account&&s.eventOwnerId)setEventView("history");
    if(type==="reset"||type==="configure"){
      setSettings(v.config); if(!v.members.some(m=>m.id===id))setId("m01");
    }
   }catch(e){setError(e instanceof Error?e.message:String(e));try{setState(await fetchGroup(api,undefined,s.eventId??undefined));}catch{try{setState(await fetchGroup(api));}catch{/* preserve original error */}}}
   finally{setBusy(false);}
 }
 async function selectEvent(eventId:string){
  if(busy||s?.eventId===eventId)return;setBusy(true);setError("");
  try{const v=await fetchGroup(api,undefined,eventId);setState(v);setCreating(false);setEventView("current");setCalendarFocus(null);setClosePrompt(false);setCancelPrompt(false);setOverlapPrompt(null);}
  catch(e){setError(e instanceof Error?e.message:String(e));try{setState(await fetchGroup(api));}catch{/* preserve error */}}
  finally{setBusy(false);}
 }
 useEffect(()=>{
  if(!account)return;
  const eventId=s?.eventId??undefined;let active=true;
  const timer=setInterval(()=>{void fetchGroup(api,undefined,eventId).catch(()=>fetchGroup(api)).then(v=>{if(active)setState(old=>!old||((old.eventId??undefined)===eventId&&(v.revision>old.revision||(v.revision===old.revision&&v.now>=old.now)))?v:old);}).catch(()=>{});},15000);
  return ()=>{active=false;clearInterval(timer);};
 },[account,api,s?.eventId]);
 if(!s||!settings)return <main className="shell"><h1>FairSlot.</h1><p role="status">{error||"Loading the group…"}</p></main>;
 const restricted=s.pilotHttps===true;
 const externalOff=restricted||s.activeEvents.length>1;
 const p=s.proposal,open=p?.status==="open"?p:null,locked=Boolean(open||p?.status==="confirmed"||p?.status==="cancelled");
 const manages=!account||(s.eventOwnerId?s.eventOwnerId===account.memberId:account.role==="organizer");
 const canCreate=!!account&&!s.eventOwnerId&&!p;
 const canStartNew=!!account&&(canCreate||!!s.eventId);
 const futureConfirmed=s.parallelBoard&&p?.status==="confirmed"&&Date.parse(p.start)+p.durationMinutes*60000>Date.parse(s.now);
 const participating=!account||s.myParticipating!==false;
 const idleWithHistory=canCreate&&(s.historyCount??0)>0;
 const archivedCalendar=!!calendarFocus||idleWithHistory;
 const selected=s.members.find(m=>m.id===id);
 const receipt=account&&p&&s.myVote?.proposalId===p.id?s.myVote:null;
 const proposedAvailability=open?s.myAvailability?.find(slot=>slot.slotId===open.slotId):undefined;
 const hasConflict=!!account&&!!proposedAvailability&&(!proposedAvailability.available||proposedAvailability.calendarBusy);
 const ownReview=s.myAvailabilityReview,review=s.availabilityReview;
 const needsReview=!!account&&!!ownReview&&!ownReview.reviewed&&!locked;
 function voteYes(){if(!open)return;const warning=s?.myOverlap;if(account&&warning){setOverlapPrompt({type:"vote",proposalId:open.id,key:warning.key,title:"This time overlaps another reservation",lines:warning.events.map(e=>e.title+": "+when(e.start)+" to "+when(e.end))});return;}void act("vote",{proposalId:open.id,memberId:id,vote:"yes"});}
 function confirmEvent(){if(!open)return;const warning=s?.ownerOverlap;if(account&&warning){setOverlapPrompt({type:"confirm",proposalId:open.id,key:warning.key,title:"Some attendees have overlapping reservations",lines:[String(warning.affectedCount)+" confirmed yes voter(s) already have an overlapping reservation. Individual details stay private."]});return;}void act("confirm",{proposalId:open.id});}
 const earliest=s.slots.find(slot=>slot.id===s.first),recommended=s.slots.find(slot=>slot.id===s.recommendation);
 const members=Array.from({length:settings.count},(_,i)=>"m"+String(i+1).padStart(2,"0"));
 return <main className="shell group-shell app-workspace">
   <nav className="mast app-mast" aria-label="Account">
    <a className="mast-word" href="/" aria-label="FairSlot home">FairSlot<span>.</span></a>
    <span className="app-account">{account?"Member "+account.memberId.slice(1):"30-person demo"}<small>{account?(manages&&s.eventOwnerId?"Event owner":account.role==="organizer"?"Group organizer":"Group member"):"Dummy data only"}</small></span>
    {account?<button className="ghost" onClick={onSignOut}>Sign out</button>:<button className="ghost" onClick={()=>void act("reset")} disabled={busy}>Reset demo</button>}
   </nav>
   <div className="app-frame">
    <AppNavigation page={page} account={!!account} go={go}/>
    <div className="app-content">
     <header className="app-page-header">
       <p className="label">{account?"YOUR GROUP":"PRACTICE GROUP"}</p>
       <h1>{navItems.find(x=>x.id===page)?.label}</h1>
       <p>{page==="event"?(eventView==="history"?"Find past decisions and revisit archived appointments.":"Create an event, see its status and cast your vote."):page==="calendar"?(archivedCalendar?"View archived appointments in the group calendar.":"Compare eligible times and find a date that works for the group."):page==="availability"?"Tell the group when you can make it, privately.":page==="agent"?"Ask FairSlot to compare times or help find a venue.":"Rehearse votes, reminders and group rules with dummy data."}</p>
     </header>
       {page==="event"&&eventView==="current"&&<div className="app-stats" aria-label="Group at a glance">
       <div><strong>{s.config.count}</strong><span>Group members</span></div>
       <div><strong>{s.config.minimum||"None"}</strong><span>Minimum yes votes</span></div>
       <div><strong>{s.config.required.length}</strong><span>Required attendees</span></div>
       <div className="app-clock"><span>{s.realClock?"Lisbon time":"Demo clock"}</span><strong>{when(s.now)}</strong></div>
     </div>}
     {restricted&&<p className="fine app-demo-note">Invite-only dummy pilot; email, calendar connection, model and external venue search are off.</p>}
     {!restricted&&externalOff&&<p className="fine app-demo-note">Parallel event boards use manual availability and venue review. External provider integrations are temporarily off.</p>}
     {account&&s.activeEvents.length>0&&<section className="group-outbox event-board-switch" aria-label="Active event boards"><p className="label">{s.activeEvents.length} ACTIVE EVENT{ s.activeEvents.length===1?"":"S"}</p><label>Choose event<select value={s.eventId??""} disabled={busy} onChange={e=>void selectEvent(e.target.value)}>{s.activeEvents.map(e=><option key={e.id} value={e.id}>{e.title} | {e.status}</option>)}</select></label></section>}
     {error&&<p className="notice" role="alert">{error}</p>}
     <section className="app-page" hidden={page!=="event"} aria-label="Events view">
       {account&&<div className="event-switcher" role="group" aria-label="Event view">
         <button type="button" aria-pressed={eventView==="current"} onClick={()=>setEventView("current")}>Current event</button>
         <button type="button" aria-pressed={eventView==="history"} onClick={()=>setEventView("history")}>History ({s.historyCount??0})</button>
       </div>}
       {account&&<div hidden={eventView!=="history"}><EventHistory entries={s.history??[]} total={s.historyCount??0} onCurrent={()=>setEventView("current")} onCalendar={viewArchiveDate}/></div>}
       <div className="app-panel-stack" hidden={eventView!=="current"}>

   {account&&<section aria-label="Event ownership" className="group-outbox owner-card" data-new-event={canCreate}>
     <div><p className="label">{canCreate?"START HERE":"EVENT OWNER"}</p>
       {canCreate?<><h2>Bring your group together</h2><p>Create your event and add a few possible dates to get started.</p></>:<p>{s.eventOwnerId?(manages?"You own this event.":"Member "+s.eventOwnerId.slice(1)+" owns this event."):"The group organizer manages this sample event."}</p>}
     </div>
     {canStartNew&&!creating&&<button className="primary" disabled={busy} onClick={()=>setCreating(true)}>{canCreate?"Create event":"Create another event"}</button>}
     {manages&&!creating&&!futureConfirmed&&(s.eventOwnerId||p)&&!open&&(closePrompt?
       <><button disabled={busy} onClick={()=>void act("close-event")}>Yes, close event</button><button className="ghost" onClick={()=>setClosePrompt(false)}>Keep open</button></>:
       <button className="ghost" disabled={busy} onClick={()=>setClosePrompt(true)}>{s.eventOwnerId?"Close event and archive":"Close sample event"}</button>)}
   </section>}
   {(!idleWithHistory||creating)&&<>{creating&&canStartNew?<EventPanel value={{title:"",location:"",city:s.event.city,description:"",priceCents:null}} startEditing editable busy={busy} allowSearch={!externalOff&&!s.eventId}
     onDiscard={()=>setCreating(false)} save={details=>void act("create-event",{details,parallel:true,rules:{minimum:null,required:[]}})}/>:<EventPanel key={s.eventId+":"+JSON.stringify(s.event)} value={s.event} sample={!s.eventOwnerId} editable={manages&&!locked} busy={busy} allowSearch={!externalOff} save={details=>void act("details",{details})}/>}
   <div className="app-panel-stack" hidden={creating}>
   {futureConfirmed&&<p className="fine">This confirmed upcoming event remains available for cancellation. You can create another event without closing it.</p>}
   {s.eventOwnerId&&<EventDuration key={s.eventId+":"+s.durationMinutes} durationMinutes={s.durationMinutes} editable={manages&&p?.status!=="confirmed"&&p?.status!=="cancelled"} voting={!!open} busy={busy} save={durationMinutes=>void act("event-duration",{durationMinutes})}/>}
   {s.eventOwnerId&&s.eventRules&&<EventAttendanceRules key={s.eventId+":"+JSON.stringify(s.eventRules)} rules={s.eventRules} participantIds={s.eventParticipantIds??members} editable={manages&&p?.status!=="confirmed"&&p?.status!=="cancelled"} voting={!!open} busy={busy} save={rules=>void act("event-rules",{rules})}/>}
   {account&&s.eventOwnerId&&s.eventParticipantIds&&<EventParticipants key={s.eventId+":"+s.eventParticipantIds.join("|")} ids={s.eventParticipantIds} groupIds={members} ownerId={s.eventOwnerId} manages={manages} participating={participating} voting={!!open} editable={p?.status!=="confirmed"&&p?.status!=="cancelled"} busy={busy} suggestions={s.participantSuggestions??[]} save={memberIds=>void act("event-participants",{memberIds})} suggest={suggestedMemberId=>void act("participant-suggest",{suggestedMemberId})} decide={(suggestionId,approve)=>void act("participant-decision",{suggestionId,approve})}/>}
   {account&&s.eventOwnerId&&!locked&&<section aria-labelledby="candidate-heading" className="group-outbox owner-card">
     <p className="label">{!s.candidateTimes&&manages?"YOUR NEXT STEP":"SCHEDULING"}</p><h2 id="candidate-heading">Candidate times</h2>
     {s.candidateTimes?<p>Times are shown in Lisbon time. Members can mark a hard conflict or privately flag an available time as inconvenient before voting.</p>:<p>The calendar is showing sample times until the owner sets candidate times.</p>}
     {manages&&!p&&<CandidateTimes key={s.eventId+":"+(s.candidateTimes?.join("|")??"new")} initial={s.candidateTimes} busy={busy}
       save={starts=>void act("candidate-times",{starts})}/>}
   </section>}
    {account&&participating&&review&&!locked&&<section className="group-outbox availability-progress" aria-label="Group availability review">
      <p className="label">BEFORE VOTING</p>
      <h2>{review.reviewed} of {review.total} members reviewed availability</h2>
      <progress aria-label="Availability review progress" max={review.total} value={review.reviewed}/>
      <p>{review.pending?review.pending+" still need to review the candidate times.":"Everyone has reviewed the candidate times."} Unreviewed availability is provisional, not confirmed attendance.</p>
      {!manages&&ownReview?.reviewed&&<p>Your review is recorded. Wait for the event owner to open voting.</p>}
      <button className={needsReview?"primary":"ghost"} onClick={()=>go("availability")}>{needsReview?"Review my availability":"My availability"}</button>
    </section>}
    {participating&&!creating&&!locked&&!canCreate&&(!account||!s.eventOwnerId||s.candidateTimes)&&(!review||manages)&&<section className="next-action-card" aria-label="Next step">
      <div><p className="label">YOUR NEXT STEP</p><h2>{manages?"Choose a time":ownReview?.reviewed?"Wait for the owner to open voting":"Share your availability"}</h2>
      <p>{manages?"Compare the calendar or ask the agent, then decide when to open voting.":ownReview?.reviewed?"You have reviewed the candidate times. You can update your answers until a vote opens.":"Mark the dates that work for you, and flag anything inconvenient."}</p></div>
      <div className="actions">{manages?<><button className="primary" onClick={()=>go("calendar")}>Review calendar</button><button className="ghost" onClick={()=>go("agent")}>Ask the agent</button></>:<button className="primary" onClick={()=>go("availability")}>My availability</button>}</div>
    </section>}
    <section className="decision" aria-labelledby="group-vote">
       <div className="decision-top"><p className="label">VOTING</p><span className="stamp" data-state={p?.status??"draft"}>{p?.status==="open"?"proposed":p?.status??"draft"}</span></div>
       <h2 id="group-vote">Vote on this event</h2>
       <div className="status" role="status">
         {!p?<><b>No proposal yet</b><span>Pick an eligible slot to open a vote.</span></>:<>
          <b>{p.status==="confirmed"?"Event confirmed":p.status==="cancelled"?"Event cancelled":when(p.start)}</b><span>{p.durationMinutes} minutes</span>
          {p.replaces&&<span>Replacement venue checked by the organizer; new vote.</span>}
          {p.minimum>0&&<progress aria-label="Approval progress" max={p.minimum} value={Math.min(p.yes,p.minimum)}/>}<span>{p.yes} yes / {p.minimum||"no minimum"} required · {p.no} no · {p.pending} pending</span>
          {p.status==="open"&&<span>{p.requiredPending?String(p.requiredPending)+(p.requiredPending===1?" required attendee still needs to approve.":" required attendees still need to approve."):p.requiredCount?"All required attendees approved.":"No required participants."}</span>}
          <span>{p.status==="open"?"Vote by "+when(p.deadline):p.status==="stale"?"Event details or availability changed. Old votes cannot be reused.":p.status==="expired"?"Deadline passed. Start a new proposal.":p.status==="declined"?"A required attendee declined. Pick another time.":p.status==="cancelled"?"Previous approvals and reminders no longer apply.":"No real calendar invitation was created."}</span>
         </>}
       </div>
       {!account&&<label className="member">Simulate a participant <select value={id} onChange={e=>setId(e.target.value)}>{s.members.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>}
       {!restricted&&<label className="reminder-choice"><input type="checkbox" checked={selected?.reminders??false} disabled={busy||!selected} onChange={e=>void act("preference",{memberId:id,enabled:e.target.checked})}/> Receive vote reminders (dummy)</label>}
       {receipt&&<div className="vote-receipt" data-choice={receipt.choice} data-active={p?.status==="open"||p?.status==="confirmed"} role="status">
         <span className="vote-receipt-icon" aria-hidden="true">{receipt.choice==="yes"?"✓":"–"}</span>
         <div><strong>{p?.status==="open"?"Your vote is recorded":"Your vote on this proposal"}: {receipt.choice==="yes"?"Yes":"No"}</strong>
         <p>{p?.status==="open"?"You’ve responded. Wait for the group decision.":p?.status==="confirmed"?"This vote belongs to the confirmed proposal.":"This proposal ended. Your previous vote will not count toward a new one."}</p></div>
       </div>}
       {open&&s.myOverlap&&participating&&!receipt&&<p className="vote-conflict" role="status">This time overlaps {s.myOverlap.events.length===1?"another confirmed reservation":s.myOverlap.events.length+" confirmed reservations"}. You can still vote yes after reviewing the warning.</p>}
       {open&&<>{participating&&!receipt&&<div className="actions">
         {hasConflict&&<p className="vote-conflict" role="status">You marked this time unavailable. You can vote no, or review your availability first.</p>}
         <button className="primary" disabled={busy||hasConflict} onClick={voteYes}>Yes, I can go</button>
         <button disabled={busy} onClick={()=>void act("vote",{proposalId:open.id,memberId:id,vote:"no"})}>No, I cannot go</button>
         {!account&&<button className="ghost" disabled={busy} onClick={()=>void act("simulate")}>Simulate 10 optional yes votes</button>}
       </div>}{(manages||!account)&&<div className="actions confirm-line">
         {manages&&<button className="primary" disabled={busy||!open.ready} onClick={confirmEvent}>Confirm event</button>}
         {!account&&<button className="ghost" disabled={busy} onClick={()=>void act("conflict",{slotId:open.slotId})}>Simulate a late conflict</button>}
       </div>}</>}
       {account&&participating&&s.eventOwnerId&&p?.status==="confirmed"&&<CalendarExport key={p.id} proposalId={p.id} durationMinutes={s.durationMinutes} eventId={s.eventId??undefined}/>}{manages&&p&&(p.status==="open"||p.status==="confirmed")&&<div className="actions cancel-actions">{cancelPrompt?<><button disabled={busy} onClick={()=>void act("cancel",{proposalId:p.id})}>Yes, cancel event</button><button className="ghost" onClick={()=>setCancelPrompt(false)}>Keep event</button></>:<button className="ghost" onClick={()=>setCancelPrompt(true)}>Cancel event</button>}</div>}
       <footer className="fine">{account?(restricted?"Your vote is tied to your signed-in dummy account. Mark your own availability for this rehearsal.":"Your vote is tied to your dummy account. Your availability choices apply to this event."):"Synthetic members only. This control is not a sign-in or identity check."}</footer>
    </section>
   {manages&&s.roundSummary&&<RoundSummary summary={s.roundSummary}/>}
   {account&&<details className="group-outbox install-guide"><summary>Use FairSlot on your phone</summary>
     <p>Open your invite-only HTTPS link on your phone. On iPhone, use Safari’s Share menu and choose Add to Home Screen; on Android, use the browser menu and choose Install app or Add to Home screen if available.</p>
     <p className="fine">This opens FairSlot like an app, not an App Store download. You still need the server connection to view and vote on events.</p>
   </details>}
   {!externalOff&&p?.status==="confirmed"&&manages&&<CalendarNoticePanel key={p.id} api={api} proposalId={p.id} linked={s.noticeLinked} refresh={setState}/>}
   {!externalOff&&p?.status==="cancelled"&&manages&&<CancellationAlternatives key={p.id} api={api} proposalId={p.id}/>}
   {!externalOff&&p?.status==="cancelled"&&<SuggestionPanel options={s.alternatives} busy={busy} canPick={manages} pick={candidateId=>void act("alternative",{candidateId})}/>}
   {!externalOff&&p?.status==="cancelled"&&manages&&<WebReplacementSearch key={p.id+":"+s.revision} api={api} revision={s.revision} proposalId={p.id} event={s.event} count={s.participantCount}/> }
   {p?.status==="cancelled"&&manages&&<VenueRecovery key={p.id} event={s.event} count={s.participantCount}
    originalTime={when(p.start)} slotEligible={s.slots.some(slot=>slot.id===p.slotId)} busy={busy}
    propose={(details,check)=>void act("replacement-propose",{proposalId:p.id,details,check})}/>}
   {p?.status==="cancelled"&&manages&&(manualFor===p.id?
    <EventPanel key={p.id} value={{title:"",location:"",city:s.event.city,description:"",priceCents:null}} editable busy={busy} startEditing allowSearch={!externalOff}
      onDiscard={()=>setManualFor(null)} save={details=>{setManualFor(null);void act("replacement-details",{details,proposalId:p.id});}}/>:
    <button className="ghost" disabled={busy} onClick={()=>setManualFor(p.id)}>Start a separate replacement draft</button>)}</div></>}
       </div>
    </section>
    <section className="app-page" hidden={page!=="calendar"} aria-label="Calendar view">
    {calendarFocus&&<button className="ghost" onClick={()=>setCalendarFocus(null)}>Back to current calendar</button>}
    {idleWithHistory&&!calendarFocus&&<section className="next-action-card"><div><h2>No active event</h2><p>Your archived appointments remain on the calendar. Create a new event to compare new candidate times.</p></div><button className="primary" onClick={()=>go("event")}>Go to Events</button></section>}
    {!archivedCalendar&&account&&review&&review.pending>0&&!locked&&<p className="review-warning" role="status">{review.reviewed}/{review.total} members reviewed availability. Rankings include provisional availability; the owner may open a vote, but final confirmation still requires the voting rules.</p>}
   <WeekCalendar key={s.eventId+"|"+(s.candidateTimes?.join("|")??"sample")+"|"+(calendarFocus??"current")} anchor={calendarFocus??undefined} historyOnly={archivedCalendar} state={s} canPropose={!archivedCalendar&&manages&&!busy&&!locked} onPropose={slotId=>void act("propose",{slotId})} onSelectEvent={eventId=>void selectEvent(eventId)}/>
   {!archivedCalendar&&manages&&!locked&&earliest&&recommended&&<TradeoffComparison id="board-tradeoffs"
    baseline={{label:"Earliest eligible",slot:fromBoardSlot(earliest),action:"Open vote for earliest time"}}
    options={[{label:"Recommended",slot:fromBoardSlot(recommended),action:"Open vote for recommendation"}]} onChoose={busy?undefined:slotId=>void act("propose",{slotId})}
    context="Compare the earliest feasible time with the fairness recommendation before opening a vote. FairSlot minimizes the highest individual burden first; the owner makes the final choice."/>}

    {!archivedCalendar&&<section className="board" aria-labelledby="group-slots">
      <h2 id="group-slots">All eligible times</h2>
      <p>Ranking balances inconvenience after checking required attendees and available headcount. Availability alone is not consent.</p>
      {s.slots.length>0?<ul className="slots">{s.slots.map(slot=><li key={slot.id}><div>
        <strong>{when(slot.start)} {slot.id===s.recommendation&&<span className="small-tag">RECOMMENDED</span>}</strong>
        <small>{slot.available} available · {slot.peak} highest individual total · {slot.added} projected new burden</small>
      </div>{manages&&<button className={slot.id===s.recommendation?"primary":"ghost"} disabled={busy||locked}
        onClick={()=>void act("propose",{slotId:slot.id})} aria-label={"Propose "+slot.id}>Open vote</button>}</li>)}</ul>:
      <p role="status">No remaining slot meets the group rules. {account?"The event owner can review the candidate times or close the event.":"Reset the demo to start a new round."}</p>}
      {!account&&<details className="admin-options"><summary>Group rules</summary>
        <form onSubmit={e=>{e.preventDefault();void act("configure",{config:settings});}}>
         <div className="rule-fields">
           <label>Group size <select value={settings.count} disabled={locked||busy} onChange={e=>{
             const count=Number(e.target.value);
             setSettings({...settings,count,minimum:Math.min(count,settings.minimum),required:settings.required.filter(m=>Number(m.slice(1))<=count)});
           }}>{Array.from({length:11},(_,i)=><option key={i}>{20+i}</option>)}</select></label>
           <label>Minimum yes votes (0 = no minimum) <input type="number" min={0} max={settings.count} required value={settings.minimum} disabled={locked||busy} onChange={e=>setSettings({...settings,minimum:Number(e.target.value)})}/></label>
           <label>Hours to vote <input type="number" min={6} max={72} required value={settings.hours} disabled={locked||busy} onChange={e=>setSettings({...settings,hours:Number(e.target.value)})}/></label>
         </div>
         <fieldset disabled={locked||busy}><legend>Required attendees</legend><div className="member-checks">
          {members.map(m=><label key={m}><input type="checkbox" checked={settings.required.includes(m)} onChange={e=>
            setSettings({...settings,required:e.target.checked?[...settings.required,m]:settings.required.filter(x=>x!==m)})}/> Member {m.slice(1)}</label>)}</div></fieldset>
         <button disabled={busy||locked}>Save rules</button>
        </form></details>}
    </section>}
    </section>
    {account&&<section className="app-page" hidden={page!=="availability"} aria-label="Availability view">
     {!participating?<section className="next-action-card"><h2>Not invited to this event</h2><p>Only invited participants can submit availability or vote.</p><button className="primary" onClick={()=>go("event")}>Go to Events</button></section>:idleWithHistory?<section className="next-action-card"><div><h2>No active event</h2><p>Availability review starts when an event owner saves candidate times.</p></div><button className="primary" onClick={()=>go("event")}>Go to Events</button></section>:<section className="group-outbox availability-card">
      <h2>My availability</h2>
      <p>Tick Available if you can attend. Tick Prefer another time if you can attend but would rather not.</p>
       {account&&<><p className="fine">Only you can see your choices. Changing availability for a proposed time resets the vote. Preferences are locked while voting.</p><ul className="slots private-slots availability-list">{s.myAvailability?.map(slot=><li key={slot.slotId}><div className="availability-time"><strong>{when(slot.start)}</strong></div><label className="availability-control"><input type="checkbox" aria-label={"Available on "+when(slot.start)} checked={slot.available} disabled={busy||p?.status==="confirmed"} onChange={e=>void act("availability",{slotId:slot.slotId,available:e.target.checked})}/> Available{slot.calendarBusy?" · busy on Google":""}</label>{s.candidateTimes&&<label className="availability-control"><input type="checkbox" aria-label={"Prefer another time than "+when(slot.start)} checked={slot.inconvenient} disabled={busy||locked||!slot.available||slot.calendarBusy} onChange={e=>void act("inconvenience",{slotId:slot.slotId,inconvenient:e.target.checked})}/> Prefer another time</label>}</li>)}</ul></>}
       {ownReview&&!locked&&<div className="availability-submit">
         <p>{ownReview.reviewed?"Availability reviewed. Changing a choice will ask you to review again.":"Check the dates above, then confirm that you have reviewed your availability. This is not a vote."}</p>
         <button className="primary" disabled={busy||ownReview.reviewed} onClick={()=>void act("availability-review",{reviewKey:ownReview.key})}>{ownReview.reviewed?"Availability reviewed":"Submit availability review"}</button>
       </div>}
       {account&&!externalOff&&<CalendarTools disabled={busy||p?.status==="confirmed"} refresh={async()=>setState(await fetchGroup(api,undefined,s.eventId??undefined))}/>}
     </section>}
    </section>}
    <section className="app-page" hidden={page!=="agent"} aria-label="Agent view">
    {account&&review&&review.pending>0&&!locked&&<p className="review-warning" role="status">{review.reviewed}/{review.total} availability reviews received. The agent can compare provisional options; it cannot assume attendance.</p>}
   {idleWithHistory?<section className="next-action-card"><div><h2>No active event</h2><p>The agent compares candidate times for an active event. Create one first.</p></div><button className="primary" onClick={()=>go("event")}>Go to Events</button></section>:<PlannerPanel key={s.eventId??"sample"} signedIn={!!account} revision={s.revision} eventId={s.eventId??undefined} durationMinutes={s.durationMinutes}
     onPropose={(!account||s.eventOwnerId===account.memberId)&&!busy&&!locked?slotId=>void act("propose",{slotId}):undefined}/>}
   {!idleWithHistory&&!externalOff&&manages&&<PlaceFinder api={api}/>}
    </section>
    {!account&&<section className="app-page" hidden={page!=="tools"} aria-label="Tools view">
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
    </section>}
   </div>
  </div>
  {overlapPrompt&&<OverlapDialog title={overlapPrompt.title} lines={overlapPrompt.lines} back={()=>setOverlapPrompt(null)} proceed={()=>{const pending=overlapPrompt;setOverlapPrompt(null);void act(pending.type,{proposalId:pending.proposalId,overlapAck:pending.key,...(pending.type==="vote"?{memberId:id,vote:"yes"}:{})});}}/>}
 </main>;
}

function CandidateTimes({initial,busy,save}:{initial:string[]|null;busy:boolean;save:(starts:string[])=>void}){
 const [values,setValues]=useState(initial??["",""]);
 return <form className="event-form" onSubmit={e=>{e.preventDefault();save(values);}}>
   <p className="full fine">Enter two to six distinct Lisbon times. Saving a different set clears availability and inconvenience marks for the previous times. The calendar uses Lisbon time.</p>
   {values.map((value,i)=><label key={i}>Candidate {i+1}<input type="datetime-local" value={value}
    required disabled={busy} onChange={e=>setValues(values.map((v,j)=>j===i?e.target.value:v))}/></label>)}
   <div className="actions full">
    <button type="submit" className="primary" disabled={busy}>Save candidate times</button>
    <button type="button" className="ghost" disabled={busy||values.length>=6} onClick={()=>setValues([...values,""])}>Add a time</button>
    <button type="button" className="ghost" disabled={busy||values.length<=2} onClick={()=>setValues(values.slice(0,-1))}>Remove last time</button>
   </div>
 </form>;
}

function RoundSummary({summary}:{summary:NonNullable<GroupSnapshot["roundSummary"]>}){
 const {status,participants,responses,minimumYes,requiredApprovalsMissing,dummyRemindersPrepared,
   replacementAtOriginalTime}=summary;
 const real=summary.clock==="real";
 const minutes="elapsedMinutesToConfirmation" in summary?summary.elapsedMinutesToConfirmation:summary.simulatedMinutesToConfirmation;
 function download(){
   const url=URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)+"\n"],{type:"application/json"}));
   const a=document.createElement("a");a.href=url;a.download="fairslot-round-summary.json";a.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const elapsed=minutes==null?"Not confirmed":real?Math.round(minutes*10)/10+" minutes":
   minutes%60===0?minutes/60+" demo hours":minutes+" demo minutes";
 return <section className="group-outbox" aria-labelledby="round-summary">
   <h2 id="round-summary">Round summary</h2>
   <p>{participants} participants · {status} · {responses.yes} yes / {minimumYes||"no minimum"} needed · {responses.no} no · {responses.pending} pending</p>
   <p>{requiredApprovalsMissing} required approvals missing · {dummyRemindersPrepared} dummy reminders prepared
    {replacementAtOriginalTime?" · Replacement at the original time":""}</p>
   <p>Time to first confirmation: {elapsed}. {real?"Measured from opening the vote.":"Uses the simulated clock, not real elapsed time."}</p>
   <button className="ghost" onClick={download}>Download aggregate JSON</button>
 </section>;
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

