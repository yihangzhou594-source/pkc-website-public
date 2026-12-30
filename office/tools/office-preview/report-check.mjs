import assert from 'node:assert/strict'
import {accounts,teams,match,createDatabase,rpc} from './database.mjs'
const db=await createDatabase()
const call=(index,action,payload={})=>rpc(db,accounts[index].id,action,payload)
try{
 const body={'约定开赛时间':'2099-01-01T20:00','比赛形式':'线上','比赛房间':'测试'}
 const draft={kind:'report',title:'测试',match_id:match,team_id:teams[0],body}
 const fake={...draft,body:{...body,'实际确认人':'对方队长'}}
 await assert.rejects(call(2,'create',fake),/确认人/)
 const d=await call(2,'create',draft)
 const read=async(ref=d)=>call(0,'detail',ref)
 assert.equal((await read()).body.实际确认人,undefined)
 assert.equal((await read()).signatures.length,0)
 await assert.rejects(call(2,'revise',{...fake,...d}),/确认人/)
 for(const confirmed of [undefined,'true',false,1])await assert.rejects(call(2,'sign',{...d,confirmed}),/勾选/)
 const sign=(i,doc=d)=>call(i,'sign',{...doc,confirmed:true})
 await sign(0)
 await assert.rejects(call(0,'send',d),/队长/)
 assert.equal((await read()).signatures[0].role,'工作人员')
 await db.exec('alter table pkc_documents_private.report_signers add constraint fail_test check (role_name=\'工作人员\')')
 await assert.rejects(sign(2))
 assert.equal((await read()).signatures.length,1)
 await db.exec('alter table pkc_documents_private.report_signers drop constraint fail_test')
 const results=await Promise.allSettled([sign(2),sign(2)])
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
 const history=(await read()).signatures
 assert(history.some(s=>s.role==='报备方队长'&&s.version===1&&s.created_at))
 assert(!JSON.stringify(history).includes(accounts[2].id))
 const next=await call(0,'revise',{...draft,...d})
 assert.equal((await read(next)).signatures.length,0)
 await assert.rejects(sign(2,d))
 assert.deepEqual((await read()).signatures,history)
 await sign(2,next)
 await db.query('update teams set captain_id=$1 where id=$2',[accounts[4].id,teams[0]])
 await assert.rejects(call(0,'send',next),/队长/)
 assert.deepEqual((await read()).signatures,history)
 await db.query('delete from pkc_documents_private.report_signers where doc=$1 and version=1',[d.id])
 assert((await read()).signatures.every(s=>s.role==='历史身份未记录'))
 console.log('PASS trusted report signatures, rejected spoofing, concurrency, rollback, delegation, version and captain change')
}finally{await db.close()}
