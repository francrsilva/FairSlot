import React,{useEffect,useState} from "react";
import type {FormEvent} from "react";
import type {PlaceLinks} from "./places-search";

export function PlaceFinder({api}:{api:string}){
 const endpoint=api+"/places";
 const [enabled,setEnabled]=useState(false),[service,setService]=useState(""),[area,setArea]=useState("");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[links,setLinks]=useState<PlaceLinks|null>(null);
 useEffect(()=>{
  let active=true;
  fetch(endpoint).then(r=>r.ok?r.json():null).then(b=>{if(active)setEnabled(b?.enabled===true);}).catch(()=>{});
  return ()=>{active=false;};
 },[endpoint]);
 const fallback=new URL("https://www.google.com/maps/search/");
 fallback.search=new URLSearchParams({api:"1",query:service.trim()+" in "+area.trim()}).toString();
 const valid=/^[\p{L}\p{M}][\p{L}\p{M} ,'-]*$/u;
 async function find(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError("");setLinks(null);
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({service,area,consent:true})});
   const data=await r.json();if(!r.ok)throw new Error(data.error??"Place search failed.");
   setLinks(data);
  }catch(e){setError(e instanceof Error?e.message:"Place search failed.");}
  finally{setBusy(false);}
 }
 return <section className="group-outbox" aria-labelledby="place-finder">
  <p className="label">Appointment planning</p><h2 id="place-finder">Find an establishment</h2>
  <p>Search by service and area, for example “bike repair” in “Lisbon”. Use public search terms only. FairSlot does not send calendar data or appointment notes, check appointment availability, contact anyone, or book.</p>
  <form className="event-form" onSubmit={find}>
   <label>Service<input required maxLength={70} disabled={busy} value={service} onChange={e=>{setService(e.target.value);setLinks(null);setError("");}}/></label>
   <label>City or neighbourhood<input required maxLength={60} disabled={busy} value={area} onChange={e=>{setArea(e.target.value);setLinks(null);setError("");}}/></label>
   <div className="actions full">
    <button className="primary" type="submit" disabled={!enabled||busy}>{busy?"Searching…":"Find places with Google"}</button>
    {valid.test(service.trim())&&valid.test(area.trim())&&<a href={fallback.href} target="_blank" rel="noopener noreferrer">Open general search in Google Maps</a>}
   </div>
  </form>
  {!enabled&&<p className="fine">The shortlist needs a configured Places key. General search still works without it.</p>}
  {error&&<p role="alert">{error}</p>}
  {links&&<p role="status">{links.shortlist?
   <a href={links.shortlist} target="_blank" rel="noopener noreferrer">View the shortlist in Google Maps</a>:
   "No shortlist was returned. Try the general search or a different area."}</p>}
 </section>;
}


export function CancellationAlternatives({api,proposalId}:{api:string;proposalId:string}){
 const endpoint=api+"/cancellation-search?proposal="+encodeURIComponent(proposalId);
 const [status,setStatus]=useState<{state:string;links?:PlaceLinks;canRetry?:boolean}|null>(null);
 const [attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
  let active=true,timer:ReturnType<typeof setTimeout>;
  const stop=Date.now()+14000;
  async function check(){
   try{
    const r=await fetch(endpoint);
    if(!r.ok||!active)return;
    const value=await r.json();if(!active)return;
    setStatus(value);
    if(value.state==="pending"&&Date.now()<stop)timer=setTimeout(check,900);
   }catch{/* Existing manual search remains available. */}
  }
  void check();
  return ()=>{active=false;clearTimeout(timer);};
 },[endpoint,attempt]);
 async function retry(){
  if(!status?.canRetry||busy)return;
  setBusy(true);setError("");
  try{
   const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({consent:true})});
   const value=await r.json();
   if(!r.ok)throw new Error(value.error??"Could not retry the search.");
   setStatus(value);setAttempt(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:"Could not retry the search.");}
  finally{setBusy(false);}
 }
 if(!status||status.state==="not-requested")return null;
 return <section className="group-outbox replacement-automatic" aria-labelledby="automatic-alternatives">
   <p className="home-kicker">Cancellation follow-up</p><h2 id="automatic-alternatives">Nearby alternatives</h2>
   <div aria-live="polite">
    {status.state==="pending"?<p>Looking for similar establishments near the saved area.</p>:
    status.state==="review"&&status.links?.shortlist?<><p>Review the shortlist in Google Maps. Availability, capacity and price aren't confirmed, and the original establishment may still be listed.</p>
     <a href={status.links.shortlist} rel="noopener noreferrer" target="_blank">Open the shortlist in Google Maps</a></>:
    status.state==="no-match"?<p>No shortlist came back. Try different terms in the place finder.</p>:
    status.state==="disabled"?<p>The Places key isn't enabled in this running copy. Use the place finder's general Maps search.</p>:
    status.state==="interrupted"?<p>FairSlot restarted before it recorded the result. It did not retry on its own.</p>:
    status.state==="result-expired"?<p>FairSlot previously found a shortlist, but does not keep the Google link after a restart.</p>:
    status.state==="not-started"?<p>No search attempt is recorded for this cancellation.</p>:
    <p>Automatic search didn't finish. The cancellation is saved; you can still search manually.</p>}
   </div>
   {status.canRetry&&<button type="button" className="ghost" disabled={busy} onClick={()=>void retry()}>Run a new Google search</button>}
   {error&&<p role="alert">{error}</p>}
 </section>;
}
