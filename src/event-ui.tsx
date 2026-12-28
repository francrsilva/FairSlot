import React,{useEffect,useId,useState} from "react";
import type {FormEvent} from "react";
import {replacementBlockers} from "./alternatives";
import type {EventDetails,RankedAlternative,ReplacementCheck} from "./alternatives";
import type {SearchLead} from "./tavily-search";

const euro=new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR"});
const cost=(n:number|null)=>n===null?"Price not set":n===0?"Free":euro.format(n/100)+" per person";
export function EventPanel({value,editable,busy,save,startEditing=false,onDiscard,allowSearch=true,sample=false}:{value:EventDetails;editable:boolean;busy:boolean;save:(value:EventDetails)=>void;startEditing?:boolean;onDiscard?:()=>void;allowSearch?:boolean;sample?:boolean}){
 const id=useId();
 const [edit,setEdit]=useState(startEditing);
 const [draft,setDraft]=useState(value);
 const [price,setPrice]=useState(value.priceCents===null?"":String(value.priceCents/100));
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  save({...draft,...(!allowSearch?{replacementSearch:undefined}:{}),priceCents:price.trim()===""?null:Math.round(Number(price)*100)});
  setEdit(false);
 }
 return <section className="event-sheet" aria-labelledby={id}>
   <div className="event-brief"><p className="label">{sample?"SAMPLE EVENT":startEditing?"NEW EVENT":"YOUR GROUP EVENT"}</p><h2 id={id}>{value.title||"New event"}</h2>
    <p className="event-meta">{value.location&&<span>{value.location} · {value.city}</span>}<span className="price-chip">{cost(value.priceCents)}</span></p>
    <p className="fine">{value.description}</p></div>
   {editable&&!edit&&<button className="ghost" disabled={busy} onClick={()=>setEdit(true)}>Edit event details</button>}
   {editable&&edit&&<form className="event-form" onSubmit={submit}>
    <label>Event title<input required maxLength={100} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
    <label>Location<input required maxLength={140} value={draft.location} onChange={e=>setDraft({...draft,location:e.target.value})}/></label>
    <label>City<input required maxLength={80} value={draft.city} onChange={e=>setDraft({...draft,city:e.target.value})}/></label>
    <label>Price per person (EUR)<input type="number" step=".01" min={0} max={100000} value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <label className="full">Description<textarea required maxLength={600} rows={3} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
    {allowSearch&&<fieldset className="full recovery-fields"><legend>If this appointment is cancelled</legend>
     <label><input type="checkbox" checked={!!draft.replacementSearch} onChange={e=>setDraft({...draft,
      replacementSearch:e.target.checked?{service:"",area:draft.city}:undefined})}/> Automatically look for similar places</label>
     {draft.replacementSearch&&<><p className="fine">When the organizer records a cancellation, only these two public fields go to Google Places. No automatic booking.</p>
      <label>Public service or venue type<input required maxLength={70} value={draft.replacementSearch.service}
       onChange={e=>setDraft({...draft,replacementSearch:{...draft.replacementSearch!,service:e.target.value}})}/></label>
      <label>Public neighbourhood or landmark<input required maxLength={60} value={draft.replacementSearch.area}
       onChange={e=>setDraft({...draft,replacementSearch:{...draft.replacementSearch!,area:e.target.value}})}/></label></>}
    </fieldset>}
    <div className="actions full"><button className="primary" type="submit" disabled={busy}>Save event details</button><button type="button" className="ghost" onClick={()=>{setDraft(value);setPrice(value.priceCents===null?"":String(value.priceCents/100));setEdit(false);onDiscard?.();}}>Discard edit</button></div>
   </form>}
 </section>;
}
export function VenueRecovery({event,count,originalTime,slotEligible,busy,propose}:{
 event:EventDetails;count:number;originalTime:string;slotEligible:boolean;busy:boolean;
 propose:(details:EventDetails,check:ReplacementCheck)=>void;
}){
 const id=useId();
 const [location,setLocation]=useState(""),[city,setCity]=useState(event.city);
 const [description,setDescription]=useState(event.description);
 const [capacity,setCapacity]=useState(""),[available,setAvailable]=useState(false);
 const [price,setPrice]=useState(""),[budget,setBudget]=useState(event.priceCents===null?"":String(event.priceCents/100));
 const cents=(value:string)=>value.trim()===""?null:Math.round(Number(value)*100);
 const details={...event,location,city,description,priceCents:cents(price)};
 const check={available,capacity:capacity.trim()===""?null:Number(capacity),budgetCents:cents(budget)};
 const blockers=replacementBlockers(event,details,check,count);
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!busy&&slotEligible&&!blockers.length)propose(details,check);
 }
 return <section className="group-outbox" aria-labelledby={id}>
  <p className="label">Organizer review</p><h2 id={id}>Keep the original time</h2>
  <p>{originalTime} (Lisbon time) · Room for {count} · Original: {cost(event.priceCents)}</p>
  <p>Search results are leads, not confirmed offers. Enter what you verified with the venue. Opening a vote does not book it or reuse approvals.</p>
  {!slotEligible&&<p role="status">The original time no longer meets the group rules or leaves too little time to vote. Start a new draft and choose another time.</p>}
  {slotEligible&&<form className="event-form" onSubmit={submit}>
   <label>Replacement venue<input required maxLength={140} value={location} onChange={e=>{setLocation(e.target.value);setAvailable(false);setCapacity("");setPrice("");}}/></label>
   <label>City<input required maxLength={80} value={city} onChange={e=>{setCity(e.target.value);setAvailable(false);setCapacity("");setPrice("");}}/></label>
   <label>Verified capacity<input required type="number" step="1" min="1" max="100000" value={capacity} onChange={e=>setCapacity(e.target.value)}/></label>
   <label>Quoted price per person (EUR)<input required type="number" step=".01" min="0" max="100000" value={price} onChange={e=>setPrice(e.target.value)}/></label>
   <label>Maximum price per person (EUR)<input required type="number" step=".01" min="0" max="100000" value={budget} onChange={e=>setBudget(e.target.value)}/></label>
   <label><input type="checkbox" checked={available} onChange={e=>setAvailable(e.target.checked)}/> The venue verified the original time</label>
   <label className="full">Description<textarea required maxLength={600} rows={2} value={description} onChange={e=>setDescription(e.target.value)}/></label>
   <div className="full" aria-live="polite">{blockers.length?<ul>{blockers.map(b=><li key={b}>{b}</li>)}</ul>:
    <p>Ready to open a fresh vote. No votes carry over.</p>}</div>
   <div className="actions full"><button className="primary" type="submit" disabled={busy||!!blockers.length}>Open fresh vote at the original time</button></div>
  </form>}
 </section>;
}
export function SuggestionPanel({options,busy,canPick,pick}:{options:RankedAlternative[];busy:boolean;canPick:boolean;pick:(id:string)=>void}){
 return <section className="group-outbox" aria-labelledby="alternatives">
   <p className="label">Replacement shortlist · Fictional data</p><h2 id="alternatives">Similar alternatives</h2>
   <p>These are test listings, not live availability. Picking one starts a fresh draft; nobody is booked and old votes do not carry over.</p>
   {!options.length?<p role="status">No fictional listing meets the city and capacity filters.</p>:
   <ol className="alternative-list">{options.map(a=><li key={a.id}>
     <div><h3>{a.title}</h3><p>{a.location} · {a.city} · Seats {a.capacity} · {cost(a.priceCents)}</p>
     <small>{a.sharedTerms.length?"Similar details: "+a.sharedTerms.join(", "):"No overlapping description terms"} · {
      a.priceDeltaCents===null?"price difference unknown":a.priceDeltaCents===0?"same price":
      euro.format(Math.abs(a.priceDeltaCents)/100)+(a.priceDeltaCents>0?" more":" less")+" per person"}</small></div>
     {canPick&&<button className="ghost" disabled={busy} onClick={()=>pick(a.id)} aria-label={"Start a new draft with "+a.title}>Use as new draft</button>}
   </li>)}</ol>}
 </section>;
}


