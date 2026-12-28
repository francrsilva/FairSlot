import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import type {IncomingMessage,ServerResponse} from "node:http";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {RuleError,isRuleError} from "./domain";
import {RoundStore} from "./store";
import {GroupStore,decodeGroup} from "./group";
import {Identities,cookieToken,sessionCookie} from "./identity";
import {pilotHttpsBoundary} from "./pilot-https";
import {localPool,PgGroupStore} from "./pg-group";
import type {GroupRepository} from "./pg-group";
import {GoogleCalendar} from "./calendar";
import {parsePlannerRequest} from "./planner";
import {localPlannerSink,runPlanner} from "./planner-trace";
import {ModelInterpreter,canOffer,hasObviousPrivateData} from "./model-interpreter";
import {ReminderWorker} from "./reminder-worker";
import {interpret} from "./planner";
import {TavilySearch,tavilyKey,searchKey} from "./tavily-search";
export {TavilySearch,tavilyKey,searchKey} from "./tavily-search";
import {GooglePlacesSearch} from "./places-search";
export {GooglePlacesSearch} from "./places-search";
import {CancellationSearch} from "./cancellation-search";
import {CalendarNoticeReview,parseNotice,inviteReference,checkCancellation} from "./calendar-notice";
import {exportCalendar} from "./calendar-export";

