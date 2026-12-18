import {readFile} from "node:fs/promises";
import {localPool} from "./pg-group";
const value=process.env.FAIRSLOT_DATABASE_URL;
if(!value)throw new Error("Set FAIRSLOT_DATABASE_URL for the local database.");
const pool=localPool(value);
try{
  const sql=await readFile(new URL("../db/001_group_ledger.sql",import.meta.url),"utf8");
  const c=await pool.connect();
  try{
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock($1)",[449071]);
    await c.query(sql);
    await c.query("COMMIT");
    console.log("FairSlot group ledger schema ready.");
  }catch(error){try{await c.query("ROLLBACK");}catch{/* preserve original error */}throw error;}
  finally{c.release();}
}finally{await pool.end();}
