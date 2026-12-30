import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import worker from './worker.mjs';
import {digest} from './common.mjs';
const DB=await createTestDb(),origin='https://oa.pkc.example.invalid',main='https://example-project.supabase.invalid';
const env={DB,OA_PUBLIC_ORIGIN:origin,OA_BOOTSTRAP_SECRET:'a'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_REGISTRATION_AUTH_ENABLED:'1'};
const id=n=>n.repeat(8)+'-'+n.repeat(4)+'-4'+n.repeat(3)+'-8'+n.repeat(3)+'-'+n.repeat(12), captain=id('1'),member=id('2'),other=id('3'),admin=id('4'),team=id('5'),otherTeam=id('6');
const tokens=s=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:s,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
const registrations=new Map([[captain,{season:'2027-spring',team_id:team,team_name:'甲队',role:'captain',alias:'队长甲'}],[member,{season:'2027-spring',team_id:team,team_name:'甲队',role:'member',alias:'队员乙'}]]);
globalThis.fetch=async(u,o)=>{const s=JSON.parse(Buffer.from(o.headers.Authorization.split('.')[1],'base64url')).sub;assert.equal(new URL(u).origin,main);switch(new URL(u).pathname){case '/auth/v1/user':return Response.json({id:s,user_metadata:{role:'chair'}});case '/rest/v1/site_accounts':return Response.json([{user_id:s}]);case '/rest/v1/rpc/pkc_oa_registration_identity_v1':return Response.json(registrations.get(s)??null);case '/rest/v1/rpc/is_current_user_admin':return Response.json(true);default:throw Error('unexpected endpoint')}};
const post=(p,b,c='')=>worker.fetch(new Request(origin+p,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',cookie:c},body:JSON.stringify(b)}),env);
const get=(p,c)=>worker.fetch(new Request(origin+p,{headers:{cookie:c||''}}),env);
const cookie=r=>r.headers.get('set-cookie')?.split(';')[0];const checked=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
const mainLogin=(s,inviteToken)=>post('/api/auth/main/login',{accessToken:tokens(s),...(inviteToken?{inviteToken}:{})});
const chair=await post('/api/auth/bootstrap',{secret:env.OA_BOOTSTRAP_SECRET,alias:'主席'}), c=cookie(chair), chairInfo=await checked(chair);
const cfg=await checked(await get('/api/auth/main/config'));assert.equal(cfg.registrationAuth,true);
assert.equal((await post('/api/team',{name:'不能手动建立赛季队伍'},c)).status,403);
assert.equal((await mainLogin(other)).status,403);
const ca=await mainLogin(captain);const cc=cookie(ca),cInfo=await checked(ca);assert.equal(cInfo.user.role,'captain');
const me=await mainLogin(member);const mc=cookie(me),mInfo=await checked(me);assert.equal(mInfo.user.role,'member');assert.equal(mInfo.user.team_id,cInfo.user.team_id);
assert.equal(DB.native.prepare('select count(*) n from teams').get().n,1);
assert.equal((await checked(await mainLogin(member))).user.id,mInfo.user.id);
assert.equal((await post('/api/auth/main/login',{accessToken:tokens(other),role:'admin'})).status,400);
assert.equal((await post('/api/invite',{alias:'should not create',role:'member',team_id:cInfo.user.team_id},c)).status,403);
const inv=await checked(await post('/api/invite',{alias:'admin-new',role:'admin',team_id:null},c),201);
assert.equal((await post('/api/auth/redeem',{token:inv.token})).status,401);
assert.equal(DB.native.prepare('SELECT used_at FROM invites WHERE id=?').get(inv.id).used_at,null);
const adminR=await mainLogin(admin,inv.token);assert.equal((await checked(adminR)).user.role,'admin');
assert.equal((await mainLogin(other,inv.token)).status,403);
assert.equal((await checked(await mainLogin(admin))).user.role,'admin');
const originalMember=registrations.get(member),realFetch=globalThis.fetch;
for(const bad of [{...originalMember,season:'2026-autumn'},{...originalMember,team_id:[team]},{},false]){
 registrations.set(member,bad);assert.equal((await mainLogin(member)).status,403);assert.equal((await get('/api/session',mc)).status,200);
}
for(const bad of [()=>Response.json({id:member,is_anonymous:true}),()=>Response.json({},{status:401}),()=>Response.json({},{status:503})]){
 globalThis.fetch=(u,o)=>new URL(u).pathname==='/auth/v1/user'?bad():realFetch(u,o);
 assert.notEqual((await mainLogin(member)).status,200);assert.equal((await get('/api/session',mc)).status,200);
}
globalThis.fetch=realFetch;
registrations.set(member,{...originalMember,team_name:'同号不同名'});assert.equal((await mainLogin(member)).status,403);
assert.equal((await get('/api/session',mc)).status,200);
registrations.delete(member);assert.equal((await mainLogin(member)).status,403);
assert.equal((await get('/api/session',mc)).status,401);
assert.equal(DB.native.prepare('select count(*) n from sessions where person_id=?').get(mInfo.user.id).n,0);
assert.deepEqual({...DB.native.prepare('select version,epoch from people where id=?').get(mInfo.user.id)},{version:2,epoch:1});
registrations.set(member,originalMember);const mc2=cookie(await mainLogin(member));assert.equal((await get('/api/session',mc2)).status,200);
registrations.set(member,{season:'2027-spring',team_id:otherTeam,team_name:'乙队',role:'member',alias:'队员乙'});assert.equal((await mainLogin(member)).status,403);
registrations.set(other,{season:'2026-autumn',team_id:otherTeam,team_name:'历史队伍',role:'captain',alias:'历史玩家'});assert.equal((await mainLogin(other)).status,403);
assert.equal((await get('/api/session',mc)).status,401); // A confirmed mismatch invalidates all existing sessions.
assert.equal((await get('/api/dashboard',mc)).status,401);
assert.equal((await get('/api/session',mc2)).status,401);
const actor=(await checked(await get('/api/session',cc))).user;
assert.equal((await post('/api/person/update',{id:actor.id,version:actor.version,role:'member',team_id:actor.team_id,enabled:true},c)).status,403);
assert.equal((await post('/api/person/update',{id:actor.id,version:actor.version,role:'captain',team_id:actor.team_id,enabled:false},c)).status,200);
assert.equal((await mainLogin(captain)).status,403);assert.equal((await get('/api/session',cc)).status,401);
assert.equal((await post('/api/auth/login',{key:chairInfo.loginKey})).status,200);
assert.equal(DB.native.prepare('select count(*) n from people').get().n,4);
const actorOn=await checked(await post('/api/person/update',{id:actor.id,version:actor.version+1,role:'captain',team_id:actor.team_id,enabled:true},c));
const freshCaptain=cookie(await mainLogin(captain));assert.equal((await get('/api/dashboard',cc)).status,401);
assert.equal((await checked(await get('/api/dashboard',freshCaptain))).user.version,actorOn.version);
registrations.set(member,originalMember);const freshMember=cookie(await mainLogin(member));
registrations.set(other,{season:'2027-spring',team_id:otherTeam,team_name:'乙队',role:'captain',alias:'队长甲'});
const bLogin=await mainLogin(other),bCookie=cookie(bLogin),bInfo=await checked(bLogin);
assert.notEqual(bInfo.user.alias,'队长甲');assert(!bInfo.user.alias.includes(other.slice(-8)));
const adminCookie=cookie(adminR),adminUser=(await checked(await get('/api/session',adminCookie))).user;
const t=new Date().toISOString(),legacyTeam='old-team',unlinked='spring27:'+id('7');
for(const [key,name] of [[legacyTeam,'旧赛季队伍'],[unlinked,'未核实队伍']])DB.native.prepare('INSERT INTO teams VALUES(?,?,1,?,?)').run(key,name,t,t);
const dashboard=async who=>checked(await get('/api/dashboard',who));
assert.deepEqual((await dashboard(c)).teams.map(x=>x.id).sort(),[actor.team_id,bInfo.user.team_id].sort());
const match={code:'R1-S',round:1,stage:'本届测试',team_a:actor.team_id,team_b:bInfo.user.team_id,best_of:3,scheduled_at:new Date(Math.max(Date.now()+86400000,Date.parse('2027-03-03T11:00:00Z'))).toISOString(),referee_id:adminUser.id};
for(const team_b of [legacyTeam,unlinked,'spring27:invalid'])assert([400,409].includes((await post('/api/match/save',{...match,team_b},c)).status));
const game=await checked(await post('/api/match/save',match,c));assert.equal((await dashboard(adminCookie)).matches[0].id,game.id);
for(const u of [freshCaptain,freshMember,bCookie])assert.equal((await dashboard(u)).matches.length,0);
const draft={kind:'report',title:'本队草稿',team_id:actor.team_id,match_id:game.id,match_version:1,body:{summary:'本届测试'}};
assert.equal((await post('/api/document/save',draft,freshCaptain)).status,409);
const staff=await checked(await post('/api/document/save',{...draft,kind:'violation'},adminCookie));
assert.equal((await get('/api/document?id='+staff.id,freshCaptain)).status,404);
Object.assign(env,{OA_FORMAL_ENABLED:'1',OA_OPERATIONS_ENABLED:'1',OA_STAFF_CASES_ENABLED:'1',OA_ADJUDICATION_ENABLED:'1'});
DB.native.exec('UPDATE release_control SET internal_enabled=1; UPDATE oa_phase2_control SET operations_enabled=1,staff_cases_enabled=1,adjudication_enabled=1');
assert.equal((await dashboard(c)).formalEnabled,false);assert(Object.values((await dashboard(c)).phase2).every(x=>x===false));
assert.equal((await post('/api/match/publish',game,c)).status,403);
// A previously published fixture can still be read without enabling formal workflows.
DB.native.prepare('UPDATE matches SET published=1,version=2 WHERE id=?').run(game.id);draft.match_version=2;
assert.equal((await post('/api/match/save',{...match,id:game.id,version:2},c)).status,403);
const doc=await checked(await post('/api/document/save',draft,freshCaptain));
const read=await checked(await get('/api/document?id='+doc.id,freshCaptain));
assert.equal(read.document.team_id,'spring27:'+team);assert.equal(read.document.match_version,2);
assert.equal((await post('/api/document/act',{...doc,action:'submit',confirmed:true},freshCaptain)).status,403);
for(const u of [freshMember,bCookie]){
 assert.equal((await post('/api/document/save',draft,u)).status,403);
 assert.equal((await get('/api/document?id='+doc.id,u)).status,404);
}
for(const [k,value] of [['team_id','spring27:bad'],['match_id',draft.team_id],['id',draft.team_id]])assert.equal((await post('/api/document/save',{...draft,[k]:value,version:k==='id'?1:undefined},freshCaptain)).status,400);
// Genuine expiry and registration lookups must be distinguishable from a service outage.
for(const status of [401,403,503]){
 globalThis.fetch=(url,o)=>new URL(url).pathname.endsWith('/pkc_oa_registration_identity_v1')?Response.json({},{status}):realFetch(url,o);
 assert.notEqual((await mainLogin(member)).status,200);assert.equal((await get('/api/session',freshMember)).status,200);
}
globalThis.fetch=realFetch;
const countSessions=person=>DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(person).n;
const originalBatch=DB.batch;
// Force both orders at the exact read/write boundary, without sleeps.
DB.batch=async statements=>{
 DB.batch=originalBatch;
 registrations.delete(member);
 assert.equal((await mainLogin(member)).status,403);
 return originalBatch(statements);
};
assert.equal((await mainLogin(member)).status,409);
assert.equal(countSessions(mInfo.user.id),0);
registrations.set(member,originalMember);
const recovered=cookie(await mainLogin(member));
registrations.set(member,{...originalMember,role:'captain'});
let late;
DB.batch=async statements=>{
 DB.batch=originalBatch;
 registrations.set(member,originalMember);late=cookie(await mainLogin(member));
 assert.equal((await get('/api/session',late)).status,200);
 return originalBatch(statements);
};
assert.equal((await mainLogin(member)).status,403);
for(const u of [recovered,late])assert.equal((await get('/api/session',u)).status,401);
assert.equal(countSessions(mInfo.user.id),0);
assert.equal(DB.native.prepare('SELECT epoch FROM people WHERE id=?').get(mInfo.user.id).epoch,1);
assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE target=? AND action GLOB 'registration_revoke_*'").get(mInfo.user.id).n,4);
assert.equal((await get('/api/session',freshCaptain)).status,200);

// Long-lived legacy keys, old cookies, unlinked accounts and disabled main auth
// cannot be used to bypass the caller-only registration proof.
const long=cookie(await mainLogin(member));
DB.native.prepare('UPDATE sessions SET expires_at=? WHERE person_id=?').run(new Date(Date.now()+3600000).toISOString(),mInfo.user.id);
assert.equal((await get('/api/dashboard',long)).status,401);
const short=cookie(await mainLogin(member));
env.OA_MAIN_AUTH_ENABLED='0';assert.equal((await get('/api/session',short)).status,401);env.OA_MAIN_AUTH_ENABLED='1';
assert.equal((await get('/api/session',short)).status,200);
DB.native.prepare('UPDATE people SET external_provider=NULL,external_subject=NULL WHERE id=?').run(mInfo.user.id);
assert.equal((await get('/api/session',short)).status,401);
env.OA_REGISTRATION_AUTH_ENABLED='0';
const oldInvite=await checked(await post('/api/invite',{alias:'历史选手',role:'member',team_id:legacyTeam},c),201);
const oldResponse=await post('/api/auth/redeem',{token:oldInvite.token}),oldCookie=cookie(oldResponse),old=await checked(oldResponse);
assert.equal((await get('/api/session',oldCookie)).status,200);
env.OA_REGISTRATION_AUTH_ENABLED='1';
assert.equal((await get('/api/session',oldCookie)).status,401);
assert.equal((await post('/api/auth/login',{key:old.loginKey})).status,401);
assert.equal((await post('/api/auth/login',{key:chairInfo.loginKey})).status,200);

const newInvite=async alias=>checked(await post('/api/invite',{role:'admin',alias},c),201);
const canceled=await newInvite('已撤销邀请');
await checked(await post('/api/invite/revoke',{id:canceled.id,version:canceled.version},c));
assert.equal((await mainLogin(id('8'),canceled.token)).status,403);
const expired=await newInvite('过期邀请');
DB.native.prepare("UPDATE invites SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(expired.id);
assert.equal((await mainLogin(id('8'),expired.token)).status,403);
const once=await newInvite('仅限一人');
assert.equal((await mainLogin(captain,once.token)).status,409);
assert.equal((await post('/api/auth/redeem',{token:once.token})).status,401);
const races=await Promise.all([mainLogin(id('8'),once.token),mainLogin(id('9'),once.token)]);
assert.equal(races.filter(r=>r.status===200).length,1);assert.equal(races.filter(r=>[403,409].includes(r.status)).length,1);
assert.equal(DB.native.prepare("SELECT count(*) n FROM people WHERE alias='仅限一人'").get().n,1);
assert.equal(DB.native.prepare('SELECT version FROM invites WHERE id=?').get(once.id).version,2);
assert.equal((await get('/api/session',adminCookie)).status,200);
// A staff member may be invited BEFORE their own tournament registration succeeds.
// Authoritative accepted roster synchronization rejects their stale pure-admin
// session rather than allowing the admin to continue overseeing their own team.
const oldAdmin=DB.native.prepare('SELECT id,role,version,epoch FROM people WHERE id=?').get(adminUser.id);
assert.equal(oldAdmin.role,'admin');
const newPlayer={season:'2027-spring',team_id:team,team_name:'甲队',role:'member',alias:'队员兼管理员'};
registrations.set(admin,{...newPlayer,team_name:'错误队名'});
assert.equal((await mainLogin(admin)).status,409);
assert.equal(DB.native.prepare('SELECT role FROM people WHERE id=?').get(adminUser.id).role,'admin');
registrations.set(admin,newPlayer);
env.OA_ROSTER_SYNC_ENABLED='1';
const subjectKey=await digest('pkc-roster-v1\0'+'2027-spring'+'\0'+admin);
DB.native.prepare('INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)').run('2027-spring',team,'甲队',1);
DB.native.prepare('INSERT INTO oa_accepted_roster_members VALUES(?,?,?,?,?)').run('2027-spring',subjectKey,team,'队员兼管理员','member');
assert.equal((await get('/api/session',adminCookie)).status,401);
const promoted=await mainLogin(admin), promotedInfo=await checked(promoted);
assert.equal(promotedInfo.user.id,adminUser.id);
assert.equal(promotedInfo.user.role,'member');assert.equal(promotedInfo.user.team_id,'spring27:'+team);assert.equal(promotedInfo.user.dual,true);assert.equal(promotedInfo.user.version,oldAdmin.version+1);
assert.equal(DB.native.prepare('SELECT epoch FROM people WHERE id=?').get(adminUser.id).epoch,oldAdmin.epoch+1);
assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(adminUser.id).n,1);
assert.equal((await get('/api/session',adminCookie)).status,401);
const dualSwitch=await post('/api/auth/identity',{identity:'admin'},cookie(promoted)),dualInfo=await checked(dualSwitch);
assert.equal(dualInfo.user.active_identity,'admin');assert.equal(dualInfo.user.player_team_id,'spring27:'+team);
env.OA_ROSTER_SYNC_ENABLED='0';
assert.equal((await post('/api/match/save',{...match,code:'ADMIN-OWN-TEAM',referee_id:adminUser.id},c)).status,409);
const dualBase=await post('/api/auth/identity',{identity:'player'},cookie(dualSwitch));assert.equal((await checked(dualBase)).user.role,'member');
// A valid invitation for an already accepted user before first OA login grants
// both identities in the same atomic invitation exchange.
env.OA_ROSTER_SYNC_ENABLED='0';
const invitePlayer=id('a'),invitePlayerData={season:'2027-spring',team_id:team,team_name:'甲队',role:'member',alias:'已录取管理员'};
registrations.set(invitePlayer,invitePlayerData);
const approvedInvite=await newInvite('邀请已录取选手'),invResult=await mainLogin(invitePlayer,approvedInvite.token),invInfo=await checked(invResult);
assert.equal(invInfo.user.role,'member');assert.equal(invInfo.user.team_id,'spring27:'+team);assert.equal(invInfo.user.dual,true);
assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(invInfo.user.id).n,1);
assert.equal((await mainLogin(id('b'),approvedInvite.token)).status,403);
const invAdmin=await post('/api/auth/identity',{identity:'admin'},cookie(invResult));assert.equal((await checked(invAdmin)).user.active_identity,'admin');
console.log('Registration auth: current roster, both revocation race orders, single-use admin invite race, legacy isolation, authorized published drafts, formal locks and scoped team IDs passed');
