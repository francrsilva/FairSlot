import {RuleError} from "./domain";
import {createHash} from "node:crypto";
import {loadEvents,saveEvents} from "./store";
import {eventDetails,initialDetails,fixtureAlternatives,replacementBlockers,replacementCheck} from "./alternatives";
import type {EventDetails,ReplacementCheck} from "./alternatives";
import type {NoticeReference} from "./calendar-notice";

const HOUR=3600000;
export const DEFAULT_DURATION_MINUTES=45;
function duration(value:unknown):number{
 if(typeof value!=="number"||!Number.isInteger(value)||value<15||value>720)throw new RuleError(400,"Event duration must be 15-720 whole minutes.");
 return value;
}
const START=Date.UTC(2027,0,9,12);
type Vote="yes"|"no";
type Status="open"|"declined"|"stale"|"expired"|"confirmed"|"cancelled";
export type ArchivedEvent={
 id:string;eventId:string;durationMinutes:number;proposalId:string|null;ownerId:string;details:Omit<EventDetails,"replacementSearch">;
 status:Exclude<Status,"open">|"draft";reason:"closed"|"replacement";
 start:string|null;archivedAt:string;clock:"real"|"simulated";
 votes:{yes:number;no:number;pending:number;minimum:number}|null;
};
const HISTORY_LIMIT=50;
type Participant={id:string;name:string;reminders:boolean;burden:number};
type Time={id:string;start:number;busy:string[];cost:string[]};
type Commitment={eventId:string;proposalId:string;title:string;start:number;end:number;attendees:string[]};
type Proposal={id:string;slotId:string;participantIds:string[];durationMinutes:number;deadline:number;minimum:number;required:string[];votes:Map<string,Vote>;status:Status;openedAt:number;confirmedAt?:number;replaces?:string};
export type Mail={id:string;proposalId:string;to:string;subject:string;body:string;preparedAt:string};
type Config={count:number;minimum:number;required:string[];hours:number};
export type EventRules={minimum:number|null;required:string[]};
export type ParticipantSuggestion={id:string;memberId:string;suggestedMemberId:string;status:"pending"|"approved"|"declined"};
function participantIds(value:unknown):string[]{
 if(!Array.isArray(value)||!value.length||value.length>30||value.some(x=>typeof x!=="string"||!/^m(?:0[1-9]|[12][0-9]|30)$/.test(x))||new Set(value).size!==value.length)throw new RuleError(400,"Choose one or more distinct group members.");
 return [...value].sort();
}
function eventRules(value:unknown):EventRules{
 if(!value||typeof value!=="object"||Array.isArray(value))throw new RuleError(400,"Event attendance rules are required.");
 const {minimum,required}=value as Record<string,unknown>;
 if(minimum!==null&&(typeof minimum!=="number"||!Number.isInteger(minimum)||minimum<1||minimum>30))throw new RuleError(400,"Minimum must be 1-30 or absent.");
 if(!Array.isArray(required)||required.some(x=>typeof x!=="string"||!/^m(?:0[1-9]|[12][0-9]|30)$/.test(x))||new Set(required).size!==required.length)throw new RuleError(400,"Choose distinct group members as required participants.");
 return {minimum:minimum as number|null,required:[...required]};
}
type GroupAction=
  | {type:"create-event";revision:number;ownerId:string;details:EventDetails;durationMinutes?:number;rules?:EventRules;parallel?:true}
  | {type:"event-duration";revision:number;durationMinutes:number}
  | {type:"event-rules";revision:number;rules:EventRules}
  | {type:"event-participants";revision:number;memberIds:string[]}
  | {type:"participant-suggest";revision:number;memberId:string;suggestedMemberId:string}
  | {type:"participant-decision";revision:number;suggestionId:string;approve:boolean}
  | {type:"close-event";revision:number}
  | {type:"candidate-times";revision:number;starts:string[];realTiming?:boolean}
  | {type:"details";revision:number;details:EventDetails}
  | {type:"availability";revision:number;memberId:string;slotId:string;available:boolean}
  | {type:"inconvenience";revision:number;memberId:string;slotId:string;inconvenient:boolean}
  | {type:"availability-review";revision:number;memberId:string;reviewKey:string}
  | {type:"calendar-sync";revision:number;memberId:string;busySlots:string[]|null}
  | {type:"cancel";revision:number;proposalId:string}
  | {type:"notice-link";revision:number;proposalId:string;ref:NoticeReference}
  | {type:"alternative";revision:number;candidateId:string}
  | {type:"replacement-details";revision:number;proposalId:string;details:EventDetails}
  | {type:"replacement-propose";revision:number;proposalId:string;details:EventDetails;check:ReplacementCheck}
  | {type:"configure";revision:number;config:Config}
  | {type:"propose"|"conflict";revision:number;slotId:string}
  | {type:"vote";revision:number;proposalId:string;memberId:string;vote:Vote}
  | {type:"reminders";revision:number;proposalId:string}
  | {type:"confirm";revision:number;proposalId:string}
  | {type:"preference";revision:number;memberId:string;enabled:boolean}
  | {type:"advance"|"simulate"|"reset";revision:number};

export type GroupCommand=GroupAction & {clockAt?:number;eventId?:string;warnOverlaps?:true;overlapAck?:string};

const initial=():Config=>({count:30,minimum:18,required:["m01","m02"],hours:48});
const roster=(n:number):Participant[]=>Array.from({length:n},(_,i)=>{
 const num=String(i+1).padStart(2,"0");
 return {id:"m"+num,name:"Member "+num,reminders:true,burden:i===0?3:i===4?1:0};
});
const times=():Time[]=>[
 {id:"tue",start:Date.UTC(2027,0,12,19),busy:["m06"],cost:["m01"]},
 {id:"wed",start:Date.UTC(2027,0,13,19),busy:["m02"],cost:[]},
 {id:"thu",start:Date.UTC(2027,0,14,19),busy:["m10"],cost:["m03"]},
 {id:"fri",start:Date.UTC(2027,0,15,19),busy:[],cost:["m05","m07"]},
];
const iso=(n:number)=>new Date(n).toISOString();
const compareStart=(a:{start:string;id:string},b:{start:string;id:string})=>
 Date.parse(a.start)-Date.parse(b.start)||(a.id<b.id?-1:a.id>b.id?1:0);
const deny=(m:string):never=>{throw new RuleError(409,m);};

