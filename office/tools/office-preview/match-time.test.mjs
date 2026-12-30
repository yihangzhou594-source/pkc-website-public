import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createDatabase,accounts,match,teams} from './database.mjs';

test('captains coordinate availability without changing the official fixture', async () => {
 const db=await createDatabase();
 try {
  await db.exec(await readFile(new URL('../../database/match-time.sql',import.meta.url),'utf8'));
  const call=(account,action,payload={})=>db.transaction(async tx=>{
   await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[accounts[account].id]);
   await tx.exec('set local role authenticated');
   const r=await tx.query('select public.pkc_match_time($1,$2) as p',[action,{match,...payload}]);
   return r.rows[0].p;
  });
  const before=(await db.query('select * from tournament_matches')).rows;
  assert.equal((await call(2,'list')).length,1);
  assert.deepEqual(await call(4,'list'),[]);
  await assert.rejects(call(4,'get'));
  await assert.rejects(db.transaction(async tx=>{await tx.exec("set local role anon; select public.pkc_match_time('list','{}')");}));
  await assert.rejects(db.transaction(async tx=>{await tx.exec('set local role authenticated; select * from pkc_poll_private.polls');}));
  const slots=['2099-01-02T20:00','2099-01-03T21:00'];
  await assert.rejects(call(2,'create',{slots:[slots[0],slots[0]]}));
  await assert.rejects(call(2,'create',{slots:['2000-01-01T20:00',slots[1]]}));
  const {revision,options}=await call(2,'create',{slots});
  assert.equal(new Date(options[0]).toISOString(),'2099-01-02T12:00:00.000Z');
  await assert.rejects(call(3,'create',{slots}));
  await call(2,'vote',{revision,picks:[1]});
  await call(2,'vote',{revision,picks:[2]});
  await call(3,'vote',{revision,picks:[1,2]});
  assert.deepEqual((await call(3,'get')).other,[2]);
  await assert.rejects(call(3,'lock',{revision,index:1}));
  await db.query("update pkc_poll_private.polls set options[2]=now()-interval '1 minute' where match_id=$1",[match]);
  await assert.rejects(call(3,'lock',{revision,index:2}));
  await db.query("update pkc_poll_private.polls set options[2]=$1 where match_id=$2",[options[1],match]);
  await db.query("insert into teams(id,captain_id) values(gen_random_uuid(),$1)",[accounts[8].id]);
  await assert.rejects(call(8,'vote',{revision,picks:[2]}));
  await db.query('update teams set captain_id=$1 where id=$2',[accounts[4].id,teams[0]]);
  await assert.rejects(call(2,'get'));
  await assert.rejects(call(4,'lock',{revision,index:2}));
  await call(4,'vote',{revision,picks:[2]});
  assert.equal((await call(3,'lock',{revision,index:2})).chosen,2);
  assert.equal((await call(4,'lock',{revision,index:2})).chosen,2);
  await assert.rejects(call(3,'vote',{revision,picks:[]}));
  assert.deepEqual((await db.query('select * from tournament_matches')).rows,before);
  await db.query('update tournament_matches set team_one_id=null where id=$1',[match]);
  await db.query('update tournament_matches set team_one_id=$1 where id=$2',[teams[0],match]);
  assert.equal((await call(4,'get')).options,null);
  await call(4,'create',{slots});
  await assert.rejects(call(3,'vote',{revision,picks:[1]}));
  await db.query("update tournament_matches set status='completed' where id=$1",[match]);
  await assert.rejects(call(3,'lock',{revision,index:1}));
  await db.query("update pkc_poll_private.polls set options[2]=now()-interval '1 minute' where match_id=$1",[match]);
  await assert.rejects(call(3,'lock',{revision,index:2}));
  await db.query("update pkc_poll_private.polls set options[2]=$1 where match_id=$2",[options[1],match]);
  await db.query("insert into teams(id,captain_id) values(gen_random_uuid(),$1)",[accounts[8].id]);
  await assert.rejects(call(8,'vote',{revision,picks:[2]}));
 } finally {await db.close();}
});