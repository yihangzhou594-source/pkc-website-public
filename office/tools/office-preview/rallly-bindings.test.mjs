import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createDatabase,accounts,match,teams} from './database.mjs';
test('only opposing captains receive the bound participant link',async()=>{
 const db=await createDatabase();
 try {
  for(const f of ['match-time','rallly-bindings']) await db.exec(await readFile(new URL('../../database/'+f+'.sql',import.meta.url),'utf8'));
  const as=(i,sql)=>db.transaction(async tx=>{
   await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[accounts[i].id]);
   await tx.exec('set local role authenticated');
   return (await tx.query(sql)).rows;
  });
  const list=async i=>(await as(i,'select public.pkc_rallly_matches() as v'))[0].v;
  const bind=id=>db.query('insert into pkc_rallly.bindings(match_id,invite_id) values($1,$2)',[match,id]);
  await assert.rejects(bind('https://wrong.example/poll/admin'));
  await bind('participant_fixture');
  await assert.rejects(bind('duplicate'));
  for(const i of [2,3]) assert.equal((await list(i)).find(m=>m.code==='R16-M1').invite,'participant_fixture');
  assert.deepEqual(await list(4),[]);
  await assert.rejects(as(2,'select * from pkc_rallly.bindings'));
  await assert.rejects(as(2,"select public.pkc_match_time('list','{}')"));
  await assert.rejects(db.transaction(async tx=>tx.exec('set local role anon; select public.pkc_rallly_matches()')));
  await db.query('update tournament_matches set team_one_id=null where id=$1',[match]);
  await db.query('update tournament_matches set team_one_id=$1 where id=$2',[teams[0],match]);
  assert.equal((await list(3)).find(m=>m.code==='R16-M1').invite,null);
 } finally {await db.close();}
});