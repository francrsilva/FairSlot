import React from "react";

export type ComparisonSlot={id:string;start:string;available:number;highestBurden:number;addedBurden:number};
type NamedSlot={label:string;slot:ComparisonSlot;action?:string;preferred?:boolean};
const lisbon=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",weekday:"short",day:"numeric",month:"short",
 hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const when=(iso:string)=>lisbon.format(new Date(iso));
const delta=(n:number)=>n===0?"same":n>0?"+"+n:String(n);
export function compareOutcome(option:ComparisonSlot,baseline:ComparisonSlot){
 return {
  highestBurden:option.highestBurden-baseline.highestBurden,
  addedBurden:option.addedBurden-baseline.addedBurden,
  available:option.available-baseline.available,
  delayMinutes:Math.round((Date.parse(option.start)-Date.parse(baseline.start))/60000)
 };
}
function delayLabel(minutes:number){
 if(minutes===0)return "Same start time";
 const abs=Math.abs(minutes),hours=Math.floor(abs/60),rest=abs%60;
 return [hours?hours+" h":"",rest?rest+" min":""].filter(Boolean).join(" ")+(minutes>0?" later":" earlier");
}
export function fromBoardSlot(s:{id:string;start:string;available:number;peak:number;added:number}):ComparisonSlot{
 return {id:s.id,start:s.start,available:s.available,highestBurden:s.peak,addedBurden:s.added};
}
export function TradeoffComparison({id,baseline,options,context,onChoose}:{id:string;baseline:NamedSlot;options:NamedSlot[];context:string;onChoose?:(slotId:string)=>void}){
 const matching=options.filter(x=>x.slot.id===baseline.slot.id).map(x=>x.label);
 const match=options.find(x=>x.slot.id===baseline.slot.id);
 const firstLabel=[baseline.label,...matching].join(" / ");
 const reference={...baseline,...match,label:firstLabel,action:match?.action??baseline.action,reference:true};
 const cards=options.map(x=>x.slot.id===baseline.slot.id?reference:{...x,reference:false});
 if(!match)cards.push(reference);
 return <section className="tradeoff-panel" aria-labelledby={id}>
   <h3 id={id}>Understand the trade-offs</h3>
   <p className="tradeoff-context">{context}</p>
   <div className="tradeoff-grid">
     {cards.map(({label,slot,reference,action,preferred},i)=>{
      const change=compareOutcome(slot,baseline.slot);
      return <article className="tradeoff-card" data-leading={i===0} key={slot.id} aria-label={label}>
        <h4>{label}</h4>
        <time dateTime={slot.start}>{when(slot.start)}</time>
        <p className="tradeoff-delay">{reference?"Earliest start":delayLabel(change.delayMinutes)}{preferred?" · Preferred weekday":""}</p>
        <dl>
         <div><dt>Highest individual burden</dt><dd>{slot.highestBurden}{!reference&&<small> ({delta(change.highestBurden)})</small>}</dd></div>
         <div><dt>New inconvenience points</dt><dd>{slot.addedBurden}{!reference&&<small> ({delta(change.addedBurden)})</small>}</dd></div>
         <div><dt>Members available</dt><dd>{slot.available}{!reference&&<small> ({delta(change.available)})</small>}</dd></div>
        </dl>
        {!reference&&change.highestBurden<0&&change.addedBurden>0&&
         <p className="tradeoff-warning">Lower worst individual burden, but more new inconvenience overall.</p>}
        {!reference&&change.highestBurden>0&&
         <p className="tradeoff-warning">Higher worst individual burden than the earliest option.</p>}
        {onChoose&&action&&<button type="button" className={i===0?"primary tradeoff-action":"ghost tradeoff-action"} onClick={()=>onChoose(slot.id)}>{action}</button>}
       </article>;
     })}
   </div>
   {matching.length>0&&<p className="fine">{matching.join(" and ")} is also the earliest option.</p>}
   <p className="fine">Projected scores, not confirmed attendance or actual burden. Differences are relative to the earliest start. A point is charged only when a member marks inconvenience, votes yes and the event is confirmed.</p>
 </section>;
}
