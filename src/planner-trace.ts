import {randomBytes} from "node:crypto";
import {plan} from "./planner";
import type {PlannerObserver} from "./planner";

type Attribute={key:string;value:{stringValue:string}|{intValue:string}};
type Span={name:string;traceId:string;spanId:string;parentSpanId?:string;kind:1;
 startTimeUnixNano:string;endTimeUnixNano:string;attributes:Attribute[];status?:{code:2}};
const str=(key:string,stringValue:string):Attribute=>({key,value:{stringValue}});
const int=(key:string,n:number):Attribute=>({key,value:{intValue:String(n)}});
const reasons=new Set(["empty","read_only","window","headcount","priority","duration","time","time_order",
 "weekday","day_conflict","unsupported"]);
function id(bytes:number){
 let value:string;
 do{value=randomBytes(bytes).toString("hex");}while(/^0+$/.test(value));
 return value;
}

// A local OTLP/JSON sink, not an OpenTelemetry SDK or a network exporter.
export function runPlanner(
 request:Parameters<typeof plan>[0],source:Parameters<typeof plan>[1],
 write?: (line:string)=>void
):ReturnType<typeof plan>{
 if(!write)return plan(request,source);
 const anchor=BigInt(Date.now())*1000000n,started=process.hrtime.bigint();
 const now=()=>(anchor+process.hrtime.bigint()-started).toString();
 const traceId=id(16),rootId=id(8),spans:Span[]=[];
 let matched:number|undefined;
 const root:Span={name:"fairslot.plan",traceId,spanId:rootId,kind:1,
   startTimeUnixNano:now(),endTimeUnixNano:"",attributes:[str("fairslot.policy.version","planner.v1")]};
 const observer:PlannerObserver={
   measure(step,run){
      const span:Span={name:"fairslot.plan."+step,traceId,spanId:id(8),parentSpanId:rootId,kind:1,
        startTimeUnixNano:now(),endTimeUnixNano:"",attributes:[]};
      try{return run();}
      catch(error){span.status={code:2};throw error;}
      finally{span.endTimeUnixNano=now();spans.push(span);}
   },
   matched(count){matched=count;}
 };
 try{
   const result=plan(request,source,observer);
   root.attributes.push(str("fairslot.outcome",result.kind));
   if(result.kind==="clarify")
     root.attributes.push(str("fairslot.clarification",reasons.has(result.code)?result.code:"other"));
   if(result.kind==="shortlist")root.attributes.push(str("fairslot.ranking.mode",result.mode));
   if(matched!==undefined)root.attributes.push(int("fairslot.candidate.count",matched));
   return result;
 }catch(error){
   root.status={code:2};
   root.attributes.push(str("fairslot.outcome","error"));
   throw error;
 }finally{
   root.endTimeUnixNano=now();
   // Tracing must never change HTTP status or the planner's golden result.
   try{
     write(JSON.stringify({resourceSpans:[{resource:{attributes:[str("service.name","fairslot")]},
       scopeSpans:[{scope:{name:"fairslot.rules-planner",version:"1"},spans:[root,...spans]}]}]}));
   }catch{/* Best effort; no request payload or exception text is captured. */}
 }
}

export function localPlannerSink(env:NodeJS.ProcessEnv=process.env){
 return env.FAIRSLOT_PLANNER_TRACE==="1"?(line:string)=>console.error(line):undefined;
}
