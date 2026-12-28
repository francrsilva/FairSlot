import type {GroupSnapshot} from "./group";

type Day="mon"|"tue"|"wed"|"thu"|"fri"|"sat"|"sun";
type Mode="fair"|"earliest"|"attendance";
export type Intent={include:Day[];exclude:Day[];prefer:Day[];minAvailable:number;earliest?:number;latestStart?:number;finishBy?:number;mode:Mode};
type Slot=GroupSnapshot["slots"][number];
type Data=Pick<GroupSnapshot,"slots"|"config"|"revision"> & Partial<Pick<GroupSnapshot,"durationMinutes"|"participantCount">>;
type Trace={step:"interpret"|"filter"|"rank";detail:string};
const zone="Europe/Lisbon";
const dates=new Intl.DateTimeFormat("en-GB",{timeZone:zone,weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const days:Record<string,Day>={mon:"mon",monday:"mon",tue:"tue",tues:"tue",tuesday:"tue",
 wed:"wed",wednesday:"wed",thu:"thu",thur:"thu",thurs:"thu",thursday:"thu",fri:"fri",friday:"fri",
 sat:"sat",saturday:"sat",sun:"sun",sunday:"sun"};
const dayWords=Object.keys(days).sort((a,b)=>b.length-a.length).join("|");
const dayList="(?:"+dayWords+")(?:\\s+(?:or|and)\\s+(?:"+dayWords+"))*";
const clockPattern="(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)";
const filler=new Set("a an and the please find me us some show suggest pick choose shortlist time times slot slots meeting meet option options for our group we can i would like that is be as possible only on around instead we need schedule something works what works next round this week good to want one".split(" "));
const clarifier=(code:string,question:string)=>({kind:"clarify" as const,code,question});
function timeValue(value:string){
 const m=/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
 if(!m)return null;
 let h=Number(m[1]);const mins=Number(m[2]??0),suffix=m[3]?.toLowerCase();
 if(mins>59||h>23||(suffix&&(h<1||h>12)))return null;
 if(!suffix&&m[2]===undefined)return null;
 if(suffix)h=h%12+(suffix==="pm"?12:0);
 return 60*h+mins;
}
const unique=<T>(values:T[])=>[...new Set(values)];

export function interpret(request:string,count:number,durationMinutes=45){
 let remaining=request.toLowerCase().trim();
 const intent:Intent={include:[],exclude:[],prefer:[],minAvailable:0,mode:"fair"};
 if(!remaining)return clarifier("empty","What matters most: the fairest option, the earliest slot, or the largest attendance?");
 if(/\b(book|send|invite|cancel|notify|confirm|delete|reschedule|approve|decline)\b/.test(remaining))
  return clarifier("read_only","I can shortlist times, but I cannot book, change votes, or send messages. Which slots should I compare?");
 if(/\b(tomorrow|today|tonight|next week|next month|next year|utc|gmt|cet|pst|est)\b|\d{1,4}[-/]\d{1,2}/.test(remaining))
  return clarifier("window","This round has fixed Lisbon-time slots. Can you name a weekday shown on the board?");
 if(/\b(not everyone|not all|without everyone|does not need everyone|don't need everyone)\b/.test(remaining))return clarifier("headcount","How many people need to be available?");
 const modes=[...remaining.matchAll(/\b(fairest|fairness|fair|earliest|first available|soonest|most people(?: available)?|highest attendance|maximum attendance)\b/g)]
   .map(m=>m[0].startsWith("fair")?"fair":/earliest|first|soonest/.test(m[0])?"earliest":"attendance") as Mode[];
 if(unique(modes).length>1)return clarifier("priority","Which should rank first: fairness, earlier time, or more people available?");
 intent.mode=modes[0]??"fair";
 remaining=remaining.replace(/\b(fairest|fairness|fair|earliest|first available|soonest|most people(?: available)?|highest attendance|maximum attendance)\b/g," ");
 const minMatches=[...remaining.matchAll(/\b(?:at least|minimum(?: of)?)\s+(\d{1,3})(?:\s+(?:people|members|attendees|available))?\b/g)];
 if(unique(minMatches.map(m=>Number(m[1]))).length>1)return clarifier("headcount","Which single minimum headcount should I use?");
 intent.minAvailable=Number(minMatches[0]?.[1]??0);
 if(minMatches.length&&(intent.minAvailable<1||intent.minAvailable>count))
  return clarifier("headcount","Use a minimum between 1 and "+count+" members.");
 remaining=remaining.replace(/\b(?:at least|minimum(?: of)?)\s+\d{1,3}(?:\s+(?:people|members|attendees|available))?\b/g," ");
 if(/\b(everyone|all members|all participants)\b/.test(remaining))intent.minAvailable=count;
 remaining=remaining.replace(/\b(everyone|all members|all participants)\b/g," ");
 const duration=[...remaining.matchAll(/\b(\d{1,3})\s*[- ]?\s*(?:minutes?|mins?)\b/g)];
 if(duration.some(d=>Number(d[1])!==durationMinutes))return clarifier("duration","The slots in this round are "+durationMinutes+" minutes. Shall I compare those?");
 remaining=remaining.replace(/\b\d{1,3}\s*[- ]?\s*(?:minutes?|mins?)\b/g," ");
 let timeIssue=false, conflictingTime=false;
 for(const [key,prefix] of [
   ["finishBy","finish(?:es)? by|end(?:s)? by|finish(?:es)? before|end(?:s)? before"],
   ["earliest","(?:start(?:s)? )?no earlier than|(?:start(?:s)? )?after|(?:start(?:s)? )?from"],
   ["latestStart","(?:start(?:s)? )?by|(?:start(?:s)? )?before"]
 ] as const){
   remaining=remaining.replace(new RegExp("\\b("+prefix+")\\s+"+clockPattern+"\\b","g"),(_,phrase:string,value:string)=>{
     const clock=timeValue(value);
     const n=clock===null?null:clock+(/\bafter$/.test(phrase)?1:/\bbefore$/.test(phrase)?-1:0);
     if(n===null)timeIssue=true;
     else if(intent[key]!==undefined&&intent[key]!==n)conflictingTime=true;
     else intent[key]=n;
     return " ";
   });
 }
 if(timeIssue||conflictingTime)return clarifier("time","What exact Lisbon time did you mean? Use 24-hour time, such as 19:00.");
 if(intent.earliest!==undefined&&intent.latestStart!==undefined&&intent.earliest>intent.latestStart)
    return clarifier("time_order","The earliest start is later than the latest start. Which limit should change?");
 if(/\b(?:at|by|after|before|from|finish|end|start)\s*(?:\d|\bam\b|\bpm\b)|\d\s*:\s*\d/.test(remaining))
    return clarifier("time","Is that a start limit or a finish deadline? Try “start after 18:00” or “finish by 20:00.”");
 for(const [key,prefix] of [
   ["exclude","not(?: on)?|no|except|never|cannot(?: do)?|can't(?: do)?"],
   ["prefer","prefer(?:ably)?(?: on)?|ideally(?: on)?|rather(?: on)?"],
   ["include","only(?: on)?|must be(?: on)?|on"]
 ] as const){
   remaining=remaining.replace(new RegExp("\\b(?:"+prefix+")\\s+("+dayList+")\\b","g"),(_,m:string)=>{
     for(const d of m.split(/\s+(?:or|and)\s+/))if(days[d])intent[key].push(days[d]!);
     return " ";
   });
 }
 if(new RegExp("\\b(?:"+dayWords+")\\b").test(remaining))
   return clarifier("weekday","Is that weekday required, preferred, or unavailable? Try “only Thursday,” “prefer Thursday,” or “not Thursday.”");
 if(intent.include.filter(d=>!intent.exclude.includes(d)).length===0&&intent.include.length>0)
   return clarifier("day_conflict","The requested weekdays are also excluded. Which constraint should change?");
 remaining=remaining.replace(/[?!.,;:]/g," ").replace(/-/g," ");
 if(remaining.split(/\s+/).some(w=>w&&!filler.has(w)))
   return clarifier("unsupported","I didn’t understand part of that. Try a weekday, Lisbon-time start or finish limits, or a minimum headcount.");
 return {kind:"intent" as const,intent:{...intent,include:unique(intent.include),exclude:unique(intent.exclude),prefer:unique(intent.prefer)}};
}

function localTime(slot:Slot){
 const p=dates.formatToParts(new Date(slot.start));
 const day=p.find(x=>x.type==="weekday")?.value.toLowerCase() as Day;
 const minute=60*Number(p.find(x=>x.type==="hour")?.value)+Number(p.find(x=>x.type==="minute")?.value);
 return {day,minute};
}

export interface PlannerObserver{
 measure<T>(stage:"interpret"|"compare",run:()=>T):T;
 matched(count:number):void;
}
export function plan(request:string,source:Data,observer?:PlannerObserver){
 const parse=()=>interpret(request,source.participantCount??source.config.count,source.durationMinutes??45);
 const parsed=observer?observer.measure("interpret",parse):parse();
 const trace:Trace[]=[{step:"interpret",detail:parsed.kind==="intent"?"Parsed scheduling constraints locally.":"Requested clarification instead of guessing."}];
 if(parsed.kind==="clarify")return {...parsed,trace,revision:source.revision};
 const compare=()=>compareSlots(parsed.intent,source,trace,observer);
 return observer?observer.measure("compare",compare):compare();
}

function compareSlots(t:Intent,source:Data,trace:Trace[],observer?:PlannerObserver){
 const slots=source.slots.filter(s=>{
   const l=localTime(s);
   const end=localTime({...s,start:new Date(Date.parse(s.start)+(source.durationMinutes??45)*60000).toISOString()});
   return !t.exclude.includes(l.day)&&(!t.include.length||t.include.includes(l.day))&&s.available>=t.minAvailable&&
      (t.earliest===undefined||l.minute>=t.earliest)&&(t.latestStart===undefined||l.minute<=t.latestStart)&&
      (t.finishBy===undefined||(end.day===l.day&&end.minute<=t.finishBy));
 });
 observer?.matched(slots.length);
 trace.push({step:"filter",detail:slots.length+" of "+source.slots.length+" eligible slots fit the request."});
 if(!slots.length)return {kind:"no_match" as const,detail:"No slot meets all hard constraints. Change one constraint; none was relaxed automatically.",trace,revision:source.revision};
 const chronological=[...slots].sort((a,b)=>a.start.localeCompare(b.start));
 const first=chronological[0]!;
 const preferred=(s:Slot)=>Number(t.prefer.includes(localTime(s).day));
 const labels={fair:"Lowest highest individual burden",earliest:"Earliest matching start",attendance:"Most members available"};
 const sorted=[...slots].sort((a,b)=>
   preferred(b)-preferred(a)||
   (t.mode==="attendance"?b.available-a.available:t.mode==="fair"?a.peak-b.peak||a.added-b.added:0)||
   a.start.localeCompare(b.start));
 trace.push({step:"rank",detail:(t.prefer.length?(slots.some(s=>preferred(s))?"Preferred weekday first; then ":"Preferred weekday did not fit; using "):"")+labels[t.mode]+"."});
 const item=(s:Slot)=>({id:s.id,start:s.start,available:s.available,highestBurden:s.peak,addedBurden:s.added,
    preferred:t.prefer.includes(localTime(s).day)});
 return {kind:"shortlist" as const,options:sorted.slice(0,2).map(item),earliestBaseline:item(first),mode:t.mode,trace,revision:source.revision,timeZone:zone};
}
export type PlanResult=ReturnType<typeof plan>;
export function parsePlannerRequest(value:unknown){
 if(typeof value!=="string"||value.length>240)return null;
 return value;
}
