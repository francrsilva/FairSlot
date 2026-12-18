import React,{useState} from "react";
import type {GroupSnapshot} from "./group";
const tz="Europe/Lisbon";
const DAY=86400000;
const dayKey=new Intl.DateTimeFormat("en-CA",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit"});
const label=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",weekday:"short"});
const date=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"numeric",month:"short"});
const month=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",month:"long",year:"numeric"});
const time=new Intl.DateTimeFormat("en-GB",{timeZone:tz,hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function dateKey(iso:string){
 const parts=Object.fromEntries(dayKey.formatToParts(new Date(iso)).map(x=>[x.type,x.value]));
 return parts.year+"-"+parts.month+"-"+parts.day;
}
function monday(iso:string){
 const d=new Date(dateKey(iso)+"T00:00:00Z");
 return d.getTime()-((d.getUTCDay()+6)%7)*DAY;
}
const names:Record<string,string>={open:"Proposed",confirmed:"Confirmed",cancelled:"Cancelled",stale:"Changed",declined:"Declined",expired:"Expired"};
export function WeekCalendar({state,canPropose,onPropose}:{state:GroupSnapshot;canPropose:boolean;onPropose:(id:string)=>void}){
 const [week,setWeek]=useState(0);
 const start=monday(state.proposal?.start??state.slots[0]?.start??state.now)+week*7*DAY;
 const days=Array.from({length:7},(_,i)=>new Date(start+i*DAY));
 const keys=days.map(d=>d.toISOString().slice(0,10));
 const proposal=state.proposal;
 const slots=state.slots.filter(s=>s.id!==proposal?.slotId&&keys.includes(dateKey(s.start)));
 const visible=proposal&&keys.includes(dateKey(proposal.start))?proposal:null;
 const at=(s:string)=>time.format(new Date(s));
 const rows=[...new Set(["09:00","12:00","15:00","18:00",...slots.map(s=>at(s.start)),...(visible?[at(visible.start)]:[])])].sort();
 return <section className="week-panel" aria-labelledby="calendar-title">
   <div className="week-toolbar"><div><p className="home-kicker">Week view · Lisbon</p><h2 id="calendar-title">{month.format(days[0]!)}</h2></div>
    <div className="week-nav"><button type="button" className="ghost" aria-label="Previous week" onClick={()=>setWeek(w=>w-1)}>‹</button>
     <button type="button" className="ghost" onClick={()=>setWeek(0)}>Current round</button>
     <button type="button" className="ghost" aria-label="Next week" onClick={()=>setWeek(w=>w+1)}>›</button></div>
   </div>
   <div className="week-scroll" tabIndex={0} aria-label="Weekly time grid, scroll horizontally if needed">
    <table className="week-table"><caption className="visually-hidden">Available and proposed times, {date.format(days[0]!)} to {date.format(days[6]!)}</caption>
    <thead><tr><th scope="col">Time</th>{days.map((d,i)=><th key={keys[i]} scope="col"><span>{label.format(d)}</span><strong>{date.format(d)}</strong></th>)}</tr></thead>
    <tbody>{rows.map(hour=><tr key={hour}><th scope="row">{hour}</th>{keys.map(key=><td key={key}>
      {visible&&dateKey(visible.start)===key&&at(visible.start)===hour&&<div className="week-event" data-state={visible.status}><strong>{state.event.title}</strong><small>{names[visible.status]??visible.status}</small></div>}
      {slots.filter(s=>dateKey(s.start)===key&&at(s.start)===hour).map(s=><button key={s.id} type="button" className="week-event" disabled={!canPropose}
       data-state={s.id===state.recommendation?"recommended":"eligible"} onClick={()=>onPropose(s.id)}
       aria-label={"Propose "+key+" at "+hour}><strong>{s.id===state.recommendation?"Fairest option":"Available"}</strong><small>{s.available} available</small></button>)}
    </td>)}</tr>)}</tbody></table>
   </div>
   {!visible&&!slots.length&&<p className="fine">No eligible times in this week.</p>}
 </section>;
}
