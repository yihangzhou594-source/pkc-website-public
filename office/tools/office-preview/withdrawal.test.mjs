import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createDatabase, accounts, teams, match, fixtureConfirmedRpc as rpc} from './database.mjs';

for (const [scenario,locked,groupComplete,knockoutStarted] of [
  ['锁榜前未打完',false,false,false], ['锁榜前已打完',false,true,false], ['锁榜后已开淘汰赛',true,false,true]
]) {
  test('退赛事务与逐场处理：'+scenario,async()=>{
    const db=await createDatabase();
    const game2='30000000-0000-4000-8000-000000000002';
    const elimination='30000000-0000-4000-8000-000000000003';
    try {
      await db.exec(await readFile(new URL('../../database/official-withdrawal.sql',import.meta.url),'utf8'));
      await db.query("insert into tournament_matches(id,match_code,team_one_id,team_two_id) values($1,'G2',$2,$3),($4,'KO',$2,$3)",[game2,...teams,elimination]);
      await db.query("update tournament_matches set team_one_score=3,team_two_score=0,status='completed',winner_team_id=team_one_id where id=$1 or ($2 and id=$3)",[match,groupComplete,game2]);
      await db.query("insert into pkc_documents_private.withdrawal_seasons select season,now()+$1::interval,now()+interval '1 day',now()+$2::interval,'测试公告' from pkc_documents_private.season_config",[locked?'-1 day':'1 day',knockoutStarted?'-1 day':'2 days']);
      await db.query("insert into pkc_documents_private.withdrawal_schedule select season,id,case when id=$1 then 'knockout' else 'group' end from pkc_documents_private.season_config,tournament_matches where id in ($1,$2,$3)",[elimination,match,game2]);
      await db.query("insert into pkc_documents_private.withdrawal_groups select season,id,'A',2 from pkc_documents_private.season_config,teams where id in ($1,$2)",teams);
      const doc=await rpc(db,accounts[2].id,'create',{kind:'withdrawal',team_id:teams[0],title:'退赛',body:{'退赛原因':'无法继续参赛','当前赛段及排名锁定情况':scenario,'受影响场次':'小组及淘汰赛'}});
      for (const i of [2,4,5,6]) await rpc(db,accounts[i].id,'sign',doc);
      await rpc(db,accounts[2].id,'send',doc);
      await assert.rejects(rpc(db,accounts[0].id,'approve',doc),/接口尚未核对/);
      assert.equal((await db.query('select count(*)::int n from pkc_documents_private.withdrawals')).rows[0].n,0);
      await db.exec(await readFile(new URL('./withdrawal.sql',import.meta.url),'utf8'));
      await rpc(db,accounts[0].id,'approve',doc);
      await rpc(db,accounts[0].id,'approve',doc);
      const decision=await rpc(db,accounts[3].id,'detail',doc);
      assert.equal(decision.withdrawal.group_completed,groupComplete);
      assert.equal(decision.withdrawal.rank_locked,locked);
      assert.equal(decision.withdrawal.replacement,knockoutStarted?'淘汰赛签表轮空':'本组最终排名顺延');
      const results=(await db.query("select id,status,team_one_score,team_two_score from tournament_matches where id in ($1,$2,$3) order by id",[match,game2,elimination])).rows;
      assert.equal(results[0].status,!locked&&!groupComplete?'void':'completed');
      assert.equal(results[1].status,!locked&&!groupComplete?'void':'completed');
      assert.deepEqual([results[2].team_one_score,results[2].team_two_score],[0,3]);
      assert.equal((await db.query("select count(*)::int n from pkc_documents_private.receipts where phase='approval'")).rows[0].n,2);
    } finally {await db.close();}
  });
}
