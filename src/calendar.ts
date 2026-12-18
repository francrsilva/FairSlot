import {createHash,randomBytes} from "node:crypto";
import {RuleError} from "./domain";

export const FREE_BUSY_SCOPE="https://www.googleapis.com/auth/calendar.freebusy";
const AUTH="https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN="https://oauth2.googleapis.com/token";
const BUSY="https://www.googleapis.com/calendar/v3/freeBusy";
const TTL=10*60*1000;
const digest=(s:string)=>createHash("sha256").update(s).digest("base64url");
const object=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x);
export type CalendarWindow={slotId:string;start:string;durationMinutes:number};
type AuthFlow={memberId:string;sessionHash:string;verifier:string;expires:number};
type Link={accessToken:string;expires:number};
type Config={id:string;secret:string;redirect:string};

export function googleConfig(env:NodeJS.ProcessEnv=process.env):Config|undefined{
 const id=env.FAIRSLOT_GOOGLE_CLIENT_ID,secret=env.FAIRSLOT_GOOGLE_CLIENT_SECRET;
 if(!id&&!secret)return undefined;
 if(!id||!secret)throw new Error("Set both Google OAuth variables or neither.");
 return {id,secret,redirect:"http://127.0.0.1:"+(env.PORT??"4178")+"/api/v1/calendar/callback"};
}

export function projectBusy(data:unknown,windows:CalendarWindow[]):string[]{
 if(!object(data)||!object(data.calendars))throw new RuleError(502,"Unexpected free/busy response.");
 const keys=Object.keys(data.calendars);
 const calendar=data.calendars.primary??(keys.length===1?data.calendars[keys[0]!]:undefined);
 if(!object(calendar)||(calendar.errors!==undefined&&(!Array.isArray(calendar.errors)||calendar.errors.length))||
    !Array.isArray(calendar.busy))throw new RuleError(502,"Calendar availability could not be verified.");
 const intervals=calendar.busy.map(row=>{
   if(!object(row)||typeof row.start!=="string"||typeof row.end!=="string")
     throw new RuleError(502,"Free/busy response contained an invalid interval.");
   const start=Date.parse(row.start),end=Date.parse(row.end);
   if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end)
     throw new RuleError(502,"Free/busy response contained an invalid interval.");
   return {start,end};
 });
 return windows.filter(w=>{
   const from=Date.parse(w.start),to=from+w.durationMinutes*60000;
   return intervals.some(x=>x.start<to&&x.end>from);
 }).map(w=>w.slotId);
}
export class GoogleCalendar{
 private pending=new Map<string,AuthFlow>();
 private links=new Map<string,Link>();
 constructor(private readonly cfg=googleConfig(),private readonly send:typeof fetch=fetch,private readonly now=Date.now){}
 status(memberId:string){const link=this.links.get(memberId);return {configured:!!this.cfg,linked:!!link&&link.expires>this.now()};}
 begin(memberId:string,sessionToken:string,origin:string){
   if(!this.cfg)throw new RuleError(503,"Google Calendar is not configured in this sandbox.");
   if(new URL(this.cfg.redirect).origin!==origin)throw new RuleError(400,"Open FairSlot using its 127.0.0.1 address before connecting.");
   const now=this.now();
   for(const [key,flow] of this.pending)if(flow.expires<=now||flow.memberId===memberId)this.pending.delete(key);
   const state=randomBytes(32).toString("base64url"),verifier=randomBytes(48).toString("base64url");
   this.pending.set(state,{memberId,sessionHash:digest(sessionToken),verifier,expires:now+TTL});
   const u=new URL(AUTH);
   u.search=new URLSearchParams({response_type:"code",client_id:this.cfg.id,redirect_uri:this.cfg.redirect,
     scope:FREE_BUSY_SCOPE,access_type:"online",state,code_challenge:digest(verifier),code_challenge_method:"S256"}).toString();
   return u.toString();
 }
 async complete(memberId:string,sessionToken:string,state:string,code:string|null){
   const f=this.pending.get(state);
   if(!this.cfg||!f||f.expires<=this.now()||f.memberId!==memberId||f.sessionHash!==digest(sessionToken))
     throw new RuleError(400,"Calendar authorization is expired or does not match your session.");
   this.pending.delete(state);
   if(!code)throw new RuleError(400,"Calendar authorization was declined.");
   const body=new URLSearchParams({code,grant_type:"authorization_code",client_id:this.cfg.id,client_secret:this.cfg.secret,
     redirect_uri:this.cfg.redirect,code_verifier:f.verifier});
   const result=await this.request(TOKEN,{method:"POST",body,headers:{"Content-Type":"application/x-www-form-urlencoded"}});
   if(!object(result)||typeof result.access_token!=="string"||!result.access_token||
     typeof result.expires_in!=="number"||result.expires_in<=0||!Number.isFinite(result.expires_in)||
     typeof result.scope==="string"&&!result.scope.split(" ").includes(FREE_BUSY_SCOPE))
      throw new RuleError(502,"Google did not return a usable free/busy session.");
   this.links.set(memberId,{accessToken:result.access_token,expires:this.now()+Math.min(result.expires_in,3600)*1000});
 }
 disconnect(memberId:string){
   this.links.delete(memberId);
   for(const [key,f] of this.pending)if(f.memberId===memberId)this.pending.delete(key);
 }
 async busy(memberId:string,slots:CalendarWindow[]){
   const link=this.links.get(memberId);
   if(!link||link.expires<=this.now())throw new RuleError(409,"A calendar link needs to be reconnected before availability can be verified.");
   if(!slots.length)return [];
   if(slots.some(s=>!Number.isFinite(Date.parse(s.start))||!Number.isFinite(s.durationMinutes)||s.durationMinutes<1))
     throw new RuleError(400,"Invalid scheduling window.");
   const timeMin=new Date(Math.min(...slots.map(s=>Date.parse(s.start)))).toISOString();
   const timeMax=new Date(Math.max(...slots.map(s=>Date.parse(s.start)+s.durationMinutes*60000))).toISOString();
   const raw=await this.request(BUSY,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+link.accessToken},
     body:JSON.stringify({timeMin,timeMax,timeZone:"UTC",items:[{id:"primary"}]})});
   return projectBusy(raw,slots);
 }
 private async request(url:string,init:RequestInit){
   try{
     const r=await this.send(url,{...init,redirect:"error",signal:AbortSignal.timeout(6000)});
     if(!r.ok)throw new Error("Provider rejected request.");
     return await r.json() as unknown;
   }catch{throw new RuleError(502,"Google Calendar could not verify availability. Try again or use manual availability.");}
 }
}

