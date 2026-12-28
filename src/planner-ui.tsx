import React,{useEffect,useState} from "react";
import type {FormEvent} from "react";
import type {Intent,PlanResult} from "./planner";
import type {Interpretation} from "./model-interpreter";
import {TradeoffComparison} from "./fairness-ui";

const date=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"long",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>date.format(new Date(iso));
const example=(durationMinutes:number)=>"Find the fairest "+durationMinutes+"-minute slot, preferably Thursday, not Friday";
const DAYS={mon:"Monday",tue:"Tuesday",wed:"Wednesday",thu:"Thursday",fri:"Friday",sat:"Saturday",sun:"Sunday"};
const MODE={fair:"Lowest highest individual burden",earliest:"Earliest matching start",attendance:"Most members available"};
const time=(minute:number)=>String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
const weekdays=(days:Intent["include"],empty:string)=>days.length?days.map(day=>DAYS[day]).join(", "):empty;

function DraftConstraints({intent}:{intent:Intent}){
 const limits=[
   intent.earliest===undefined?null:intent.earliest>=1440?"No start time after the end of the day":"Start no earlier than "+time(intent.earliest),
   intent.latestStart===undefined?null:intent.latestStart<0?"No start time before the beginning of the day":"Start no later than "+time(intent.latestStart),
   intent.finishBy===undefined?null:"Finish by "+time(intent.finishBy),
 ].filter(Boolean);
 const rows=[
   ["Required weekdays",weekdays(intent.include,"Any eligible weekday")],
   ["Excluded weekdays",weekdays(intent.exclude,"None requested")],
   ["Preferred weekdays",weekdays(intent.prefer,"None requested")],
   ["Time limits (Lisbon)",limits.length?limits.join(" / "):"None requested"],
   ["Minimum attendance",intent.minAvailable?intent.minAvailable+" available":"No extra minimum requested"],
   ["Rank slots by",MODE[intent.mode]],
 ];
 return <dl className="draft-constraints">{rows.map(([label,value])=><div key={label}>
   <dt>{label}</dt><dd>{value}</dd>
 </div>)}</dl>;
}

