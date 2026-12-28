import React,{useState,useId} from "react";

/** User-initiated local download; never inserts into a calendar or sends an invitation. */
export function CalendarExport({proposalId,durationMinutes,eventId}:{proposalId:string;durationMinutes:number;eventId?:string}){
 const id=useId(),[expanded,setExpanded]=useState(false),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
 async function download(){
  if(busy)return;
  setBusy(true);setStatus("");
  try{
   const query=new URLSearchParams({proposalId,duration:String(durationMinutes),...(eventId?{eventId}:{})});
   const r=await fetch("/api/v1/pilot/calendar-export?"+query,{cache:"no-store"});
   if(!r.ok){const body=await r.json();throw Error(typeof body.error==="string"?body.error:"Unable to download calendar entry.");}
   if(!r.headers.get("content-type")?.startsWith("text/calendar"))throw Error("Unexpected calendar response. Sign in again.");
   const url=URL.createObjectURL(await r.blob()),a=document.createElement("a");
   a.href=url;a.download="fairslot-event.ics";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
   setStatus("Calendar file ready. Open it in your calendar if you want to add the appointment.");
  }catch(e){setStatus(e instanceof Error?e.message:"Unable to download calendar entry.");}
  finally{setBusy(false);}
 }
 return <div className="calendar-export">
  <button type="button" className="ghost" aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(!expanded)}>Add to my calendar</button>
  <div id={id} hidden={!expanded}>
   <p className="fine">Event duration: {durationMinutes} minutes, set by the owner.</p>
   <button type="button" className="primary" disabled={busy} onClick={()=>void download()}>{busy?"Preparing file...":"Download calendar file (.ics)"}</button>
   <p className="fine">Dummy rehearsal. Importing is optional; no automatic invitation, booking or calendar update is sent. If an event changes later, update your copy manually.</p>
  </div>
  {status&&<p role="status" className="fine">{status}</p>}
 </div>;
}