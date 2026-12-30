import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {authAction,authenticate} from './auth.mjs';
import {mainAuthAction} from './main-auth.mjs';
import {documentSave,documentAct,documentDetail,documentList} from './documents.mjs';
import {staffCasesAct,staffCasesList} from './staff-cases.mjs';
import {saveMatch,publishMatch} from './matches.mjs';
import {adjudicationAct,adjudicationList} from './adjudication.mjs';
import {createTestDb} from './test-db.mjs';

const reqOf=(cookie='')=>new Request('https://oa.example.test/api',{method:'POST',headers:cookie?{cookie}:{}});
const cookieOf=res=>res.cookie.split(';')[0];
const actorOfCookie=(cookie,env)=>authenticate(reqOf(cookie),env);
const perform=(path,data,env,actor=null,cookie='')=>authAction(path,data,reqOf(cookie),env,actor);

test('dual identity: chair grant, session rotation, own-team conflicts, revocation and trigger cleanup',async()=>{
 const DB=await createTestDb({phase2:true});
 const env={DB,OA_BOOTSTRAP_SECRET:'a'.repeat(64)};
 const boot=await perform('/api/auth/bootstrap',{secret:env.OA_BOOTSTRAP_SECRET,alias:'主席'},env);
 const chair=await actorOfCookie(cookieOf(boot),env);
 assert.deepEqual(Object.keys(boot.body.user).sort(),['alias','enabled','id','role','team_id','version']);
 const teamA=(await perform('/api/team',{name:'甲队'},env,chair)).body.id;
 const teamB=(await perform('/api/team',{name:'乙队'},env,chair)).body.id;
 const teamC=(await perform('/api/team',{name:'丙队'},env,chair)).body.id;
 const redeem=async(alias,role,team_id)=>{
  const inv=await perform('/api/invite',{alias,role,team_id},env,chair);
  const res=await perform('/api/auth/redeem',{token:inv.body.token},env);
  return {res,actor:await actorOfCookie(cookieOf(res),env),key:res.body.loginKey,cookie:cookieOf(res)};
 };
 const cap=await redeem('甲队队长','captain',teamA);
 const capB=await redeem('乙队队长','captain',teamB);
 const capC=await redeem('丙队队长','captain',teamC);
 const adm=await redeem('纯管理员','admin',null);

 // Only the chair may grant, and only to an enabled current player with a team.
 await assert.rejects(perform('/api/person/admin',{id:cap.actor.id,version:cap.actor.version,grant:true},env,adm.actor),{status:403});
 await assert.rejects(perform('/api/person/admin',{id:chair.id,version:chair.version,grant:true},env,chair),{status:409});
 await assert.rejects(perform('/api/person/admin',{id:adm.actor.id,version:adm.actor.version,grant:true},env,chair),{status:409});
 await assert.rejects(perform('/api/person/admin',{id:cap.actor.id,version:cap.actor.version+1,grant:true},env,chair),{status:409});
 await assert.rejects(perform('/api/person/admin',{id:cap.actor.id,version:cap.actor.version,grant:false},env,chair),{status:409});

 const grant=await perform('/api/person/admin',{id:cap.actor.id,version:cap.actor.version,grant:true},env,chair);
 assert.deepEqual(grant.body,{id:cap.actor.id,version:cap.actor.version+1,admin_grant:1});
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(cap.actor.id).n,1);
 assert.equal(DB.native.prepare('SELECT granted_by FROM oa_admin_grants WHERE person_id=?').get(cap.actor.id).granted_by,chair.id);
 assert.equal(DB.native.prepare("SELECT version,epoch FROM people WHERE id=?").get(cap.actor.id).version,2);
 assert.equal(DB.native.prepare("SELECT version,epoch FROM people WHERE id=?").get(cap.actor.id).epoch,2);
 assert.equal(DB.native.prepare("SELECT count(*) n FROM sessions WHERE person_id=?").get(cap.actor.id).n,0);
 assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='admin_grant.grant' AND target=?").get(cap.actor.id).n,1);
 await assert.rejects(actorOfCookie(cap.cookie,env));
 await assert.rejects(perform('/api/person/admin',{id:cap.actor.id,version:2,grant:true},env,chair),{status:409});

 // Base login exposes dual fields but keeps the player identity and team scope.
 const capLogin=await perform('/api/auth/login',{key:cap.key},env);
 assert.equal(capLogin.body.user.role,'captain');assert.equal(capLogin.body.user.team_id,teamA);
 assert.equal(capLogin.body.user.dual,true);assert.equal(capLogin.body.user.active_identity,'player');
 assert.equal(capLogin.body.user.player_role,'captain');assert.equal(capLogin.body.user.player_team_id,teamA);
 const capBaseCookie=cookieOf(capLogin);
 const capBase=await actorOfCookie(capBaseCookie,env);
 assert.equal(capBase.role,'captain');assert.equal(capBase.team_id,teamA);assert.equal(capBase.active_role,'base');
 assert.equal(capBase.admin_grant,1);assert.equal(capBase.own_team_id,teamA);assert.equal(capBase.account_role,'captain');assert.equal(capBase.account_team_id,teamA);

 // Switch to the independent admin identity: cookie rotates and the old session is deleted.
 const toAdmin=await perform('/api/auth/identity',{identity:'admin'},env,capBase,capBaseCookie);
 assert.equal(toAdmin.body.user.role,'admin');assert.equal(toAdmin.body.user.team_id,null);
 assert.equal(toAdmin.body.user.active_identity,'admin');assert.equal(toAdmin.body.user.dual,true);
 assert.equal(toAdmin.body.user.player_role,'captain');assert.equal(toAdmin.body.user.player_team_id,teamA);
 let capAdminCookie=cookieOf(toAdmin);
 let capAdmin=await actorOfCookie(capAdminCookie,env);
 assert.equal(capAdmin.role,'admin');assert.equal(capAdmin.team_id,null);assert.equal(capAdmin.active_role,'admin');
 assert.equal(capAdmin.own_team_id,teamA);assert.equal(capAdmin.account_role,'captain');assert.equal(capAdmin.account_team_id,teamA);
 await assert.rejects(actorOfCookie(capBaseCookie,env));
 assert.equal(DB.native.prepare('SELECT active_role FROM oa_session_identities WHERE session_hash=?').get(capAdmin.session_hash).active_role,'admin');
 assert.equal(DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(cap.actor.id).n,1);
 assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='identity_switch' AND target=?").get(cap.actor.id).n,1);
 await assert.rejects(perform('/api/auth/identity',{identity:'admin'},env,capAdmin,capAdminCookie),/当前已是该身份/);
 await assert.rejects(perform('/api/auth/identity',{identity:'invalid'},env,capAdmin,capAdminCookie));

 // Return to the player identity: admin session is gone and no identity mark remains.
 const back=await perform('/api/auth/identity',{identity:'player'},env,capAdmin,capAdminCookie);
 assert.equal(back.body.user.role,'captain');assert.equal(back.body.user.active_identity,'player');
 const capBackCookie=cookieOf(back);
 const capPlayer=await actorOfCookie(capBackCookie,env);
 assert.equal(capPlayer.role,'captain');assert.equal(capPlayer.team_id,teamA);assert.equal(capPlayer.active_role,'base');
 await assert.rejects(actorOfCookie(capAdminCookie,env));
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_session_identities').get().n,0);

 // Re-enter the admin identity through rotation; the earlier admin cookie stays dead.
 const reAdmin=await perform('/api/auth/identity',{identity:'admin'},env,capPlayer,capBackCookie);
 capAdminCookie=cookieOf(reAdmin);
 capAdmin=await actorOfCookie(capAdminCookie,env);
 assert.equal(capAdmin.role,'admin');assert.equal(capAdmin.active_role,'admin');
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_session_identities').get().n,1);

 // Enable formal/internal flows for schedule, document and adjudication checks.
 env.OA_FORMAL_ENABLED='1';
 DB.native.exec("UPDATE release_control SET internal_enabled=1 WHERE singleton=1");
 const future=new Date(Date.now()+86400000).toISOString();
 let slot=0;const atSlot=()=>new Date(Date.parse(future)+slot++*3*3600000).toISOString();
 const baseMatch={stage:'合成演练',round:1,best_of:3};
 // A granted player can never be crew for their own team's match.
 await assert.rejects(saveMatch(env,chair,{...baseMatch,code:'DI-OWN',team_a:teamA,team_b:teamB,scheduled_at:atSlot(),referee_id:cap.actor.id}),{status:409});
 await assert.rejects(saveMatch(env,chair,{...baseMatch,code:'DI-OWN-D',team_a:teamA,team_b:teamB,scheduled_at:atSlot(),referee_id:adm.actor.id,director_id:cap.actor.id}),{status:409});
 const m1=await saveMatch(env,chair,{...baseMatch,code:'DI-1',team_a:teamB,team_b:teamC,scheduled_at:atSlot(),referee_id:cap.actor.id});
 const m1v=(await publishMatch(env,chair,{id:m1.id,version:m1.version})).version;
 assert.equal(m1v,2);
 const m2=await saveMatch(env,chair,{...baseMatch,code:'DI-2',team_a:teamA,team_b:teamB,scheduled_at:atSlot(),referee_id:adm.actor.id});
 const m2v=(await publishMatch(env,chair,{id:m2.id,version:m2.version})).version;
 const m3=await saveMatch(env,chair,{...baseMatch,code:'DI-3',team_a:teamB,team_b:teamC,scheduled_at:atSlot(),referee_id:adm.actor.id});
 const m3v=(await publishMatch(env,chair,{id:m3.id,version:m3.version})).version;

 // Admin-active can draft staff documents; player-active of the same account cannot.
 const notice={kind:'notice',title:'演练通知',body:{summary:'仅用于合成演练'}};
 const adminDraft=await documentSave(env,capAdmin,{...notice,match_id:m1.id,match_version:m1v});
 assert.equal(adminDraft.version,1);
 await assert.rejects(documentSave(env,capPlayer,{...notice,match_id:m1.id,match_version:m1v}),{status:403});
 await assert.rejects(documentSave(env,capBase,{...notice,match_id:m1.id,match_version:m1v}),{status:403});

 // A stale own-team crew assignment cannot make documents readable or actionable.
 const m4=DB.native.prepare("INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,director_id,commentator_id,published,version,created_at,updated_at) VALUES('di-stale',?,'1','合成演练',?,?,3,?,?,1,NULL,NULL,1,1,?,?) RETURNING id").get('DI-4',teamA,teamB,future,cap.actor.id,new Date().toISOString(),new Date().toISOString());
 await assert.rejects(documentSave(env,capAdmin,{...notice,match_id:m4.id,match_version:1}),{status:409});

 // Adjudication: own-team matches are hidden from the admin-active account too.
 DB.native.exec('UPDATE oa_phase2_control SET adjudication_enabled=1 WHERE singleton=1');
 env.OA_ADJUDICATION_ENABLED='1';
 await assert.rejects(adjudicationAct(env,capAdmin,{action:'penalty_open',match_id:m2.id,match_version:m2v,target_side:'a',game_no:1,deductions:[{count:1,reason:'演练扣位'}],reason:'演练说明',confirmed:true}),{status:403});
 await assert.rejects(adjudicationAct(env,capAdmin,{action:'penalty_open',match_id:m4.id,match_version:1,target_side:'a',game_no:1,deductions:[{count:1,reason:'演练扣位'}],reason:'演练说明',confirmed:true}),{status:403});
 await assert.rejects(adjudicationList(env,capPlayer,m1.id),{status:403});
 // Player-active cannot open a penalty case even as the assigned referee.
 await assert.rejects(adjudicationAct(env,capPlayer,{action:'penalty_open',match_id:m1.id,match_version:m1v,target_side:'a',game_no:1,deductions:[{count:1,reason:'演练扣位'}],reason:'演练说明',confirmed:true}),{status:403});
 const penalty={action:'penalty_open',target_side:'a',game_no:1,deductions:[{count:1,reason:'演练扣位'}],reason:'演练说明',confirmed:true};
 const case1=await adjudicationAct(env,capAdmin,{...penalty,match_id:m1.id,match_version:m1v});
 assert.equal(case1.version,1);
 const case2=await adjudicationAct(env,adm.actor,{...penalty,match_id:m2.id,match_version:m2v});
 const case3=await adjudicationAct(env,adm.actor,{...penalty,match_id:m3.id,match_version:m3v});
 const assign=async(match,match_version,caseRes)=>{
  return adjudicationAct(env,chair,{action:'assign_investigator',match_id:match.id,match_version,case_id:caseRes.id,version:caseRes.version,investigator_id:cap.actor.id,confirmed:true});
 };
 // Investigator must not be conflict-free with a match involving their own team.
 await assert.rejects(assign(m2,m2v,case2),/调查员不可用/);
 const assigned=await assign(m3,m3v,case3);
 assert.equal(assigned.version,2);
 assert.equal(DB.native.prepare('SELECT state FROM oa_adjudications WHERE id=?').get(case3.id).state,'assigned');
 assert.equal(DB.native.prepare('SELECT investigator_id FROM oa_adjudications WHERE id=?').get(case3.id).investigator_id,cap.actor.id);
 // An investigator cannot be the author/referee or a crew member either.
 // The eligibility precheck passes (other team), then the atomic caseGate rejects crew.
 await assert.rejects(assign(m1,m1v,case1),/调查员不可用|权限、状态或版本已变更/);
 assert.equal(DB.native.prepare('SELECT state FROM oa_adjudications WHERE id=?').get(case1.id).state,'collecting');

 // Documents: a dual admin-active reviewer may review a conflict-free match only.
 const draftOn=async(matchId,match_version)=>{
  const d=await documentSave(env,adm.actor,{...notice,title:'演练复核',match_id:matchId,match_version});
  return documentAct(env,adm.actor,{id:d.id,version:d.version,action:'submit',confirmed:true});
 };
 const d3=await draftOn(m3.id,m3v);
 const assignedDoc=await documentAct(env,chair,{id:d3.id,version:d3.version,action:'assign_review',reviewer_id:cap.actor.id,confirmed:true});
 assert.equal(assignedDoc.version,3);
 assert.equal((await documentDetail(env,adm.actor,d3.id)).document.reviewer_id,cap.actor.id);
 const reviewed=await documentAct(env,capAdmin,{id:assignedDoc.id,version:assignedDoc.version,action:'review_accept',confirmed:true});
 assert.equal(reviewed.version,4);
 const d2=await draftOn(m2.id,m2v);
 await assert.rejects(documentAct(env,chair,{id:d2.id,version:d2.version,action:'assign_review',reviewer_id:cap.actor.id,confirmed:true}),{status:409});
 assert.equal(DB.native.prepare('SELECT state FROM documents WHERE id=?').get(d2.id).state,'submitted');
 assert.equal(DB.native.prepare('SELECT count(*) n FROM documents WHERE id=? AND reviewer_id IS NOT NULL').get(d2.id).n,0);

 // A dual account's player-authored draft and report must remain in player identity.
 const playerAgain=await perform('/api/auth/identity',{identity:'player'},env,capAdmin,capAdminCookie);
 const playerCookie=cookieOf(playerAgain),asPlayer=await actorOfCookie(playerCookie,env);
 const playerDraft=await documentSave(env,asPlayer,{kind:'report',title:'仅选手身份文书',body:{summary:'合成测试'},match_id:m2.id,match_version:m2v});
 env.OA_STAFF_CASES_ENABLED='1';DB.native.exec('UPDATE oa_phase2_control SET staff_cases_enabled=1 WHERE singleton=1');
 const report=await staffCasesAct(env,asPlayer,{action:'report',match_id:m2.id,match_version:m2v,subject_id:adm.actor.id,facts:'合成内部报告',confirmed:true});
 assert((await staffCasesList(env,asPlayer,m2.id)).own_reports.some(row=>row.id===report.id));
 const adminAgain=await perform('/api/auth/identity',{identity:'admin'},env,asPlayer,playerCookie);
 capAdminCookie=cookieOf(adminAgain);capAdmin=await actorOfCookie(capAdminCookie,env);
 await assert.rejects(documentAct(env,capAdmin,{id:playerDraft.id,version:playerDraft.version,action:'submit',confirmed:true}),{status:409});
 assert.equal(DB.native.prepare('SELECT state FROM documents WHERE id=?').get(playerDraft.id).state,'draft');
 assert(!(await documentList(env,capAdmin)).some(row=>row.id===playerDraft.id));
 await assert.rejects(documentDetail(env,capAdmin,playerDraft.id),{status:404});
 assert(!(await staffCasesList(env,capAdmin,m2.id)).cases.some(row=>row.id===report.id));
 // Revocation ends every session and removes the dual identity immediately.
 const cur=DB.native.prepare('SELECT version,epoch FROM people WHERE id=?').get(cap.actor.id);
 const revoke=await perform('/api/person/admin',{id:cap.actor.id,version:cur.version,grant:false},env,chair);
 assert.deepEqual(revoke.body,{id:cap.actor.id,version:cur.version+1,admin_grant:0});
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(cap.actor.id).n,0);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(cap.actor.id).n,0);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_session_identities').get().n,0);
 assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='admin_grant.revoke' AND target=?").get(cap.actor.id).n,1);
 await assert.rejects(actorOfCookie(capAdminCookie,env));
 await assert.rejects(actorOfCookie(capBackCookie,env));
 const after=await perform('/api/auth/login',{key:cap.key},env);
 assert.deepEqual(Object.keys(after.body.user).sort(),['alias','enabled','id','role','team_id','version']);
 assert.equal(after.body.user.role,'captain');
 const afterActor=await actorOfCookie(cookieOf(after),env);
 assert.equal(afterActor.admin_grant,0);
 await assert.rejects(perform('/api/auth/identity',{identity:'admin'},env,afterActor,cookieOf(after)),{status:403});
 await assert.rejects(documentSave(env,afterActor,{...notice,match_id:m1.id,match_version:m1v}),{status:403});
 await assert.rejects(perform('/api/person/admin',{id:cap.actor.id,version:cur.version+1,grant:false},env,chair),{status:409});

 // Trigger cleanup: role changes, disabling and team removal all drop the grant.
 const mem=await redeem('甲队队员','member',teamA);
 const memGrant=await perform('/api/person/admin',{id:mem.actor.id,version:mem.actor.version,grant:true},env,chair);
 assert.equal(memGrant.body.admin_grant,1);
 const memRow=DB.native.prepare('SELECT version FROM people WHERE id=?').get(mem.actor.id);
 await perform('/api/person/update',{id:mem.actor.id,version:memRow.version,role:'admin',team_id:null,enabled:true},env,chair);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(mem.actor.id).n,0);
 assert.equal(DB.native.prepare('SELECT role FROM people WHERE id=?').get(mem.actor.id).role,'admin');

 const mem2=await redeem('甲队队员二','member',teamA);
 await perform('/api/person/admin',{id:mem2.actor.id,version:mem2.actor.version,grant:true},env,chair);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(mem2.actor.id).n,1);
 const mem2Row=DB.native.prepare('SELECT version FROM people WHERE id=?').get(mem2.actor.id);
 await perform('/api/person/update',{id:mem2.actor.id,version:mem2Row.version,role:'member',team_id:teamA,enabled:false},env,chair);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_admin_grants WHERE person_id=?').get(mem2.actor.id).n,0);
 const disabledVersion=DB.native.prepare('SELECT version FROM people WHERE id=?').get(mem2.actor.id).version;
 await assert.rejects(perform('/api/person/admin',{id:mem2.actor.id,version:disabledVersion,grant:true},env,chair),{status:409});
});

