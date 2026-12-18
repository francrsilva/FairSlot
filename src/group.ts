import {RuleError} from "./domain";
import {loadEvents,saveEvents} from "./store";
import {eventDetails,initialDetails,fixtureAlternatives,replacementBlockers,replacementCheck} from "./alternatives";
import type {EventDetails,ReplacementCheck} from "./alternatives";
import type {NoticeReference} from "./calendar-notice";

const HOUR=3600000;
const START=Date.UTC(2027,0,9,12);
type Vote="yes"|"no";
type Status="open"|"declined"|"stale"|"expired"|"confirmed"|"cancelled";
type Participant={id:string;name:string;reminders:boolean;burden:number};
type Time={id:string;start:number;busy:string[];cost:string[]};
type Proposal={id:string;slotId:string;deadline:number;minimum:number;required:string[];votes:Map<string,Vote>;status:Status;replaces?:string};
export type Mail={id:string;proposalId:string;to:string;subject:string;body:string;preparedAt:string};
type Config={count:number;minimum:number;required:string[];hours:number};
export type GroupCommand=
  | {type:"details";revision:number;details:EventDetails}
  | {type:"availability";revision:number;memberId:string;slotId:string;available:boolean}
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

export function decodeGroup(raw:unknown):GroupCommand{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new RuleError(400,"Expected an object.");
 const r=raw as Record<string,unknown>, revision=r.revision;
 if(typeof revision!=="number"||!Number.isSafeInteger(revision)||revision<0)throw new RuleError(400,"Invalid revision.");
 const str=(name:string)=>{
  const v=r[name];if(typeof v!=="string"||!v.trim())throw new RuleError(400,"Missing "+name+".");
  return v;
 };
 switch(r.type){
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
       typeof minimum!=="number"||!Number.isInteger(minimum)||minimum<1||minimum>count||
       typeof hours!=="number"||!Number.isInteger(hours)||hours<6||hours>72||
       !Array.isArray(required)||required.some(x=>typeof x!=="string")||
       new Set(required).size!==required.length||required.length>minimum||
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
  case "preference":
    if(typeof r.enabled!=="boolean")throw new RuleError(400,"Invalid reminder preference.");
    return {type:r.type,revision,memberId:str("memberId"),enabled:r.enabled};
  case "advance":case "simulate":case "reset":return {type:r.type,revision};
  default:throw new RuleError(400,"Unknown group command.");
 }
}

