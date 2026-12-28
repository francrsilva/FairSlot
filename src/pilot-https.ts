const routes=new Set([
 "/","/pilot","/login","/register","/app.js","/style.css","/fraunces.woff2","/manifest.webmanifest","/fairslot-180.png","/fairslot-192.png","/fairslot-512.png",
 "/api/v1/auth/session","/api/v1/auth/register","/api/v1/auth/login","/api/v1/auth/logout",
 "/api/v1/pilot","/api/v1/pilot/plan","/api/v1/pilot/calendar-export"
]);

// The trusted edge terminates TLS and forwards the exact viewer Host. Do not
// route internet traffic directly to Node, and do not infer origin from X-Forwarded headers.
export function pilotHttpsBoundary(value:string|undefined){
 if(value===undefined||value==="")return null;
 const parsed=new URL(value);
 const labels=parsed.hostname.split(".");
 const hostname=labels.length>=2&&parsed.hostname.length<=253&&
  labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))&&
  /^[a-z]/.test(labels.at(-1)??"");
 if(parsed.protocol!=="https:"||parsed.origin!==value||parsed.port||
    !hostname)
  throw new Error("Set FAIRSLOT_PILOT_ORIGIN to an exact HTTPS hostname without a port, path or trailing slash.");
 return {host:parsed.host,origin:parsed.origin,allows:(path:string)=>routes.has(path)};
}
