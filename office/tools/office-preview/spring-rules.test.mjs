import test from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,accounts,match,teams} from './database.mjs';
test('春季赛新口径：扣Ban不叠加、主动弃权先备案、双弃权阻止单方结算',async t=>{
 const db=await createDatabase();t.after(()=>db.close());
 const a='90000000-0000-4000-8000-000000000001',b='90000000-0000-4000-8000-000000000002';
 await db.query(`update public.tournament_matches set scheduled_at=clock_timestamp()+interval '1 hour',best_of=5 where id=$1`,[match]);
 await db.query(`insert into pkc_result_private.match_effects(document_id,version,match_id,team_id,rule,effect,ban_game_one) values($1,1,$3,$4,'4.4.1','改期',3),($2,1,$3,$4,'6.5.2','累计弃权',5),($2,1,$3,$5,'6.5.2','其他队',3)`,[a,b,match,...teams]);
 assert.equal((await db.query('select pkc_result_private.effective_first_game_bans($1,$2) as n',[match,teams[0]])).rows[0].n,5);
 assert.equal((await db.query('select pkc_result_private.effective_first_game_bans($1,$2) as n',[match,teams[1]])).rows[0].n,3);
 async function forfeit(doc,team,actor) {
  await db.query("insert into pkc_documents_private.documents(id,kind,team_id,match_id,creator,state) values($1,'forfeit',$2,$3,$4,'submitted')",[doc,team,match,actor]);
  await db.query("insert into pkc_documents_private.versions(doc,version,title,body,author) values($1,1,'弃权','{}',$2)",[doc,actor]);
  await db.query("insert into pkc_documents_private.receipts(doc,version,recipient,phase,sent_by,sent_at) values($1,1,'committee','submit',$2,clock_timestamp()-interval '2 minutes')",[doc,actor]);
 }
 const decide=doc=>db.query("select pkc_result_private.apply_forfeit($1,1,$2,'{}')",[doc,match]);
 await forfeit(a,teams[0],accounts[2].id);
 await assert.rejects(decide(a),/须待官方开赛时间届满/);
 await forfeit(b,teams[1],accounts[3].id);
 await db.query("update public.tournament_matches set scheduled_at=clock_timestamp()-interval '1 minute' where id=$1",[match]);
 await assert.rejects(decide(a),/双方均于开赛前提交/);
 await assert.rejects(decide(b),/双方均于开赛前提交/);
 const state=(await db.query("select status,team_one_score,team_two_score,winner_team_id from public.tournament_matches where id=$1",[match])).rows[0];
 assert.equal(state.status,'scheduled');assert.equal(state.team_one_score,null);assert.equal(state.team_two_score,null);assert.equal(state.winner_team_id,null);
 const results=(await db.query("select * from public.official_double_forfeit('swiss')")).rows[0];
 assert.deepEqual(results,{one_score:0,two_score:0,eliminate_both:false});
});