test('registration mode: short dual sessions inherit lifetime and admin-only fallback cannot re-enter player identity',async()=>{
 const DB=await createTestDb({phase2:true});
 const MAIN='https://example-project.supabase.invalid';
 const subject='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const teamUuid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const registration={season:'2027-spring',team_id:teamUuid,team_name:'2027 甲队',role:'captain',alias:'队长甲'};
 const env={DB,OA_BOOTSTRAP_SECRET:'b'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_REGISTRATION_AUTH_ENABLED:'1'};
 const jwt=s=>'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:MAIN+'/auth/v1',sub:s,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
 const subjectOf=opts=>JSON.parse(Buffer.from(opts.headers.Authorization.split(' ')[1].split('.')[1],'base64url').toString()).sub;
 let upstreamRegistration=registration;
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(u,opts={})=>{
  const url=new URL(u);assert.equal(url.origin,MAIN);
  if(url.pathname==='/auth/v1/user')return Response.json({id:subjectOf(opts)});
  if(url.pathname==='/rest/v1/site_accounts')return Response.json([{user_id:subjectOf(opts)}]);
  if(url.pathname==='/rest/v1/rpc/pkc_oa_registration_identity_v1')return Response.json(upstreamRegistration);
  throw Error('unexpected upstream '+url.pathname);
 };
 try{
  const boot=await perform('/api/auth/bootstrap',{secret:env.OA_BOOTSTRAP_SECRET,alias:'主席'},env);
  const chair=await actorOfCookie(cookieOf(boot),env);
  const first=await mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null);
  assert.equal(first.status,200);assert.equal(first.body.user.role,'captain');assert.equal(first.body.user.team_id,'spring27:'+teamUuid);
  assert.equal(first.body.user.dual,undefined);
  const firstCookie=cookieOf(first);
  const firstActor=await actorOfCookie(firstCookie,env);
  const firstSession=DB.native.prepare('SELECT created_at,expires_at FROM sessions WHERE hash=?').get(firstActor.session_hash);
  const lifetime=Date.parse(firstSession.expires_at)-Date.parse(firstSession.created_at);
  assert(lifetime>0&&lifetime<=900000,'registration-mode player session must be short lived');
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='registration_login' AND target=?").get(firstActor.id).n,1);
  assert.equal(DB.native.prepare('SELECT external_provider FROM people WHERE id=?').get(firstActor.id).external_provider,'hkul-main');

  const grant=await perform('/api/person/admin',{id:firstActor.id,version:firstActor.version,grant:true},env,chair);
  assert.equal(grant.body.admin_grant,1);
  await assert.rejects(actorOfCookie(firstCookie,env));

  const second=await mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null);
  assert.equal(second.status,200);assert.equal(second.body.user.role,'captain');
  assert.equal(second.body.user.dual,true);assert.equal(second.body.user.active_identity,'player');
  assert.match(second.cookie,/Max-Age=(\d+)/);
  assert(Number(/Max-Age=(\d+)/.exec(second.cookie)[1])<=900);
  const baseCookie=cookieOf(second);
  const baseActor=await actorOfCookie(baseCookie,env);
  assert.equal(baseActor.active_role,'base');assert.equal(baseActor.admin_grant,1);
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='main_login' AND target=?").get(baseActor.id).n,1);

  const sw=await perform('/api/auth/identity',{identity:'admin'},env,baseActor,baseCookie);
  const adminCookie=cookieOf(sw);
  const adminActor=await actorOfCookie(adminCookie,env);
  assert.equal(adminActor.role,'admin');assert.equal(adminActor.team_id,null);assert.equal(adminActor.active_role,'admin');assert.equal(adminActor.own_team_id,'spring27:'+teamUuid);
  const adminSession=DB.native.prepare('SELECT created_at,expires_at FROM sessions WHERE hash=?').get(adminActor.session_hash);
  const adminLife=Date.parse(adminSession.expires_at)-Date.parse(adminSession.created_at);
  assert(adminLife>0&&adminLife<=900000,'switched admin session must inherit short lifetime');
  assert.match(sw.cookie,/Max-Age=(\d+)/);assert(Number(/Max-Age=(\d+)/.exec(sw.cookie)[1])<=900);
  await assert.rejects(actorOfCookie(baseCookie,env));
  assert.equal(DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(adminActor.id).n,1);
  assert.equal(DB.native.prepare('SELECT active_role FROM oa_session_identities WHERE session_hash=?').get(adminActor.session_hash).active_role,'admin');

  const back=await perform('/api/auth/identity',{identity:'player'},env,adminActor,adminCookie);
  const playerCookie=cookieOf(back);
  const playerActor=await actorOfCookie(playerCookie,env);
  assert.equal(playerActor.role,'captain');assert.equal(playerActor.team_id,'spring27:'+teamUuid);assert.equal(playerActor.active_role,'base');
  await assert.rejects(actorOfCookie(adminCookie,env));
  assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_session_identities').get().n,0);

  // Upstream registration disappears: sessions are revoked by version bump and only
  // the independent admin identity is re-issued, without an epoch bump.
  const before=DB.native.prepare('SELECT version,epoch FROM people WHERE id=?').get(playerActor.id);
  upstreamRegistration=null;
  const third=await mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null);
  assert.equal(third.status,200);
  assert.equal(third.body.user.role,'admin');assert.equal(third.body.user.team_id,null);
  assert.equal(third.body.user.dual,true);assert.equal(third.body.user.active_identity,'admin');
  assert.equal(third.body.user.player_role,'captain');assert.equal(third.body.user.player_team_id,'spring27:'+teamUuid);
  const adminOnlyCookie=cookieOf(third);
  const adminOnly=await actorOfCookie(adminOnlyCookie,env);
  assert.equal(adminOnly.role,'admin');assert.equal(adminOnly.active_role,'admin');assert.equal(adminOnly.own_team_id,'spring27:'+teamUuid);
  const after=DB.native.prepare('SELECT version,epoch FROM people WHERE id=?').get(playerActor.id);
  assert.equal(after.version,before.version+1);assert.equal(after.epoch,before.epoch);
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='registration_revoke_missing' AND target=?").get(playerActor.id).n,1);
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='main_login_admin' AND target=?").get(playerActor.id).n,1);
  assert.equal(DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(playerActor.id).n,1);
  assert.equal(DB.native.prepare('SELECT active_role FROM oa_session_identities WHERE session_hash=?').get(adminOnly.session_hash).active_role,'admin');
  await assert.rejects(actorOfCookie(playerCookie,env));

  // The admin-only fallback session cannot switch back into player identity.
  const switches=DB.native.prepare("SELECT count(*) n FROM audit WHERE action='identity_switch' AND target=?").get(playerActor.id).n;
  await assert.rejects(perform('/api/auth/identity',{identity:'player'},env,adminOnly,adminOnlyCookie),{status:403});
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='identity_switch' AND target=?").get(playerActor.id).n,switches);
  assert.equal((await actorOfCookie(adminOnlyCookie,env)).role,'admin');
  await assert.rejects(perform('/api/auth/identity',{identity:'admin'},env,adminOnly,adminOnlyCookie),/当前已是该身份/);

  // Registration returns: a fresh main login restores player identity and switching.
  upstreamRegistration=registration;
  const fourth=await mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null);
  assert.equal(fourth.status,200);assert.equal(fourth.body.user.role,'captain');assert.equal(fourth.body.user.active_identity,'player');
  const fourthCookie=cookieOf(fourth);
  const fourthActor=await actorOfCookie(fourthCookie,env);
  assert.equal(DB.native.prepare("SELECT count(*) n FROM audit WHERE action='main_login' AND target=?").get(fourthActor.id).n,2);
  await assert.rejects(actorOfCookie(adminOnlyCookie,env));
  const fourthAdmin=await perform('/api/auth/identity',{identity:'admin'},env,fourthActor,fourthCookie);
  const fourthAdminActor=await actorOfCookie(cookieOf(fourthAdmin),env);
  assert.equal(fourthAdminActor.role,'admin');
  const fourthBack=await perform('/api/auth/identity',{identity:'player'},env,fourthAdminActor,cookieOf(fourthAdmin));
  assert.equal((await actorOfCookie(cookieOf(fourthBack),env)).role,'captain');

  // Revoking the grant removes the admin fallback; lost registration then refuses.
  const current=DB.native.prepare('SELECT version FROM people WHERE id=?').get(playerActor.id);
  await perform('/api/person/admin',{id:playerActor.id,version:current.version,grant:false},env,chair);
  upstreamRegistration=null;
  await assert.rejects(mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null),{status:403});
  assert.equal(DB.native.prepare('SELECT count(*) n FROM sessions WHERE person_id=?').get(playerActor.id).n,0);

  // Without a grant, a valid player login cannot switch to admin.
  upstreamRegistration=registration;
  const sixth=await mainAuthAction('/api/auth/main/login',{accessToken:jwt(subject)},env,null);
  assert.equal(sixth.status,200);assert.equal(sixth.body.user.dual,undefined);assert.equal(sixth.body.user.role,'captain');
  const sixthActor=await actorOfCookie(cookieOf(sixth),env);
  await assert.rejects(perform('/api/auth/identity',{identity:'admin'},env,sixthActor,cookieOf(sixth)),{status:403});
 }finally{globalThis.fetch=originalFetch;}
});
