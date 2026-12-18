import {randomUUID} from "node:crypto";
import {closeSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {FairSlot} from "./domain";
import type {Snapshot,Vote} from "./domain";

export type Command =
  | {kind:"propose"|"conflict"; slotId:string; revision:number}
  | {kind:"vote"; proposalId:string; memberId:string; vote:Vote; revision:number}
  | {kind:"confirm"; proposalId:string; revision:number}
  | {kind:"reset"; revision:number};

function parseCommand(value:unknown):Command{
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Invalid saved command.");
  const row=value as Record<string,unknown>, revision=row.revision;
  if(typeof revision!=="number"||!Number.isSafeInteger(revision)||revision<0)throw new Error("Invalid saved revision.");
  const text=(key:string)=>{
    const v=row[key];if(typeof v!=="string"||!v.trim())throw new Error("Invalid saved field: "+key);
    return v;
  };
  switch(row.kind){
    case "propose":case "conflict":return {kind:row.kind,revision,slotId:text("slotId")};
    case "confirm":return {kind:"confirm",revision,proposalId:text("proposalId")};
    case "vote": {
      const vote=row.vote;
      if(vote!=="yes"&&vote!=="no")throw new Error("Invalid saved vote.");
      return {kind:"vote",revision,proposalId:text("proposalId"),memberId:text("memberId"),vote};
    }
    case "reset":return {kind:"reset",revision};
    default:throw new Error("Unknown saved command.");
  }
}

function apply(engine:FairSlot,c:Command):Snapshot{
  switch(c.kind){
    case "propose":return engine.suggest(c.slotId,c.revision);
    case "conflict":return engine.disrupt(c.slotId,c.revision);
    case "vote":return engine.recordVote(c.proposalId,c.memberId,c.vote,c.revision);
    case "confirm":return engine.confirm(c.proposalId,c.revision);
    case "reset":return engine.reset(c.revision);
  }
}
function replay(events:Command[]){
  const e=new FairSlot();
  for(const c of events){
    const from=e.snapshot().revision;
    if(apply(e,c).revision!==from+1)throw new Error("Saved ledger does not advance by exactly one revision.");
  }
  return e;
}
function missing(error:unknown):boolean{
  return error!==null&&typeof error==="object"&&"code" in error&&error.code==="ENOENT";
}
export function loadEvents<T>(file:string, parse:(value:unknown)=>T):T[]{
  let data:string;
  try{
    if(!lstatSync(dirname(file)).isDirectory()||!lstatSync(file).isFile())
      throw new Error("Ledger must be a regular file in a real directory.");
    data=readFileSync(file,"utf8");
  }catch(error){if(missing(error))return [];throw error;}
  const j:unknown=JSON.parse(data);
  if(!j||typeof j!=="object"||!("schema" in j)||j.schema!==1||
    !("events" in j)||!Array.isArray(j.events))throw new Error("Unsupported saved FairSlot ledger.");
  return j.events.map(parse);
}

export function saveEvents<T>(file:string,events:T[]){
  const dir=dirname(file);
  mkdirSync(dir,{recursive:true});
  if(!lstatSync(dir).isDirectory())throw new Error("Ledger directory cannot be a link.");
  const staged=file+"."+randomUUID()+".tmp";
  const fd=openSync(staged,"wx",0o600);
  try{
    try{
      writeFileSync(fd,JSON.stringify({schema:1,events})+"\n");
      fsyncSync(fd);
    }finally{closeSync(fd);}
    renameSync(staged,file);
  }catch(error){
    try{unlinkSync(staged);}catch{/* preserve original write error */}
    throw error;
  }
}

export class RoundStore {
  private state:FairSlot;
  private events:Command[];
  constructor(private readonly file?:string){
    this.events=file?loadEvents(file,parseCommand):[];
    this.state=replay(this.events);
  }
  snapshot():Snapshot{return this.state.snapshot();}
  dispatch(c:Command):Snapshot{
    if(!this.file)return apply(this.state,c);
    const candidate=replay(this.events);
    const current=this.state.snapshot().revision;
    const result=apply(candidate,c);
    if(result.revision===current)return result;
    const updated=[...this.events,c];
    saveEvents(this.file,updated);
    this.events=updated;
    this.state=candidate;
    return result;
  }
}

