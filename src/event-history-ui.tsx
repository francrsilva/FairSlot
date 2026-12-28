import React,{useState} from "react";
import type {ArchivedEvent} from "./group";import {CalendarExport} from "./calendar-export-ui";

const date=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>date.format(new Date(iso));
const euro=new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR"});
export function archiveStatus(status:ArchivedEvent["status"]){
 return status==="confirmed"?"Confirmed":status==="cancelled"?"Cancelled":status==="stale"?"Event changed":status==="declined"?"Declined":status==="expired"?"Vote expired":"Closed draft";
}
export function EventHistory({entries,total,onCurrent,onCalendar}:{entries:ArchivedEvent[];total:number;onCurrent:()=>void;onCalendar:(start:string)=>void}){
 const [filter,setFilter]=useState<"all"|"confirmed"|"cancelled"|"unconfirmed">("all");
 const [search,setSearch]=useState("");
 const query=search.trim().toLowerCase();
 const found=entries.filter(e=>(filter==="all"||(filter==="unconfirmed"?e.status!=="confirmed"&&e.status!=="cancelled":e.status===filter))&&
   (!query||[e.details.title,e.details.location,e.details.city].some(x=>x.toLowerCase().includes(query))));
 return <section className="group-outbox history-panel" aria-label="Event history">
  <p className="label">GROUP ARCHIVE</p><h2>Event history</h2>
  <p>Revisit closed events and cancelled appointments replaced by a new venue. These records are read-only; confirmed does not mean attendance has been verified.</p>
  {!total?<div className="history-empty"><strong>No archived events yet</strong><p>When an owner closes a member-created event, its outcome appears here.</p><button className="primary" onClick={onCurrent}>Back to current event</button></div>:<>
   <div className="history-filters">
    <label>Search events<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Title, venue or city"/></label>
    <label>Status<select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">All outcomes</option><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="unconfirmed">Not confirmed</option></select></label>
   </div>
   <p role="status" className="fine">{found.length} shown · {total} archived{total>entries.length?" · latest "+entries.length+" loaded":""}</p>
   {!found.length?<p>No events match this filter.</p>:<div className="history-grid">{found.map(e=><article className="history-card" key={e.id}>
      <div className="history-card-top"><span className="stamp" data-state={e.status}>{archiveStatus(e.status)}</span><span className="fine">Member {e.ownerId.slice(1)}</span></div>
      <h3>{e.details.title}</h3>
      <p className="history-location">{e.details.location} · {e.details.city}</p>
      <p className="history-date">{e.start?(e.status==="confirmed"?"Scheduled for ":e.status==="cancelled"?"Cancelled time: ":"Proposed for ")+when(e.start):"No time selected"}</p>
      <p className="fine">{e.details.priceCents===null?"Price not set":e.details.priceCents===0?"Free":euro.format(e.details.priceCents/100)+" per person"}</p>
      <p>{e.details.description}</p>
      {e.reason==="replacement"&&<p className="fine">Cancelled before a new replacement draft or vote.</p>}
      {e.votes&&<p className="fine">Final vote tally: {e.votes.yes} yes, {e.votes.no} no, {e.votes.pending} pending. {e.votes.minimum?e.votes.minimum+" yes votes required.":"No minimum attendance."}</p>}
      <p className="fine">Archived {when(e.archivedAt)}{e.clock==="simulated"?" (demo clock)":""}</p>
      {e.status==="confirmed"&&e.proposalId&&<CalendarExport proposalId={e.proposalId} durationMinutes={e.durationMinutes}/>}{e.start&&(e.status==="confirmed"||e.status==="cancelled")&&<button className="ghost" onClick={()=>onCalendar(e.start!)}>View in calendar</button>}
    </article>)}</div>}
   </>}
 </section>;
}