const lisbonFields=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Lisbon",year:"numeric",month:"2-digit",
 day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function localKey(ms:number){
 const fields=Object.fromEntries(lisbonFields.formatToParts(ms).map(x=>[x.type,x.value]));
 return fields.year+"-"+fields.month+"-"+fields.day+"T"+fields.hour+":"+fields.minute;
}
function lisbonStart(value:unknown){
 if(typeof value!=="string"||!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value))
  throw new RuleError(400,"Enter a Lisbon date and time.");
 const guess=Date.parse(value+":00.000Z");
 if(!Number.isFinite(guess)||iso(guess).slice(0,16)!==value)
  throw new RuleError(400,"Enter a valid calendar date and time.");
 // Collect Lisbon's applicable UTC offsets on both sides of any nearby clock change.
 const offsets=new Set([-HOUR*24,0,HOUR*24].map(delta=>Date.parse(localKey(guess+delta)+":00Z")-(guess+delta)));
 const matches=[...offsets].map(offset=>guess-offset).filter(ms=>localKey(ms)===value);
 if(matches.length!==1)throw new RuleError(400,"That Lisbon time is skipped or repeated when the clocks change. Choose another time.");
 return iso(matches[0]!);
}
export function decodeGroup(raw:unknown):GroupCommand{
 const action=decodeAction(raw);
 const {clockAt:at,eventId,warnOverlaps,overlapAck}=raw as Record<string,unknown>;
 if(overlapAck!==undefined&&(typeof overlapAck!=="string"||!/^[a-f0-9]{64}$/.test(overlapAck)))throw new RuleError(400,"Invalid overlap acknowledgement.");
 if(warnOverlaps!==undefined&&warnOverlaps!==true)throw new RuleError(400,"Invalid overlap policy.");
 if(eventId!==undefined&&(typeof eventId!=="string"||!/^event-[1-9]\d{0,14}$/.test(eventId)))throw new RuleError(400,"Invalid event ID.");
 if(["event-duration","event-rules","event-participants","participant-suggest","participant-decision"].includes(action.type)&&eventId===undefined)throw new RuleError(400,"Choose an event before changing its settings.");
 if(at!==undefined&&(typeof at!=="number"||!Number.isSafeInteger(at)||at<0||at>8640000000000000))
  throw new RuleError(400,"Invalid clock timestamp.");
 return {...action,...(typeof at==="number"?{clockAt:at}:{}),...(typeof eventId==="string"?{eventId}:{}),...(warnOverlaps===true?{warnOverlaps:true as const}:{}),...(typeof overlapAck==="string"?{overlapAck}:{})};
}
function decodeAction(raw:unknown):GroupAction{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new RuleError(400,"Expected an object.");
 const r=raw as Record<string,unknown>, revision=r.revision;
 if(typeof revision!=="number"||!Number.isSafeInteger(revision)||revision<0)throw new RuleError(400,"Invalid revision.");
 const str=(name:string)=>{
  const v=r[name];if(typeof v!=="string"||!v.trim())throw new RuleError(400,"Missing "+name+".");
  return v;
 };
 switch(r.type){
  case "create-event":return {type:r.type,revision,ownerId:str("ownerId"),details:eventDetails(r.details),...(r.durationMinutes===undefined?{}:{durationMinutes:duration(r.durationMinutes)}),...(r.rules===undefined?{}:{rules:eventRules(r.rules)}),...(r.parallel===true?{parallel:true as const}:{})};
  case "event-duration":return {type:r.type,revision,durationMinutes:duration(r.durationMinutes)};
  case "event-rules":return {type:r.type,revision,rules:eventRules(r.rules)};
  case "event-participants":return {type:r.type,revision,memberIds:participantIds(r.memberIds)};
  case "participant-suggest":return {type:r.type,revision,memberId:str("memberId"),suggestedMemberId:str("suggestedMemberId")};
  case "participant-decision":
    if(typeof r.approve!=="boolean")throw new RuleError(400,"Choose whether to approve the suggestion.");
    return {type:r.type,revision,suggestionId:str("suggestionId"),approve:r.approve};
  case "close-event":return {type:r.type,revision};
  case "candidate-times":{
   if(!Array.isArray(r.starts)||r.starts.length<2||r.starts.length>6)
    throw new RuleError(400,"Enter between two and six times.");
   const starts=r.starts.map((value:unknown)=>{lisbonStart(value);return value as string;}).sort();
   if(new Set(starts).size!==starts.length)throw new RuleError(400,"Choose distinct candidate times.");
   return {type:r.type,revision,starts,...(r.realTiming===true?{realTiming:true}:{})};
  }
  case "details":return {type:r.type,revision,details:eventDetails(r.details)};
  case "notice-link":{
    const ref=r.ref as Partial<NoticeReference>|null;
    if(!ref||typeof ref.identity!=="string"||!/^[a-f0-9]{64}$/.test(ref.identity)||
       typeof ref.sequence!=="number"||!Number.isInteger(ref.sequence)||ref.sequence<0||ref.sequence>2147483647||
       typeof ref.start!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(ref.start))
      throw new RuleError(400,"Invalid calendar reference.");
    return {type:r.type,revision,proposalId:str("proposalId"),ref:{identity:ref.identity,sequence:ref.sequence,start:ref.start}};
  }
  case "cancel":return {type:r.type,revision,proposalId:str("proposalId")};
  case "replacement-details":return {type:r.type,revision,proposalId:str("proposalId"),details:eventDetails(r.details)};
  case "replacement-propose":return {type:r.type,revision,proposalId:str("proposalId"),details:eventDetails(r.details),check:replacementCheck(r.check)};
  case "alternative":return {type:r.type,revision,candidateId:str("candidateId")};
  case "configure":{
    const c=r.config;
    if(!c||typeof c!=="object")throw new RuleError(400,"Missing group settings.");
    const {count,minimum,required,hours}=c as Partial<Config>;
    if(typeof count!=="number"||!Number.isInteger(count)||count<20||count>30||
       typeof minimum!=="number"||!Number.isInteger(minimum)||minimum<0||minimum>count||
       typeof hours!=="number"||!Number.isInteger(hours)||hours<6||hours>72||
       !Array.isArray(required)||required.some(x=>typeof x!=="string")||
       new Set(required).size!==required.length||
       required.some(x=>!roster(count).some(m=>m.id===x)))
      throw new RuleError(400,"Use 20–30 members, a valid minimum, and a 6–72 hour deadline; required members must belong to the group.");
    return {type:r.type,revision,config:{count,minimum,required:[...required],hours}};
  }
  case "propose":case "conflict":return {type:r.type,revision,slotId:str("slotId")};
  case "vote": {
    if(r.vote!=="yes"&&r.vote!=="no")throw new RuleError(400,"Invalid vote.");
    return {type:r.type,revision,proposalId:str("proposalId"),memberId:str("memberId"),vote:r.vote};
  }
  case "reminders":case "confirm":return {type:r.type,revision,proposalId:str("proposalId")};
  case "calendar-sync":{
    const slots=r.busySlots;
    if(slots!==null&&(!Array.isArray(slots)||slots.some(x=>typeof x!=="string")||new Set(slots).size!==slots.length))throw new RuleError(400,"Invalid imported calendar flags.");
    return {type:r.type,revision,memberId:str("memberId"),busySlots:slots as string[]|null};
  }
  case "availability":
    if(typeof r.available!=="boolean")throw new RuleError(400,"Invalid availability.");
    return {type:r.type,revision,memberId:str("memberId"),slotId:str("slotId"),available:r.available};
  case "inconvenience":
    if(typeof r.inconvenient!=="boolean")throw new RuleError(400,"Invalid inconvenience preference.");
    return {type:r.type,revision,memberId:str("memberId"),slotId:str("slotId"),inconvenient:r.inconvenient};
  case "preference":
    if(typeof r.enabled!=="boolean")throw new RuleError(400,"Invalid reminder preference.");
    return {type:r.type,revision,memberId:str("memberId"),enabled:r.enabled};
  case "availability-review":{
    const reviewKey=str("reviewKey");
    if(reviewKey.length>256||!/^[a-z0-9,:-]+$/.test(reviewKey))throw new RuleError(400,"Invalid availability review.");
    return {type:r.type,revision,memberId:str("memberId"),reviewKey};
  }
  case "advance":case "simulate":case "reset":return {type:r.type,revision};
  default:throw new RuleError(400,"Unknown group command.");
 }
}

