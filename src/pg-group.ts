import pg from "pg";
import type {Pool,PoolClient} from "pg";
import {decodeGroup,restoreGroup} from "./group";
import type {GroupCommand,GroupSnapshot} from "./group";
import {RuleError} from "./domain";

export interface GroupRepository{
 snapshot(memberId?:string,viewAt?:number,eventId?:string):GroupSnapshot|Promise<GroupSnapshot>;
 dispatch(c:GroupCommand,clock?:()=>number):GroupSnapshot|Promise<GroupSnapshot>;
}
export function localPool(connectionString:string):Pool{
 const u=new URL(connectionString);
 const hosts=["127.0.0.1","localhost","[::1]"];
 if(process.env.FAIRSLOT_CONTAINER==="1")hosts.push("postgres");
 if(!["postgres:","postgresql:"].includes(u.protocol)||!hosts.includes(u.hostname))
  throw new Error("This FairSlot sandbox only supports localhost or its Compose Postgres service.");
 return new pg.Pool({connectionString,max:8,connectionTimeoutMillis:4000,statement_timeout:8000});
}
type EventRow={revision:number;command:unknown};
function restore(rows:EventRow[]){
 const events=rows.map((r,i)=>{
   if(r.revision!==i+1)throw new Error("The stored group ledger has a revision gap.");
   return decodeGroup(r.command);
 });
 return restoreGroup(events);
}
export class PgGroupStore implements GroupRepository{
 constructor(private readonly pool:Pool,private readonly key="member-pilot"){}
 async snapshot(memberId?:string,viewAt?:number,eventId?:string):Promise<GroupSnapshot>{
   const {rows}=await this.pool.query<EventRow>(
     "SELECT revision, command FROM fairslot_group_events WHERE group_key=$1 ORDER BY revision",[this.key]);
   return restore(rows).snapshot(memberId,viewAt,eventId);
 }
 async dispatch(cmd:GroupCommand,clock?:()=>number):Promise<GroupSnapshot>{
   const client=await this.pool.connect();
   let damaged=false;
   try{
     await client.query("BEGIN");
     const rev=await this.lock(client);
     const {rows}=await client.query<EventRow>(
       "SELECT revision, command FROM fairslot_group_events WHERE group_key=$1 ORDER BY revision",[this.key]);
     const state=restore(rows);
     if(state.snapshot().revision!==rev)throw new Error("Ledger and group head disagree.");
     // A vote can be re-applied to the same still-open proposal after another member votes.
     // The reducer still rejects duplicates, old proposal IDs, and closed or invalidated proposals.
     // Sample after acquiring the group lock and restoring the latest state, not when the request arrived.
     if(clock)cmd={...cmd,clockAt:clock()};
     const checked=cmd.type==="vote"&&cmd.revision<rev?{...cmd,revision:rev}:cmd;
     const result=state.dispatch(checked);
     if(result.revision!==rev){
       await client.query("INSERT INTO fairslot_group_events(group_key, revision, command) VALUES($1,$2,$3::jsonb)",
         [this.key,result.revision,JSON.stringify(checked)]);
       const update=await client.query("UPDATE fairslot_group_heads SET revision=$2 WHERE group_key=$1 AND revision=$3",
         [this.key,result.revision,rev]);
       if(update.rowCount!==1)throw new RuleError(409,"The round changed. Refresh and retry.");
     }
     await client.query("COMMIT");
     return result;
   }catch(error){
     try{await client.query("ROLLBACK");}catch{damaged=true;}
     throw error;
   }finally{client.release(damaged);}
 }
 private async lock(client:PoolClient):Promise<number>{
   await client.query("INSERT INTO fairslot_group_heads(group_key) VALUES($1) ON CONFLICT DO NOTHING",[this.key]);
   const {rows}=await client.query<{revision:number}>(
     "SELECT revision FROM fairslot_group_heads WHERE group_key=$1 FOR UPDATE",[this.key]);
   const head=rows[0];
   if(!head)throw new Error("Group head missing.");
   return head.revision;
 }
}
