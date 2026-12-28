import {fileURLToPath} from "node:url";
import {Identities} from "./identity";
try{
 const args=process.argv.slice(2);
 const file=fileURLToPath(new URL("../.fairslot-state/accounts.json",import.meta.url));
 const accounts=new Identities(file);
 if(args[0]==="revoke"&&args.length===2){
   accounts.revokeInvite(args[1]!);
   console.log("Pending dummy invitation revoked.");
 }else{
   const result=args[0]==="reset"&&args.length===3&&args[2]==="--confirm-dummy-reset"
     ?accounts.resetDummyAccount(args[1]!)
     :args.length===1?accounts.issue(args[0]!):null;
   if(!result)throw new Error("Use <dummy ID>, revoke <dummy ID>, or reset <dummy ID> --confirm-dummy-reset.");
   console.log("Dummy email: "+result.address+"\nOne-time invite code: "+result.code+"\nExpires: "+result.expires);
 }
}catch(e){
 console.error(e instanceof Error?e.message:"Unable to create invite.");
 process.exitCode=1;
}
