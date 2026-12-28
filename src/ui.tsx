import React,{useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {LargeGroup} from "./group-ui";
import {AccountPage} from "./account-ui";
import type {Snapshot,SlotCard} from "./domain";

const api="/api/v1/demo";
const zone="Europe/Lisbon";
const weekday=new Intl.DateTimeFormat("en-GB",{timeZone:zone,weekday:"long"});
const monthDay=new Intl.DateTimeFormat("en-GB",{timeZone:zone,month:"short",day:"numeric"});
const time=new Intl.DateTimeFormat("en-GB",{timeZone:zone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const day=(start:string)=>weekday.format(new Date(start));
const date=(start:string)=>monthDay.format(new Date(start));
const clock=(start:string)=>time.format(new Date(start));
const when=(slot:Pick<SlotCard,"start"|"duration">)=>day(slot.start)+" "+date(slot.start)+" at "+clock(slot.start);
async function request(path="",body?:Record<string,unknown>):Promise<Snapshot>{
  const response=await fetch(api+path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
  const payload=await response.json();
  if(!response.ok)throw new Error(typeof payload.error==="string"?payload.error:"Request failed");
  return payload as Snapshot;
}
function Tally({n}:{n:number}){
  return <span className="tally" aria-hidden="true">
    {Array.from({length:Math.min(n,12)},(_,i)=><i key={i}/>)}
    {n>12&&<span>+</span>}
  </span>;
}
function Candidate({slot,kind}:{slot?:SlotCard;kind:"baseline"|"fair"}){
  return <article className={"candidate "+kind}>
    <p className="label">{kind==="fair"?"FairSlot pick":"First available"}</p>
    {slot?<><h3>{day(slot.start)}</h3><div className="calendar-date">{date(slot.start)} <span aria-hidden="true">/</span> {clock(slot.start)}</div>
      <dl className="measure">
        <div><dt>Highest individual total</dt><dd><Tally n={slot.peakBurden}/><strong>{slot.peakBurden}</strong></dd></div>
        <div><dt>New points this week</dt><dd><strong>{slot.inconvenience}</strong></dd></div>
      </dl></>:<p className="empty">No available slot.</p>}
  </article>;
}
function why(first?:SlotCard,pick?:SlotCard){
  if(!first||!pick)return "No option meets everyone’s hard availability. Try another week or add more times.";
  if(first.id===pick.id)return "The earliest free slot also places the least burden under this rule.";
  if(first.peakBurden>pick.peakBurden)
    return day(pick.start)+" lowers the highest individual total from "+first.peakBurden+" to "+pick.peakBurden+
      (first.inconvenience===pick.inconvenience?", without adding more inconvenience overall.":".");
  return day(pick.start)+" adds fewer inconvenience points this week, with the same highest individual total.";
}
function App(){
  const [s,setState]=useState<Snapshot|null>(null);
  const [member,setMember]=useState("alex");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{request().then(setState).catch((e:unknown)=>setError(String(e)));},[]);
  const mutate=async(action:string,data:Record<string,unknown>={})=>{
    if(!s||busy)return;
    setBusy(true);setError("");
    try{setState(await request("/"+action,{revision:s.revision,...data}));}
    catch(e){setError(e instanceof Error?e.message:String(e));try{setState(await request());}catch{/* preserve original failure */}}
    finally{setBusy(false);}
  };
  if(!s)return <main className="shell"><h1>FairSlot</h1><p role="status">{error||"Loading fairness history…"}</p></main>;
  const pick=s.slots.find(x=>x.id===s.fairnessId), first=s.slots.find(x=>x.id===s.baselineId);
  const p=s.proposal, active=p?.status==="open"?p:null, confirmed=s.booking;
  const activeSlot=s.slots.find(x=>p?.slotId===x.id);
  const roundState=confirmed?"Confirmed":active?"Proposed":p?.status==="declined"?"Declined":p?.status==="stale"?"Stale":"Draft";
  return <main className="shell">
    <div className="mast"><span className="mast-word">FairSlot<span>.</span></span><span className="mast-note">Recurring groups <span aria-hidden="true">/</span> Fairness history</span><a className="pilot-link" href="/?group=large">30-person sandbox</a><a className="pilot-link" href="/login">Member sign-in</a><button className="ghost" disabled={busy} onClick={()=>void mutate("reset")}>Reset demo</button></div>
    <header className="hero"><p className="label">Planning sheet № 01 <span aria-hidden="true">•</span> Synthetic data</p>
      <h1>Fairness history.</h1><p>Choose a time without asking the same person to compromise every week.</p></header>
    <div className="strap"><strong>Weekly catch-up</strong><span>4 participants</span><span>45 MIN</span><span>EUROPE / LISBON</span><span className="local">No calendar connected</span></div>
    {error&&<p className="notice" role="alert">{error}</p>}
    <div className="layout">
      <section className="board" aria-labelledby="slot-title">
        <p className="label section-no">01 / Compare</p><h2 id="slot-title">Two ways to pick a time</h2>
        <div className="compare"><Candidate slot={first} kind="baseline"/><Candidate slot={pick} kind="fair"/></div>
        <aside className="reason"><strong>Why this pick?</strong><p>{why(first,pick)}</p></aside>
        <div className="all-heading"><h3>Available times</h3><span>{s.slots.length} eligible</span></div>
        {s.slots.length>0?<ul className="slots">{s.slots.map(slot=><li key={slot.id}><div>
          <strong>{when(slot)}</strong><small>{slot.inconvenience} new {slot.inconvenience===1?"point":"points"} <span aria-hidden="true">/</span> {slot.peakBurden} highest total</small>
          </div><button className={slot.id===s.fairnessId?"primary":"ghost"} disabled={busy||!!active||!!confirmed}
          onClick={()=>void mutate("propose",{slotId:slot.id})} aria-label={"Propose "+when(slot)}>Propose</button></li>)}</ul>:
          <p>There are no times left to propose.</p>}
        <p className="fine">A point represents a soft preference that isn’t met. Fairness history shows group-level totals and never asks for calendar titles or individual reasons.</p>
      </section>
      <section className="decision" aria-labelledby="proposal-title">
        <div className="decision-top"><p className="label section-no">02 / Resolve</p><span className="stamp" data-state={roundState.toLowerCase()}>{roundState}</span></div>
        <h2 id="proposal-title">Group decision</h2>
        <div className="status" role="status">
          {confirmed?<><b>Confirmed in sandbox</b><span>{when(confirmed)}. No invitation sent.</span></>:
           active?<><b>{activeSlot?when(activeSlot):"Awaiting approval"}</b><span>{active.yes} / {s.members.length} approvals recorded.</span></>:
           p?.status==="declined"?<><b>Proposal declined</b><span>Pick an alternative from the updated list.</span></>:
           p?.status==="stale"?<><b>Availability changed</b><span>Start a new proposal. Prior votes do not carry over.</span></>:
           <><b>No proposal yet</b><span>Choose an eligible time to open a vote.</span></>}
        </div>
        {active&&<><ul className="votes" aria-hidden="true">{s.members.map((m,i)=><li key={m.id} data-voted={i<active.yes}>{String(i+1).padStart(2,"0")}</li>)}</ul>
          <label className="member">Simulate a participant
          <select value={member} onChange={e=>setMember(e.target.value)}>{s.members.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <div className="actions">
            <button disabled={busy} onClick={()=>void mutate("vote",{proposalId:active.id,memberId:member,vote:"yes"})}>Approve</button>
            <button className="ghost" disabled={busy} onClick={()=>void mutate("vote",{proposalId:active.id,memberId:member,vote:"no"})}>Decline</button>
          </div>
          <div className="actions confirm-line">
            <button className="primary" disabled={busy||active.yes!==s.members.length} onClick={()=>void mutate("confirm",{proposalId:active.id})}>Confirm slot</button>
            <button className="ghost" disabled={busy} onClick={()=>void mutate("conflict",{slotId:active.slotId})}>Simulate a late conflict</button>
          </div></>}
        <footer className="fine">Demo votes only. Confirming does not create a real event.</footer>
      </section>
    </div>
  </main>;
}

function Home(){
 return <main className="home-minimal">
  <nav className="home-nav" aria-label="Main"><a className="home-brand" href="/">FairSlot<span>.</span></a><a href="/login">Sign in</a></nav>
  <section className="home-intro">
   <p className="home-kicker">Shared scheduling</p>
   <h1>Find a time that works<br className="home-break"/> for the group.</h1>
   <p>Compare available times, share the inconvenience fairly, and find a backup when plans change.</p>
   <div className="home-actions"><a className="home-cta" href="/?group=large">Open group calendar</a><a href="/?demo=history">Try the four-person demo</a></div>
  </section>
 </main>;
}

const historyDemo=["history","ledger"].includes(new URLSearchParams(location.search).get("demo")??"");
const large=new URLSearchParams(location.search).get("group")==="large";
const access=location.pathname==="/login"?"login":location.pathname==="/register"?"register":location.pathname==="/pilot"?"pilot":null;
createRoot(document.getElementById("root")!).render(access?<AccountPage page={access}/>:large?<LargeGroup/>:historyDemo?<App/>:<Home/>);
