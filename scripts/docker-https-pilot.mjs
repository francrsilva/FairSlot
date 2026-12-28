import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const cwd=fileURLToPath(new URL("../",import.meta.url));
const dir=new URL("../.fairslot-state/",import.meta.url);
const file=new URL("https-pilot-db-password",dir);
const [action="up",member,confirmation,...extraArgs]=process.argv.slice(2);
const origin=process.env.FAIRSLOT_PILOT_ORIGIN;
if(!origin)throw Error("Set FAIRSLOT_PILOT_ORIGIN to the exact dummy HTTPS viewer origin.");
const u=new URL(origin);
if(u.protocol!=="https:"||u.origin!==origin||u.port)throw Error("Use a canonical HTTPS viewer origin.");
if(!["up","down","invite","revoke","reset","logs"].includes(action)||extraArgs.length)
 throw Error("Use up, down, invite <dummy ID>, revoke <dummy ID>, reset <dummy ID> --confirm-dummy-reset, or logs.");
const maintenance=["invite","revoke","reset"].includes(action);
if(maintenance&&(!/^m(?:0[1-9]|[12][0-9]|30)$/.test(member??"")||
 (action==="reset"?confirmation!=="--confirm-dummy-reset":confirmation!==undefined)))
 throw Error("Use a dummy member ID; account reset requires --confirm-dummy-reset.");
if(!maintenance&&member!==undefined)throw Error("Unexpected command argument.");
if(action==="up"){
 mkdirSync(dir,{recursive:true});
 try{writeFileSync(file,randomBytes(32).toString("hex")+"\n",{flag:"wx",mode:0o600});}
 catch(e){if(e.code!=="EEXIST")throw e;}
}
const pwd=readFileSync(file,"utf8").trim();
if(!/^[a-f0-9]{64}$/.test(pwd))throw Error("HTTPS pilot database secret is missing or invalid.");
const port=process.env.FAIRSLOT_HTTPS_PORT??"4184";
if(!/^[0-9]{4,5}$/.test(port)||Number(port)>65535||[4178,4180,4181,4182,4183].includes(Number(port)))throw Error("Invalid HTTPS pilot port.");
const run=(args,capture=false)=>{
 const result=spawnSync("docker",["compose","--env-file",fileURLToPath(new URL("compose-empty.env",import.meta.url)),
   "-p","fairslot-https-pilot","-f","compose.https-pilot.yaml",...args],{cwd,env:{...process.env,FAIRSLOT_HTTPS_DB_PASSWORD:pwd,FAIRSLOT_HTTPS_PORT:port},encoding:"utf8",stdio:capture?["ignore","pipe","pipe"]:"inherit"});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error("HTTPS pilot Docker step failed: "+args[0]);
 return result.stdout??"";
};
if(action==="up"){
 run(["up","--build","-d","--wait","--wait-timeout","120"]);
 console.log("HTTPS pilot origin is isolated on host loopback port "+port+". Use a trusted TLS proxy; no public listener was created.");
}else if(action==="down"){
 run(["down"]);
}else if(action==="logs"){
 run(["logs","--no-color","--tail","100","app"]);
}else{
 // The account store is a file. Stop the serving process before a separate
 // maintenance process writes it; restart also drops all old sessions.
 if(!run(["ps","--status","running","-q","app"],true).trim())throw Error("Start the local HTTPS pilot before account maintenance.");
 const cli=action==="invite"?[member]:action==="revoke"?["revoke",member]:["reset",member,confirmation];
 run(["stop","app"]);
 try{run(["run","--rm","--no-deps","-T","app","node","dist/issue-invite.mjs",...cli]);}
 finally{run(["start","app"]);}
}
