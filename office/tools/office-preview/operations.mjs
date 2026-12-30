import {readFile} from 'node:fs/promises'
import {accounts,teams} from './database.mjs'
export const users=[...accounts,...['甲队替补','乙队三','乙队四','乙队五','乙队替补','裁判','核验','替代','委员','回避','无关队'].map((label,i)=>({label,id:'10000000-0000-4000-8000-'+String(i+10).padStart(12,'0')}))]
export async function setup(db){
 for(const [i,user] of users.slice(9).entries()){
  await db.query('insert into preview_users values ($1,$2,$3,false,false)',[user.id,user.label,i===0?teams[0]:i<5?teams[1]:i===10?'20000000-0000-4000-8000-000000000003':null])
 }
 for(const file of ['../../database/official-operations.sql','operations.sql']) await db.exec(await readFile(new URL(file,import.meta.url),'utf8'))
}
// Optional demo: advance synthetic participants through the same RPCs, stopping before sign-off.
export async function rehearse(db){
 const {match,rpc}=await import('./database.mjs')
 let version=0
 async function enter(i,action,data){
  version=(await rpc(db,users[i-1].id,'ops:'+action,{match,version,data})).version
 }
 for(const [side,ids] of Object.entries({A:[3,5,6,7,8],B:[4,9,11,12,13]})){
  await enter(15,'arrive',{side})
  const line=[]
  for(const [j,i] of ids.entries()){
   const player=side+(j+1)
   line.push(player)
   for(const kind of ['报名','证件'])await enter(i,'consent',{kind,value:'同意'})
   await enter(16,'eligibility',{player,kind:'通过'})
   await enter(15,'verify',{player,kind:'私密Zoom',value:'本人及赛宝一致'})
  }
  await enter(15,'line',{side,line})
 }
}