export function WebReplacementSearch({api,revision,proposalId,event,count}:{api:string;revision:number;proposalId:string;event:EventDetails;count:number}){
 const endpoint=api+"/replacement-search";
 const [enabled,setEnabled]=useState(false),[activity,setActivity]=useState(""),[city,setCity]=useState(event.city);
 const [budget,setBudget]=useState(event.priceCents===null?"":String(event.priceCents/100));
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[leads,setLeads]=useState<SearchLead[]|null>(null);
 useEffect(()=>{
  let active=true;
  fetch(endpoint).then(r=>r.ok?r.json():null).then(b=>{if(active)setEnabled(b?.enabled===true);}).catch(()=>{});
  return ()=>{active=false;};
 },[endpoint]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError("");setLeads(null);
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({revision,proposalId,activity,city,budget:budget.trim()===""?null:Math.round(Number(budget)*100),consent:true})});
   const data=await r.json();if(!r.ok)throw new Error(data.error??"Search failed.");
   setLeads(data.leads);
  }catch(e){setError(e instanceof Error?e.message:"Search failed.");}
  finally{setBusy(false);}
 }
 if(!enabled)return null;
 return <section className="group-outbox" aria-labelledby="web-replacements">
  <p className="label">Live web · Tavily</p><h2 id="web-replacements">Search for real alternatives</h2>
  <p>Use a public description such as “indoor coffee meetup”. Search sends only the fields below and the group size ({count}) to Tavily, not the original event notes, votes, or member details.</p>
  <form className="event-form" onSubmit={submit}>
   <label>Public activity keywords<input required maxLength={80} value={activity} onChange={e=>setActivity(e.target.value)}/></label>
   <label>City<input required maxLength={50} value={city} onChange={e=>setCity(e.target.value)}/></label>
   <label>Budget per person (EUR)<input type="number" step=".01" min={0} max={100000} value={budget} onChange={e=>setBudget(e.target.value)}/></label>
   <div className="actions full"><button className="primary" type="submit" disabled={busy}>{busy?"Searching…":"Send public search to Tavily"}</button></div>
  </form>
  {error&&<p role="alert">{error}</p>}
  {leads&&<div aria-live="polite">
   <p>These are leads, not verified offers. Check location, price, capacity and availability at the source. Nothing is booked or copied into the calendar.</p>
   {!leads.length?<p>No usable public results.</p>:<ol className="alternative-list">{leads.map(a=><li key={a.url}><div>
    <h3><a href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a></h3><small>{new URL(a.url).hostname}</small><p>{a.summary}</p>
   </div></li>)}</ol>}
  </div>}
 </section>;
}