function eventSelector(value:unknown):string|undefined{
 if(value===undefined||value===null)return undefined;
 if(typeof value!=="string"||!/^event-[1-9]\d{0,14}$/.test(value))throw new RuleError(400,"Invalid event ID.");
 return value;
}
function ownsEvent(state:{eventOwnerId:string|null},actor:{memberId:string;role:string}){
 return state.eventOwnerId===null?actor.role==="organizer":state.eventOwnerId===actor.memberId;
}
export function createApp(ledgerFile?:string,groupFile?:string,identities=new Identities(),memberFile?:string,memberStore?:GroupRepository,calendar=new GoogleCalendar(),model=new ModelInterpreter(),mailFile?:string,search=new TavilySearch(),places=new GooglePlacesSearch(),ready:()=>Promise<boolean>=async()=>true,cancellationFile?:string,staging=false,pilotClock:()=>number=Date.now,enableRealPilotClock=process.env.FAIRSLOT_PILOT_REAL_CLOCK==="1"){
  const plannerSink=staging?undefined:localPlannerSink();
  const cancellations=new CancellationSearch(places,cancellationFile);
  const noticeReviews=new CalendarNoticeReview();
  const engine=new RoundStore(ledgerFile);
  const group=new GroupStore(groupFile);
  const reminderWorker=mailFile?new ReminderWorker(group,undefined,mailFile):null;
  const store:GroupRepository=memberStore??new GroupStore(memberFile);
  let lastPilotTime=0;
  const clock=()=>lastPilotTime=Math.max(lastPilotTime,pilotClock());
  const pilot:GroupRepository={
    snapshot:(memberId,_viewAt,eventId)=>store.snapshot(memberId,clock(),eventId),
    dispatch:command=>store.dispatch({...command,
      ...(command.type==="candidate-times"?{realTiming:enableRealPilotClock}:{})},clock)
  };
  const httpsPilot=pilotHttpsBoundary(process.env.FAIRSLOT_PILOT_ORIGIN);
  const assets:Record<string,[string,string]>={"/":["index.html","text/html"],"/app.js":["app.js","text/javascript"],"/style.css":["style.css","text/css"],"/fraunces.woff2":["fraunces.woff2","font/woff2"],"/manifest.webmanifest":["manifest.webmanifest","application/manifest+json"],"/fairslot-180.png":["fairslot-180.png","image/png"],"/fairslot-192.png":["fairslot-192.png","image/png"],"/fairslot-512.png":["fairslot-512.png","image/png"]};
  function json(res:ServerResponse,status:number,value:unknown){
    res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify(value));
  }
  async function object(req:IncomingMessage,maxBytes=8192):Promise<Record<string,unknown>>{
    if(!req.headers["content-type"]?.startsWith("application/json"))throw new RuleError(415,"Use JSON.");
    let received=0; const chunks:Buffer[]=[];
    for await(const piece of req){
      const b=Buffer.from(piece); received+=b.length;
      if(received>maxBytes)throw new RuleError(413,"Request too large.");
      chunks.push(b);
    }
    const value:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(!value||typeof value!=="object"||Array.isArray(value))throw new RuleError(400,"Expected a JSON object.");
    return value as Record<string,unknown>;
  }
  const server=createServer(async(req,res)=>{
    const path=(req.url??"/").split("?")[0]??"/";
    if(staging&&path!=="/healthz"){
      const id=randomUUID(),start=performance.now();
      const route=path.startsWith("/api/v1/auth/")?"auth":path.startsWith("/api/v1/pilot")?"pilot":
        path.startsWith("/api/v1/group")?"group":path.startsWith("/api/v1/calendar/")?"calendar":"other";
      res.setHeader("X-Request-Id",id);
      res.setHeader("Cache-Control","no-store");
      res.once("finish",()=>console.log(JSON.stringify({event:"http_response",requestId:id,route,
        method:req.method==="GET"?"GET":req.method==="POST"?"POST":"other",status:res.statusCode,
        durationMs:Math.round(performance.now()-start)})));
    }
    res.setHeader("Content-Security-Policy","default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    try{
      const host=req.headers.host??"";
      const localhost=/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host);
      const localPeer=["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"");
      if(httpsPilot){
        if(!(path==="/healthz"&&localhost&&localPeer)){
          if(host!==httpsPilot.host)return json(res,403,{error:"Unknown pilot host."});
          if(!httpsPilot.allows(path))return json(res,404,{error:"Not found."});
          if(req.method!=="GET"&&req.headers.origin!==httpsPilot.origin)
            return json(res,403,{error:"Same-origin request required."});
          res.setHeader("Cache-Control","no-store");
          res.setHeader("Strict-Transport-Security","max-age=86400");
          if(path==="/"&&req.method==="GET")return res.writeHead(303,{"Location":"/pilot"}).end();
        }
      }else if(!localhost)return json(res,403,{error:"Localhost only."});
      const requestOrigin=httpsPilot?.origin??"http://"+host;
      if(path==="/healthz"&&req.method==="GET"){
        let healthy=false;
        try{healthy=await ready();}catch{/* do not expose dependency details */}
        return json(res,healthy?200:503,{ok:healthy});
      }
      const key=["/register","/login","/pilot"].includes(path)?"/":path;
      const asset=Object.hasOwn(assets,key) ? assets[key]:undefined;
      if(req.method==="GET"&&asset){
        return res.writeHead(200,{"Content-Type":asset[1].startsWith("text/")?asset[1]+"; charset=utf-8":asset[1]}).end(await readFile(new URL(asset[0],import.meta.url)));
      }
      if(path.startsWith("/api/v1/calendar/")){
        const origin="http://"+req.headers.host;
        if(path==="/api/v1/calendar/callback"&&req.method==="GET"){
          // The Strict session cookie may be withheld on Google's redirect. Complete using a same-origin POST.
          const q=new URL(req.url??"/",origin).searchParams;
          const state=q.get("state")??"",code=q.get("code")??"";
          if(state.length>128||code.length>2048)throw new RuleError(400,"Invalid calendar callback.");
          const fragment=new URLSearchParams({calendar:"returned",state,code}).toString();
          return res.writeHead(303,{"Location":"/pilot#"+fragment,"Cache-Control":"no-store"}).end();
        }
        const token=cookieToken(req.headers.cookie);
        const actor=identities.session(token);
        if(!actor||!token)throw new RuleError(401,"Sign in to manage your calendar.");
        if((await pilot.snapshot()).activeEvents.length>1)throw new RuleError(409,"Calendar integrations are temporarily disabled with multiple active events. Use manual availability.");
        const status=async()=>{
          const s=await pilot.snapshot(actor.memberId);
          return {...calendar.status(actor.memberId),imported:s.calendarImports.some(x=>x.memberId===actor.memberId)};
        };
        if(path==="/api/v1/calendar/status"&&req.method==="GET")return json(res,200,await status());
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.headers.origin!==origin)throw new RuleError(403,"Same-origin request required.");
        const b=await object(req);
        if(path==="/api/v1/calendar/start")return json(res,200,{url:calendar.begin(actor.memberId,token,origin)});
        if(path==="/api/v1/calendar/complete"){
          if(typeof b.state!=="string"||b.state.length>128||typeof b.code!=="string"||b.code.length>2048)
            throw new RuleError(400,"Invalid calendar callback.");
          await calendar.complete(actor.memberId,token,b.state,b.code||null);
          return json(res,200,await status());
        }
        const s=await pilot.snapshot(actor.memberId);
        if(path==="/api/v1/calendar/disconnect"){
          await pilot.dispatch({type:"calendar-sync",revision:s.revision,memberId:actor.memberId,busySlots:null});
          calendar.disconnect(actor.memberId);
          return json(res,200,await status());
        }
        if(path==="/api/v1/calendar/import"){
          const windows=(s.myAvailability??[]).map(x=>({slotId:x.slotId,start:x.start,durationMinutes:s.durationMinutes}));
          if(!windows.length||s.proposal?.status==="confirmed")throw new RuleError(409,"There are no open scheduling windows to import.");
          const busySlots=await calendar.busy(actor.memberId,windows);
          await pilot.dispatch({type:"calendar-sync",revision:s.revision,memberId:actor.memberId,busySlots});
          return json(res,200,await status());
        }
        return json(res,404,{error:"Not found."});
      }
      if(path==="/api/v1/group/calendar-notice"||path==="/api/v1/pilot/calendar-notice"){
        const signed=path.includes("/pilot/"),scope=signed?"pilot":"group",repository=signed?pilot:group;
        const token=cookieToken(req.headers.cookie);
        const actor=signed?identities.session(token):null;
        if(signed&&!actor)throw new RuleError(401,"Sign in to enter this group.");
        if(signed&&(await pilot.snapshot()).activeEvents.length>1)throw new RuleError(409,"External follow-up tools are temporarily disabled with multiple active events. Use the manual workflow.");
        if(signed&&actor&&!ownsEvent(await pilot.snapshot(),actor))throw new RuleError(403,"Only the event owner can review calendar notices.");
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Same-origin request required.");
        const body=await object(req,32768),current=await repository.snapshot(actor?.memberId),p=current.proposal;
        if(actor&&!ownsEvent(current,actor))throw new RuleError(403,"Only the event owner can review calendar notices.");
        if(p?.status!=="confirmed"||p.id!==body.proposalId)throw new RuleError(409,"Choose the current confirmed appointment.");
        const visible=(s:typeof current)=>{
          const {noticeRef,calendarImports,...other}=s;
          return actor?{...other,calendarImported:calendarImports.some(x=>x.memberId===actor.memberId),
            members:s.members.filter(m=>m.id===actor.memberId),outbox:[]}:{...other,calendarImports};
        };
        if(body.action==="link"){
          if(current.noticeRef)throw new RuleError(409,"This appointment already has a linked invitation.");
          const ref=inviteReference(parseNotice(body.notice),p.start);
          const updated=await repository.dispatch({type:"notice-link",revision:current.revision,proposalId:p.id,ref});
          return json(res,200,visible(actor?await repository.snapshot(actor.memberId):updated));
        }
        if(!current.noticeRef)throw new RuleError(409,"Link the original calendar invitation first.");
        const session=signed?(token??""):"local-sandbox";
        if(body.action==="preview"){
          checkCancellation(parseNotice(body.notice),current.noticeRef);
          const code=noticeReviews.issue(scope,session,current.revision,p.id);
          return json(res,200,{code,title:current.event.title,start:p.start,willSearch:!!current.event.replacementSearch&&places.enabled});
        }
        if(body.action==="apply"){
          if(body.confirmed!==true)throw new RuleError(403,"Review and explicitly confirm the cancellation.");
          noticeReviews.consume(scope,session,current.revision,p.id,body.code);
          const updated=await repository.dispatch({type:"cancel",revision:current.revision,proposalId:p.id});
          cancellations.start(scope,updated);
          return json(res,200,visible(actor?await repository.snapshot(actor.memberId):updated));
        }
        throw new RuleError(400,"Unknown calendar notice action.");
      }

      if(path==="/api/v1/group/cancellation-search"||path==="/api/v1/pilot/cancellation-search"){
        const signed=path.includes("/pilot/");
        const actor=signed?identities.session(cookieToken(req.headers.cookie)):null;
        if(signed&&!actor)throw new RuleError(401,"Sign in to enter this group.");
        if(signed&&(await pilot.snapshot()).activeEvents.length>1)throw new RuleError(409,"External follow-up tools are temporarily disabled with multiple active events. Use the manual workflow.");
        if(signed&&actor&&!ownsEvent(await pilot.snapshot(),actor))throw new RuleError(403,"Only the event owner can view this follow-up.");
        if(req.method!=="GET"&&req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.method==="POST"){
          if(req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Same-origin request required.");
          if((await object(req)).consent!==true)throw new RuleError(403,"Confirm before sending another Google request.");
        }
        const query=new URLSearchParams((req.url??"").split("?")[1]);
        const snapshot=signed?await pilot.snapshot():group.snapshot();
        if(snapshot.proposal?.status!=="cancelled"||snapshot.proposal.id!==query.get("proposal"))
          throw new RuleError(404,"No current cancelled appointment.");
        const scope=signed?"pilot":"group";
        return req.method==="POST"?json(res,202,cancellations.retry(scope,snapshot)):json(res,200,cancellations.status(scope,snapshot));
      }
      if(path==="/api/v1/group/places"||path==="/api/v1/pilot/places"){
        const signed=path.includes("/pilot/");
        const token=cookieToken(req.headers.cookie);
        const actor=signed?identities.session(token):null;
        if(signed&&!actor)throw new RuleError(401,"Sign in to enter this group.");
        if(signed&&(await pilot.snapshot()).activeEvents.length>1)throw new RuleError(409,"External follow-up tools are temporarily disabled with multiple active events. Use the manual workflow.");
        if(signed&&actor&&!ownsEvent(await pilot.snapshot(),actor))throw new RuleError(403,"Only the event owner can search from this board.");
        if(req.method==="GET")return json(res,200,{enabled:places.enabled});
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Same-origin request required.");
        const body=await object(req);
        if(body.consent!==true)throw new RuleError(403,"Confirm before sending public search details to Google.");
        const links=await places.find(body);
        if(signed&&!identities.session(token))throw new RuleError(401,"Sign in to view search results.");
        return json(res,200,links);
      }
      if(path==="/api/v1/group/replacement-search"||path==="/api/v1/pilot/replacement-search"){
        const signed=path.includes("/pilot/");
        const token=cookieToken(req.headers.cookie);
        const actor=signed?identities.session(token):null;
        if(signed&&!actor)throw new RuleError(401,"Sign in to enter this group.");
        if(signed&&(await pilot.snapshot()).activeEvents.length>1)throw new RuleError(409,"External follow-up tools are temporarily disabled with multiple active events. Use the manual workflow.");
        if(signed&&actor&&!ownsEvent(await pilot.snapshot(),actor))throw new RuleError(403,"Only the event owner can search for replacements.");
        if(req.method==="GET")return json(res,200,{enabled:search.enabled});
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Same-origin request required.");
        const body=await object(req);
        if(body.consent!==true)throw new RuleError(403,"Opt in before sending public search details to Tavily.");
        const snapshot=()=>signed?pilot.snapshot():group.snapshot();
        const current=await snapshot();
        const valid=(s:typeof current)=>(!actor||ownsEvent(s,actor))&&s.revision===body.revision&&s.proposal?.status==="cancelled"&&s.proposal.id===body.proposalId;
        if(!valid(current))throw new RuleError(409,"This cancelled proposal changed. Refresh and retry.");
        const leads=await search.find(body,current.participantCount);
        if(!valid(await snapshot()))throw new RuleError(409,"This cancelled proposal changed. Refresh and retry.");
        if(signed&&!identities.session(token))throw new RuleError(401,"Sign in to view search results.");
        return json(res,200,{leads});
      }
      if(path==="/api/v1/group/interpret"&&req.method==="GET")return json(res,200,{enabled:model.enabled});
      if(path==="/api/v1/group/interpret"&&req.method==="POST"){
        if(req.headers.origin!=="http://"+req.headers.host)return json(res,403,{error:"Same-origin request required."});
        const body=await object(req);
        if(body.consent!==true)return json(res,403,{error:"Opt in before sending synthetic text to the model."});
        const request=parsePlannerRequest(body.request);
        if(request===null||!request.trim())return json(res,400,{error:"Enter a scheduling request of up to 240 characters."});
        const count=group.snapshot().config.count;
        if(!canOffer(interpret(request,count)))return json(res,409,{error:"Use the local planner or answer its clarification first."});
        if(hasObviousPrivateData(request))return json(res,400,{error:"Remove private details before requesting model help."});
        return json(res,200,await model.draft(request,count));
      }
      if(path==="/api/v1/group/plan"||path==="/api/v1/pilot/plan"){
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        if(req.headers.origin!==requestOrigin)return json(res,403,{error:"Same-origin request required."});
        const isPilot=path==="/api/v1/pilot/plan";
        if(isPilot&&!identities.session(cookieToken(req.headers.cookie)))return json(res,401,{error:"Sign in to enter this group."});
        const body=await object(req),request=parsePlannerRequest(body.request);
        if(request===null)return json(res,400,{error:"Enter a scheduling request of up to 240 characters."});
        return json(res,200,runPlanner(request,isPilot?await pilot.snapshot(undefined,undefined,eventSelector(body.eventId)):group.snapshot(),isPilot?undefined:plannerSink));
      }
      if(path==="/api/v1/pilot/calendar-export"){
        if(req.method!=="GET")return json(res,405,{error:"Method not allowed."});
        const actor=identities.session(cookieToken(req.headers.cookie));
        if(!actor)return json(res,401,{error:"Sign in to enter this group."});
        const query=new URLSearchParams((req.url??"").split("?")[1]);
        if(query.getAll("proposalId").length!==1||query.getAll("duration").length!==1||query.getAll("eventId").length>1)
          return json(res,400,{error:"Choose one confirmed event and duration."});
        const snapshot=await pilot.snapshot(actor.memberId,undefined,eventSelector(query.get("eventId")));
        const ics=exportCalendar(snapshot,query.get("proposalId"),query.get("duration"),requestOrigin,new Date(clock()).toISOString());
        return res.writeHead(200,{"Content-Type":"text/calendar; charset=utf-8","Cache-Control":"no-store",
          "Content-Disposition":'attachment; filename="fairslot-event.ics"'}).end(ics);
      }
      if(path.startsWith("/api/v1/auth/")||path==="/api/v1/pilot"){
        const token=cookieToken(req.headers.cookie);
        const actor=identities.session(token);
        if(req.method==="POST"&&req.headers.origin!==requestOrigin)return json(res,403,{error:"Same-origin request required."});
        if(path==="/api/v1/auth/session"&&req.method==="GET")return json(res,200,{actor});
        if(path==="/api/v1/auth/register"&&req.method==="POST"){
          const b=await object(req);
          return json(res,201,{actor:await identities.register(b.email,b.invite,b.password)});
        }
        if(path==="/api/v1/auth/login"&&req.method==="POST"){
          const b=await object(req),result=await identities.login(b.email,b.password);
          res.setHeader("Set-Cookie",sessionCookie(result.token,!!httpsPilot));
          return json(res,200,{actor:result.actor});
        }
        if(path==="/api/v1/auth/logout"&&req.method==="POST"){
          if(actor)calendar.disconnect(actor.memberId);
          identities.logout(token);res.setHeader("Set-Cookie",sessionCookie(undefined,!!httpsPilot));return json(res,200,{actor:null});
        }
        if(path!=="/api/v1/pilot")return json(res,404,{error:"Not found."});
        if(!actor)return json(res,401,{error:"Sign in to enter this group."});
        const visible=async(eventId?:string)=>{
          const {calendarImports,noticeRef,roundSummary,...s}=await pilot.snapshot(actor.memberId,undefined,eventId);
          return {...s,...(httpsPilot?{pilotHttps:true,alternatives:[]}:{}),...(ownsEvent(s,actor)?{roundSummary}:{}),calendarImported:calendarImports.some(x=>x.memberId===actor.memberId),members:s.members.filter(m=>m.id===actor.memberId),outbox:[]};
        };
        if(req.method==="GET"){
          const query=new URLSearchParams((req.url??"").split("?")[1]);if(query.getAll("eventId").length>1)throw new RuleError(400,"Choose one event.");
          return json(res,200,await visible(eventSelector(query.get("eventId"))));
        }
        if(req.method!=="POST")return json(res,405,{error:"Method not allowed."});
        const body=await object(req),requested=eventSelector(body.eventId);
        let selectedEventId=requested;
        if(httpsPilot&&(body.type==="alternative"||
          ["create-event","details","replacement-details","replacement-propose"].includes(String(body.type))&&
          !!(body.details as {replacementSearch?:unknown}|undefined)?.replacementSearch))
          throw new RuleError(403,"External searches and fictional alternatives are disabled in this pilot.");
        if(body.type==="vote"||body.type==="preference"||body.type==="availability"||body.type==="inconvenience"||body.type==="availability-review"||body.type==="participant-suggest"){
          if(body.memberId!==undefined&&body.memberId!==actor.memberId)throw new RuleError(403,"You can act only for your own member account.");
          const updated=await pilot.dispatch(decodeGroup({...body,clockAt:undefined,memberId:actor.memberId,warnOverlaps:body.type==="vote"?true:undefined}));selectedEventId=updated.eventId??undefined;
        }else if(body.type==="create-event"){
          if(body.parallel===true){const current=await pilot.snapshot();if(current.activeEvents.length&&current.calendarImports.length)throw new RuleError(409,"Disconnect imported calendar availability before starting parallel events.");}
          const updated=await pilot.dispatch(decodeGroup({...body,clockAt:undefined,ownerId:actor.memberId}));selectedEventId=updated.eventId??undefined;
        }else{
          const state=await pilot.snapshot(undefined,undefined,requested);
          if(!ownsEvent(state,actor)||!["propose","confirm","details","event-duration","event-rules","event-participants","participant-decision","cancel","alternative","replacement-details","replacement-propose","close-event","candidate-times"].includes(String(body.type)))
            throw new RuleError(403,"Only the event owner can take this action.");
          const command=decodeGroup({...body,clockAt:undefined,realTiming:undefined,warnOverlaps:body.type==="confirm"?true:undefined});
          if(state.revision!==command.revision&&!(command.type==="confirm"&&state.proposal?.id===command.proposalId&&state.proposal.status==="confirmed"))
            throw new RuleError(409,"This view changed. Refresh and retry.");
          if(command.type==="confirm"){
            const s=await pilot.snapshot(undefined,undefined,requested),p=s.proposal;
            if(p?.status==="open"&&p.id===command.proposalId&&p.ready&&s.calendarImports.length){
              if(httpsPilot||s.activeEvents.length>1)throw new RuleError(409,"This pilot cannot use imported calendars for parallel events. Start with manual availability.");
              if(s.revision!==command.revision)throw new RuleError(409,"This view changed. Refresh and retry.");
              // Limit concurrent provider calls. No writes or fallback to a stale calendar on provider failure.
              for(let i=0;i<s.calendarImports.length;i+=4){
                const batch=s.calendarImports.slice(i,i+4);
                const fresh=await Promise.all(batch.map(x=>calendar.busy(x.memberId,[{slotId:p.slotId,start:p.start,durationMinutes:s.durationMinutes}])));
                for(const [j,row] of batch.entries()){
                  const wasBusy=row.busySlots.includes(p.slotId),nowBusy=fresh[j]?.includes(p.slotId)??false;
                  if(wasBusy===nowBusy)continue;
                  await pilot.dispatch({type:"calendar-sync",revision:s.revision,memberId:row.memberId,...(s.eventId?{eventId:s.eventId}:{}),
                    busySlots:nowBusy?[...row.busySlots,p.slotId]:row.busySlots.filter(x=>x!==p.slotId)});
                  throw new RuleError(409,"A calendar changed since voting. Start a fresh proposal.");
                }
              }
            }
          }
          const updated=await pilot.dispatch(command);selectedEventId=updated.eventId??undefined;
          if(command.type==="cancel"&&!httpsPilot&&updated.activeEvents.length<=1)cancellations.start("pilot",updated);
        }
        return json(res,200,await visible(selectedEventId));
      }
      if(path==="/api/v1/group/reminder-worker"&&req.method==="GET")return json(res,200,reminderWorker?.status()??{enabled:false});
      if(path==="/api/v1/group"&&req.method==="GET"){
        const {noticeRef,...s}=group.snapshot();return json(res,200,s);
      }
      if(path==="/api/v1/group"&&req.method==="POST"){
        if(req.headers.origin&&req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Cross-origin mutation blocked.");
        const command=decodeGroup(await object(req));
        if(["create-event","close-event","candidate-times","event-duration","event-rules","event-participants","participant-suggest","participant-decision"].includes(command.type))throw new RuleError(403,"Event ownership requires a signed-in account.");
        if(command.type==="calendar-sync")throw new RuleError(403,"Live calendar imports require a signed-in calendar link.");
        if(command.type==="notice-link")throw new RuleError(403,"Use the invitation upload to link a calendar notice.");
        const updated=group.dispatch(command);
        if(command.type==="cancel")cancellations.start("group",updated);
        const {noticeRef,...visible}=updated;
        return json(res,200,visible);
      }
      if(req.method==="GET"&&path==="/api/v1/demo")return json(res,200,engine.snapshot());
      if(req.method!=="POST"||!path.startsWith("/api/v1/demo/"))return json(res,404,{error:"Not found."});
      if(req.headers.origin&&req.headers.origin!=="http://"+req.headers.host)throw new RuleError(403,"Cross-origin mutation blocked.");
      const body=await object(req);
      const rev=body.revision;
      if(typeof rev!=="number"||!Number.isSafeInteger(rev))throw new RuleError(400,"Revision is required.");
      const str=(name:string)=>{
        const v=body[name];if(typeof v!=="string"||!v.trim())throw new RuleError(400,"Missing "+name+".");
        return v;
      };
      switch(path){
        case "/api/v1/demo/propose": return json(res,200,engine.dispatch({kind:"propose",slotId:str("slotId"),revision:rev}));
        case "/api/v1/demo/vote": {
          const v=str("vote");if(v!=="yes"&&v!=="no")throw new RuleError(400,"Invalid vote.");
          return json(res,200,engine.dispatch({kind:"vote",proposalId:str("proposalId"),memberId:str("memberId"),vote:v,revision:rev}));
        }
        case "/api/v1/demo/conflict": return json(res,200,engine.dispatch({kind:"conflict",slotId:str("slotId"),revision:rev}));
        case "/api/v1/demo/confirm": return json(res,200,engine.dispatch({kind:"confirm",proposalId:str("proposalId"),revision:rev}));
        case "/api/v1/demo/reset": return json(res,200,engine.dispatch({kind:"reset",revision:rev}));
        default:return json(res,404,{error:"Not found."});
      }
    }catch(error){
      if(isRuleError(error))return json(res,error.status,{error:error.message});
      if(error instanceof SyntaxError)return json(res,400,{error:"Invalid JSON."});
      if(!res.headersSent)json(res,500,{error:"Unexpected server error."});
      else res.end();
    }
  });
  if(reminderWorker){server.once("listening",()=>reminderWorker.start());server.once("close",()=>reminderWorker.stop());}
  return server;
}
if(!process.env.FAIRSLOT_TEST){
  const staging=process.env.FAIRSLOT_STAGING==="1";
  if(process.env.FAIRSLOT_PILOT_ORIGIN&&(!staging||process.env.FAIRSLOT_DUMMY_MAIL==="1"))
    throw new Error("HTTPS pilot requires the private, providers-off staging profile.");
  if(staging&&(!process.env.FAIRSLOT_DATABASE_URL||process.env.FAIRSLOT_CONTAINER!=="1"||
    ["TAVILY_API_KEY","GOOGLE_MAPS_API_KEY","FAIRSLOT_GOOGLE_CLIENT_ID","FAIRSLOT_GOOGLE_CLIENT_SECRET",
     "FAIRSLOT_MODEL_OPENAI_KEY","FAIRSLOT_PLACES_SECRET","FAIRSLOT_DUMMY_MAIL"].some(k=>process.env[k])))
    throw new Error("Private staging requires Compose Postgres and all external integrations disabled.");
  const search=new TavilySearch(staging?undefined:await tavilyKey(new URL("../.env",import.meta.url)));
  const inContainer=process.env.FAIRSLOT_CONTAINER==="1";
  const placesKey=staging?undefined:inContainer
    ?process.env.FAIRSLOT_PLACES_SECRET==="1"?(await readFile("/run/secrets/google_maps_api_key","utf8")).trim():undefined
    :await searchKey(new URL("../.env",import.meta.url),"GOOGLE_MAPS_API_KEY");
  const places=new GooglePlacesSearch(placesKey);
  const url=process.env.FAIRSLOT_DATABASE_URL;
  const pool=url?localPool(url):undefined;
  const storage=pool?new PgGroupStore(pool):undefined;
  const ready=async()=>!pool||Boolean((await pool.query("SELECT to_regclass('public.fairslot_group_events') IS NOT NULL AND to_regclass('public.fairslot_group_heads') IS NOT NULL AS ready")).rows[0]?.ready);
  createApp(fileURLToPath(new URL("../.fairslot-state/round.json",import.meta.url)),fileURLToPath(new URL("../.fairslot-state/group.json",import.meta.url)),new Identities(fileURLToPath(new URL("../.fairslot-state/accounts.json",import.meta.url))),fileURLToPath(new URL("../.fairslot-state/member-round.json",import.meta.url)),storage,undefined,undefined,process.env.FAIRSLOT_DUMMY_MAIL==="1"?fileURLToPath(new URL("../.fairslot-state/capture-log.json",import.meta.url)):undefined,search,places,ready,fileURLToPath(new URL("../.fairslot-state/cancellation-search.json",import.meta.url)),staging).listen(Number(process.env.PORT??"4178"),process.env.FAIRSLOT_CONTAINER==="1"?"0.0.0.0":"127.0.0.1",()=>console.log("FairSlot running on http://127.0.0.1:"+(process.env.PORT??"4178")));
}
