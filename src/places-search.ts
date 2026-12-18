import {RuleError} from "./domain";
import {boundedJSON} from "./tavily-search";
export type PlaceLinks={shortlist:string|null;search:string};

function publicText(value:unknown,label:string,max:number){
 if(typeof value!=="string")throw new RuleError(400,"Enter "+label+".");
 const text=value.trim().replace(/ +/g," ");
 if(!text||text.length>max||!/^[\p{L}\p{M}][\p{L}\p{M} ,'-]*$/u.test(text))
  throw new RuleError(400,"Use public words for "+label+". Do not enter contact details or appointment notes.");
 return text;
}

export class GooglePlacesSearch{
 private recent:number[]=[];
 private busy=false;
 constructor(private readonly key?:string,private readonly request:typeof fetch=fetch){}
 get enabled(){return Boolean(this.key);}
 async find(body:Record<string,unknown>):Promise<PlaceLinks>{
  const service=publicText(body.service,"a service",70),area=publicText(body.area,"a city or neighbourhood",60);
  const textQuery=service+(body.near===true?" near ":" in ")+area;
  const search=new URL("https://www.google.com/maps/search/");
  search.search=new URLSearchParams({api:"1",query:textQuery}).toString();
  if(!this.key)return {shortlist:null,search:search.href};
  const now=Date.now();
  this.recent=this.recent.filter(t=>now-t<3600000);
  if(this.busy||this.recent.length>=8)throw new RuleError(429,"Place search limit reached. Try again later.");
  this.busy=true;this.recent.push(now);
  try{
   let response:Response,data:unknown;
   try{
    response=await this.request("https://places.googleapis.com/v1/places:searchText",{
     method:"POST",redirect:"error",signal:AbortSignal.timeout(6500),
     headers:{"Content-Type":"application/json","X-Goog-Api-Key":this.key,"X-Goog-FieldMask":"places.id"},
     body:JSON.stringify({textQuery,pageSize:5})
    });
    if(response.ok)data=await boundedJSON(response);
    else await response.body?.cancel().catch(()=>{});
   }catch{throw new RuleError(502,"Google Places did not respond. Try opening the general search in Google Maps.");}
   if(response.status===401||response.status===403)throw new RuleError(502,"Google Places denied the request. Check the key, Places API (New), and project billing in Google Cloud.");
   if(response.status===429)throw new RuleError(429,"Google's Places quota was reached.");
   if(!response.ok)throw new RuleError(502,"Google Places search is unavailable.");
   if(!data||typeof data!=="object"||Array.isArray(data))throw new RuleError(502,"Google Places returned an unexpected response.");
   const places=(data as {places?:unknown}).places;
   if(places!==undefined&&!Array.isArray(places))throw new RuleError(502,"Google Places returned an unexpected response.");
   const ids=new Set<string>();
   for(const p of (places??[]).slice(0,20)){
    if(typeof p?.id==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(p.id))ids.add(p.id);
    if(ids.size===5)break;
   }
   const shortlist=new URL("https://www.google.com/maps/@");
   shortlist.search=new URLSearchParams({api:"1",map_action:"shortlist",place_ids:[...ids].join(",")}).toString();
   return {shortlist:ids.size?shortlist.href:null,search:search.href};
  }finally{this.busy=false;}
 }
}
