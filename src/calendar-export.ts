import {createHash} from "node:crypto";
import {RuleError} from "./domain";
import type {GroupSnapshot} from "./group";

type ExportDetails={title:string;description:string;location:string;city:string;priceCents:number|null};
function text(value:string){
 return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,"")
   .replace(/\t/g," ").replace(/\\/g,"\\\\").replace(/\r\n|\r|\n/g,"\\n").replace(/;/g,"\\;").replace(/,/g,"\\,");
}
// Fold at 75 UTF-8 octets without splitting a Unicode code point; continuation space counts.
function fold(line:string){
 let size=0,current="",parts:string[]=[];
 for(const point of line){
  const n=Buffer.byteLength(point,"utf8");
  if(size+n>75){parts.push(current);current=" ";size=1;}
  current+=point;size+=n;
 }
 return [...parts,current].join("\r\n");
}
function utc(iso:string){
 const date=new Date(iso);
 if(!Number.isFinite(date.getTime()))throw new RuleError(409,"The confirmed event time is invalid.");
 return date.toISOString().replace(/[-:]|\.\d{3}/g,"");
}
export function exportCalendar(state:GroupSnapshot,proposalId:unknown,duration:unknown,origin:string,now:string){
 if(typeof proposalId!=="string"||!/^round-[1-9]\d{0,14}$/.test(proposalId))
  throw new RuleError(400,"Choose one confirmed event.");
 if(typeof duration!=="string"||!/^\d{2,3}$/.test(duration)||Number(duration)<15||Number(duration)>720)
  throw new RuleError(400,"Choose an event duration between 15 and 720 minutes.");
 let entry:{details:ExportDetails;start:string;durationMinutes:number}|undefined;
 const p=state.proposal;
 if(p?.id===proposalId){
  if(p.status==="confirmed"&&state.eventOwnerId)entry={details:state.event,start:p.start,durationMinutes:state.durationMinutes};
 }else{
  const archived=state.history?.find(e=>e.proposalId===proposalId&&e.status==="confirmed"&&e.start);
  if(archived?.start)entry={details:archived.details,start:archived.start,durationMinutes:archived.durationMinutes};
 }
 if(!entry)throw new RuleError(409,"Only a confirmed member-created event can be downloaded. Refresh the board.");
 const {details,start,durationMinutes}=entry;
 if(Number(duration)!==durationMinutes)throw new RuleError(400,"Use the owner-set event duration ("+durationMinutes+" minutes).");
 const end=new Date(Date.parse(start)+durationMinutes*60000).toISOString();
 // The same proposal has the same UID before and after archive, across users on one origin.
 // Different deployments/namespaces must not accidentally merge imported appointments.
 const uid=createHash("sha256").update(origin+"\n"+proposalId).digest("hex")+"@fairslot.invalid";
 const price=details.priceCents===null?"Price not set":details.priceCents===0?"Free":"EUR "+(details.priceCents/100).toFixed(2)+" per person";
 const description=details.description+"\n"+price+"\nFairSlot manual calendar copy (dummy rehearsal). Check FairSlot for changes or cancellation. No automatic synchronization or invitations.";
 const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//FairSlot//Personal calendar export//EN","CALSCALE:GREGORIAN","BEGIN:VEVENT",
  "UID:"+uid,"DTSTAMP:"+utc(now),"DTSTART:"+utc(start),"DTEND:"+utc(end),
  "SUMMARY:"+text(details.title),"LOCATION:"+text(details.location+", "+details.city),"DESCRIPTION:"+text(description),
  "STATUS:CONFIRMED","TRANSP:OPAQUE","SEQUENCE:0","END:VEVENT","END:VCALENDAR"];
 return lines.map(fold).join("\r\n")+"\r\n";
}