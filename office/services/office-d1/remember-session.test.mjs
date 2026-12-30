import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';
import {digest} from './common.mjs';
const DB=await createTestDb(),origin='https://oa.pkc.example.invalid',main='https://example-project.supabase.invalid';
const env={DB,OA_PUBLIC_ORIGIN:origin,OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_BRIDGE_ENABLED:'1',OA_PERSISTENT_SESSION_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
const subject='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',team='33333333-3333-4333-8333-333333333333';
const token=s=>'aa.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:s,role:'authenticated',exp:Math.floor(Date.now()/1000)+1800})).toString('base64url')+'.sig';
const chairSub='44444444-4444-4444-8444-444444444444',adminSub='55555555-5555-4555-8555-555555555555';
let available=true,registered=true,chairAllowed=true,hook=null;
const old=globalThis.fetch;globalThis.fetch=async(u,o)=>{const s=JSON.parse(Buffer.from(o.headers.Authorization.split('.')[1],'base64url')).sub;assert.equal(new URL(u).origin,main);if(!available)return Response.json({}, {status:503});if(u.endsWith('/auth/v1/user'))return Response.json({id:s});if(u.endsWith('is_current_user_admin'))return Response.json(chairAllowed);if(u.endsWith('pkc_oa_registration_identity_v1')){if(hook)await hook();return Response.json(registered&&s===subject?{season:'2027-spring',team_id:team,team_name:'Fixture Team',role:'member',alias:'Fixture Member'}:null);}throw Error('unexpected upstream');};
const post=(p,b,c='',o=origin)=>worker.fetch(new Request(origin+p,{method:'POST',headers:{Origin:o,'Content-Type':'application/json',cookie:c},body:JSON.stringify(b)}),env);
const get=(p,c)=>worker.fetch(new Request(origin+p,{headers:{cookie:c}}),env);
const cookie=r=>r.headers.get('set-cookie')?.split(';')[0];const renew=(c,s=subject)=>post('/api/auth/main/session-renew',{accessToken:token(s)},c);
const challenge=c=>post('/api/auth/main/session-challenge',{state:'a'.repeat(64)},c);
const login=()=>post('/api/auth/main/login',{accessToken:token(subject)});
const run=(sql,...args)=>DB.native.prepare(sql).run(...args);
const at=(delta=0)=>new Date(Date.now()+delta).toISOString();
try{
 const r=await login(),c=cookie(r);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict; Max-Age=604800/);const h=await digest(c.split('=')[1]);
 const row=()=>DB.native.prepare('SELECT created_at,expires_at FROM sessions WHERE hash=?').get(h);const lapse=()=>run('UPDATE sessions SET created_at=?,expires_at=? WHERE hash=?',at(-3600000),at(-60000),h);
 lapse();assert.equal((await get('/api/session',c)).status,401);const before=row().created_at;
 const cr=await challenge(c);assert.equal(cr.status,200);assert.match((await cr.json()).accountProof,/^[a-f0-9]{64}$/);
 assert.equal((await renew(c,other)).status,403);assert.equal((await post('/api/auth/main/session-renew',{accessToken:token(subject)},c,'https://evil.example')).status,403);
 available=false;assert.equal((await renew(c)).status,503);assert.equal((await get('/api/session',c)).status,401);available=true;
 assert.equal((await renew(c)).status,200);assert.equal((await get('/api/session',c)).status,200);assert.equal(row().created_at,before);assert(Date.parse(row().expires_at)<=Date.now()+900000);
 lapse();registered=false;assert.equal((await renew(c)).status,403);assert.equal((await get('/api/session',c)).status,401);registered=true;
 run('UPDATE sessions SET created_at=?,expires_at=? WHERE hash=?',at(-8*86400000),at(-7*86400000),h);assert.equal((await challenge(c)).status,401);assert.equal((await renew(c)).status,401);
 const r2=await login(),c2=cookie(r2),h2=await digest(c2.split('=')[1]);run('UPDATE sessions SET created_at=?,expires_at=? WHERE hash=?',at(-3600000),at(-60000),h2);
 const bridgeLogout=proof=>post('/api/auth/main/bridge/logout',{accountProof:proof},c2,'https://pkc.example.invalid');
 assert.equal((await bridgeLogout(await digest('pkc-main-logout|'+other))).status,409);assert(DB.native.prepare('SELECT hash FROM sessions WHERE hash=?').get(h2));
 assert.equal((await bridgeLogout(await digest('pkc-main-logout|'+subject))).status,200);assert.equal(DB.native.prepare('SELECT hash FROM sessions WHERE hash=?').get(h2),undefined);assert.equal((await renew(c2)).status,401);
 const r3=await login(),c3=cookie(r3),h3=await digest(c3.split('=')[1]);hook=()=>run('DELETE FROM sessions WHERE hash=?',h3);assert.notEqual((await renew(c3)).status,200);hook=null;assert.equal((await get('/api/session',c3)).status,401);
 const r4=await login(),c4=cookie(r4);run('UPDATE people SET enabled=0 WHERE external_subject=?',subject);assert.equal((await renew(c4)).status,401);assert.equal((await get('/api/session',c4)).status,401);
 // Same remembered lease remains independently scoped for chair/admin.
 for(const [sub,role,name] of [[chairSub,'chair','Fixture Chair'],[adminSub,'admin','Fixture Admin']]){
  const personId='fixture-'+role;run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,NULL,1,1,1,?,?,?, ?,?)',personId,name,role,await digest(sub),'hkul-main',sub,at(),at());
  const lr=await post('/api/auth/main/login',{accessToken:token(sub)});assert.equal(lr.status,200,await lr.clone().text());assert.match(lr.headers.get('set-cookie'),/Max-Age=604800/);const co=cookie(lr),hs=await digest(co.split('=')[1]);run('UPDATE sessions SET created_at=?,expires_at=? WHERE hash=?',at(-3600000),at(-60000),hs);
  if(role==='chair'){chairAllowed=false;assert.equal((await renew(co,sub)).status,403);chairAllowed=true;}
  assert.equal((await renew(co,sub)).status,200);assert.equal((await (await get('/api/session',co)).json()).user.role,role);
 }
 console.log('Seven-day opaque cookie: expired short lease renews same session only with verified subject, registration, and live epoch; cutoff/logout/transport/race rejection passed.');
}finally{globalThis.fetch=old;}
