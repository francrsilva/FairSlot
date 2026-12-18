import type {GooglePlacesSearch,PlaceLinks} from "./places-search";
import type {GroupSnapshot} from "./group";
import {RuleError} from "./domain";
import {loadEvents,saveEvents} from "./store";

type Scope="group"|"pilot";
type SavedState="pending"|"no-match"|"review"|"unavailable";
type Status={state:SavedState|"interrupted"|"result-expired"|"not-started"|"not-requested"|"disabled";links?:PlaceLinks;canRetry?:boolean};
type Saved={scope:Scope;id:string;attempts:number;state:SavedState};
const limit=3;
function parse(value:unknown):Saved{
 if(!value||typeof value!=="object")throw new Error("Invalid saved search state.");
 const v=value as Record<string,unknown>;
 if((v.scope!=="group"&&v.scope!=="pilot")||typeof v.id!=="string"||!/^round-\d+$/.test(v.id)||
    typeof v.attempts!=="number"||!Number.isInteger(v.attempts)||v.attempts<1||v.attempts>limit||
    !["pending","no-match","review","unavailable"].includes(String(v.state)))
  throw new Error("Invalid saved search state.");
 return {scope:v.scope,id:v.id,attempts:v.attempts,state:v.state as SavedState};
}
export class CancellationSearch{
 private readonly jobs=new Map<Scope,Saved>();
 private readonly active=new Map<Scope,Saved>();
 private readonly results=new Map<Scope,{id:string;links:PlaceLinks}>();
 private healthy=true;
 constructor(private readonly places:GooglePlacesSearch,private readonly file?:string){
  if(file)try{
   for(const job of loadEvents(file,parse)){
    if(this.jobs.has(job.scope))throw new Error("Duplicate saved scope.");
    this.jobs.set(job.scope,job);
   }
  }catch{this.jobs.clear();this.healthy=false;}
 }
 private record(job:Saved){
  const next=new Map(this.jobs);next.set(job.scope,job);
  if(this.file)saveEvents(this.file,[...next.values()]);
  this.jobs.set(job.scope,job);
 }
 start(scope:Scope,snapshot:GroupSnapshot){
  const p=snapshot.proposal,criteria=snapshot.event.replacementSearch;
  if(p?.status!=="cancelled"||!criteria||!this.places.enabled||!this.healthy||this.jobs.get(scope)?.id===p.id)return;
  this.launch(scope,p.id,criteria,1);
 }
 retry(scope:Scope,snapshot:GroupSnapshot){
  const p=snapshot.proposal,criteria=snapshot.event.replacementSearch;
  if(!p||!criteria||!this.status(scope,snapshot).canRetry)throw new RuleError(409,"This search cannot be retried.");
  const old=this.jobs.get(scope);
  if(!this.launch(scope,p.id,criteria,(old?.id===p.id?old.attempts:0)+1))
   throw new RuleError(503,"Could not record the search attempt. No Google request was sent.");
  return this.status(scope,snapshot);
 }
 private launch(scope:Scope,id:string,criteria:{service:string;area:string},attempts:number):boolean{
  const job:Saved={scope,id,attempts,state:"pending"};
  // Save the attempt before sending anything. Restarting never replays it.
  try{this.record(job);}catch{this.healthy=false;return false;}
  this.active.set(scope,job);this.results.delete(scope);
  const finish=(state:SavedState,links?:PlaceLinks)=>{
   if(this.active.get(scope)!==job)return;
   this.active.delete(scope);
   // Google IDs, URLs and returned data are never written to disk.
   const finished={...job,state};
   try{this.record(finished);}catch{
    this.healthy=false;
    this.jobs.set(scope,finished);
   }
   if(links)this.results.set(scope,{id,links});
  };
  void this.places.find({service:criteria.service,area:criteria.area,near:true}).then(links=>{
   finish(links.shortlist?"review":"no-match",links);
  },()=>finish("unavailable"));
  return true;
 }
 status(scope:Scope,snapshot:GroupSnapshot):Status{
  const p=snapshot.proposal;
  if(p?.status!=="cancelled"||!snapshot.event.replacementSearch)return {state:"not-requested"};
  const previous=this.jobs.get(scope),saved=previous?.id===p.id?previous:undefined;
  const result=this.results.get(scope),links=result?.id===p.id?result.links:undefined;
  if(saved?.state==="review"&&links)return {state:"review",links};
  if(saved?.state==="no-match")return {state:"no-match"};
  if(saved?.state==="pending"&&this.active.get(scope)===saved)return {state:"pending"};
  if(!this.healthy)return {state:"unavailable"};
  if(!this.places.enabled)return {state:"disabled"};
  const state=saved?.state==="review"?"result-expired":saved?.state==="pending"?"interrupted":saved?.state??"not-started";
  return {state,...((saved?.attempts??0)<limit?{canRetry:true}:{})};
 }
}
