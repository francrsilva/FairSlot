import {readFile} from "node:fs/promises";
import {RuleError} from "./domain";

export type SearchLead={title:string;url:string;summary:string};

export async function searchKey(file:URL,name:"TAVILY_API_KEY"|"GOOGLE_MAPS_API_KEY"):Promise<string|undefined>{
 if(process.env[name]?.trim())return process.env[name]?.trim();
 let text:string;
 try{text=await readFile(file,"utf8");}catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return;throw e;}
 for(const line of text.split(/\r?\n/)){
   const match=/^\uFEFF?\s*(?:export\s+)?([A-Z_]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))\s*(?:#.*)?$/.exec(line);
   if(match?.[1]===name)return (match[2]??match[3]??match[4])?.trim()||undefined;
 }
}
export const tavilyKey=(file:URL)=>searchKey(file,"TAVILY_API_KEY");

function term(value:unknown,label:string,max:number):string{
 if(typeof value!=="string")throw new RuleError(400,"Enter "+label+".");
 const clean=value.trim().replace(/ +/g," ");
 if(!clean||clean.length>max||!/^[\p{L}\p{M}][\p{L}\p{M} ,'-]*$/u.test(clean))
  throw new RuleError(400,"Use only public words for "+label+" (no links, emails or numbers).");
 return clean;
}
function query(body:Record<string,unknown>,count:number){
 const activity=term(body.activity,"the activity",80),city=term(body.city,"the city",50), budget=body.budget;
 if(budget!==null&&(typeof budget!=="number"||!Number.isSafeInteger(budget)||budget<0||budget>10000000))
  throw new RuleError(400,"Enter a valid budget per person.");
 return activity+" in "+city+" for a group of "+count+(budget===null?"":" with a budget of EUR "+(budget/100).toFixed(2)+" per person")+
  ". Find public venue or activity pages with group information and prices.";
}

function leads(data:unknown):SearchLead[]{
 if(!data||typeof data!=="object"||!Array.isArray((data as {results?:unknown}).results))
  throw new RuleError(502,"The web search returned an unexpected response. Try the local shortlist.");
 const results=(data as {results:unknown[]}).results,seen=new Set<string>(),out:SearchLead[]=[];
 const tidy=(value:string,n:number)=>value.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,n);
 for(const raw of results.slice(0,8)){
  if(!raw||typeof raw!=="object")continue;
  const r=raw as Record<string,unknown>;
  if(typeof r.title!=="string"||typeof r.url!=="string"||r.url.length>2000)continue;
  let url:URL;
  try{url=new URL(r.url);}catch{continue;}
  if(url.protocol!=="https:"||url.username||url.password||url.port||
     !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname)||
     /\.(?:local|internal|test|invalid|localhost)$/i.test(url.hostname))continue;
  url.hash="";
  const title=tidy(r.title,160);
  if(!title||seen.has(url.href))continue;
  seen.add(url.href);
  out.push({title,url:url.href,summary:typeof r.content==="string"?tidy(r.content,380):""});
  if(out.length===5)break;
 }
 return out;
}
const RESPONSE_BYTES=256*1024;
export async function boundedJSON(response:Response):Promise<unknown>{
 const reader=response.body?.getReader();
 if(!reader)throw new Error("Missing body");
 let total=0,text="";
 const decode=new TextDecoder();
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   total+=value.byteLength;
   if(total>RESPONSE_BYTES)throw new Error("Oversized body");
   text+=decode.decode(value,{stream:true});
  }
  return JSON.parse(text+decode.decode());
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export class TavilySearch{
 private calls:number[]=[];
 private busy=false;
 constructor(private readonly key?:string,private readonly request:typeof fetch=fetch){}
 get enabled(){return Boolean(this.key);}
 async find(body:Record<string,unknown>,count:number){
  if(!this.key)throw new RuleError(503,"Web search is not configured. The local shortlist still works.");
  const search=query(body,count);
  const now=Date.now();
  this.calls=this.calls.filter(t=>now-t<3600000);
  if(this.busy||this.calls.length>=8)throw new RuleError(429,"Web search limit reached. Try again later.");
  this.busy=true;this.calls.push(now);
  try{
   let response:Response,data:unknown;
   try{
    response=await this.request("https://api.tavily.com/search",{method:"POST",redirect:"error",signal:AbortSignal.timeout(6500),
     headers:{"Content-Type":"application/json","Authorization":"Bearer "+this.key},
     body:JSON.stringify({query:search,search_depth:"basic",max_results:6,include_answer:false,include_raw_content:false,
      include_images:false,auto_parameters:false})});
    if(response.ok)data=await boundedJSON(response);
    else await response.body?.cancel().catch(()=>{});
   }catch{throw new RuleError(502,"Web search did not respond. Try the local shortlist.");}
   if(response.status===401||response.status===403)throw new RuleError(502,"Tavily rejected the local API key.");
   if(response.status===429||response.status===432||response.status===433)throw new RuleError(429,"Tavily usage limit reached. Try the local shortlist.");
   if(!response.ok)throw new RuleError(502,"Tavily search is unavailable. Try the local shortlist.");
   return leads(data);
  }finally{this.busy=false;}
 }
}
