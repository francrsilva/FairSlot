import type {GroupStore,Mail} from "./group";
import {loadEvents,saveEvents} from "./store";

const ADDRESS=/^m(?:0[1-9]|[12][0-9]|30)@example\.invalid$/;
const SINK="http://127.0.0.1:58025";
type Result="started"|"captured"|"uncertain";
type RecordRow={id:string;result:Result};
function parse(row:unknown):RecordRow{
 if(!row||typeof row!=="object")throw new Error("Invalid reminder record.");
 const r=row as Record<string,unknown>,result=r.result;
 if(typeof r.id!=="string"||!/^round-\d+:m(?:0[1-9]|[12][0-9]|30)$/.test(r.id)||
   (result!=="started"&&result!=="captured"&&result!=="uncertain"))throw new Error("Invalid reminder record.");
 return {id:r.id,result};
}
export interface CaptureSink{healthy():Promise<boolean>;capture(m:Mail):Promise<void>}

export class Mailpit implements CaptureSink{
 constructor(private readonly request:typeof fetch=fetch){}
 async healthy(){
   try{
     const r=await this.request(SINK+"/api/v1/info",{redirect:"error",signal:AbortSignal.timeout(2500)});
     if(!r.ok)return false;
     const b=await r.json();
     return b&&typeof b.Version==="string";
   }catch{return false;}
 }
 async capture(mail:Mail){
   if(!ADDRESS.test(mail.to))throw new Error("Only dummy FairSlot addresses are permitted.");
   const text=mail.body.replace("(/?group=large)","(http://127.0.0.1:4178/?group=large)").replace("This is a dry-run preview; no email was sent.","Captured locally for testing. No external email was sent.");
   const r=await this.request(SINK+"/api/v1/send",{method:"POST",redirect:"error",signal:AbortSignal.timeout(4000),
     headers:{"Content-Type":"application/json"},
     body:JSON.stringify({From:{Email:"fairslot@example.invalid",Name:"FairSlot Sandbox"},
       To:[{Email:mail.to}],Subject:"[FairSlot sandbox] "+mail.subject,Text:text})});
   if(!r.ok)throw new Error("Local inbox could not confirm capture.");
   await r.arrayBuffer();
 }
}
export class ReminderWorker{
 private records:Map<string,Result>;
 private running=false;
 private timer:ReturnType<typeof setInterval>|null=null;
 private lastCheck:string|null=null;
 private state:"waiting"|"running"|"checked"|"sink_unavailable"|"review_needed"="waiting";
 constructor(private readonly group:GroupStore,private readonly sink:CaptureSink=new Mailpit(),private readonly file?:string){
   this.records=new Map(file?loadEvents(file,parse).map(r=>[r.id,r.result]):[]);
 }
 status(){
   const results=[...this.records.values()];
   return {enabled:true,state:this.state,lastCheck:this.lastCheck,captured:results.filter(x=>x==="captured").length,
     review:results.filter(x=>x!=="captured").length};
 }
 private record(id:string,result:Result){
   const next=new Map(this.records);
   next.set(id,result);
   if(this.file)saveEvents(this.file,[...next].map(([id,result])=>({id,result})));
   this.records=next;
 }
 start(){
   if(this.timer)return;
   this.timer=setInterval(()=>void this.tick(),5000);
   this.timer.unref();
   void this.tick();
 }
 stop(){if(this.timer)clearInterval(this.timer);this.timer=null;}
 async tick(){
   if(this.running)return this.status();
   this.running=true;
   this.state="running";
   this.lastCheck=new Date().toISOString();
   try{
     const s=this.group.snapshot();
     const p=s.proposal;
     if(p?.status==="open"&&p.eligibleReminders>0)
       this.group.dispatch({type:"reminders",proposalId:p.id,revision:s.revision});
     const candidates=this.group.readyForCapture().filter(x=>!this.records.has(x.id));
     if(candidates.length&&!await this.sink.healthy()){
       this.state="sink_unavailable";
       return this.status();
     }
     let claimed=0;
     for(const queued of candidates){
       if(claimed===10)break;
       const current=this.group.readyForCapture().find(m=>m.id===queued.id);
       if(!current||this.records.has(current.id)||!ADDRESS.test(current.to))continue;
       this.record(current.id,"started");claimed++;
       try{await this.sink.capture(current);}
       catch{this.record(current.id,"uncertain");continue;}
       this.record(current.id,"captured");
     }
     this.state=this.status().review?"review_needed":"checked";
   }catch{this.state="review_needed";}
   finally{this.running=false;}
   return this.status();
 }
}

