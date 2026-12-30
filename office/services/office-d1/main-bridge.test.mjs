import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';

const oa='https://oa.pkc.example.invalid',main='https://pkc.example.invalid',upstream='https://example-project.supabase.invalid';
const ids=Array.from({length:5},()=>crypto.randomUUID());
const [chair,admin,captain,member,viewer]=ids;
const team=crypto.randomUUID(),clock=new Date().toISOString();
const choices=new Map([[captain,'captain'],[member,'member']]);
const db=await createTestDb();
const sql=(statement,...args)=>db.native.prepare(statement).run(...args);
for(const [subject,role] of [[chair,'chair'],[admin,'admin']]){
 sql('INSERT INTO people VALUES(?,?,?,NULL,1,1,1,?,?,?,?,?)',role,role,role,'a'.repeat(63)+(role==='chair'?'1':'2'),'hkul-main',subject,clock,clock);
}
const env={DB:db,OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_BRIDGE_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
// Freeze the synthetic token expiry at test start: recomputing it in the mock
// could cross a wall-clock second and turn the winning exchange into a false 503.
const tokenExpiry=Math.round(Date.now()/1000)+2400;
const credentials=id=>b64({alg:'fixture'})+'.'+b64({sub:id,iss:upstream+'/auth/v1',role:'authenticated',is_anonymous:false,exp:tokenExpiry})+'.fixture';
const call=(path,request={})=>worker.fetch(new Request(oa+path,request),env);
const setup=async(view='home')=>{
 const res=await call('/oa-bridge/start?view='+view);
 assert.equal(res.status,303);
 assert.match(res.headers.get('Set-Cookie'),/Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=60/);
 const to=new URL(res.headers.get('Location'));
 assert.equal(to.origin,main);assert.equal(to.pathname,'/oa-connect');
 const state=to.searchParams.get('state');
 assert.match(state,/^[a-f0-9]{64}$/);
 return {cookie:res.headers.get('Set-Cookie').split(';')[0],state};
};
const exchange=(challenge,subject,from=main)=>call('/api/auth/main/bridge/exchange',{
 method:'POST',headers:{Origin:from,Cookie:challenge.cookie,Authorization:'Bearer '+credentials(subject),'Content-Type':'application/json'},
 body:JSON.stringify({state:challenge.state})
});
const sessionCookie=res=>res.headers.getSetCookie().find(cookie=>cookie.startsWith('__Host-pkc_oa=')).split(';')[0];
const oldFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
 const target=new URL(url);
 assert.equal(target.origin,upstream);
 const subject=ids.find(id=>options.headers.Authorization==='Bearer '+credentials(id));
 assert(subject);
 if(target.pathname==='/auth/v1/user')return Response.json({id:subject,is_anonymous:false});
 if(target.pathname==='/rest/v1/rpc/is_current_user_admin')return Response.json(subject===chair);
 if(target.pathname==='/rest/v1/rpc/pkc_oa_registration_identity_v1'){
  return Response.json(choices.has(subject)?{season:'2027-spring',team_id:team,team_name:'合成队',role:choices.get(subject),alias:choices.get(subject)}:null);
 }
 assert.fail('Unexpected network request '+target.pathname);
};
try{
 const disabled=await worker.fetch(new Request(oa+'/oa-bridge/start'),{...env,OA_MAIN_BRIDGE_ENABLED:'0'});
 assert.equal(disabled.headers.get('Location'),oa+'/');
 assert.equal((await call('/oa-bridge/start?view=https://foreign.example')).status,400);
 assert.equal((await call('/oa-bridge/start?view=home&view=documents')).status,400);
 assert.equal((await call('/oa-bridge/start',{headers:{'Sec-Purpose':'prefetch'}})).status,400);
 const preflight=await call('/api/auth/main/bridge/exchange',{method:'OPTIONS',headers:{Origin:main}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),main);
 assert.equal(preflight.headers.get('Access-Control-Allow-Credentials'),'true');
 assert.equal((await call('/api/auth/main/bridge/exchange',{method:'OPTIONS',headers:{Origin:'https://live.pkc.example.invalid'}})).status,403);
 const parallelA=await setup('home'),parallelB=await setup('documents');
 assert.notEqual(parallelA.cookie.split('=')[0],parallelB.cookie.split('=')[0],'parallel OA login must have distinct nonce cookie slots');
 const sharedCookies=parallelA.cookie+'; '+parallelB.cookie;
 const a=await exchange({...parallelA,cookie:sharedCookies},chair);
 const b=await exchange({...parallelB,cookie:sharedCookies},chair);
 assert.equal(a.status,200);assert.equal(b.status,200);
 assert.deepEqual(await a.json(),{redirect:oa+'/?view=home'});
 assert.deepEqual(await b.json(),{redirect:oa+'/?view=documents'});
 const foreign=await setup();
 assert.equal((await exchange(foreign,chair,'https://live.pkc.example.invalid')).status,403);
 assert.equal((await exchange({...foreign,cookie:''},chair)).status,403);
 assert.equal((await exchange({...foreign,state:'1'.repeat(64)},chair)).status,403);
 const races=await Promise.all([exchange(foreign,chair),exchange(foreign,chair)]);
 assert.deepEqual(races.map(res=>res.status).sort(),[200,403]);
 for(const [subject,role] of [[chair,'chair'],[admin,'admin'],[captain,'captain'],[member,'member']]){
  const link=await setup('documents'),res=await exchange(link,subject);
  assert.equal(res.status,200,await res.clone().text());
  assert.match(res.headers.getSetCookie().find(cookie=>cookie.startsWith('__Host-pkc_oa=')),/Secure; HttpOnly; SameSite=Strict/);
  assert.deepEqual(await res.json(),{redirect:oa+'/?view=documents'});
  const cookie=sessionCookie(res);
  const account=await call('/api/session',{headers:{Cookie:cookie}});
  assert.equal((await account.json()).user.role,role);
  const {digest}=await import('./common.mjs');
  // Card authority also serves the chair-only grant action. It must authenticate
  // the chair while cardService separately refuses chair image reads/decisions.
  const {cardAuthority}=await import('./card-authority.mjs');
  const authority=cardAuthority({...env,CARD_AUTHORITY:{fetch:async()=>new Response(null,{status:404})}});
  const reviewRequest=new Request(oa+'/api/cards/grant',{method:'POST',headers:{Cookie:cookie,Authorization:'Bearer '+credentials(subject)}});
  if(['chair','admin'].includes(role))assert.equal((await authority.reviewer(reviewRequest)).role,role);
  else await assert.rejects(authority.reviewer(reviewRequest),{status:403});
  const reviewState='a'.repeat(64);
  const reviewPost=(path,input,origin=oa,session=cookie)=>call('/api/auth/main/'+path,{method:'POST',headers:{Origin:origin,Cookie:session,'Content-Type':'application/json'},body:JSON.stringify(input)});
  const challenge=await reviewPost('review-challenge',{state:reviewState});
  if(['chair','admin'].includes(role)){
   assert.equal(challenge.status,200);
   assert.deepEqual(await challenge.json(),{accountProof:await digest('pkc-oa-review|'+reviewState+'|'+subject)});
   const proof=await reviewPost('review-proof',{accessToken:credentials(subject)});assert.equal(proof.status,200);
   const receipt=await proof.json();assert.equal(receipt.ok,true);assert(receipt.expiresAt<=Math.floor(Date.now()/1000)+300);
   assert.equal((await reviewPost('review-proof',{accessToken:credentials(subject===chair?admin:chair)})).status,403);
   assert.equal((await reviewPost('review-proof',{accessToken:credentials(subject)},main)).status,403);
   assert.equal((await reviewPost('review-proof',{accessToken:credentials(subject)},oa,'')).status,401);
  }else{
   assert.equal(challenge.status,403);
   assert.equal((await reviewPost('review-proof',{accessToken:credentials(subject)})).status,403);
  }
  const logoutWith=accountProof=>call('/api/auth/main/bridge/logout',{method:'POST',headers:{Origin:main,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({accountProof})});
  assert.equal((await logoutWith('0'.repeat(64))).status,409);
  assert.equal((await call('/api/session',{headers:{Cookie:cookie}})).status,200,'wrong-account logout cannot revoke current OA session');
  const logout=await logoutWith(await digest('pkc-main-logout|'+subject));
  assert.equal(logout.status,200);
  assert.equal((await call('/api/session',{headers:{Cookie:cookie}})).status,401);
 }
 // Disabled configuration remains fail-closed in every combination.
 const enabledAdmin=await exchange(await setup(),admin),enabledCookie=sessionCookie(enabledAdmin);
 for(const [mainFlag,bridgeFlag] of [['0','0'],['0','1'],['1','0']]){
  env.OA_MAIN_AUTH_ENABLED=mainFlag;env.OA_MAIN_BRIDGE_ENABLED=bridgeFlag;
  const disabled=await call('/api/auth/main/review-proof',{method:'POST',headers:{Origin:oa,Cookie:enabledCookie,'Content-Type':'application/json'},body:JSON.stringify({accessToken:credentials(admin)})});assert.notEqual(disabled.status,200);
 }
 env.OA_MAIN_AUTH_ENABLED='1';env.OA_MAIN_BRIDGE_ENABLED='1';
 // Authenticated explicit OA logout issues an expiring, account-bound browser ticket.
 const signed=await exchange(await setup(),chair),cookie=sessionCookie(signed);
 const signedOut=await call('/api/auth/logout',{method:'POST',headers:{Origin:oa,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({syncMain:true})});
 assert.equal(signedOut.status,200);
 const {syncState}=await signedOut.json();
 assert.match(syncState,/^[a-f0-9]{64}$/);
 const ticket=signedOut.headers.getSetCookie().find(value=>value.startsWith('__Host-pkc_oa_logout='));
 assert(ticket&&ticket.includes('HttpOnly')&&ticket.includes('SameSite=Strict'));
 const consume=(proofCookie,origin=main,state=syncState)=>call('/api/auth/main/bridge/logout-ticket',{method:'POST',headers:{Origin:origin,Cookie:proofCookie,'Content-Type':'application/json'},body:JSON.stringify({state})});
 assert.equal((await consume('')).status,403);
 assert.equal((await consume(ticket.split(';')[0],oa)).status,403);
 const consumed=await consume(ticket.split(';')[0]);
 assert.equal(consumed.status,200);
 const {accountProof}=await consumed.json();
 const {digest}=await import('./common.mjs');
 assert.equal(accountProof,await digest('pkc-oa-logout|'+syncState+'|'+chair));
 assert.match(consumed.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal((await call('/api/session',{headers:{Cookie:cookie}})).status,401);
 const refusedViewer=await exchange(await setup(),viewer);
 assert.equal(refusedViewer.status,403);
 assert(!refusedViewer.headers.getSetCookie().some(cookie=>cookie.startsWith('pkc_oa_bridge=1')), 'failed exchange must not mark browser as bridged');
 choices.delete(captain);
 assert.equal((await exchange(await setup(),captain)).status,403);
 const expired=await setup();
 sql("UPDATE oa_main_bridge_challenges SET expires_at='2000-01-01T00:00:00.000Z'");
 assert.equal((await exchange(expired,chair)).status,403);
 console.log('SSO isolated Worker+D1: four roles, viewer denied, UUID/roster, cookie, CORS, replay race, timeout, strict target, authenticated logout and revocation');
}finally{globalThis.fetch=oldFetch;db.native.close();}

