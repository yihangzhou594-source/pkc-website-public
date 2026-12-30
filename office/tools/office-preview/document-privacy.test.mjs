import test from 'node:test'
import assert from 'node:assert/strict'
import {createDatabase,accounts,teams,match,fixtureConfirmedRpc as rpc} from './database.mjs'
test('收件队长仅见正式告知，不见内部签认、意见、不相关账号和私密附件',async()=>{
 const db=await createDatabase()
 try{
  const [chair,admin,a,b,member]=accounts
  const body={'事件及事实':'合成正式事实','适用条款':'8.5.5','累计档位':'首次','处置对象及执行起止':'甲队，送达即生效','执行方式':'仅书面决定','内部复核意见':'PRIVATE-REVIEW','不应转发':'PRIVATE-OTHER',attachments:[{name:'材料.txt',data:'YQ=='}],restricted_attachments:[{name:'证据.txt',data:'YQ=='}]}
  const d=await rpc(db,admin.id,'create',{title:'PRIVATE-TITLE',kind:'violation',match_id:match,team_id:teams[0],body})
  await rpc(db,admin.id,'sign',d);await rpc(db,admin.id,'send',d);await rpc(db,admin.id,'discipline:handle',{...d,notation:'PRIVATE-HANDLER'})
  const alternate='10000000-0000-4000-8000-000000000056'
  await db.query('insert into preview_users values ($1,$2,null,true,false)',[alternate,'合成复核员'])
  await rpc(db,alternate,'discipline:review',{...d,notation:'PRIVATE-REVIEWER'})
  await rpc(db,chair.id,'discipline:authorize',{...d,notation:'PRIVATE-CHAIR'})
  assert.equal((await rpc(db,chair.id,'discipline:view',d)).records.length,3)
  for(const captain of [a,b]){
   await assert.rejects(rpc(db,captain.id,'discipline:view',d),/无权|授权/)
   const doc=await rpc(db,captain.id,'detail',d)
   assert.equal(doc.body.事件及事实,'合成正式事实')
   assert.equal(doc.body.适用条款,'8.5.5')
   assert(!JSON.stringify(doc).includes('PRIVATE-'))
   assert(!JSON.stringify(doc).includes(admin.id));assert(!JSON.stringify(doc).includes(alternate))
   assert.equal(doc.body.attachments,undefined);assert.equal(doc.body.restricted_attachments,undefined)
   const summary=(await rpc(db,captain.id,'list')).find(x=>x.id===d.id)
   assert(summary);assert(!JSON.stringify(summary).includes('PRIVATE-'));assert.equal(summary.creator,undefined)
   await rpc(db,captain.id,'read',d)
   assert.equal((await rpc(db,captain.id,'detail',d)).reads.length,1)
  }
  await assert.rejects(rpc(db,member.id,'detail',d))
  await assert.rejects(rpc(db,member.id,'discipline:view',d))
  assert.equal((await rpc(db,chair.id,'detail',d)).body.内部复核意见,'PRIVATE-REVIEW')
 }finally{await db.close()}
})
test('改期对方只能看到日期和类别，申请方仍可阅读原材料',async()=>{
 const db=await createDatabase()
 try{
  const [chair,admin,a,b]=accounts
  const future=(day)=>new Date(Date.now()+day*86400000).toISOString().slice(0,10)
  const body={'改期类别':'特殊情况','原开赛时间':future(2)+'T20:00','拟开赛时间':future(3)+'T20:00','改期理由':'PRIVATE-REASON','沟通记录及凭证编号':'PRIVATE-PROOF','不可抗力及补证情况':'PRIVATE-EVIDENCE',attachments:[{name:'说明.txt',data:'YQ=='}]}
  await db.query('update tournament_matches set scheduled_at=$1 where id=$2',[body.原开赛时间+'+08:00',match])
  const d=await rpc(db,a.id,'create',{kind:'reschedule',title:'PRIVATE-TITLE',match_id:match,team_id:teams[0],body})
  await rpc(db,a.id,'sign',d);await rpc(db,a.id,'send',d)
  const home=await rpc(db,a.id,'detail',d),away=await rpc(db,b.id,'detail',d)
  assert.equal(home.body.改期理由,'PRIVATE-REASON')
  assert.equal(away.body.拟开赛时间,body.拟开赛时间);assert(!JSON.stringify(away).includes('PRIVATE-'));assert(!JSON.stringify(away).includes(a.id))
  await rpc(db,b.id,'sign',d)
 }finally{await db.close()}
})
