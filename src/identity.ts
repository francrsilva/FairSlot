import {createHash,randomBytes,scrypt,timingSafeEqual} from "node:crypto";
import {RuleError} from "./domain";
import {loadEvents,saveEvents} from "./store";

const HOUR=3600000;
const TTL=8*HOUR;
const slug=/^m(?:0[1-9]|[12][0-9]|30)$/;
const hex=/^[a-f0-9]{64}$/;
export type Actor={memberId:string;email:string;role:"organizer"|"member"};
type Invite={kind:"invite";memberId:string;hash:string;expires:number};
type Account={kind:"account";memberId:string;salt:string;digest:string};
type Entry=Invite|Account;
const hash=(token:string)=>createHash("sha256").update(token).digest("hex");
const email=(memberId:string)=>memberId+"@example.invalid";
const actor=(memberId:string):Actor=>({memberId,email:email(memberId),role:memberId==="m01"?"organizer":"member"});
function parse(row:unknown):Entry{
 if(!row||typeof row!=="object")throw new Error("Invalid account record.");
 const r=row as Record<string,unknown>,memberId=r.memberId;
 if(typeof memberId!=="string"||!slug.test(memberId))throw new Error("Invalid saved member ID.");
 if(r.kind==="invite"&&typeof r.hash==="string"&&hex.test(r.hash)&&
    typeof r.expires==="number"&&Number.isSafeInteger(r.expires))return {kind:"invite",memberId,hash:r.hash,expires:r.expires};
 if(r.kind==="account"&&typeof r.salt==="string"&&/^[a-f0-9]{32}$/.test(r.salt)&&typeof r.digest==="string"&&hex.test(r.digest))
   return {kind:"account",memberId,salt:r.salt,digest:r.digest};
 throw new Error("Invalid account record.");
}
const derive=(password:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>{
 scrypt(password,Buffer.from(salt,"hex"),32,{N:32768,r:8,p:3,maxmem:64*1024*1024},(err,key)=>err?reject(err):resolve(key));
});
const invalid=()=>new RuleError(401,"Invalid email or password.");
export function memberEmail(id:string){
 if(!slug.test(id))throw new RuleError(400,"Use a dummy member ID from m01 to m30.");
 return email(id);
}
export class Identities{
 private records:Entry[];
 private sessions=new Map<string,{memberId:string;expiry:number}>();
 private attempts=new Map<string,{count:number;until:number}>();
 private active=0;
 private dummySalt=randomBytes(16).toString("hex");
 private dummyDigest=randomBytes(32);
 constructor(private readonly file?:string,private readonly now:()=>number=Date.now){
   this.records=file?loadEvents(file,parse):[];
 }
 private persist(rows:Entry[]){if(this.file)saveEvents(this.file,rows);this.records=rows;}
 private newInvite(memberId:string){
   const address=memberEmail(memberId);
   const code=randomBytes(32).toString("base64url"),expires=this.now()+24*HOUR;
   this.persist([...this.records.filter(r=>r.memberId!==memberId),{kind:"invite",hash:hash(code),memberId,expires}]);
   return {code,address,expires:new Date(expires).toISOString()};
 }
 issue(memberId:string){
   memberEmail(memberId);
   if(this.records.some(r=>r.memberId===memberId&&r.kind==="account"))
      throw new RuleError(409,"This member already registered.");
   return this.newInvite(memberId);
 }
 // Local operator maintenance only; never exposed through the public HTTP API.
 revokeInvite(memberId:string){
   memberEmail(memberId);
   if(!this.records.some(r=>r.memberId===memberId&&r.kind==="invite"))
     throw new RuleError(409,"No pending invitation for this member.");
   this.persist(this.records.filter(r=>r.memberId!==memberId));
 }
 resetDummyAccount(memberId:string){
   memberEmail(memberId);
   if(!this.records.some(r=>r.memberId===memberId&&r.kind==="account"))
     throw new RuleError(409,"No registered dummy account for this member.");
   // Replace only the credential. The stable member ID and its ledger remain.
   const invite=this.newInvite(memberId);
   for(const [id,session] of this.sessions)if(session.memberId===memberId)this.sessions.delete(id);
   this.attempts.delete("login:"+invite.address);
   this.attempts.delete("register:"+invite.address);
   return invite;
 }
 private limited(key:string){
   const now=this.now();
   for(const [k,v] of this.attempts)if(v.until<=now)this.attempts.delete(k);
   const v=this.attempts.get(key);
   if(this.active>=2||(v&&v.count>=8)||this.attempts.size>=300&&!v)
      throw new RuleError(429,"Too many requests. Try again shortly.");
   this.attempts.set(key,{count:(v?.count??0)+1,until:v?.until??now+10*60*1000});
 }
 private validAddress(addr:unknown):addr is string{return typeof addr==="string"&&/^m(?:0[1-9]|[12][0-9]|30)@example\.invalid$/.test(addr);}
 async register(address:unknown,code:unknown,password:unknown){
   if(!this.validAddress(address)||typeof code!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(code))
     throw new RuleError(400,"Use the dummy email and its invitation code.");
   if(typeof password!=="string"||password.length<12||password.length>128)
     throw new RuleError(400,"Choose a password with 12–128 characters.");
   this.limited("register:"+address);
   const memberId=address.split("@")[0]!, digest=hash(code);
   const find=()=>this.records.find((r):r is Invite=>r.kind==="invite"&&r.memberId===memberId&&
     r.expires>this.now()&&timingSafeEqual(Buffer.from(r.hash,"hex"),Buffer.from(digest,"hex")));
   if(!find())throw new RuleError(403,"Invitation invalid, expired, or already used.");
   const salt=randomBytes(16).toString("hex");
   this.active++;
   try{
     const key=await derive(password,salt);
     if(!find())throw new RuleError(403,"Invitation invalid, expired, or already used.");
     this.persist([...this.records.filter(r=>r.memberId!==memberId),{kind:"account",memberId,salt,digest:key.toString("hex")}]);
     return actor(memberId);
   }finally{this.active--;}
 }
 async login(address:unknown,password:unknown){
   if(typeof password!=="string"||password.length<1||password.length>128)throw invalid();
   const normalized=typeof address==="string"?address.trim().toLowerCase():"";
   this.limited("login:"+(this.validAddress(normalized)?normalized:"other"));
   const row=this.records.find((r):r is Account=>r.kind==="account"&&email(r.memberId)===normalized);
   this.active++;
   try{
     const key=await derive(password,row?.salt??this.dummySalt);
     const correct=timingSafeEqual(key,row?Buffer.from(row.digest,"hex"):this.dummyDigest);
     if(!row||!correct||!this.records.includes(row))throw invalid();
     this.attempts.delete("login:"+normalized);
     const token=randomBytes(32).toString("base64url"), now=this.now();
     for(const [id,s] of this.sessions)if(s.expiry<=now||s.memberId===row.memberId)this.sessions.delete(id);
     this.sessions.set(hash(token),{memberId:row.memberId,expiry:now+TTL});
     return {actor:actor(row.memberId),token};
   }finally{this.active--;}
 }
 session(token:string|null):Actor|null{
   if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
   const key=hash(token),s=this.sessions.get(key);
   if(!s)return null;
   if(s.expiry<=this.now()){this.sessions.delete(key);return null;}
   return actor(s.memberId);
 }
 logout(token:string|null){if(token)this.sessions.delete(hash(token));}
}
export const sessionCookie=(token="",secure=false)=>"fairslot_session="+token+"; Path=/; HttpOnly; SameSite=Strict; Max-Age="+(token?TTL/1000:0)+(secure?"; Secure":"");
export function cookieToken(header?:string){
 const cookies=(header??"").split(";").map(x=>x.trim()).filter(x=>x.startsWith("fairslot_session="));
 return cookies.length===1 ? cookies[0]!.slice("fairslot_session=".length):null;
}