export function PlannerPanel({signedIn,revision,onPropose,eventId,durationMinutes=45}:{signedIn:boolean;revision:number;onPropose?:(slotId:string)=>void;eventId?:string;durationMinutes?:number}){
 const [request,setRequest]=useState("");
 const [result,setResult]=useState<PlanResult|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [modelEnabled,setModelEnabled]=useState(false);
 const [consent,setConsent]=useState(false);
 const [draft,setDraft]=useState<Interpretation|null>(null);
 const [reviewed,setReviewed]=useState(false);
 useEffect(()=>{
  if(!signedIn)void fetch("/api/v1/group/interpret").then(r=>r.ok?r.json():null).then(v=>setModelEnabled(v?.enabled===true)).catch(()=>{});
 },[signedIn]);
 async function rewrite(){
  if(busy||!consent||!modelEnabled||signedIn)return;
  setBusy(true);setError("");setDraft(null);setConsent(false);setReviewed(false);
  try{
   const r=await fetch("/api/v1/group/interpret",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({request,consent:true})});
   const value=await r.json();
   if(!r.ok)throw new Error(typeof value.error==="string"?value.error:"Model help is unavailable.");
   setDraft(value as Interpretation);
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 function edit(next:string){setRequest(next);setConsent(false);setDraft(null);setReviewed(false);setResult(null);}
 async function run(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError("");setResult(null);setDraft(null);setConsent(false);setReviewed(false);
  try{
    const path=signedIn?"/api/v1/pilot/plan":"/api/v1/group/plan";
    const reply=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({request,...(eventId?{eventId}:{})})});
    const body=await reply.json();
    if(!reply.ok)throw new Error(typeof body.error==="string"?body.error:"Planner failed.");
    setResult(body as PlanResult);
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 return <section className="group-outbox planner" aria-labelledby="planner-title">
   <p className="label">Planning desk · Read only</p><h2 id="planner-title">Compare times in your own words</h2>
   <p className="fine">Ask about weekdays, Lisbon-time limits, minimum headcount and ranking preference. The planner doesn’t open votes or book anything.</p>
   <form onSubmit={run} className="planner-form">
     <label htmlFor="planner-request">Scheduling request</label>
     <textarea id="planner-request" rows={2} placeholder="Prefer Thursday, not Friday" maxLength={240} value={request} disabled={busy} onChange={e=>edit(e.target.value)}/>
     <div className="actions"><button type="submit" className="primary" disabled={busy}>{busy?"Comparing…":"Compare times"}</button><button type="button" className="ghost" disabled={busy} onClick={()=>edit(example(durationMinutes))}>Use example</button></div>
   </form>
   {error&&<p className="notice" role="alert">{error}</p>}
   {!signedIn&&modelEnabled&&result?.kind==="clarify"&&["unsupported","weekday"].includes(result.code)&&
    <aside className="assistant-review">
      <strong>Optional model wording draft</strong>
      <p className="fine">This sends only the text above to OpenAI. Don’t include names, account details, calendar contents or keys. No slot is chosen until you review the wording and compare it yourself.</p>
      <label className="reminder-choice"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Send this synthetic text for a draft</label>
      <button type="button" className="ghost" disabled={!consent||busy} onClick={()=>void rewrite()}>Ask model for a draft</button>
    </aside>}
   {draft&&<div className="assistant-review" aria-live="polite">
      {draft.kind==="draft"?<><b>Check the suggested wording</b>
       <p className="fine"><strong>Your original request:</strong> {request}</p>
       <blockquote>{draft.wording}</blockquote>
       <p className="fine"><strong>What FairSlot would apply</strong></p>
       <DraftConstraints intent={draft.intent}/>
       <p className="fine">FairSlot can read this draft, but it cannot verify that the model kept your meaning. Check the requirements before using it.</p>
       <label className="reminder-choice"><input type="checkbox" checked={reviewed} disabled={busy}
         onChange={event=>setReviewed(event.target.checked)}/> The draft keeps my requirements</label>
       <button type="button" className="ghost" disabled={busy||!reviewed} onClick={()=>{if(reviewed)edit(draft.wording);}}>Use wording in the field</button>
       <p className="fine">This only fills the field. Press Compare times separately.</p></>:<p>{draft.question}</p>}
      {draft.usage&&<p className="fine">Model response: {draft.usage.ms} ms{draft.usage.inputTokens!==null&&draft.usage.outputTokens!==null?" · "+draft.usage.inputTokens+" input / "+draft.usage.outputTokens+" output tokens":""}</p>}
   </div>}
   {result&&<div className="planner-result" aria-live="polite">
    {result.revision!==revision&&<p className="notice">The board changed after this comparison. Run it again before using the shortlist.</p>}
    {result.kind==="clarify"?<p><strong>One question first:</strong> {result.question}</p>:
     result.kind==="no_match"?<p><strong>No matching slots.</strong> {result.detail}</p>:
     <>{result.revision===revision&&<TradeoffComparison id="planner-tradeoffs" baseline={{label:"Earliest matching",slot:result.earliestBaseline}}
       options={result.options.map((slot,i)=>({label:"Option "+(i+1),slot,preferred:slot.preferred,action:"Open vote for option "+(i+1)}))}
       onChoose={onPropose} context={"Ranked by "+MODE[result.mode].toLowerCase()+". Preferred weekdays come first when requested; every option meets the hard constraints."}/>}
     <button type="button" className="ghost" onClick={()=>setResult(null)}>Dismiss shortlist</button>
     </>}
    <details><summary>How FairSlot reached this result</summary><ol>{result.trace.map(x=><li key={x.step}>{x.detail}</li>)}</ol></details>
   </div>}
 </section>;
}
