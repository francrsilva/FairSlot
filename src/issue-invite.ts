import {fileURLToPath} from "node:url";
import {Identities} from "./identity";
try{
 const id=process.argv[2]??"";
 const file=fileURLToPath(new URL("../.fairslot-state/accounts.json",import.meta.url));
 const result=new Identities(file).issue(id);
 console.log("Dummy email: "+result.address+"\nOne-time invite code: "+result.code+"\nExpires: "+result.expires);
}catch(e){
 console.error(e instanceof Error?e.message:"Unable to create invite.");
 process.exitCode=1;
}
