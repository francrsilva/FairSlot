import React,{useState} from "react";
import type {GroupSnapshot} from "./group";

type Preview={code:string;title:string;start:string;willSearch:boolean};
const time=new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Lisbon"});
export function CalendarNoticePanel({api,proposalId,linked,refresh}:{api:string;proposalId:string;linked:boolean;refresh:(s:GroupSnapshot)=>void}){
 const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [preview,setPreview]=useState<Preview|null>(null);
 async function send(action:string){
  if(busy||(!file&&action!=="apply"))return;
  setBusy(true);setError("");
  try{
   if(file&&file.size>12288)throw new Error("Choose an .ics file up to 12 KB.");
   const fields=action==="apply"?{code:preview?.code,confirmed:true}:{notice:await file!.text()};
   const r=await fetch(api+"/calendar-notice",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action,proposalId,...fields})});
   const data=await r.json();
   if(!r.ok)throw new Error(data.error??"Could not review this notice.");
   if(action==="preview"){setPreview(data);setFile(null);}
   else{setPreview(null);setFile(null);refresh(data);}
  }catch(e){setError(e instanceof Error?e.message:"Calendar notice could not be processed.");}
  finally{setBusy(false);}
 }
 return <section className="group-outbox" aria-labelledby="calendar-notice-title">
  <p className="home-kicker">Appointment updates</p>
  <h2 id="calendar-notice-title">Review a cancellation notice</h2>
  {!linked?<p>First link the original calendar invitation for this confirmed appointment.</p>:
   <p>Original invitation linked. Upload a cancellation .ics file from a source you trust. Matching a file does not verify who sent it.</p>}
  {preview?<div className="status">
    <strong>{preview.title}</strong><span>{time.format(new Date(preview.start))} (Lisbon)</span>
    <p>{preview.willSearch?"Recording this cancellation will also look for similar places.":"No automatic place search is configured for this appointment."}</p>
    <div className="actions">
     <button type="button" className="primary" disabled={busy} onClick={()=>void send("apply")}>Confirm cancellation</button>
     <button type="button" className="ghost" disabled={busy} onClick={()=>setPreview(null)}>Discard review</button>
    </div>
   </div>:
   <div className="actions">
    <label>{linked?"Cancellation notice (.ics)":"Original calendar invitation (.ics)"}
     <input type="file" key={String(linked)} accept=".ics,text/calendar" disabled={busy} onChange={e=>{setFile(e.currentTarget.files?.[0]??null);setError("");}}/>
    </label>
    <button type="button" className="ghost" disabled={busy||!file} onClick={()=>void send(linked?"preview":"link")}>
     {linked?"Review notice":"Link invitation"}
    </button>
   </div>}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
