import React,{useEffect,useState} from "react";
type Status={configured:boolean;linked:boolean;imported:boolean};
async function call<T>(path:string,body?:Record<string,string>):Promise<T>{
 const r=await fetch("/api/v1/calendar/"+path,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
 const value=await r.json();
 if(!r.ok)throw new Error(typeof value.error==="string"?value.error:"Calendar request failed.");
 return value as T;
}
export function CalendarTools({refresh,disabled}:{refresh:()=>Promise<void>;disabled:boolean}){
 const [status,setStatus]=useState<Status|null>(null);
 const [busy,setBusy]=useState(false);
 const [note,setNote]=useState("");
 const [error,setError]=useState("");
 const disabledAction=disabled||busy;
 useEffect(()=>{
  const q=new URLSearchParams(location.hash.slice(1));
  if(q.get("calendar")==="returned"){
   history.replaceState(null,"",location.pathname+location.search);
   setBusy(true);
   call<Status>("complete",{state:q.get("state")??"",code:q.get("code")??""}).then(s=>{
    setStatus(s);setNote("Calendar linked. Choose Import busy times to apply it to this group.");
   }).catch((e:unknown)=>{setError(e instanceof Error?e.message:String(e));void call<Status>("status").then(setStatus).catch(()=>{});})
     .finally(()=>setBusy(false));
  }else void call<Status>("status").then(setStatus).catch((e:unknown)=>setError(e instanceof Error?e.message:String(e)));
 },[]);
 async function act(action:"start"|"import"|"disconnect"){
  if(disabledAction)return;
  setBusy(true);setError("");setNote("");
  try{
   if(action==="start"){
    const {url}=await call<{url:string}>("start",{});
    location.assign(url);
   }else{
    setStatus(await call<Status>(action,{}));
    await refresh();
    setNote(action==="import"?"Busy times applied. Calendar event details were not imported.":"Calendar data cleared from the current availability view. Manual choices are unchanged.");
   }
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 return <div className="calendar-tools">
   <h3>Google Calendar</h3>
   <p className="fine">Optional, read-only. FairSlot checks only free/busy times for candidate slots, and rechecks the proposal before confirmation. It does not read titles or write calendar events.</p>
   <p className="fine" role="status">{note||(status?
     !status.configured?"Google Calendar is not configured. You can still set availability manually.":
     status.linked?(status.imported?"Busy times imported.":"Linked for this session; no busy flags imported yet."):
     status.imported?"Reconnect to verify imported availability, or clear it and use manual choices.":"Not linked."
     :"Checking calendar settings…")}</p>
   {error&&<p className="notice" role="alert">{error}</p>}
   {status&&<div className="actions">
     {status.configured&&!status.linked&&<button className="ghost" disabled={disabledAction} onClick={()=>void act("start")}>Connect Google Calendar</button>}
     {status.linked&&<button disabled={disabledAction} onClick={()=>void act("import")}>Import busy times</button>}
     {(status.linked||status.imported)&&<button className="ghost" disabled={busy} onClick={()=>void act("disconnect")}>Clear calendar link</button>}
   </div>}
 </div>;
}
