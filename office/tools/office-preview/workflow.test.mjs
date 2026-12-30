import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite, createDatabase, accounts, match, teams, fixtureConfirmedRpc as rpc } from './database.mjs';

test('文书送达、签署版本、发布、回避和补正期限', async () => {
  const db=await createDatabase();
  const [admin,alternate,captain,opponent,member,,, ,visitor]=accounts;
  const call=(actor,action,payload)=>rpc(db,actor.id,action,payload);
  try {
    const body={'小局':1,'争议类别':'其他违规','事发时间':new Date().toISOString().slice(0,16),'适用条款':'8.1.3','事实与诉求':'请求核对值班记录','证据目录':'签到记录',
      restricted_attachments:[{name:'原件.txt',data:'YQ=='}]};
    const doc=await call(captain,'create',{title:'第一局申诉',kind:'appeal',team_id:teams[0],match_id:match,body});
    await call(captain,'sign',doc);
    const newer=await call(captain,'revise',{...doc,title:'第一局申诉（补充依据）',body});
    await assert.rejects(call(captain,'sign',doc),/已更新/);
    await call(captain,'sign',newer);
    await call(captain,'send',newer);
    await assert.rejects(call(captain,'send',newer),/已经发送/);
    const sent=await call(admin,'audit',{});
    assert.equal(sent.length,2);
    assert.equal(sent[0].sent_at,sent[1].sent_at);
    const received=await call(opponent,'detail',newer);
    assert.equal(received.body.restricted_attachments,undefined);
    await assert.rejects(call(visitor,'detail',newer));
    await call(alternate,'context',{});
    await call(admin,'recuse',{...newer,user_id:alternate.id});
    await assert.rejects(call(alternate,'detail',newer),/回避/);
    await assert.rejects(call(alternate,'clock:view',newer),/回避/);
    assert.equal((await call(alternate,'list',{})).length,0);
    assert.equal((await call(alternate,'audit',{})).length,0);
    await assert.rejects(call(alternate,'publish',newer),/回避/);
    await call(admin,'approve',newer);
    await assert.rejects(call(admin,'publish',newer),/不得公开/);
    await assert.rejects(call(visitor,'detail',newer));
    await assert.rejects(call(member,'clock:accept',{...newer,reason:'测试'}));
    await call(admin,'clock:accept',{...newer,reason:'材料已收齐'});
    await db.query("update pkc_documents_private.case_steps set at_time=now()-interval '16 hours' where doc=$1 and step='accept'",[doc.id]);
    await call(admin,'clock:supplement_notice',{...newer,reason:'请补交签到说明，裁决时间顺延。'});
    const clock=await call(captain,'clock:view',newer);
    assert.equal(Date.parse(clock.decision_due)-Date.parse(clock.supplement_due),12*3600000);
    await call(captain,'clock:supplement',{...newer,reason:'已补交签到说明。'});
    assert.equal((await call(admin,'clock:view',newer)).steps.length,3);
  } finally { await db.close(); }
});

test('逐笔退款、两路晋级、重复执行与整体回滚',async()=>{
  const db=new PGlite();
  try {
    for(const name of ['../database/official-results.sql','test-official-results.sql','official-result-fixture.sql']) {
      await db.exec(await readFile(new URL('../'+name,import.meta.url),'utf8'));
    }
  } finally { await db.close(); }
});

test('纪律签名顺序、文书批准与送达同一次成功',async()=>{
  const db=await createDatabase();
  const [chair,admin]=accounts;
  try {
    const body={'事件及事实':'模拟赛后争议','适用条款':'8.5.5','累计档位':'首次','处置对象及执行起止':'甲队，送达即生效','执行方式':'仅书面决定'};
    const doc=await rpc(db,admin.id,'create',{title:'书面告知',kind:'violation',match_id:match,team_id:teams[0],body});
    await rpc(db,admin.id,'sign',doc);
    await rpc(db,admin.id,'send',doc);
    await assert.rejects(rpc(db,admin.id,'approve',doc));
    await assert.rejects(rpc(db,admin.id,'discipline:authorize',{...doc,notation:'签署'}));
    await rpc(db,admin.id,'discipline:handle',{...doc,notation:'本场经办'});
    const alternate='10000000-0000-4000-8000-000000000050';
    await db.query("insert into preview_users values ($1,'独立复核员',null,true,false)",[alternate]);
    await rpc(db,alternate,'discipline:review',{...doc,notation:'纪律复核'});
    await assert.rejects(rpc(db,admin.id,'discipline:authorize',{...doc,notation:'负责人批准'}),/主席|不同人员/);
    await rpc(db,chair.id,'discipline:authorize',{...doc,notation:'负责人批准'});
    assert.equal((await rpc(db,admin.id,'detail',doc)).state,'approved');
    assert.equal((await rpc(db,admin.id,'discipline:view',doc)).records.length,3);
  } finally { await db.close(); }
});

test('正式更正审批、重赛及逐票明细',async()=>{
  const db=await createDatabase();
  try {
    await db.exec(await readFile(new URL('../test-official-corrections.sql',import.meta.url),'utf8'));
  } finally { await db.close(); }
});

test('双队报备、错场保护、签名门槛及批准只生效一次',async()=>{
  const db=await createDatabase();
  const [admin,,captain,opponent]=accounts;
  try {
    await db.query('update tournament_matches set scheduled_at=null where id=$1',[match]);
    const day=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
    const data={kind:'report',title:'双队约赛',team_id:teams[0],match_id:match,
      body:{'约定开赛时间':day+'T20:00','比赛形式':'线上','比赛房间':'测试房'}};
    await assert.rejects(rpc(db,captain.id,'create',{...data,team_id:teams[1]}));
    const doc=await rpc(db,captain.id,'create',data);
    await rpc(db,captain.id,'sign',{...doc,confirmed:true});
    await rpc(db,captain.id,'send',doc);
    await assert.rejects(rpc(db,admin.id,'approve',doc),/签认/);
    assert.equal((await rpc(db,admin.id,'detail',doc)).state,'submitted');
    await rpc(db,opponent.id,'sign',{...doc,confirmed:true});
    await rpc(db,admin.id,'approve',doc);
    await rpc(db,admin.id,'approve',doc);
    const receipts=(await rpc(db,admin.id,'audit')).filter(r=>r.phase==='approval' && r.doc===doc.id);
    assert.equal(receipts.length,2);
    assert.equal(receipts[0].sent_at,receipts[1].sent_at);
  } finally { await db.close(); }
});
