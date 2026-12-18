import {createHash,randomBytes} from "node:crypto";
import {RuleError} from "./domain";

export type NoticeReference={identity:string;sequence:number;start:string};
type Notice={method:"REQUEST"|"CANCEL";identity:string;sequence:number;start:string|null};
const invalid=(message:string):never=>{throw new RuleError(400,message);};
const mismatch=(message:string):never=>{throw new RuleError(409,message);};

export function utcStart(text:string):string{
 const match=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(text);
 if(!match)invalid("This version supports timed UTC .ics events only.");
 const [,y,m,d,h,mi,s]=match!;
 const iso=y+"-"+m+"-"+d+"T"+h+":"+mi+":"+s+".000Z",date=new Date(iso);
 if(!Number.isFinite(date.getTime())||date.toISOString()!==iso)invalid("The invitation has an invalid start time.");
 return iso;
}

export function parseNotice(input:unknown):Notice{
 if(typeof input!=="string"||Buffer.byteLength(input,"utf8")>12288||/[\0\x01-\x08\x0B\x0C\x0E-\x1F]/.test(input))
  return invalid("Upload a plain .ics file up to 12 KB.");
 const lines=input.replace(/^\uFEFF/,"").replace(/\r\n/g,"\n").replace(/\n[ \t]/g,"").split("\n").filter(l=>l.trim()!=="");
 const stack:string[]=[],fields=new Map<string,{value:string;head:string}>();
 let method:string|undefined,events=0,wrapped=false,closed=false;
 for(const line of lines){
  // The delimiter is the first colon outside quoted parameter values.
  let quoted=false,i=0;
  for(;i<line.length;i++){
   if(line[i]==='"')quoted=!quoted;
   if(line[i]===":"&&!quoted)break;
  }
  if(i>=line.length||closed)return invalid("This is not a supported .ics file.");
  const head=line.slice(0,i).toUpperCase(),name=head.split(";")[0]!,value=line.slice(i+1).trim();
  if(name==="BEGIN"){
   const component=value.toUpperCase();
   if(head!=="BEGIN"||(!stack.length&&(component!=="VCALENDAR"||wrapped))||
      (stack.length===1&&component!=="VEVENT")||
      (stack.length===2&&component!=="VALARM")||stack.length>2)
     return invalid("Upload one non-recurring timed event, not a calendar export.");
   if(component==="VCALENDAR")wrapped=true;
   if(component==="VEVENT"&&++events!==1)return invalid("The file contains more than one appointment.");
   stack.push(component);continue;
  }
  if(name==="END"){
   if(head!=="END"||stack.pop()!==value.toUpperCase())return invalid("The .ics file has an invalid structure.");
   if(!stack.length)closed=true;
   continue;
  }
  if(!stack.length)return invalid("This is not a supported .ics file.");
  if(stack.length===1&&name==="METHOD"){
   if(method!==undefined||head!==name)return invalid("The file has an ambiguous calendar method.");
   method=value.toUpperCase();
  }
  if(stack.length===2){
   if(["RECURRENCE-ID","RRULE","RDATE","EXDATE","EXRULE"].includes(name))
    return invalid("Recurring appointments are not supported.");
   if(["UID","ORGANIZER","SEQUENCE","DTSTART","STATUS"].includes(name)){
    if(fields.has(name))return invalid("The .ics file repeats appointment fields.");
    fields.set(name,{value,head});
   }
  }
 }
 if(!closed||events!==1||(method!=="REQUEST"&&method!=="CANCEL"))
  return invalid("Upload a single calendar invitation (REQUEST) or cancellation (CANCEL).");
 const uid=fields.get("UID")?.value,organizer=fields.get("ORGANIZER")?.value;
 if(!uid||uid.length>240||!organizer||!/^mailto:[^\s@]+@[^\s@]+$/i.test(organizer)||organizer.length>280)
  return invalid("The notice needs an appointment UID and a mail organizer.");
 const rawSeq=fields.get("SEQUENCE")?.value??"0";
 if(!/^\d{1,10}$/.test(rawSeq)||Number(rawSeq)>2147483647)
  return invalid("The notice has an invalid sequence number.");
 const status=fields.get("STATUS")?.value?.toUpperCase();
 if((method==="REQUEST"&&status==="CANCELLED")||(method==="CANCEL"&&status&&status!=="CANCELLED"))
  return invalid("The notice method and appointment status disagree.");
 const startField=fields.get("DTSTART");
 if(startField&&startField.head!=="DTSTART"&&startField.head!=="DTSTART;VALUE=DATE-TIME")
  return invalid("This version supports timed UTC .ics events only.");
 const start=startField?utcStart(startField.value):null;
 if(method==="REQUEST"&&!start)return invalid("The original invitation must include the UTC start time.");
 const identity=createHash("sha256").update(JSON.stringify([uid,organizer.toLowerCase()])).digest("hex");
 return {method,identity,sequence:Number(rawSeq),start};
}

export function inviteReference(notice:Notice,appointmentStart:string):NoticeReference{
 if(notice.method!=="REQUEST")return invalid("Link the original invitation, not its cancellation.");
 if(notice.start!==appointmentStart)return mismatch("The invitation time does not match this FairSlot appointment.");
 return {identity:notice.identity,sequence:notice.sequence,start:appointmentStart};
}
export function checkCancellation(notice:Notice,ref:NoticeReference):void{
 if(notice.method!=="CANCEL")return invalid("This file is not a cancellation notice.");
 if(notice.identity!==ref.identity||notice.start!==null&&notice.start!==ref.start)
  return mismatch("The cancellation does not match the linked appointment.");
 if(notice.sequence<=ref.sequence)return mismatch("This cancellation is not newer than the linked invitation.");
}

type Review={code:string;session:string;revision:number;proposalId:string;expires:number};
export class CalendarNoticeReview{
 private readonly previews=new Map<string,Review>();
 constructor(private readonly now=Date.now){}
 issue(scope:string,session:string,revision:number,proposalId:string){
  const review={code:randomBytes(24).toString("base64url"),session,revision,proposalId,expires:this.now()+300000};
  this.previews.set(scope,review);
  return review.code;
 }
 consume(scope:string,session:string,revision:number,proposalId:string,code:unknown){
  const review=this.previews.get(scope);
  if(!review||code!==review.code||review.session!==session||review.expires<=this.now()||
     review.revision!==revision||review.proposalId!==proposalId)
   return mismatch("The review expired or the appointment changed. Upload the notice again.");
  this.previews.delete(scope);
 }
}
