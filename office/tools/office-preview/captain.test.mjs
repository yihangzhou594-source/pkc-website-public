import test from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,accounts,teams,fixtureConfirmedRpc as rpc} from './database.mjs';

test('队长更替、联络备案、批准时核验与生效场次',async()=>{
  const db=await createDatabase();
  const [admin,,captain,,a,b,c,contact]=accounts;
  try {
    const next=(await db.query("select id from tournament_matches where $1 in (team_one_id,team_two_id) and status='scheduled' and scheduled_at>now() order by scheduled_at,id limit 1",[teams[0]])).rows[0].id;
    const body={'办理通道':'联署','交接或联署事由':'原队长失联','原队长':captain.id,'候选人':a.id,'拟生效场次':next,restricted_attachments:[{name:'联络记录.txt',data:'YQ=='}]};
    const doc=await rpc(db,a.id,'create',{kind:'captain_change',title:'队长更替',team_id:teams[0],body});
    await rpc(db,a.id,'sign',doc);
    await rpc(db,b.id,'sign',doc);
    await assert.rejects(rpc(db,a.id,'send',doc),/联署不足/);
    await rpc(db,c.id,'sign',doc);
    await rpc(db,a.id,'send',doc);
    await rpc(db,admin.id,'contact',{...doc,user_id:contact.id,reason:'失联期间由报名成员代收通知'});
    await assert.rejects(rpc(db,admin.id,'approve',doc),/具名核验/);
    await rpc(db,admin.id,'approve',{...doc,eligibility_checked:true});
    const before=(await rpc(db,contact.id,'detail',doc));
    assert.equal(before.captain_change.effective_at,null);
    assert.equal(before.deliveries.filter(row=>row.recipient===contact.id).length,1);
    await db.query("update tournament_matches set status='in_progress' where id=$1",[next]);
    assert.equal((await rpc(db,a.id,'context')).captain,true);
    assert.equal((await rpc(db,captain.id,'context')).captain,false);
    await rpc(db,admin.id,'confirm_saibao',doc);
    assert((await rpc(db,captain.id,'detail',doc)).captain_change.saibao_confirmed_at);
    assert.equal((await db.query("select count(*)::int n from pkc_documents_private.contacts where ended_at is null")).rows[0].n,0);
  } finally {await db.close();}
});
