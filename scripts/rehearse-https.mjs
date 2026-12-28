// Disposable TLS edge rehearsal. Local loopback only; not a production proxy.
import assert from "node:assert/strict";
import {once} from "node:events";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {join,resolve,dirname,basename} from "node:path";
import {request as httpRequest} from "node:http";
import {createServer,request as httpsRequest} from "node:https";
import {Identities} from "../dist/identity.mjs";

const host="fairslot.example.com",origin="https://"+host;
const cache=resolve(process.cwd(),"node_modules");
const dir=await mkdtemp(join(cache,"fairslot-tls-"));
if(dirname(resolve(dir))!==cache||!basename(dir).startsWith("fairslot-tls-"))
 throw new Error("Unexpected temporary directory.");
let app,edge;
try{
 const keyPath=join(dir,"test-key.pem"),certPath=join(dir,"test-cert.pem");
 const config=join(dir,"test-openssl.cnf");
 await writeFile(config,"[req]\nprompt=no\ndistinguished_name=dn\n[dn]\nCN="+host+"\n");
 const openssl=process.env.FAIRSLOT_TEST_OPENSSL||"openssl";
 const generated=spawnSync(openssl,["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
  "-config",config,"-addext","subjectAltName=DNS:"+host,"-keyout",keyPath,"-out",certPath],{encoding:"utf8"});
 if(generated.error||generated.status!==0)throw new Error("OpenSSL could not generate a disposable test certificate. Set FAIRSLOT_TEST_OPENSSL to the executable.");
 const key=await readFile(keyPath),cert=await readFile(certPath);
 process.env.FAIRSLOT_TEST="1";
 process.env.FAIRSLOT_PILOT_ORIGIN=origin;
 const {createApp}=await import("../dist/server.mjs");
 const ids=new Identities(),invite=ids.issue("m02"),second=ids.issue("m03");
 app=createApp(undefined,undefined,ids);
 app.listen(0,"127.0.0.1");await once(app,"listening");
 edge=createServer({key,cert},(req,res)=>{
  if(req.headers.host!==host){res.writeHead(403).end();return;}
  const incoming={Host:host};
  for(const name of ["origin","cookie","content-type","content-length"]){
   if(req.headers[name]!==undefined)incoming[name]=req.headers[name];
  }
  const up=httpRequest({hostname:"127.0.0.1",port:app.address().port,path:req.url,method:req.method,
   headers:incoming},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
  up.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end();});
  req.pipe(up);
 });
 edge.listen(0,"127.0.0.1");await once(edge,"listening");
 const call=(path,{body,cookie,source=origin}={})=>new Promise((resolve,reject)=>{
  const data=body===undefined?undefined:JSON.stringify(body);
  const headers={Host:host,...(cookie?{Cookie:cookie}:{}),...(data?{"Content-Type":"application/json","Content-Length":Buffer.byteLength(data),Origin:source}:{})};
  const req=httpsRequest({hostname:"127.0.0.1",port:edge.address().port,servername:host,ca:cert,
   path,method:data?"POST":"GET",headers},res=>{
   if(!res.socket.authorized){res.resume();reject(new Error("Local test TLS certificate was not verified."));return;}
   let text="";res.setEncoding("utf8");res.on("data",b=>text+=b);
   res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text}));
  });
  req.on("error",reject);req.end(data);
 });
 assert.equal((await call("/")).headers.location,"/pilot");
 assert.equal((await call("/api/v1/pilot")).status,401);
 assert.equal((await call("/api/v1/calendar/status")).status,404);
 assert.equal((await call("/healthz")).status,404);
 async function login(entry,password){
  const body={email:entry.address,invite:entry.code,password};
  assert.equal((await call("/api/v1/auth/register",{body,source:"https://incorrect.example.com"})).status,403);
  assert.equal((await call("/api/v1/auth/register",{body})).status,201);
  const response=await call("/api/v1/auth/login",{body});
  assert.equal(response.status,200);
  assert.equal(response.headers["cache-control"],"no-store");
  const cookie=response.headers["set-cookie"][0];
  for(const flag of ["Secure","HttpOnly","SameSite=Strict"])assert(cookie.includes(flag));
  return cookie.split(";")[0];
 }
 const a=await login(invite,"Dummy-fairslot-https-A1!");
 const b=await login(second,"Dummy-fairslot-https-B2!");
 for(const [cookie,id] of [[a,"m02"],[b,"m03"]]){
  const board=await call("/api/v1/pilot",{cookie});
  assert.equal(board.status,200);
  assert.equal(board.headers["cache-control"],"no-store");
  assert.deepEqual(JSON.parse(board.text).members.map(m=>m.id),[id]);
 }
 assert.equal((await call("/api/v1/auth/logout",{body:{},cookie:a})).status,200);
 assert.equal((await call("/api/v1/pilot",{cookie:a})).status,401);
 assert.equal((await call("/api/v1/pilot",{cookie:b})).status,200);
 console.log(JSON.stringify({scope:"disposable-local-tls-proxy",certificateVerified:true,
  secureCookie:true,twoIndependentSessions:true,originAndRouteIsolation:true,publicAccess:false,realUsers:false}));
}finally{
 for(const server of [edge,app])if(server?.listening){
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
 await rm(dir,{recursive:true,force:true});
}
