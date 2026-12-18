import {RuleError} from "./domain";

export type EventDetails={title:string;location:string;city:string;description:string;priceCents:number|null;replacementSearch?:ReplacementCriteria};
export type Candidate=EventDetails&{id:string;capacity:number;source:"fictional-demo"};
export type RankedAlternative=Candidate&{sameCity:boolean;sharedTerms:string[];priceDeltaCents:number|null};
export const initialDetails=():EventDetails=>({title:"Weekly catch-up",location:"Demo Courtyard Café",
  city:"Lisbon",description:"A quiet, informal group catch-up over coffee, with indoor seating.",priceCents:600});

function asText(v:unknown,field:string,max:number){
 if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw new RuleError(400,field+" must contain 1–"+max+" characters.");
 return v.trim();
}
export type ReplacementCriteria={service:string;area:string};
function replacementCriteria(input:unknown):ReplacementCriteria|undefined{
 if(input===undefined||input===null)return undefined;
 if(!input||typeof input!=="object"||Array.isArray(input))throw new RuleError(400,"Invalid automatic search settings.");
 const terms=input as Record<string,unknown>;
 const service=asText(terms.service,"Public service",70),area=asText(terms.area,"Public search area",60);
 const valid=/^[\p{L}\p{M}][\p{L}\p{M} ,'-]*$/u;
 if(!valid.test(service)||!valid.test(area))throw new RuleError(400,"Automatic search needs public service and area words only.");
 return {service,area};
}
export function eventDetails(value:unknown):EventDetails{
 if(!value||typeof value!=="object"||Array.isArray(value))throw new RuleError(400,"Event details are required.");
 const r=value as Record<string,unknown>,price=r.priceCents;
 const replacementSearch=replacementCriteria(r.replacementSearch);
 if(price!==null&&(typeof price!=="number"||!Number.isSafeInteger(price)||price<0||price>10000000))
  throw new RuleError(400,"Price must be an amount in euro cents or unspecified.");
 return {title:asText(r.title,"Title",100),location:asText(r.location,"Location",140),
   city:asText(r.city,"City",80),description:asText(r.description,"Description",600),priceCents:price as number|null,...(replacementSearch?{replacementSearch}:{})};
}
const normal=(s:string)=>s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();
export type ReplacementCheck={available:boolean;capacity:number|null;budgetCents:number|null};
export function replacementCheck(value:unknown):ReplacementCheck{
 if(!value||typeof value!=="object"||Array.isArray(value))throw new RuleError(400,"Replacement checks are required.");
 const {available,capacity,budgetCents}=value as Record<string,unknown>;
 if(typeof available!=="boolean"||
    (capacity!==null&&(typeof capacity!=="number"||!Number.isSafeInteger(capacity)||capacity<1||capacity>100000))||
    (budgetCents!==null&&(typeof budgetCents!=="number"||!Number.isSafeInteger(budgetCents)||budgetCents<0||budgetCents>10000000)))
  throw new RuleError(400,"Provide valid availability, capacity and budget checks.");
 return {available,capacity:capacity as number|null,budgetCents:budgetCents as number|null};
}
export function replacementBlockers(origin:EventDetails,details:Pick<EventDetails,"location"|"priceCents">,check:ReplacementCheck,count:number):string[]{
 const blockers:string[]=[];
 if(!details.location.trim())blockers.push("Enter the replacement location.");
 else if(normal(details.location)===normal(origin.location))blockers.push("Choose a different venue.");
 if(!check.available)blockers.push("Verify availability for the original time.");
 if(check.capacity===null)blockers.push("Verify the venue capacity.");
 else if(check.capacity<count)blockers.push("The venue needs room for all "+count+" people.");
 if(details.priceCents===null)blockers.push("Verify the price per person (enter 0 if free).");
 if(check.budgetCents===null)blockers.push("Set a maximum price per person.");
 else if(details.priceCents!==null&&details.priceCents>check.budgetCents)blockers.push("The quote is above the stated budget.");
 return blockers;
}
const cityKey=(s:string)=>normal(s)==="lisboa"?"lisbon":normal(s);
const words=(s:string)=>new Set((normal(s).match(/[a-z0-9]+/g)??[]).filter(w=>w.length>=4&&
 !["with","over","from","this","that","their","have","will","event","group"].includes(w)));
const listings:Candidate[]=[
 {id:"paper-room",title:"Coffee at Demo Paper Room",location:"Demo Paper Room",city:"Lisbon",
  description:"Quiet indoor seating for an informal coffee catch-up.",priceCents:650,capacity:34,source:"fictional-demo"},
 {id:"terrace",title:"Demo Garden Terrace",location:"Demo Garden Terrace",city:"Lisbon",
  description:"Outdoor garden terrace for coffee, conversation and a casual meetup.",priceCents:500,capacity:36,source:"fictional-demo"},
 {id:"studio",title:"Demo Drawing Studio",location:"Demo Drawing Studio",city:"Lisbon",
  description:"Indoor sketching workshop with materials.",priceCents:1300,capacity:32,source:"fictional-demo"},
 {id:"small-cafe",title:"Demo Tiny Café",location:"Demo Tiny Café",city:"Lisbon",
  description:"Quiet informal coffee and indoor seating.",priceCents:600,capacity:12,source:"fictional-demo"},
 {id:"porto-hall",title:"Demo Riverside Hall",location:"Demo Riverside Hall",city:"Porto",
  description:"Quiet, informal coffee catch-up with indoor seating.",priceCents:600,capacity:35,source:"fictional-demo"},
];
/** Pure ranking: a future provider supplies vetted candidates; no network or venue action here. */
export function rankAlternatives(origin:EventDetails,candidates:readonly Candidate[],groupSize:number):RankedAlternative[]{
 const desired=words(origin.title+" "+origin.description);
 return candidates
  .filter(c=>c.capacity>=groupSize&&cityKey(c.city)===cityKey(origin.city)&&normal(c.location)!==normal(origin.location))
  .map(c=>{
    const tokens=words(c.title+" "+c.description);
    const shared=[...desired].filter(t=>tokens.has(t)).sort();
    const similarity=shared.length/Math.max(1,new Set([...desired,...tokens]).size);
    const delta=origin.priceCents===null||c.priceCents===null?null:c.priceCents-origin.priceCents;
    const distance=delta===null?.65:Math.min(Math.abs(delta)/Math.max(origin.priceCents??0,500),1);
    return {option:{...c,sameCity:true,sharedTerms:shared,priceDeltaCents:delta},score:similarity*.65+(1-distance)*.35};
  }).filter(r=>r.option.sharedTerms.length>0).sort((a,b)=>b.score-a.score||a.option.id.localeCompare(b.option.id)).slice(0,3).map(x=>x.option);
}
export function fixtureAlternatives(origin:EventDetails,count:number){
 return rankAlternatives(origin,listings,count);
}