class GroupRound{
 private cfg=initial();
 private info=initialDetails();
 private members=roster(this.cfg.count);
 private slots=times();
 private calendarBusy=new Map<string,Set<string>>();
 private now=START;
 private rev=0;
 private serial=0;
 private p:Proposal|null=null;
 private mail:Mail[]=[];
 private rejected=new Set<string>();
 private notice:{proposalId:string;ref:NoticeReference}|null=null;
 private open(){const p=this.p;return p?.status==="open"?p:null;}
 private lookup(id:string){return this.slots.find(s=>s.id===id)??deny("Unknown slot.");}
 private busy(s:Time,id:string){return s.busy.includes(id)||(this.calendarBusy.get(id)?.has(s.id)??false);}
 private person(id:string){return this.members.find(m=>m.id===id)??deny("Unknown participant.");}
 private active(id:string){
   const p=this.open();
   return p&&p.id===id&&this.now<p.deadline?p:deny("This proposal is closed or no longer current.");
 }
 private yes(p:Proposal){return [...p.votes.values()].filter(v=>v==="yes").length;}
 private valid(s:Time,hours=this.cfg.hours){
   return s.start>this.now+hours*HOUR&&!this.rejected.has(s.id)&&
     this.cfg.required.every(id=>!this.busy(s,id))&&this.members.filter(m=>!this.busy(s,m.id)).length>=this.cfg.minimum;
 }
 private ranked(){
   return this.slots.filter(s=>this.valid(s)).map(s=>({
     id:s.id,start:iso(s.start),available:this.members.filter(m=>!this.busy(s,m.id)).length,
     peak:Math.max(...this.members.map(m=>m.burden+Number(s.cost.includes(m.id)))),
     added:s.cost.filter(m=>this.members.some(x=>x.id===m)).length,
   })).sort((a,b)=>a.peak-b.peak||a.added-b.added||compareStart(a,b));
 }
 private due(p:Proposal){return this.now>=p.deadline-24*HOUR&&this.now<p.deadline;}
 snapshot(memberId?:string){
   const p=this.p, slots=this.ranked();
   const member=memberId?this.person(memberId):null;
   const pending=p?this.members.length-p.votes.size:0;
   const reminderCount=p?this.mail.filter(m=>m.proposalId===p.id).length:0;
   const requiredPending=p?p.required.filter(id=>p.votes.get(id)!=="yes").length:0;
   const eligibleReminders=p&&p.status==="open"&&this.due(p)?this.recipients(p).length:0;
   return {
     revision:this.rev,now:iso(this.now),event:{...this.info},
     noticeLinked:!!p&&this.notice?.proposalId===p.id,
     noticeRef:p&&this.notice?.proposalId===p.id?{...this.notice.ref}:null,
     alternatives:p?.status==="cancelled"?fixtureAlternatives(this.info,this.cfg.count):[],config:{...this.cfg,required:[...this.cfg.required]},
     members:this.members.map(({id,name,reminders})=>({id,name,reminders})),
     slots,first:[...slots].sort(compareStart)[0]?.id??null,
     recommendation:slots[0]?.id??null,
     proposal:p?{id:p.id,slotId:p.slotId,start:iso(this.lookup(p.slotId).start),status:p.status,deadline:iso(p.deadline),
       replaces:p.replaces??null,
       yes:this.yes(p),pending,no:p.votes.size-this.yes(p),minimum:p.minimum,requiredPending,
       ready:p.status==="open"&&this.yes(p)>=p.minimum&&!requiredPending&&this.now<p.deadline,
       reminderAt:iso(p.deadline-24*HOUR),reminderCount,eligibleReminders}:null,
     outbox:this.mail.slice(-100).map(row=>({...row})),
     ...(member?{myAvailability:this.slots.filter(s=>s.start>this.now).map(s=>({slotId:s.id,start:iso(s.start),available:!s.busy.includes(member.id),calendarBusy:this.calendarBusy.get(member.id)?.has(s.id)??false}))}:{}),
     calendarImports:[...this.calendarBusy].map(([memberId,busy])=>({memberId,busySlots:[...busy]}))
   };
 }
 readyForCapture():Mail[]{
   const p=this.open();if(!p||!this.due(p))return [];
   const valid=new Set(this.members.filter(m=>m.reminders&&!p.votes.has(m.id)).map(m=>p.id+":"+m.id));
   return this.mail.filter(m=>m.proposalId===p.id&&valid.has(m.id)).map(m=>({...m}));
 }
 private recipients(p:Proposal){
   const ids=new Set(this.mail.map(x=>x.id));
   return this.members.filter(m=>m.reminders&&!p.votes.has(m.id)&&!ids.has(p.id+":"+m.id));
 }
 dispatch(c:GroupCommand){
   const old=this.p;
   if(c.type==="confirm"&&old?.status==="confirmed"&&old.id===c.proposalId)return this.snapshot();
   if(c.revision!==this.rev)deny("This view changed. Refresh and retry.");
   switch(c.type){
    case "details":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Event details are locked for this proposal. Cancel it and choose a new draft to make changes.");
      this.info={...c.details};break;
    }
    case "notice-link":{
      if(old?.status!=="confirmed"||old.id!==c.proposalId||this.notice?.proposalId===old.id||
         iso(this.lookup(old.slotId).start)!==c.ref.start)deny("This invitation cannot be linked.");
      this.notice={proposalId:c.proposalId,ref:{...c.ref}};break;
    }
    case "cancel":{
      const p=old??deny("This proposal cannot be cancelled.");
      if(p.id!==c.proposalId||!["open","confirmed"].includes(p.status))deny("This proposal cannot be cancelled.");
      if(p.status==="confirmed"){
        const slot=this.lookup(p.slotId);
        for(const m of this.members)if(p.votes.get(m.id)==="yes"&&slot.cost.includes(m.id))m.burden--;
      }
      p.status="cancelled";break;
    }
    case "replacement-propose":{
      if(old?.status!=="cancelled"||old.id!==c.proposalId)deny("This cancelled proposal changed. Refresh and retry.");
      const previous=old??deny("This proposal cannot be replaced.");
      const blockers=replacementBlockers(this.info,c.details,c.check,this.cfg.count);
      if(blockers.length)deny(blockers.join(" "));
      const slot=this.lookup(previous.slotId);
      if(slot.start<=this.now+this.cfg.hours*HOUR)deny("There is not enough time for a fresh vote at the original time. Choose another time.");
      if(!this.valid(slot))deny("The original time no longer meets the group rules. Choose another time.");
      this.info={...c.details};
      this.p={id:"round-"+(++this.serial),slotId:slot.id,deadline:this.now+this.cfg.hours*HOUR,
        minimum:this.cfg.minimum,required:[...this.cfg.required],votes:new Map(),status:"open",replaces:previous.id};
      this.rejected.clear();
      break;
    }
    case "replacement-details":{
      if(old?.status!=="cancelled"||old.id!==c.proposalId)deny("This cancelled proposal changed. Refresh and retry.");
      this.info={...c.details};this.p=null;this.rejected.clear();break;
    }
    case "alternative":{
      if(old?.status!=="cancelled")deny("Cancel the current event before picking a replacement.");
      const a=fixtureAlternatives(this.info,this.cfg.count).find(x=>x.id===c.candidateId)??deny("This alternative is no longer available.");
      this.info=eventDetails(a);
      this.p=null;this.rejected.clear();break;
    }
    case "configure":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Close or reset the current round before changing the group settings.");
      const prior=this.members;
      this.cfg={...c.config,required:[...c.config.required]}; this.p=null;
      this.members=roster(c.config.count).map(m=>prior.find(p=>p.id===m.id)??m);
      break;
    }
    case "propose":{
      if(this.open()||old?.status==="confirmed"||old?.status==="cancelled")deny("Resolve or reset the current proposal first.");
      const s=this.lookup(c.slotId);
      if(!this.valid(s))deny("That time cannot meet the current rules.");
      this.p={id:"round-"+(++this.serial),slotId:s.id,deadline:this.now+this.cfg.hours*HOUR,
        minimum:this.cfg.minimum,required:[...this.cfg.required],votes:new Map(),status:"open"};
      break;
    }
    case "vote":{
      const p=this.active(c.proposalId),m=this.person(c.memberId);
      if(p.votes.has(m.id))deny("This participant already voted on that proposal.");
      if(c.vote==="yes"&&this.busy(this.lookup(p.slotId),m.id))deny("That participant has a conflict at this time.");
      p.votes.set(m.id,c.vote);
      if(c.vote==="no"&&p.required.includes(m.id)){p.status="declined";this.rejected.add(p.slotId);}
      break;
    }
    case "simulate":{
      const p=this.open()??deny("Open a proposal first."),s=this.lookup(p.slotId);
      const batch=this.members.filter(m=>!p.required.includes(m.id)&&!p.votes.has(m.id)&&!this.busy(s,m.id)).slice(0,10);
      if(!batch.length)return this.snapshot();
      for(const m of batch)p.votes.set(m.id,"yes");
      break;
    }
    case "calendar-sync":{
      if(old?.status==="confirmed"&&c.busySlots!==null)deny("This event is confirmed. Calendar availability is read-only for that round.");
      const m=this.person(c.memberId), previous=this.calendarBusy.get(m.id);
      if(c.busySlots!==null)for(const id of c.busySlots)this.lookup(id);
      const next=c.busySlots===null?undefined:new Set(c.busySlots);
      if((!previous&&!next)||(previous&&next&&previous.size===next.size&&[...next].every(i=>previous.has(i))))return this.snapshot();
      if(next)this.calendarBusy.set(m.id,next);else this.calendarBusy.delete(m.id);
      const p=this.open();if(p&&Boolean(previous?.has(p.slotId))!==Boolean(next?.has(p.slotId)))p.status="stale";
      break;
    }
    case "availability":{
      if(old?.status==="confirmed")deny("This event is confirmed. Ask the organizer to cancel it before changing availability.");
      const m=this.person(c.memberId),slot=this.lookup(c.slotId);
      if(slot.start<=this.now)deny("This slot has already passed.");
      if((!slot.busy.includes(m.id))===c.available)return this.snapshot();
      if(c.available)slot.busy=slot.busy.filter(x=>x!==m.id);
      else slot.busy.push(m.id);
      const p=this.open();if(p?.slotId===slot.id)p.status="stale";
      break;
    }
    case "preference":{
      const m=this.person(c.memberId);
      if(m.reminders===c.enabled)return this.snapshot();
      m.reminders=c.enabled;break;
    }
    case "advance":{
      this.now+=24*HOUR;
      const p=this.open();
      if(p&&this.now>=p.deadline)p.status="expired";
      break;
    }
    case "conflict":{
      if(old?.status==="confirmed")deny("Reset the demo before simulating a new conflict.");
      const slot=this.lookup(c.slotId);
      const marker=this.cfg.required.find(id=>!slot.busy.includes(id))??this.members.find(m=>!slot.busy.includes(m.id))?.id;
      if(!marker)return this.snapshot();
      slot.busy.push(marker);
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
      p.status="confirmed";
      for(const m of this.members)if(p.votes.get(m.id)==="yes"&&slot.cost.includes(m.id))m.burden++;
      break;
    }
    case "reset":{
      this.cfg=initial();this.members=roster(this.cfg.count);this.slots=times();
      this.now=START;this.p=null;this.info=initialDetails();this.mail=[];this.calendarBusy.clear();this.rejected.clear();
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
   if(state.dispatch(event).revision!==expected)throw new Error("Non-advancing group ledger event.");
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
 snapshot(memberId?:string){return this.state.snapshot(memberId);}
 readyForCapture(){return this.state.readyForCapture();}
 dispatch(event:GroupCommand){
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

