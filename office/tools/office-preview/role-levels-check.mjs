import assert from 'node:assert/strict'
import {createDatabase,match,fixtureConfirmedRpc as rpc} from './database.mjs'
import {setup,rehearse,users} from './operations.mjs'
import {prepare,manage} from './schedule.mjs'
const db=await createDatabase()
try{
 await setup(db);await prepare(db);await rehearse(db)
 const uid=i=>users[i-1].id
 const context=i=>rpc(db,uid(i),'context')
 const view=i=>rpc(db,uid(i),'ops:view',{match})
 const manageAs=(i,a,p={})=>manage(db,uid(i),a,p)
 const act=async(i,a,data={})=>rpc(db,uid(i),'ops:'+a,{match,version:(await view(1)).version,data})
 for(const i of [2,15,16,18]){assert.equal((await context(i)).admin,true);assert.equal((await view(i)).accessLevel,'管理员');assert.equal((await manageAs(i,'access')).admin,true);assert.equal((await manageAs(i,'access')).chair,false)}
 assert.equal((await view(1)).accessLevel,'主席');assert.equal((await view(3)).accessLevel,'队长');assert.equal((await view(5)).accessLevel,'队员')
 assert.equal((await view(17)).accessLevel,'未授权')
 const schedule=(await manageAs(1,'list'))[0]
 await manageAs(1,'staff',{id:match,version:schedule.version,epoch:schedule.epoch,rev:schedule.rev,crew:{ref:uid(18),production:[],commentary:[]}})
 assert.equal((await view(18)).ref,'委员')
 await act(3,'sign',{side:'A'});await act(4,'sign',{side:'B'})
 await act(18,'brief',{kind:'无巅峰',room:'线上房间已核对',basis:'无',value:'12345678'})
 await act(18,'checkin');await act(18,'start')
 await act(18,'penalty',{side:'A',kind:'黄牌',event:'ROLE1',basis:'8.5',value:'测试事实'})
 await assert.rejects(act(18,'review'));await assert.rejects(act(1,'review'));await assert.rejects(act(16,'approve'))
 await act(16,'review');await act(1,'approve');await act(1,'deliver')
 const row=(await manageAs(1,'list'))[0]
 await assert.rejects(manageAs(16,'permission',{target:uid(17),on:true,epoch:row.epoch}))
 await manageAs(1,'permission',{target:uid(16),on:false,epoch:row.epoch})
 assert.equal((await context(16)).admin,false);assert.equal((await view(16)).accessLevel,'未授权')
 await assert.rejects(manageAs(16,'list'));await assert.rejects(act(16,'eligibility',{player:'A6',kind:'通过'}))
 assert.equal((await view(3)).history,undefined)
 console.log('PASS four access levels, unified administrator rights, independent review, chair-only grants, immediate revocation')
}finally{await db.close()}
