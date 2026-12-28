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
export function WeekCalendar({state,canPropose,onPropose,onSelectEvent,anchor,historyOnly=false}:{state:GroupSnapshot;canPropose:boolean;onPropose:(id:string)=>void;onSelectEvent?:(eventId:string)=>void;anchor?:string;historyOnly?:boolean}){
 const [week,setWeek]=useState(0);
 const activeAnchor=state.proposal?.start??(state.eventOwnerId?state.slots[0]?.start:undefined);
 const historyAnchor=state.history?.find(e=>e.status==="confirmed"&&e.start)?.start??state.history?.find(e=>e.start)?.start;
 const start=monday(anchor??activeAnchor??historyAnchor??state.slots[0]?.start??state.now)+week*7*DAY;
 const days=Array.from({length:7},(_,i)=>new Date(start+i*DAY));
 const keys=days.map(d=>d.toISOString().slice(0,10));
 const proposal=historyOnly?null:state.proposal;
 const slots=(historyOnly?[]:state.slots).filter(s=>s.id!==proposal?.slotId&&keys.includes(dateKey(s.start)));
 const visible=proposal&&keys.includes(dateKey(proposal.start))?proposal:null;
 const at=(s:string)=>time.format(new Date(s));
 const interval=(s:string,minutes:number)=>at(s)+" to "+at(new Date(Date.parse(s)+minutes*60000).toISOString());
 const others=state.activeEvents.filter(e=>e.id!==state.eventId&&e.start&&keys.includes(dateKey(e.start)));
 const archived=(state.history??[]).filter(e=>e.start&&(e.status==="confirmed"||e.status==="cancelled")&&keys.includes(dateKey(e.start)));
 const agenda=[
  ...(visible?[{kind:"proposal" as const,start:visible.start,data:visible}]:[]),
  ...others.map(e=>({kind:"other" as const,start:e.start!,data:e})),
  ...archived.map(e=>({kind:"archive" as const,start:e.start!,data:e})),
  ...slots.map(e=>({kind:"slot" as const,start:e.start,data:e}))
 ].sort((a,b)=>a.start.localeCompare(b.start));
 const rows=[...new Set(["09:00","12:00","15:00","18:00",...slots.map(s=>at(s.start)),...archived.map(e=>at(e.start!)),...others.map(e=>at(e.start!)),...(visible?[at(visible.start)]:[])])].sort();
 return <section className="week-panel" aria-labelledby="calendar-title">
   <div className="week-toolbar"><div><p className="home-kicker">Week view · Lisbon</p><h2 id="calendar-title">{month.format(days[0]!)}</h2></div>
    <div className="week-nav"><button type="button" className="ghost" aria-label="Previous week" onClick={()=>setWeek(w=>w-1)}>‹</button>
     <button type="button" className="ghost" onClick={()=>setWeek(0)}>{anchor?"Selected week":historyOnly?"Recent events":"Current round"}</button>
     <button type="button" className="ghost" aria-label="Next week" onClick={()=>setWeek(w=>w+1)}>›</button></div>
   </div>
   <div className="mobile-agenda" aria-label="Weekly agenda">
     <p className="agenda-caption">{date.format(days[0]!)} to {date.format(days[6]!)}</p>
     {agenda.map(item=>{
       if(item.kind==="proposal"){
        const p=item.data;
        return <article className="agenda-card" data-state={p.status} key={"proposal-"+p.id}>
         <div><strong>{state.event.title}</strong><span>{label.format(new Date(dateKey(p.start)+"T00:00:00Z"))}, {date.format(new Date(dateKey(p.start)+"T00:00:00Z"))} at {interval(p.start,p.durationMinutes)}</span><small>{names[p.status]??p.status}</small></div>
        </article>;
       }
       if(item.kind==="other"){
        const e=item.data;return <article className="agenda-card" data-state={e.status} key={e.id}><div><strong>{e.title}</strong><span>{label.format(new Date(dateKey(item.start)+"T00:00:00Z"))}, {date.format(new Date(dateKey(item.start)+"T00:00:00Z"))} at {interval(item.start,e.durationMinutes)}</span><small>{names[e.status]??e.status} | Other event</small></div>{onSelectEvent&&<button type="button" className="ghost" onClick={()=>onSelectEvent(e.id)}>View event</button>}</article>;
       }
       if(item.kind==="archive"){
        const e=item.data;
        return <article className="agenda-card archived-calendar-event" data-state={e.status} key={e.id}>
         <div><strong>{e.details.title}</strong><span>{label.format(new Date(dateKey(item.start)+"T00:00:00Z"))}, {date.format(new Date(dateKey(item.start)+"T00:00:00Z"))} at {interval(item.start,e.durationMinutes)}</span><small>Archived · {names[e.status]} · {e.details.location}</small></div>
        </article>;
       }
       const s=item.data;
       return <article className="agenda-card" data-state={s.id===state.recommendation?"recommended":"eligible"} key={s.id}>
        <div><strong>{label.format(new Date(dateKey(s.start)+"T00:00:00Z"))}, {date.format(new Date(dateKey(s.start)+"T00:00:00Z"))} at {interval(s.start,state.durationMinutes)}</strong>
        <span>{s.id===state.recommendation?"Recommended time":"Eligible time"} · {s.available} available</span></div>
        {canPropose&&<button type="button" className={s.id===state.recommendation?"primary":"ghost"} onClick={()=>onPropose(s.id)}
         aria-label={"Propose "+dateKey(s.start)+" at "+at(s.start)}>Open vote</button>}
       </article>;
     })}
   </div>

   <div className="week-scroll" tabIndex={0} aria-label="Weekly time grid, scroll horizontally if needed">
    <table className="week-table"><caption className="visually-hidden">Available and proposed times, {date.format(days[0]!)} to {date.format(days[6]!)}</caption>
    <thead><tr><th scope="col">Time</th>{days.map((d,i)=><th key={keys[i]} scope="col"><span>{label.format(d)}</span><strong>{date.format(d)}</strong></th>)}</tr></thead>
    <tbody>{rows.map(hour=><tr key={hour}><th scope="row">{hour}</th>{keys.map(key=><td key={key}>
      {visible&&dateKey(visible.start)===key&&at(visible.start)===hour&&<div className="week-event" data-state={visible.status}><strong>{state.event.title}</strong><small>{interval(visible.start,visible.durationMinutes)} | {names[visible.status]??visible.status}</small></div>}
      {others.filter(e=>dateKey(e.start!)===key&&at(e.start!)===hour).map(e=><button type="button" className="week-event" key={e.id} data-state={e.status} disabled={!onSelectEvent} onClick={()=>onSelectEvent?.(e.id)} aria-label={"View event "+e.title}><strong>{e.title}</strong><small>{interval(e.start!,e.durationMinutes)} | {names[e.status]??e.status}</small></button>)}
      {archived.filter(e=>dateKey(e.start!)===key&&at(e.start!)===hour).map(e=><div key={e.id} className="week-event archived-calendar-event" data-state={e.status}><strong>{e.details.title}</strong><small>{interval(e.start!,e.durationMinutes)} | Archived · {names[e.status]}</small></div>)}
      {slots.filter(s=>dateKey(s.start)===key&&at(s.start)===hour).map(s=><button key={s.id} type="button" className="week-event" disabled={!canPropose}
       data-state={s.id===state.recommendation?"recommended":"eligible"} onClick={()=>onPropose(s.id)}
       aria-label={"Propose "+key+" at "+hour}><strong>{s.id===state.recommendation?(state.candidateTimes?"Ranked first":"Fairest option"):"Available"}</strong><small>{interval(s.start,state.durationMinutes)} | {s.available} available</small></button>)}
    </td>)}</tr>)}</tbody></table>
   </div>
   {archived.length>0&&<p className="fine">Archived appointments are read-only history, not candidate times or automatic availability blocks.</p>}{!visible&&!slots.length&&!archived.length&&!others.length&&<p className="fine">{historyOnly?"No archived appointments this week.":"No eligible times in this week."}</p>}
 </section>;
}
