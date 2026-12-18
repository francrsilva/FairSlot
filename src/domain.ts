export type Vote = "yes" | "no";
export type SlotCard = {id:string; start:string; duration:number; inconvenience:number; peakBurden:number};
export type Snapshot = {
  revision:number; availabilityVersion:number; members:{id:string; name:string}[]; slots:SlotCard[];
  baselineId:string | null; fairnessId:string | null;
  proposal:{id:string; slotId:string; yes:number; no:number; status:"open"|"declined"|"stale"|"confirmed"} | null;
  booking:{slotId:string; start:string; duration:number} | null;
};
type Member = {id:string; name:string; burden:number};
type Slot = {id:string; start:string; duration:number; inconvenience:Record<string,number>; busy:string[]};
type Proposal = {id:string; slotId:string; version:number; votes:Map<string,Vote>; status:"open"|"declined"|"stale"|"confirmed"};
const seedMembers:Member[] = [
  {id:"alex",name:"Alex",burden:3},{id:"jo",name:"Jo",burden:0},
  {id:"mika",name:"Mika",burden:1},{id:"rui",name:"Rui",burden:0},
];
const seedSlots:Slot[] = [
  {id:"tue",start:"2027-01-12T19:00:00Z",duration:45,inconvenience:{alex:1},busy:[]},
  {id:"wed",start:"2027-01-13T19:00:00Z",duration:45,inconvenience:{},busy:["mika"]},
  {id:"thu",start:"2027-01-14T19:00:00Z",duration:45,inconvenience:{jo:1},busy:[]},
  {id:"fri",start:"2027-01-15T19:00:00Z",duration:45,inconvenience:{mika:1,rui:1},busy:[]},
];
const ruleErrorBrand=Symbol.for("fairslot.rule-error");
export class RuleError extends Error {
  readonly [ruleErrorBrand]=true;
  constructor(public readonly status:number, message:string){super(message);}
}
export function isRuleError(value:unknown):value is RuleError {
  return value instanceof Error&&(value as RuleError)[ruleErrorBrand]===true&&
    Number.isInteger((value as RuleError).status)&&(value as RuleError).status>=400&&(value as RuleError).status<600;
}
export class FairSlot {
  private members:Member[]=structuredClone(seedMembers);
  private slots:Slot[]=structuredClone(seedSlots);
  private rejected=new Set<string>();
  private revision=0;
  private availabilityVersion=1;
  private serial=0;
  private proposal:Proposal|null=null;
  private booking:Snapshot["booking"]=null;
  private available(s:Slot){return !s.busy.length;}
  private scored():SlotCard[]{
    return this.slots.filter(s=>this.available(s)&&!this.rejected.has(s.id)).map(s=>({
      id:s.id,start:s.start,duration:s.duration,
      inconvenience:this.members.reduce((a,m)=>a+(s.inconvenience[m.id]??0),0),
      peakBurden:Math.max(...this.members.map(m=>m.burden+(s.inconvenience[m.id]??0))),
    }));
  }
  snapshot():Snapshot{
    const slots=this.scored().sort((a,b)=>a.peakBurden-b.peakBurden||a.inconvenience-b.inconvenience||a.start.localeCompare(b.start));
    const baseline=[...slots].sort((a,b)=>a.start.localeCompare(b.start))[0];
    const p=this.proposal;
    return {revision:this.revision,availabilityVersion:this.availabilityVersion,
      members:this.members.map(({id,name})=>({id,name})),slots,baselineId:baseline?.id??null,
      fairnessId:slots[0]?.id??null,proposal:p ? {
        id:p.id,slotId:p.slotId,status:p.status,yes:[...p.votes.values()].filter(v=>v==="yes").length,
        no:[...p.votes.values()].filter(v=>v==="no").length
      }:null,booking:this.booking ? {...this.booking}:null};
  }
  private versionExpected(rev:number){
    if(rev!==this.revision)throw new RuleError(409,"This view has changed. Refresh and retry.");
  }
  private findSlot(id:string){
    const option=this.slots.find(s=>s.id===id);
    if(!option)throw new RuleError(404,"Unknown slot.");
    return option;
  }
  suggest(slotId:string,rev:number){
    this.versionExpected(rev);
    if(this.booking)throw new RuleError(409,"This round is already confirmed.");
    const s=this.findSlot(slotId);
    if(!this.available(s)||this.rejected.has(slotId))throw new RuleError(409,"That slot is no longer an option.");
    if(this.proposal?.status==="open")throw new RuleError(409,"Resolve the open proposal before making another.");
    this.proposal={id:"p-"+(++this.serial),slotId,version:this.availabilityVersion,votes:new Map(),status:"open"};
    this.revision++;
    return this.snapshot();
  }
  recordVote(proposalId:string,memberId:string,vote:Vote,rev:number){
    this.versionExpected(rev);
    const p=this.proposal;
    if(!p||p.id!==proposalId||p.status!=="open")throw new RuleError(409,"This proposal is no longer open.");
    if(!this.members.some(m=>m.id===memberId)||!["yes","no"].includes(vote))throw new RuleError(400,"Unknown participant or vote.");
    if(p.votes.has(memberId))throw new RuleError(409,"That participant has already voted.");
    p.votes.set(memberId,vote);
    if(vote==="no"){p.status="declined";this.rejected.add(p.slotId);}
    this.revision++;
    return this.snapshot();
  }
  disrupt(slotId:string,rev:number){
    this.versionExpected(rev);
    if(this.booking)throw new RuleError(409,"Reset the demo to simulate another conflict.");
    const s=this.findSlot(slotId);
    if(s.busy.length)return this.snapshot();
    s.busy=["alex"];
    this.availabilityVersion++;
    if(this.proposal?.status==="open")this.proposal.status="stale";
    this.revision++;
    return this.snapshot();
  }
  confirm(proposalId:string,rev:number){
    const p=this.proposal;
    if(this.booking&&p?.id===proposalId&&p.status==="confirmed")return this.snapshot();
    this.versionExpected(rev);
    if(!p||p.id!==proposalId||p.status!=="open"||p.version!==this.availabilityVersion)
      throw new RuleError(409,"The proposal is stale or no longer open.");
    if(!this.members.every(m=>p.votes.get(m.id)==="yes"))throw new RuleError(409,"All four people must approve first.");
    const slot=this.findSlot(p.slotId);
    if(!this.available(slot))throw new RuleError(409,"Availability changed. Make a new proposal.");
    this.booking={slotId:slot.id,start:slot.start,duration:slot.duration};
    for(const m of this.members)m.burden+=slot.inconvenience[m.id]??0;
    p.status="confirmed";
    this.revision++;
    return this.snapshot();
  }
  reset(rev:number){
    this.versionExpected(rev);
    this.members=structuredClone(seedMembers);
    this.slots=structuredClone(seedSlots);
    this.rejected.clear();
    this.availabilityVersion++;
    this.proposal=null;
    this.booking=null;
    this.revision++;
    return this.snapshot();
  }
}
