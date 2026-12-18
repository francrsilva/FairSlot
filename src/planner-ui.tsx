import React,{useEffect,useState} from "react";
import type {FormEvent} from "react";
import type {PlanResult} from "./planner";
import type {Interpretation} from "./model-interpreter";

const date=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"long",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>date.format(new Date(iso));
const example="Find the fairest 45-minute slot, preferably Thursday, not Friday";
export function PlannerPanel({signedIn,revision}:{signedIn:boolean;revision:number}){
 const [request,setRequest]=useState("");
 const [result,setResult]=useState<PlanResult|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [modelEnabled,setModelEnabled]=useState(false);
 const [consent,setConsent]=useState(false);
 const [draft,setDraft]=useState<Interpretation|null>(null);
 useEffect(()=>{
  if(!signedIn)void fetch("/api/v1/group/interpret").then(r=>r.ok?r.json():null).then(v=>setModelEnabled(v?.enabled===true)).catch(()=>{});
 },[signedIn]);
 async function rewrite(){
  if(busy||!consent||!modelEnabled||signedIn)return;
  setBusy(true);setError("");setDraft(null);setConsent(false);
  try{
   const r=await fetch("/api/v1/group/interpret",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({request,consent:true})});
   const value=await r.json();
   if(!r.ok)throw new Error(typeof value.error==="string"?value.error:"Model help is unavailable.");
   setDraft(value as Interpretation);
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 function edit(next:string){setRequest(next);setConsent(false);setDraft(null);setResult(null);}
 async function run(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  setBusy(true);setError("");setResult(null);setDraft(null);setConsent(false);
  try{
    const path=signedIn?"/api/v1/pilot/plan":"/api/v1/group/plan";
    const reply=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({request})});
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
     <div className="actions"><button type="submit" className="primary" disabled={busy}>{busy?"Comparing…":"Compare times"}</button><button type="button" className="ghost" disabled={busy} onClick={()=>edit(example)}>Use example</button></div>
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
      {draft.kind==="draft"?<><b>Check the suggested wording</b><blockquote>{draft.wording}</blockquote>
       <p className="fine">Check that it kept your constraints. Using the wording only fills the field; press Compare times separately.</p>
       <button type="button" className="ghost" disabled={busy} onClick={()=>edit(draft.wording)}>Use wording in the field</button></>:<p>{draft.question}</p>}
      {draft.usage&&<p className="fine">Model response: {draft.usage.ms} ms{draft.usage.inputTokens!==null&&draft.usage.outputTokens!==null?" · "+draft.usage.inputTokens+" input / "+draft.usage.outputTokens+" output tokens":""}</p>}
   </div>}
   {result&&<div className="planner-result" aria-live="polite">
    {result.revision!==revision&&<p className="notice">The board changed after this comparison. Run it again before using the shortlist.</p>}
    {result.kind==="clarify"?<p><strong>One question first:</strong> {result.question}</p>:
     result.kind==="no_match"?<p><strong>No matching slots.</strong> {result.detail}</p>:
     <><ol className="slots">{result.options.map((x,i)=><li key={x.id}><div>
       <strong>{i+1}. {when(x.start)}</strong><small>{x.available} available · {x.highestBurden} highest burden · {x.addedBurden} new points{x.preferred?" · preferred weekday":""}</small>
     </div></li>)}</ol>
     <p className="fine">Earliest matching baseline: {when(result.earliestBaseline.start)} · highest burden {result.earliestBaseline.highestBurden}.</p></>}
    <details><summary>How FairSlot reached this result</summary><ol>{result.trace.map(x=><li key={x.step}>{x.detail}</li>)}</ol></details>
   </div>}
 </section>;
}
