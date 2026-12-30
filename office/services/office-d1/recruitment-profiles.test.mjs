import test from 'node:test';
import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';
import {digest,stmt} from './common.mjs';
test('recruitment declaration query strictly limits roles, scope, response and concurrent session',async()=>{
 const DB=await createTestDb(),env={DB,OA_RECRUITMENT_PROFILES_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'synthetic',OA_EVENT_CONTROL:'a'.repeat(64)},at=new Date().toISOString(),expiry=new Date(Date.now()+600000).toISOString(),old=globalThis.fetch;
 await stmt(DB,'INSERT INTO teams VALUES(?,?,1,?,?)','test-team','Synthetic Team',at,at).run();
 const cookies={};for(const [i,role] of ['chair','admin','captain','member'].entries()){
  const raw=String(i+1).repeat(64),hash=await digest(raw);cookies[role]='__Host-pkc_oa='+raw;
  await stmt(DB,'INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?)',role,role,role,['captain','member'].includes(role)?'test-team':null,String(i+1).repeat(64),at,at).run();await stmt(DB,'INSERT INTO sessions VALUES(?,?,1,?,?)',hash,role,expiry,at).run();
 }
 let calls=0,mode='good';const fixture={season:'2027-spring',profiles:[{alias:'Synthetic Player',peak_score:1800,declaration:'愿意加入队伍'}]};
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_oa_spring_recruitment_profiles_v1');assert.equal(opts.headers['x-pkc-control'],'a'.repeat(64));assert.equal(opts.body,'{}');if(mode==='revoked')await stmt(DB,"DELETE FROM sessions WHERE person_id='admin'").run();return Response.json(mode==='bad'?{...fixture,profiles:[{...fixture.profiles[0],uid:'synthetic'}]}:fixture)};
 const call=async role=>{const r=await worker.fetch(new Request('https://oa.pkc.example.invalid/api/recruitment/profiles',{headers:{cookie:cookies[role]}}),env);return [r.status,await r.json()]};
 try{
  assert.deepEqual(await call('chair'),[200,fixture]);assert.deepEqual(await call('admin'),[200,fixture]);
  assert.equal((await call('captain'))[0],403);assert.equal((await call('member'))[0],403);assert.equal(calls,2);
  mode='bad';assert.equal((await call('chair'))[0],503);mode='revoked';assert.equal((await call('admin'))[0],401);assert.equal(calls,4);
 }finally{globalThis.fetch=old;}
});
