import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const cwd=fileURLToPath(new URL("../",import.meta.url));
const dir=new URL("../.fairslot-state/",import.meta.url);
const file=new URL("staging-db-password",dir);
const [action="up",member]=process.argv.slice(2);
if(!["up","down","invite","logs"].includes(action))throw Error("Use up, down, invite <dummy member ID>, or logs.");
if(action==="up"){
 mkdirSync(dir,{recursive:true});
 try{writeFileSync(file,randomBytes(32).toString("hex")+"\n",{flag:"wx",mode:0o600});}
 catch(e){if(e.code!=="EEXIST")throw e;}
}
const pwd=readFileSync(file,"utf8").trim();
if(!/^[a-f0-9]{64}$/.test(pwd))throw Error("Staging database secret is missing or invalid.");
const port=process.env.FAIRSLOT_STAGING_PORT??"4182";
if(!/^[0-9]{4,5}$/.test(port)||Number(port)>65535)throw Error("Invalid staging port.");
const run=(args,extra={})=>{
 const result=spawnSync("docker",["compose","--env-file",fileURLToPath(new URL("compose-empty.env",import.meta.url)),
   "-f","compose.staging.yaml",...args],{cwd,env:{...process.env,FAIRSLOT_STAGING_DB_PASSWORD:pwd,FAIRSLOT_STAGING_PORT:port},stdio:"inherit",...extra});
 if(result.error)throw result.error;
 if(result.status!==0)process.exit(result.status??1);
};
if(action==="up"){
 run(["up","--build","-d","--wait","--wait-timeout","120"]);
 console.log("Private staging (host loopback only): http://127.0.0.1:"+port+"/pilot");
}else if(action==="down"){
 run(["down"]);
}else if(action==="logs"){
 run(["logs","--no-color","--tail","100","app"]);
}else{
 if(!/^m(?:0[1-9]|[12][0-9]|30)$/.test(member??""))throw Error("Use a dummy member ID from m01 to m30.");
 run(["exec","-T","app","node","dist/issue-invite.mjs",member]);
 run(["restart","app"]);
}