// Each event owns its scheduling state. Group members, burden balances, serials,
 // reservations, revision and persistence remain group-wide.
class EventBoard{
 eventRuleOverride:EventRules|null=null;
 info:EventDetails=initialDetails();
 ownerId:string|null=null;
 eventId:string|null=null;
 durationMinutes:number=DEFAULT_DURATION_MINUTES;
 eventParticipantIds:string[]|null=null;
 suggestions:ParticipantSuggestion[]=[];
 slots:Time[]=times();
 customTimes:boolean=false;
 calendarBusy:Map<string,Set<string>>=new Map<string,Set<string>>();
 reviewEpoch:number=0;
 reviewChanges:Map<string,number>=new Map<string,number>();
 reviews:Map<string,string>=new Map<string,string>();
 now:number=START;
 realClock:boolean=false;
 p:Proposal|null=null;
 rejected:Set<string>=new Set<string>();
 notice:{proposalId:string;ref:NoticeReference}|null=null;
 parallel=false;
}
class GroupRound{
 private board=new EventBoard();
 private boards=new Map<string,EventBoard>();
 private cfg=initial();
 private get eventRuleOverride(){return this.board.eventRuleOverride;}
 private set eventRuleOverride(value:EventBoard["eventRuleOverride"]){this.board.eventRuleOverride=value;}
 private attendanceRules(){return this.eventRuleOverride??{minimum:this.cfg.minimum||null,required:this.cfg.required};}
 private validatedEventRules(value:unknown){
  const rules=eventRules(value),members=this.participants();
  if((rules.minimum??0)>members.length||rules.required.some(id=>!members.some(m=>m.id===id)))throw new RuleError(400,"Attendance rules must refer to current event participants.");
  return {minimum:rules.minimum,required:[...rules.required].sort()};
 }
 private get info(){return this.board.info;}
 private set info(value:EventBoard["info"]){this.board.info=value;}
 private get ownerId(){return this.board.ownerId;}
 private set ownerId(value:EventBoard["ownerId"]){this.board.ownerId=value;}
 private get eventId(){return this.board.eventId;}
 private set eventId(value:EventBoard["eventId"]){this.board.eventId=value;}
 private get durationMinutes(){return this.board.durationMinutes;}
 private set durationMinutes(value:EventBoard["durationMinutes"]){this.board.durationMinutes=value;}
 private newEventId(){this.eventId=this.ownerId?"event-"+(this.rev+1):null;this.suggestions=[];}
 private members=roster(this.cfg.count);
 private get eventParticipantIds(){return this.board.eventParticipantIds;}
 private set eventParticipantIds(value:EventBoard["eventParticipantIds"]){this.board.eventParticipantIds=value;}
 private get suggestions(){return this.board.suggestions;}
 private set suggestions(value:EventBoard["suggestions"]){this.board.suggestions=value;}
 private participants(){return this.eventParticipantIds===null?this.members:this.members.filter(m=>this.eventParticipantIds!.includes(m.id));}
 private participant(id:string){const m=this.person(id);if(!this.participants().some(p=>p.id===id))deny("You are not a participant in this event.");return m;}
 private updateParticipants(ids:unknown){
  if(!this.ownerId)deny("Only a member-created event can change participants.");
  const next=participantIds(ids),prior=this.participants().map(m=>m.id).sort();
  if(!next.includes(this.ownerId!)||next.some(id=>!this.members.some(m=>m.id===id)))throw new RuleError(400,"Include the event owner and choose existing group members.");
  if(next.join("|")===prior.join("|"))return false;
  if(this.p?.status==="confirmed"||this.p?.status==="cancelled")deny("This event is resolved. Start a new draft before changing participants.");
  const rules=this.attendanceRules();if((rules.minimum??0)>next.length||rules.required.some(id=>!next.includes(id)))deny("Adjust the minimum or required participants before changing the roster.");
  this.eventParticipantIds=next;
  const removed=new Set(prior.filter(id=>!next.includes(id)));
  for(const slot of this.slots){slot.busy=slot.busy.filter(id=>!removed.has(id));slot.cost=slot.cost.filter(id=>!removed.has(id));}
  for(const id of removed)this.calendarBusy.delete(id);
  for(const suggestion of this.suggestions)if(suggestion.status==="pending"&&next.includes(suggestion.suggestedMemberId))suggestion.status="approved";
  this.clearReviews();this.rejected.clear();const open=this.open();if(open)open.status="stale";return true;
 }
 private get slots(){return this.board.slots;}
 private set slots(value:EventBoard["slots"]){this.board.slots=value;}
 private get customTimes(){return this.board.customTimes;}
 private set customTimes(value:EventBoard["customTimes"]){this.board.customTimes=value;}
 private get calendarBusy(){return this.board.calendarBusy;}
 private set calendarBusy(value:EventBoard["calendarBusy"]){this.board.calendarBusy=value;}
 // Receipt is bound to the exact candidate slate, event details and the member's last change.
 private get reviewEpoch(){return this.board.reviewEpoch;}
 private set reviewEpoch(value:EventBoard["reviewEpoch"]){this.board.reviewEpoch=value;}
 private get reviewChanges(){return this.board.reviewChanges;}
 private set reviewChanges(value:EventBoard["reviewChanges"]){this.board.reviewChanges=value;}
 private get reviews(){return this.board.reviews;}
 private set reviews(value:EventBoard["reviews"]){this.board.reviews=value;}
 private clearReviews(){this.reviewEpoch=this.rev+1;this.reviewChanges.clear();this.reviews.clear();}
 private touchReview(memberId:string){this.reviewChanges.set(memberId,this.rev+1);}
 private reviewKey(memberId:string){
   if(!this.ownerId||!this.customTimes||!this.participants().some(m=>m.id===memberId))return null;
   const future=this.slots.filter(s=>s.start>this.now).map(s=>s.id);
   return future.length?[this.reviewEpoch,memberId,this.reviewChanges.get(memberId)??0,...future].join(":"):null;
 }
 private hasReviewed(memberId:string){
   const key=this.reviewKey(memberId);
   return key!==null&&this.reviews.get(memberId)===key;
 }
 private get now(){return this.board.now;}
 private set now(value:EventBoard["now"]){this.board.now=value;}
 private get realClock(){return this.board.realClock;}
 private set realClock(value:EventBoard["realClock"]){this.board.realClock=value;}
 private rev=0;
 private serial=0;
 private get p(){return this.board.p;}
 private set p(value:EventBoard["p"]){this.board.p=value;}
 private archived:ArchivedEvent[]=[];
 private archiveCount=0;
 private archive(reason:ArchivedEvent["reason"]){
   if(!this.ownerId)return; // Sample events are practice fixtures, not real group history.
   const p=this.p,status=p?this.status(p):"draft";
   if(status==="open")deny("An open vote cannot be archived.");
   const {title,location,city,description,priceCents}=this.info;
   this.archived.unshift({id:"archive-"+(this.rev+1),eventId:this.eventId!,durationMinutes:p?.durationMinutes??this.durationMinutes,proposalId:p?.id??null,ownerId:this.ownerId,details:{title,location,city,description,priceCents},
     status:status as ArchivedEvent["status"],reason,start:p?iso(this.lookup(p.slotId).start):null,
     archivedAt:iso(this.now),clock:this.realClock?"real":"simulated",
     votes:p?{yes:this.yes(p),no:p.votes.size-this.yes(p),pending:p.participantIds.length-p.votes.size,minimum:p.minimum}:null});
   this.archiveCount++;
   if(this.archived.length>HISTORY_LIMIT)this.archived.pop();
 }
 private mail:Mail[]=[];
 // A closed board does not release a confirmed time. Replay reconstructs these from confirmations/cancellations.
 private commitments=new Map<string,Commitment>();
 private overlap(p:Proposal,ids:string[]){
  if(!this.eventId)return null;
  const start=this.lookup(p.slotId).start,end=start+p.durationMinutes*60000;
  const rows=ids.flatMap(memberId=>[...this.commitments.values()].filter(c=>c.eventId!==this.eventId&&c.attendees.includes(memberId)&&start<c.end&&c.start<end).map(c=>({memberId,eventId:c.eventId,proposalId:c.proposalId,title:c.title,start:iso(c.start),end:iso(c.end)})));
  rows.sort((a,b)=>(a.memberId+":"+a.eventId).localeCompare(b.memberId+":"+b.eventId));
  if(!rows.length)return null;
  const key=createHash("sha256").update(JSON.stringify([p.id,start,end,rows.map(r=>[r.memberId,r.eventId,r.proposalId,r.start,r.end])])).digest("hex");
  return {key,affectedCount:new Set(rows.map(r=>r.memberId)).size,rows};
 }
 private requireOverlapAck(c:GroupCommand,p:Proposal,ids:string[]){
  if(c.warnOverlaps!==true)return; // Existing v1 records replay without retroactive warnings.
  const warning=this.overlap(p,ids);
  if(warning&&warning.key!==c.overlapAck)deny("This reservation overlaps another confirmed event. Review the warning and choose whether to proceed.");
 }
 private get rejected(){return this.board.rejected;}
 private set rejected(value:EventBoard["rejected"]){this.board.rejected=value;}
 private get notice(){return this.board.notice;}
 private set notice(value:EventBoard["notice"]){this.board.notice=value;}
 private status(p:Proposal):Status{return this.realClock&&p.status==="open"&&this.now>=p.deadline?"expired":p.status;}
 private open(){const p=this.p;return p&&this.status(p)==="open"?p:null;}
 private lookup(id:string){return this.slots.find(s=>s.id===id)??deny("Unknown slot.");}
 private busy(s:Time,id:string){return s.busy.includes(id)||(this.calendarBusy.get(id)?.has(s.id)??false);}
 private person(id:string){return this.members.find(m=>m.id===id)??deny("Unknown participant.");}
 private active(id:string){
   const p=this.open();
   return p&&p.id===id&&this.now<p.deadline?p:deny("This proposal is closed or no longer current.");
 }
 private yes(p:Proposal){return [...p.votes.values()].filter(v=>v==="yes").length;}
 private valid(s:Time,hours=this.cfg.hours){
   const rules=this.attendanceRules();
   return s.start>this.now+hours*HOUR&&!this.rejected.has(s.id)&&
     rules.required.every(id=>!this.busy(s,id))&&this.participants().filter(m=>!this.busy(s,m.id)).length>=(rules.minimum??0);
 }
 private ranked(){
   const participants=this.participants();
   return this.slots.filter(s=>this.valid(s)).map(s=>({
     id:s.id,start:iso(s.start),available:participants.filter(m=>!this.busy(s,m.id)).length,
     peak:Math.max(...participants.map(m=>m.burden+Number(s.cost.includes(m.id)))),
     added:s.cost.filter(m=>participants.some(x=>x.id===m)).length,
   })).sort((a,b)=>a.peak-b.peak||a.added-b.added||compareStart(a,b));
 }
 private due(p:Proposal){return this.now>=p.deadline-24*HOUR&&this.now<p.deadline;}
 snapshot(memberId?:string,viewAt?:number,eventId?:string):ReturnType<GroupRound["view"]>{
   const previous=this.board;
   const target=eventId===undefined?previous:this.boards.get(eventId);
   if(!target)deny("This event is no longer active. Refresh and retry.");
   this.board=target!;const prior=this.now;
   if(this.realClock&&viewAt!==undefined)this.now=Math.max(prior,viewAt);
   try{return this.view(memberId,viewAt);}finally{this.now=prior;this.board=previous;}
 }
 private activeEvents(viewAt?:number){
  return [...this.boards.values()].map(b=>{const p=b.p,current=b.realClock&&viewAt!==undefined?Math.max(b.now,viewAt):b.now;
    return {id:b.eventId!,title:b.info.title,ownerId:b.ownerId!,status:p?(p.status==="open"&&b.realClock&&current>=p.deadline?"expired":p.status):"draft",
      start:p?iso(b.slots.find(s=>s.id===p.slotId)!.start):null,durationMinutes:p?.durationMinutes??b.durationMinutes,
      participantCount:b.eventParticipantIds?.length??this.members.length};});
 }
 private view(memberId?:string,viewAt?:number){
   const p=this.p, slots=this.ranked(),rules=this.attendanceRules(),participants=this.participants();
   const member=memberId?this.person(memberId):null;
   const participating=!!member&&participants.some(m=>m.id===member.id);
   const reviewKey=participating?this.reviewKey(member!.id):null;
   const reviewed=this.ownerId&&this.customTimes?participants.filter(m=>this.hasReviewed(m.id)).length:0;
   const pending=p?p.participantIds.length-p.votes.size:0;
   const reminderCount=p?this.mail.filter(m=>m.proposalId===p.id).length:0;
   const requiredPending=p?p.required.filter(id=>p.votes.get(id)!=="yes").length:0;
   const eligibleReminders=p&&this.status(p)==="open"&&this.due(p)?this.recipients(p).length:0;
   const open=this.open();
   const personalOverlap=open&&participating?this.overlap(open,[member!.id]):null;
   const ownerOverlap=open&&member&&member.id===this.ownerId?this.overlap(open,[...open.votes].filter(([,vote])=>vote==="yes").map(([id])=>id)):null;
   return {
     revision:this.rev,now:iso(this.now),realClock:this.realClock,event:{...this.info},eventId:this.eventId,parallelBoard:this.board.parallel,activeEvents:this.activeEvents(viewAt),durationMinutes:this.durationMinutes,eventRules:this.ownerId?{minimum:rules.minimum,required:[...rules.required]}:null,participantCount:participants.length,eventParticipantIds:this.ownerId?participants.map(m=>m.id):null,eventOwnerId:this.ownerId,candidateTimes:this.customTimes?this.slots.map(s=>localKey(s.start)):null,
     noticeLinked:!!p&&this.notice?.proposalId===p.id,
     noticeRef:p&&this.notice?.proposalId===p.id?{...this.notice.ref}:null,
     alternatives:p?.status==="cancelled"?fixtureAlternatives(this.info,participants.length):[],config:{...this.cfg,minimum:rules.minimum??0,required:[...rules.required]},
     members:this.members.map(({id,name,reminders})=>({id,name,reminders})),
     slots,first:[...slots].sort(compareStart)[0]?.id??null,
     recommendation:slots[0]?.id??null,
     proposal:p?{id:p.id,slotId:p.slotId,start:iso(this.lookup(p.slotId).start),durationMinutes:p.durationMinutes,requiredCount:p.required.length,status:this.status(p),deadline:iso(p.deadline),
       replaces:p.replaces??null,
       yes:this.yes(p),pending,no:p.votes.size-this.yes(p),minimum:p.minimum,requiredPending,
       ready:this.status(p)==="open"&&this.yes(p)>=p.minimum&&!requiredPending&&this.now<p.deadline,
       reminderAt:iso(p.deadline-24*HOUR),reminderCount,eligibleReminders}:null,
     roundSummary:p?{schemaVersion:1,clock:this.realClock?"real":"simulated",status:this.status(p),participants:p.participantIds.length,
       responses:{yes:this.yes(p),no:p.votes.size-this.yes(p),pending},
       minimumYes:p.minimum,requiredApprovalsMissing:requiredPending,
       dummyRemindersPrepared:reminderCount,replacementAtOriginalTime:!!p.replaces,
       ...(this.realClock?{elapsedMinutesToConfirmation:p.confirmedAt===undefined?null:(p.confirmedAt-p.openedAt)/60000}:
        {simulatedMinutesToConfirmation:p.confirmedAt===undefined?null:(p.confirmedAt-p.openedAt)/60000})}:null,
     outbox:this.mail.slice(-100).map(row=>({...row})),
     availabilityReview:this.ownerId&&this.customTimes?{reviewed,pending:participants.length-reviewed,total:participants.length}:null,
     ...(member?{history:this.archived.map(e=>({...e,details:{...e.details},votes:e.votes?{...e.votes}:null})),historyCount:this.archiveCount,myParticipating:participating,myOverlap:personalOverlap?{key:personalOverlap.key,events:personalOverlap.rows.map(({eventId,title,start,end})=>({eventId,title,start,end}))}:null,ownerOverlap:ownerOverlap?{key:ownerOverlap.key,affectedCount:ownerOverlap.affectedCount}:null,participantSuggestions:this.suggestions.filter(x=>member.id===this.ownerId||x.memberId===member.id).map(x=>({...x})),myAvailabilityReview:reviewKey?{key:reviewKey,reviewed:this.hasReviewed(member.id)}:null,myVote:p?.votes.has(member.id)?{proposalId:p.id,choice:p.votes.get(member.id)!}:null,myAvailability:this.slots.filter(s=>participating&&s.start>this.now).map(s=>({slotId:s.id,start:iso(s.start),available:!s.busy.includes(member.id),inconvenient:this.customTimes&&s.cost.includes(member.id),calendarBusy:this.calendarBusy.get(member.id)?.has(s.id)??false}))}:{}),
     calendarImports:[...this.calendarBusy].map(([memberId,busy])=>({memberId,busySlots:[...busy]}))
   };
 }
 readyForCapture():Mail[]{
   const p=this.open();if(!p||!this.due(p))return [];
   const valid=new Set(this.members.filter(m=>p.participantIds.includes(m.id)&&m.reminders&&!p.votes.has(m.id)).map(m=>p.id+":"+m.id));
   return this.mail.filter(m=>m.proposalId===p.id&&valid.has(m.id)).map(m=>({...m}));
 }
 private recipients(p:Proposal){
   const ids=new Set(this.mail.map(x=>x.id));
   return this.members.filter(m=>p.participantIds.includes(m.id)&&m.reminders&&!p.votes.has(m.id)&&!ids.has(p.id+":"+m.id));
 }
 dispatch(c:GroupCommand):ReturnType<GroupRound["view"]>{
   const previous=this.board,parallel=c.type==="create-event"&&c.parallel===true;
   if(parallel&&(c.eventId!==undefined||this.boards.size>=100))deny("Create a new event without an existing event ID (100 active boards maximum).");
   if(this.boards.size>1&&c.eventId===undefined&&!parallel&&!["reset","preference"].includes(c.type))
    deny("Choose the event you want to update.");
   const target=parallel?new EventBoard():c.eventId===undefined?previous:this.boards.get(c.eventId);
   if(!target)deny("This event changed. Refresh and retry.");
   this.board=target!;if(parallel)this.board.parallel=true;
   const prior=this.now,mode=this.realClock,rev=this.rev,oldId=this.eventId;
   let selected=previous;
   try{
    const start=c.type==="candidate-times"&&c.realTiming===true&&!this.realClock;
    if(start||this.realClock){
      if(c.clockAt===undefined)deny("This action requires the server clock.");
      this.now=start?c.clockAt!:Math.max(this.now,c.clockAt!);this.realClock=true;
    }
    const result=this.apply(c);
    if(this.rev===rev)return result;
    if(c.type==="reset"){this.boards.clear();selected=this.board;}
    else{
     if(oldId&&oldId!==this.eventId)this.boards.delete(oldId);
     if(this.eventId)this.boards.set(this.eventId,this.board);
     if(parallel)selected=this.board;
     else if(previous===this.board&&!this.eventId)selected=[...this.boards.values()].at(-1)??this.board;
    }
    const resultBoard=this.eventId?this.board:selected;
    this.board=resultBoard;return this.view();
   }finally{
    if(this.rev===rev){target!.now=prior;target!.realClock=mode;}
    this.board=selected;
   }
 }
 private apply(c:GroupCommand){
   const old=this.p;
   if(c.eventId!==undefined&&c.eventId!==this.eventId)deny("This event changed. Refresh and retry.");
   if(c.type==="confirm"&&old?.status==="confirmed"&&old.id===c.proposalId)return this.snapshot();
   // Independent members can review concurrently. The member-specific key, not
   // another person's revision, decides whether the reviewed inputs are unchanged.
   if(c.revision!==this.rev&&!(c.type==="availability-review"&&c.revision<this.rev))
     deny("This view changed. Refresh and retry.");
   switch(c.type){
    case "create-event":{
      if(this.ownerId||old)deny("Close the current event before creating another.");
      const minutes=duration(c.durationMinutes??DEFAULT_DURATION_MINUTES),rules=c.rules===undefined?null:this.validatedEventRules(c.rules);
      this.ownerId=this.person(c.ownerId).id;this.newEventId();this.durationMinutes=minutes;this.eventRuleOverride=rules;this.eventParticipantIds=null;
      if(JSON.stringify(this.info)!==JSON.stringify(c.details))this.clearReviews(); this.info={...c.details};break;
    }
    case "event-duration":{
      if(!this.ownerId||c.eventId!==this.eventId)deny("Only a current member-created event can change duration.");
      const minutes=duration(c.durationMinutes);
      if(minutes===this.durationMinutes)return this.snapshot();
      if(old?.status==="confirmed"||old?.status==="cancelled")deny("This event is resolved. Start a new draft before changing duration.");
      if(this.calendarBusy.size)deny("Disconnect imported calendar availability before changing duration; review it again for the new duration.");
      this.durationMinutes=minutes;this.clearReviews();
      const open=this.open();if(open)open.status="stale";break;
    }
    case "event-rules":{
      if(!this.ownerId||c.eventId!==this.eventId)deny("Only a current member-created event can change attendance rules.");
      const rules=this.validatedEventRules(c.rules),prior=this.attendanceRules();
      if(rules.minimum===prior.minimum&&rules.required.join("|")===prior.required.join("|"))return this.snapshot();
      if(old?.status==="confirmed"||old?.status==="cancelled")deny("This event is resolved. Start a new draft before changing attendance rules.");
      this.eventRuleOverride=rules;this.clearReviews();this.rejected.clear();const open=this.open();if(open)open.status="stale";break;
    }
    case "event-participants":{
      if(c.eventId!==this.eventId)deny("This event changed. Refresh and retry.");
      if(!this.updateParticipants(c.memberIds))return this.snapshot();break;
    }
    case "participant-suggest":{
      if(!this.ownerId||c.eventId!==this.eventId)deny("Choose a member-created event.");
      this.participant(c.memberId);this.person(c.suggestedMemberId);
      if(old?.status==="confirmed"||old?.status==="cancelled")deny("This event is resolved.");
      if(this.participants().some(m=>m.id===c.suggestedMemberId))deny("That member already participates.");
      if(this.suggestions.some(s=>s.suggestedMemberId===c.suggestedMemberId&&s.status==="pending"))deny("That member is already suggested.");
      if(this.suggestions.length>=100)deny("This event has reached its suggestion limit.");
      this.suggestions.push({id:"suggestion-"+(this.rev+1),memberId:c.memberId,suggestedMemberId:c.suggestedMemberId,status:"pending"});break;
    }
    case "participant-decision":{
      if(!this.ownerId||c.eventId!==this.eventId)deny("Choose a member-created event.");
      if(old?.status==="confirmed"||old?.status==="cancelled")deny("This event is resolved.");
      const suggestion=this.suggestions.find(s=>s.id===c.suggestionId&&s.status==="pending")??deny("This suggestion is no longer pending.");
      if(c.approve){this.updateParticipants([...this.participants().map(m=>m.id),suggestion.suggestedMemberId]);suggestion.status="approved";}
      else suggestion.status="declined";break;
    }
    case "close-event":{
      if(this.open())deny("Cancel the open vote before closing this event.");
      if(this.board.parallel&&old?.status==="confirmed"&&this.lookup(old.slotId).start+old.durationMinutes*60000>this.now)deny("Keep this confirmed future event open. You can create other events in parallel.");
      if(!this.ownerId&&!old)deny("There is no event to close.");this.archive("closed");
      this.ownerId=null;this.eventId=null;this.durationMinutes=DEFAULT_DURATION_MINUTES;this.eventRuleOverride=null;this.eventParticipantIds=null;this.suggestions=[];this.p=null;this.notice=null;this.info=initialDetails();this.rejected.clear();this.clearReviews();
      if(this.customTimes){this.slots=times();this.customTimes=false;this.calendarBusy.clear();}
      if(this.realClock){this.realClock=false;this.now=START;}
      break;
    }
    case "candidate-times":{
      if(!this.ownerId||old)deny("Only a member-created draft can change times before voting.");
      if(c.starts.some(s=>Date.parse(lisbonStart(s))<=this.now+this.cfg.hours*HOUR))
        deny("Leave enough time for the full voting window before every candidate.");
      if(this.customTimes&&this.slots.map(s=>localKey(s.start)).join("|")===c.starts.join("|"))return this.snapshot();
      this.slots=c.starts.map((s,i)=>({id:"candidate-"+(this.rev+1)+"-"+(i+1),start:Date.parse(lisbonStart(s)),busy:[],cost:[]}));
      this.customTimes=true;this.calendarBusy.clear();this.rejected.clear();this.clearReviews();break;
    }
    case "details":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Event details are locked for this proposal. Cancel it and choose a new draft to make changes.");
      if(JSON.stringify(this.info)!==JSON.stringify(c.details))this.clearReviews(); this.info={...c.details};break;
    }
    case "notice-link":{
      if(old?.status!=="confirmed"||old.id!==c.proposalId||this.notice?.proposalId===old.id||
         iso(this.lookup(old.slotId).start)!==c.ref.start)deny("This invitation cannot be linked.");
      this.notice={proposalId:c.proposalId,ref:{...c.ref}};break;
    }
    case "cancel":{
      const p=old??deny("This proposal cannot be cancelled.");
      if(p.id!==c.proposalId||!["open","confirmed"].includes(this.status(p)))deny("This proposal cannot be cancelled.");
      if(p.status==="confirmed"){
        const slot=this.lookup(p.slotId);
        for(const m of this.members)if(p.votes.get(m.id)==="yes"&&slot.cost.includes(m.id))m.burden--;
        if(this.eventId)this.commitments.delete(this.eventId);
      }
      p.status="cancelled";break;
    }
    case "replacement-propose":{
      if(old?.status!=="cancelled"||old.id!==c.proposalId)deny("This cancelled proposal changed. Refresh and retry.");
      const previous=old??deny("This proposal cannot be replaced.");
      const blockers=replacementBlockers(this.info,c.details,c.check,this.participants().length);
      if(blockers.length)deny(blockers.join(" "));
      const slot=this.lookup(previous.slotId);
      if(slot.start<=this.now+this.cfg.hours*HOUR)deny("There is not enough time for a fresh vote at the original time. Choose another time.");
      if(!this.valid(slot))deny("The original time no longer meets the group rules. Choose another time.");this.archive("replacement");this.newEventId();
      this.info={...c.details};
      this.p={id:"round-"+(++this.serial),slotId:slot.id,participantIds:this.participants().map(m=>m.id),durationMinutes:this.durationMinutes,openedAt:this.now,deadline:this.now+this.cfg.hours*HOUR,
        minimum:this.attendanceRules().minimum??0,required:[...this.attendanceRules().required],votes:new Map(),status:"open",replaces:previous.id};
      this.rejected.clear();this.clearReviews();
      break;
    }
    case "replacement-details":{
      if(old?.status!=="cancelled"||old.id!==c.proposalId)deny("This cancelled proposal changed. Refresh and retry.");
      this.archive("replacement");this.newEventId();this.info={...c.details};this.p=null;this.rejected.clear();this.clearReviews();break;
    }
    case "alternative":{
      if(old?.status!=="cancelled")deny("Cancel the current event before picking a replacement.");
      const a=fixtureAlternatives(this.info,this.participants().length).find(x=>x.id===c.candidateId)??deny("This alternative is no longer available.");
      this.archive("replacement");this.newEventId();this.info=eventDetails(a);
      this.p=null;this.rejected.clear();this.clearReviews();break;
    }
    case "configure":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Close or reset the current round before changing the group settings.");
      const prior=this.members;
      this.cfg={...c.config,required:[...c.config.required]}; this.eventRuleOverride=null;this.eventParticipantIds=null;this.suggestions=[];this.p=null;this.clearReviews();
      this.members=roster(c.config.count).map(m=>prior.find(p=>p.id===m.id)??m);
      break;
    }
    case "propose":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Resolve or reset the current proposal first.");
      const s=this.lookup(c.slotId);
      if(!this.valid(s))deny("That time cannot meet the current rules.");
      this.p={id:"round-"+(++this.serial),slotId:s.id,participantIds:this.participants().map(m=>m.id),durationMinutes:this.durationMinutes,openedAt:this.now,deadline:this.now+this.cfg.hours*HOUR,
        minimum:this.attendanceRules().minimum??0,required:[...this.attendanceRules().required],votes:new Map(),status:"open"};
      break;
    }
    case "vote":{
      const p=this.active(c.proposalId),m=this.participant(c.memberId);
      if(!p.participantIds.includes(m.id))deny("You are not on this proposal’s participant list.");
      if(p.votes.has(m.id))deny("This participant already voted on that proposal.");
      if(c.vote==="yes"&&this.busy(this.lookup(p.slotId),m.id))deny("That participant has a conflict at this time.");
      if(c.vote==="yes")this.requireOverlapAck(c,p,[m.id]);
      p.votes.set(m.id,c.vote);
      if(c.vote==="no"&&p.required.includes(m.id)){p.status="declined";this.rejected.add(p.slotId);}
      break;
    }
    case "simulate":{
      const p=this.open()??deny("Open a proposal first."),s=this.lookup(p.slotId);
      const batch=this.participants().filter(m=>p.participantIds.includes(m.id)&&!p.required.includes(m.id)&&!p.votes.has(m.id)&&!this.busy(s,m.id)).slice(0,10);
      if(!batch.length)return this.snapshot();
      for(const m of batch)p.votes.set(m.id,"yes");
      break;
    }
    case "calendar-sync":{
      if(old?.status==="confirmed"&&c.busySlots!==null)deny("This event is confirmed. Calendar availability is read-only for that round.");
      const m=c.busySlots===null?this.person(c.memberId):this.participant(c.memberId), previous=this.calendarBusy.get(m.id);
      if(c.busySlots!==null)for(const id of c.busySlots)this.lookup(id);
      const next=c.busySlots===null?undefined:new Set(c.busySlots);
      if((!previous&&!next)||(previous&&next&&previous.size===next.size&&[...next].every(i=>previous.has(i))))return this.snapshot();
      if(next)this.calendarBusy.set(m.id,next);else this.calendarBusy.delete(m.id);this.touchReview(m.id);
      // Hard busy supersedes a soft preference on a member-created slate.
      if(this.customTimes&&next)for(const slot of this.slots)if(next.has(slot.id))slot.cost=slot.cost.filter(id=>id!==m.id);
      const p=this.open();if(p&&Boolean(previous?.has(p.slotId))!==Boolean(next?.has(p.slotId)))p.status="stale";
      break;
    }
    case "availability":{
      if(old?.status==="confirmed")deny("This event is confirmed. Ask the organizer to cancel it before changing availability.");
      const m=this.participant(c.memberId),slot=this.lookup(c.slotId);
      if(slot.start<=this.now)deny("This slot has already passed.");
      if((!slot.busy.includes(m.id))===c.available)return this.snapshot();
      this.touchReview(m.id);if(c.available)slot.busy=slot.busy.filter(x=>x!==m.id);
      else{
        slot.busy.push(m.id);
        if(this.customTimes)slot.cost=slot.cost.filter(id=>id!==m.id);
      }
      const p=this.open();if(p?.slotId===slot.id)p.status="stale";
      break;
    }
    case "inconvenience":{
      if(!this.ownerId||!this.customTimes)deny("Set member-created candidate times first.");
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")
        deny("Inconvenience preferences are locked for the active or resolved vote.");
      const m=this.participant(c.memberId),slot=this.lookup(c.slotId);
      if(slot.start<=this.now)deny("This slot has already passed.");
      if(c.inconvenient&&this.busy(slot,m.id))deny("Mark the time available before adding inconvenience.");
      if(slot.cost.includes(m.id)===c.inconvenient)return this.snapshot();
      this.touchReview(m.id);if(c.inconvenient)slot.cost.push(m.id);else slot.cost=slot.cost.filter(id=>id!==m.id);
      break;
    }
    case "availability-review":{
      const member=this.participant(c.memberId),key=this.reviewKey(member.id);
      if(!key||key!==c.reviewKey)deny("Availability or event details changed. Review the current times again.");
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")
        deny("Availability review is available before voting.");
      if(this.reviews.get(member.id)===key)return this.snapshot();
      this.reviews.set(member.id,key!);break;
    }
    case "preference":{
      const m=this.person(c.memberId);
      if(m.reminders===c.enabled)return this.snapshot();
      m.reminders=c.enabled;break;
    }
    case "advance":{
      if(this.realClock)deny("A real voting clock cannot be advanced manually.");
      this.now+=24*HOUR;
      const p=this.open();
      if(p&&this.now>=p.deadline)p.status="expired";
      break;
    }
    case "conflict":{
      if(old?.status==="confirmed")deny("Reset the demo before simulating a new conflict.");
      const slot=this.lookup(c.slotId);
      const marker=this.attendanceRules().required.find(id=>!slot.busy.includes(id))??this.participants().find(m=>!slot.busy.includes(m.id))?.id;
      if(!marker)return this.snapshot();
      slot.busy.push(marker);this.touchReview(marker);
      const p=this.open();
      if(p?.slotId===slot.id){p.status="stale";this.rejected.add(slot.id);}
      break;
    }
    case "reminders":{
      const p=this.active(c.proposalId);
      if(!this.due(p))return this.snapshot();
      const recipients=this.recipients(p);
      if(!recipients.length)return this.snapshot();
      for(const m of recipients)this.mail.push({id:p.id+":"+m.id,proposalId:p.id,
        to:m.id+"@example.invalid",subject:"Reminder: vote on your FairSlot proposal",
        body:"A group proposal is waiting for your vote. Deadline: "+iso(p.deadline)+
          ". Open the local FairSlot proposal page (/?group=large) to respond. This is a dry-run preview; no email was sent.",
        preparedAt:iso(this.now)});
      break;
    }
    case "confirm":{
      const p=this.active(c.proposalId),slot=this.lookup(p.slotId);
      if(this.yes(p)<p.minimum||p.required.some(id=>p.votes.get(id)!=="yes"))deny("Need the minimum number of yes votes and every required attendee.");
      if(slot.start<=this.now||[...p.votes.entries()].some(([id,v])=>v==="yes"&&this.busy(slot,id)))deny("A conflict invalidated the approvals.");
      const attendees=p.participantIds.filter(id=>p.votes.get(id)==="yes");
      this.requireOverlapAck(c,p,attendees);
      p.status="confirmed";p.confirmedAt=this.now;
      if(this.eventId)this.commitments.set(this.eventId,{eventId:this.eventId,proposalId:p.id,title:this.info.title,start:slot.start,end:slot.start+p.durationMinutes*60000,attendees});
      for(const m of this.members)if(p.votes.get(m.id)==="yes"&&slot.cost.includes(m.id))m.burden++;
      break;
    }
    case "reset":{
      this.cfg=initial();this.members=roster(this.cfg.count);this.slots=times();this.customTimes=false;
      this.now=START;this.realClock=false;this.p=null;this.ownerId=null;this.eventId=null;this.durationMinutes=DEFAULT_DURATION_MINUTES;this.eventRuleOverride=null;this.eventParticipantIds=null;this.suggestions=[];this.info=initialDetails();this.mail=[];this.calendarBusy.clear();this.rejected.clear();this.clearReviews();this.archived=[];this.archiveCount=0;this.commitments.clear();
      break;
    }
   }
   this.rev++;
   return this.snapshot();
 }
}
export type GroupSnapshot=ReturnType<GroupRound["snapshot"]>;
export function restoreGroup(events:GroupCommand[]){
 const state=new GroupRound();
 for(const event of events){
   const expected=state.snapshot().revision+1;
   if(state.dispatch(event).revision!==expected)throw new Error("Non-advancing group event log entry.");
 }
 return state;
}
export class GroupStore{
 private events:GroupCommand[];
 private state:GroupRound;
 constructor(private readonly file?:string) {
   this.events=file?loadEvents(file,decodeGroup):[];
   this.state=restoreGroup(this.events);
 }
 snapshot(memberId?:string,viewAt?:number,eventId?:string){return this.state.snapshot(memberId,viewAt,eventId);}
 readyForCapture(){return this.state.readyForCapture();}
 dispatch(event:GroupCommand,clock?:()=>number){
   if(clock)event={...event,clockAt:clock()};
   if(!this.file)return this.state.dispatch(event);
   const candidate=restoreGroup(this.events);
   const current=this.state.snapshot().revision;
   const result=candidate.dispatch(event);
   if(result.revision===current)return result;
   const next=[...this.events,event];
   saveEvents(this.file,next);
   this.events=next;this.state=candidate;
   return result;
 }
}

