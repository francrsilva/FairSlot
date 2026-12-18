import React,{useEffect,useState} from "react";
import type {FormEvent} from "react";
import type {Actor} from "./identity";
import {LargeGroup} from "./group-ui";
const route="/api/v1/auth/";
async function api(action:string,body?:Record<string,string>):Promise<{actor:Actor|null}>{
 const req=body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{};
 const response=await fetch(route+action,req);
 const answer=await response.json();
 if(!response.ok)throw new Error(typeof answer.error==="string"?answer.error:"Unable to continue.");
 return answer;
}
export function AccountPage({page}:{page:"register"|"login"|"pilot"}){
 const [actor,setActor]=useState<Actor|null|undefined>(undefined);
 const [email,setEmail]=useState("");
 const [password,setPassword]=useState("");
 const [invite,setInvite]=useState("");
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const registered=new URLSearchParams(location.search).has("registered");
 useEffect(()=>{
   if(page==="pilot")api("session").then(v=>setActor(v.actor)).catch(()=>setActor(null));
 },[page]);
 async function submit(e:FormEvent<HTMLFormElement>){
   e.preventDefault();if(busy)return;
   setBusy(true);setError("");
   try{
     if(page==="register"){
       await api("register",{email:email.trim().toLowerCase(),invite:invite.trim(),password});
       location.assign("/login?registered=1");
     }else{
       await api("login",{email,password});
       location.assign("/pilot");
     }
   }catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false);}
 }
 const logout=async()=>{
   try{await api("logout",{});location.assign("/login");}
   catch(e){setError(e instanceof Error?e.message:String(e));}
 };
 if(page==="pilot"&&actor)return <><LargeGroup account={actor} onSignOut={logout}/>{error&&<p className="notice" role="alert">{error}</p>}</>;
 return <main className="shell">
    <nav className="mast"><a className="mast-word" href="/">FairSlot<span>.</span></a><span className="mast-note">Member access / Local sandbox</span></nav>
    <section className="account-sheet" aria-labelledby="account-title">
      <p className="label">Private group</p>
      <h1 id="account-title">{page==="register"?"Join your group.":page==="login"?"Sign in.":"Member group"}</h1>
      {page==="pilot"?<p role="status">{actor===undefined?"Checking your session…":<>You’re signed out. <a href="/login">Sign in</a> with your dummy account.</>}</p>:
        <><p className="account-intro">{page==="register"?"Use the one-time invitation code and dummy email assigned to you.":"Use the dummy account you registered for this group."}</p>
        {page==="login"&&registered&&<p className="account-note" role="status">Account created. Sign in to open the group.</p>}
        {error&&<p className="notice" role="alert">{error}</p>}
        <form className="account-form" onSubmit={submit}>
         <label>Dummy email<input type="email" name="email" autoComplete="username" required maxLength={70} value={email} onChange={e=>setEmail(e.target.value)}/></label>
         {page==="register"&&<label>One-time invitation code<input name="invite" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={43} maxLength={43} value={invite} onChange={e=>setInvite(e.target.value)}/></label>}
         <label>Password<input name="password" type="password" autoComplete={page==="register"?"new-password":"current-password"} required minLength={page==="register"?12:1} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>
         {page==="register"&&<small>Use 12–128 characters and a password that you don’t use anywhere else.</small>}
         <button className="primary" type="submit" disabled={busy}>{page==="register"?"Create account":"Sign in"}</button>
        </form></>}
      <p className="fine">{page==="register"?<>Already joined? <a href="/login">Sign in</a>.</>:<>Have a new invitation? <a href="/register">Register</a>.</>}</p>
      <p className="fine">This local prototype does not send emails or connect a calendar.</p>
    </section>
 </main>;
}
