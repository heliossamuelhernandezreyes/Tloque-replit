import test from "node:test"
import assert from "node:assert/strict"
import {readFile} from "node:fs/promises"
import {PGlite} from "@electric-sql/pglite"

test("la migración conserva la vigencia de un trabajo en UTC y Monterrey",async()=>{
 const db=new PGlite()
 try {
  await db.exec(`set time zone 'America/Monterrey';
    create table audiobook_jobs(lease_expires_at timestamp,started_at timestamp,finished_at timestamp,created_at timestamp default now());
    insert into audiobook_jobs(lease_expires_at, started_at) values ((now() at time zone 'UTC') + interval '1 minute',now() at time zone 'UTC');`)
  const sql=await readFile('migrations/0030_audiobook_instants.sql','utf8')
  await db.exec(sql);await db.exec(sql)
  for(const zone of ['UTC','America/Monterrey']){
   await db.exec(`set time zone '${zone}'`)
   assert.deepEqual((await db.query(`select lease_expires_at > now() as active,
      abs(extract(epoch from (started_at-created_at))) < 1 as aligned,finished_at is null as open from audiobook_jobs`)).rows,[{active:true,aligned:true,open:true}])
  }
 }finally{await db.close()}
})
