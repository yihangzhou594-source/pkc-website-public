import {err,now,one,stmt,batch,guard,anonymousGuard,id,token,digest,privateText,validUuid,activePredicate,participationEnabled,participationActiveSql,participationTeamActive} from './common.mjs';
import {newSession,signedIn,sessionStatements,rememberEnabled,rememberedIdentity,REMEMBER_SECONDS} from './auth.mjs';

const URL_MAIN='https://example-project.supabase.invalid';
const PROVIDER='hkul-main';
const refuse=()=>{throw err('未能确认主站身份或尚未获工作台授权。',403)};
function decode(segment){try{return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(segment.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))))}catch{return null}}
function publicKey(key){
 if(typeof key!=='string'||key.length>4096)return false;
 if(/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key))return true;
 const parts=key.split('.');if(parts.length!==3)return false;
 const p=decode(parts[1]);return p?.role==='anon'&&p?.ref==='example-project';
}
export function mainConfig(env){
 if(env.OA_MAIN_AUTH_ENABLED!=='1')throw err('主站登录尚未开放。',env.OA_REGISTRATION_AUTH_ENABLED==='1'?503:404);
 if(!publicKey(env.OA_MAIN_PUBLIC_KEY))throw err('主站认证尚未配置。',503);
 return {url:URL_MAIN,publicKey:env.OA_MAIN_PUBLIC_KEY,registrationAuth:env.OA_REGISTRATION_AUTH_ENABLED==='1',bridgeEnabled:env.OA_MAIN_BRIDGE_ENABLED==='1',chairCardReview:env.OA_CARD_CHAIR_REVIEW_ENABLED==='1',rememberEnabled:rememberEnabled(env)};
}
async function upstream(path,key,accessToken,method='GET'){
 try{
  const result=await fetch(URL_MAIN+path,{method,headers:{apikey:key,Authorization:'Bearer '+accessToken,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:'{}'}:{}),redirect:'manual',signal:AbortSignal.timeout(8000)});
  if(result.redirected)throw err('主站认证暂时无法使用。',503);
  if(result.status===401||result.status===403)refuse();
  if(!result.ok)throw err('主站认证暂时无法使用。',503);
  return await result.json();
 }catch(e){if(e?.status)throw e;throw err('主站认证暂时无法使用。',503)}
}
export async function verifiedIdentity(payload,env,{requireSiteAccount=true}={}){
 const {publicKey:key}=mainConfig(env);
 if(!payload||Object.keys(payload).length!==1||typeof payload.accessToken!=='string')throw err('登录请求格式不正确。');
 const access=payload.accessToken;
 if(access.length>12000||!/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(access))refuse();
 const claims=decode(access.split('.')[1]);const ts=Math.floor(Date.now()/1000);
 // Decoded claims ONLY reject obvious bad requests. /auth/v1/user proves token validity.
 if(claims?.iss!==URL_MAIN+'/auth/v1'||!validUuid(claims?.sub)||claims.is_anonymous===true||claims?.role!=='authenticated'||!Number.isSafeInteger(claims?.exp)||claims.exp<=ts+5)refuse();
 const user=await upstream('/auth/v1/user',key,access);
 if(!validUuid(user?.id)||user.is_anonymous===true||user.id!==claims.sub)refuse();
 // Closure tombstones are permanent even if intake is later switched off. Prior installations without the additive table keep their baseline behavior.
 if(await one(env.DB,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_account_closures'")){if(await one(env.DB,'SELECT 1 FROM oa_account_closures WHERE subject=?',user.id))refuse();}
 else if(env.OA_ACCOUNT_CLOSURE_ENABLED==='1')refuse();
 if(!requireSiteAccount)return {subject:user.id,expiry:claims.exp,access,key};
 // Query only the verified caller's opaque id under the caller's own RLS.
 const records=await upstream('/rest/v1/site_accounts?select=user_id&user_id=eq.'+encodeURIComponent(user.id),key,access);
 if(!Array.isArray(records)||records.length!==1||records[0]?.user_id!==user.id)refuse();
 return {subject:user.id,expiry:claims.exp,access,key};
}
async function checkChair(person,verified){
 if(person.role==='chair'&&(await upstream('/rest/v1/rpc/is_current_user_admin',verified.key,verified.access,'POST'))!==true)refuse();
}
const canonical='id,alias,role,team_id,enabled,version,epoch';
const canonicalWithGrant=`${canonical},(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=people.id) AS admin_grant`;
async function link(payload,env,actor){
 if(!actor)throw err('请先登录既有 OA 账号。',401);
 if(env.OA_REGISTRATION_AUTH_ENABLED==='1'&&['captain','member'].includes(actor.role))refuse();
 const db=env.DB,v=await verifiedIdentity(payload,env),at=now();
 await checkChair(actor,v);
 // Existing authenticated account plus fresh upstream proof; unique id and immutable binding.
 const p=await one(db,'SELECT external_provider,external_subject FROM people WHERE id=?',actor.id);
 if(p?.external_provider!==null||p?.external_subject!==null)throw err('此工作台账号已经关联，请联系主席核对。',409);
 await batch(db,[guard(db,actor,'link_main_identity',actor.id,'EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider IS NULL AND external_subject IS NULL) AND NOT EXISTS(SELECT 1 FROM people WHERE external_provider=? AND external_subject=?)',[actor.id,PROVIDER,v.subject],at),
 stmt(db,'UPDATE people SET external_provider=?,external_subject=?,version=version+1,updated_at=? WHERE id=? AND external_provider IS NULL AND external_subject IS NULL',PROVIDER,v.subject,at,actor.id)]);
 return {body:{linked:true},status:200};
}
const mainSignedIn=(env,person,raw,age,active='base')=>signedIn(person,raw,undefined,age,active,rememberEnabled(env)?REMEMBER_SECONDS:age);
const acceptedTeamId=team=>'spring27:'+team;
function sessionAge(v){const age=Math.min(900,v.expiry-Math.ceil(Date.now()/1000)-1);if(age<5)refuse();return age}
async function registration(v){
 const r=await upstream('/rest/v1/rpc/pkc_oa_registration_identity_v1',v.key,v.access,'POST');
 if(r===null)return null;
 if(!r||r.season!=='2027-spring'||!validUuid(r.team_id)||!['captain','member'].includes(r.role))refuse();
 try{return {team_id:acceptedTeamId(r.team_id),team_name:privateText(r.team_name,40),role:r.role,alias:privateText(r.alias,40)};}catch{refuse()}
}
async function historicalParticipation(v,env){
 if(!participationEnabled(env))return null;
 const key=await digest('pkc-roster-v1\0'+'2027-spring'+'\0'+v.subject.toLowerCase());
 return one(env.DB,"SELECT 'spring27:'||m.team_id AS team_id,t.name AS team_name,m.role,m.alias FROM oa_accepted_roster_members m JOIN oa_accepted_roster_teams t ON t.team_id=m.team_id AND t.season=m.season WHERE m.season='2027-spring' AND m.subject_key=?",key);
}
const playerProof=env=>participationEnabled(env)?' AND '+participationActiveSql('?'):'';
const playerArgs=(env,team)=>participationEnabled(env)?[team]:[];
async function availableAlias(db,alias){
 if(!await one(db,'SELECT id FROM people WHERE alias=? COLLATE NOCASE',alias))return alias;
 return alias.slice(0,28)+' · '+token().slice(0,8);
}
async function externalPerson(db,{alias,role,team_id},subject,at,age,active='base'){
 const person={id:id(),alias,role,team_id,enabled:1,version:1,epoch:1,admin_grant:0};
 const keyHash=await digest(token()); // No independent password/key generated for automatically provisioned accounts.
 const insert=stmt(db,'INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',person.id,alias,role,team_id,1,1,1,keyHash,PROVIDER,subject,at,at);
 const session=await newSession(db,person,at,age,active);return {person,insert,session};
}
const newIdentityProof='NOT EXISTS(SELECT 1 FROM people WHERE external_provider=? AND external_subject=?) AND NOT EXISTS(SELECT 1 FROM people WHERE alias=? COLLATE NOCASE)';
async function provisionTeam(v,env){
 const db=env.DB,r=await registration(v);if(!r||!await participationTeamActive(env,r.team_id))refuse();
 const alias=await availableAlias(db,r.alias),at=now(),age=sessionAge(v),x=await externalPerson(db,{alias,role:r.role,team_id:r.team_id},v.subject,at,age);
 const teamProof='EXISTS(SELECT 1 FROM teams WHERE id=? AND name=? COLLATE BINARY) AND (?<>\'captain\' OR NOT EXISTS(SELECT 1 FROM people WHERE team_id=? AND role=\'captain\' AND enabled=1))';
 await batch(db,[stmt(db,'INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?) ON CONFLICT(id) DO NOTHING',r.team_id,r.team_name,at,at),
 anonymousGuard(db,'registration_login',x.person.id,newIdentityProof+' AND '+teamProof+playerProof(env),[PROVIDER,v.subject,alias,r.team_id,r.team_name,r.role,r.team_id,...playerArgs(env,r.team_id)],at),x.insert,...sessionStatements(x.session)]);
 return mainSignedIn(env,x.person,x.session.raw,age);
}
// Preserve the existing invited administrator's person id and independent
// administration authorization. On authoritative accepted registration, switch
// the base row to its actual team role, and represent the prior admin right by
// the separate grant. Never infer player status from a user-supplied team/role.
async function attachRegisteredAdmin(v,env,p,r,forceAdmin=false){
 const db=env.DB,at=now(),age=sessionAge(v);
 const existingChair=await one(db,"SELECT id FROM people WHERE role='chair' AND enabled=1");
 if(!existingChair)refuse();
 const converted={...p,role:r.role,team_id:r.team_id,version:p.version+1,epoch:p.epoch+1,admin_grant:1};
 const adminOnly=forceAdmin||!await participationTeamActive(env,r.team_id),active=adminOnly?'admin':'base';
 const session=await newSession(db,converted,at,age,active);
 const proof="EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider=? AND external_subject=? AND enabled=1 AND version=? AND epoch=? AND role='admin' AND team_id IS NULL) AND EXISTS(SELECT 1 FROM people WHERE id=? AND enabled=1 AND role='chair') AND NOT EXISTS(SELECT 1 FROM oa_admin_grants WHERE person_id=?) AND EXISTS(SELECT 1 FROM teams WHERE id=? AND name=? COLLATE BINARY) AND (?<>'captain' OR NOT EXISTS(SELECT 1 FROM people WHERE role='captain' AND enabled=1 AND team_id=?))";
 await batch(db,[stmt(db,'INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?) ON CONFLICT(id) DO NOTHING',r.team_id,r.team_name,at,at),
  anonymousGuard(db,adminOnly?'main_login_admin':'registration_login',p.id,proof+(adminOnly?'':playerProof(env)),[p.id,PROVIDER,v.subject,p.version,p.epoch,existingChair.id,p.id,r.team_id,r.team_name,r.role,r.team_id,...(adminOnly?[]:playerArgs(env,r.team_id))],at),
  stmt(db,"UPDATE people SET role=?,team_id=?,version=version+1,epoch=epoch+1,updated_at=? WHERE id=? AND version=? AND epoch=? AND role='admin' AND team_id IS NULL",r.role,r.team_id,at,p.id,p.version,p.epoch),
  stmt(db,'INSERT INTO oa_admin_grants(person_id,granted_by,granted_at) VALUES(?,?,?)',p.id,existingChair.id,at),
  // Old crew assignments, reviewer proofs, and independent card operator grants
  // are pinned to the prior epoch. They must be re-evaluated for conflicts.
  stmt(db,'DELETE FROM oa_session_identities WHERE session_hash IN (SELECT hash FROM sessions WHERE person_id=?)',p.id),
  stmt(db,'DELETE FROM sessions WHERE person_id=?',p.id),...sessionStatements(session)]);
 return mainSignedIn(env,{...converted,player_access_blocked:adminOnly},session.raw,age,active);
}
async function redeemAdminMain(v,env,inviteToken){
 if(typeof inviteToken!=='string'||!/^[a-f0-9]{64}$/.test(inviteToken))refuse();
 const db=env.DB,at=now(),hash=await digest(inviteToken);
 const inv=await one(db,"SELECT i.id,i.alias,i.version,i.created_by FROM invites i JOIN people q ON q.id=i.created_by WHERE i.token_hash=? AND i.role='admin' AND i.team_id IS NULL AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND i.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND q.role='chair' AND q.enabled=1",hash,at);
 if(!inv)refuse();
 const registered=await registration(v),r=registered||await historicalParticipation(v,env),age=sessionAge(v),adminOnly=!!r&&(!registered||!await participationTeamActive(env,r.team_id)),active=adminOnly?'admin':'base',x=await externalPerson(db,{alias:inv.alias,role:r?.role??'admin',team_id:r?.team_id??null},v.subject,at,age,active);
 const proof="EXISTS(SELECT 1 FROM invites i JOIN people q ON q.id=i.created_by WHERE i.id=? AND i.token_hash=? AND i.version=? AND i.role='admin' AND i.team_id IS NULL AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND i.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND q.role='chair' AND q.enabled=1) AND "+newIdentityProof;
 const teamProof="EXISTS(SELECT 1 FROM teams WHERE id=? AND name=? COLLATE BINARY) AND (?<>'captain' OR NOT EXISTS(SELECT 1 FROM people WHERE role='captain' AND enabled=1 AND team_id=?))";
 await batch(db,[...(r?[stmt(db,'INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?) ON CONFLICT(id) DO NOTHING',r.team_id,r.team_name,at,at)]:[]),
 anonymousGuard(db,'redeem_main_admin_invite',x.person.id,proof+(r?' AND '+teamProof+(adminOnly?'':playerProof(env)):''),[inv.id,hash,inv.version,at,PROVIDER,v.subject,inv.alias,...(r?[r.team_id,r.team_name,r.role,r.team_id,...(adminOnly?[]:playerArgs(env,r.team_id))]:[])],at),x.insert,
 ...(r?[stmt(db,'INSERT INTO oa_admin_grants(person_id,granted_by,granted_at) VALUES(?,?,?)',x.person.id,inv.created_by,at),anonymousGuard(db,adminOnly?'main_login_admin':'registration_login',x.person.id,"EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider=? AND external_subject=? AND role=? AND team_id=? AND enabled=1)",[x.person.id,PROVIDER,v.subject,r.role,r.team_id],at)]:[]),
 stmt(db,'UPDATE invites SET used_at=?,version=version+1 WHERE id=? AND version=?',at,inv.id,inv.version),...sessionStatements(x.session)]);
 return mainSignedIn(env,{...x.person,admin_grant:r?1:0,player_access_blocked:adminOnly},x.session.raw,age,active);
}
// Revoke only after a verified identity and an unambiguous response from the
// caller's own registration RPC. Never turn a transport or schema error into revocation.
async function invalidateTeamSessions(db,p,subject,reason){
 const at=now(),proof='EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider=? AND external_subject=? AND role=? AND team_id=? AND enabled=1 AND version=? AND epoch=?)';
 await batch(db,[
  anonymousGuard(db,'registration_revoke_'+reason,p.id,proof,[p.id,PROVIDER,subject,p.role,p.team_id,p.version,p.epoch],at),
  stmt(db,'UPDATE people SET version=version+1,updated_at=? WHERE id=?',at,p.id),
  stmt(db,'DELETE FROM oa_session_identities WHERE session_hash IN (SELECT hash FROM sessions WHERE person_id=?)',p.id),
  stmt(db,'DELETE FROM sessions WHERE person_id=?',p.id)
 ]);
}
async function login(payload,env){
 const auto=env.OA_REGISTRATION_AUTH_ENABLED==='1';
 if(!payload||typeof payload!=='object'||Object.keys(payload).some(k=>k!=='accessToken'&&!(auto&&k==='inviteToken')))throw err('登录请求格式不正确。');
 if(Object.hasOwn(payload,'inviteToken')&&(typeof payload.inviteToken!=='string'||!payload.inviteToken))throw err('邀请码格式不正确。');
 const db=env.DB,v=await verifiedIdentity({accessToken:payload.accessToken},env,{requireSiteAccount:!auto||!!payload.inviteToken});
 const p=await one(db,`SELECT ${canonicalWithGrant} FROM people WHERE external_provider=? AND external_subject=?`,PROVIDER,v.subject);
 if(!p){if(!auto)refuse();if(payload.inviteToken)return redeemAdminMain(v,env,payload.inviteToken);return provisionTeam(v,env);}
 if(!p.enabled)refuse();
 if(payload.inviteToken)throw err('此官网账号已具备 OA 身份，请主席调整权限。',409);
 if(auto&&p.role==='admin'){const r=await registration(v);if(r)return attachRegisteredAdmin(v,env,p,r);const historical=await historicalParticipation(v,env);if(historical)return attachRegisteredAdmin(v,env,p,historical,true);}

 let proof='EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider=? AND external_subject=? AND enabled=1 AND version=? AND epoch=? AND role=? AND team_id IS ?)';
 const args=[p.id,PROVIDER,v.subject,p.version,p.epoch,p.role,p.team_id];
 if(auto&&['captain','member'].includes(p.role)){
  const r=await registration(v);
  if(!r||r.role!==p.role||r.team_id!==p.team_id||!await participationTeamActive(env,p.team_id)){
   const reason=!r?'missing':r.team_id!==p.team_id?'team':r.role!==p.role?'role':'participation';
   await invalidateTeamSessions(db,p,v.subject,reason);
   if(Number(p.admin_grant)!==1)refuse();
   // The player authorisation is revoked, but the independent admin grant
   // remains: issue only an admin-active session after refreshing the epoch.
   const fresh=await one(db,`SELECT ${canonicalWithGrant} FROM people WHERE id=? AND external_provider=? AND external_subject=? AND enabled=1`,p.id,PROVIDER,v.subject);
   if(!fresh||Number(fresh.admin_grant)!==1||!['captain','member'].includes(fresh.role))refuse();
   const adminProof="EXISTS(SELECT 1 FROM people WHERE id=? AND external_provider=? AND external_subject=? AND enabled=1 AND version=? AND epoch=? AND role IN ('captain','member') AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=people.id))";
   const adminArgs=[fresh.id,PROVIDER,v.subject,fresh.version,fresh.epoch];
   const adminAge=sessionAge(v),adminAt=now();
   const adminSession=await newSession(db,fresh,adminAt,adminAge,'admin');
   await batch(db,[anonymousGuard(db,'main_login_admin',fresh.id,adminProof,adminArgs,adminAt),...sessionStatements(adminSession)]);
   return mainSignedIn(env,{...fresh,player_access_blocked:participationEnabled(env)},adminSession.raw,adminAge,'admin');
  }
  const teamProof='EXISTS(SELECT 1 FROM teams WHERE id=? AND name=? COLLATE BINARY)';
  if(!await one(db,'SELECT id FROM teams WHERE id=? AND name=? COLLATE BINARY',p.team_id,r.team_name))refuse();
  proof+=' AND '+teamProof+playerProof(env);args.push(p.team_id,r.team_name,...playerArgs(env,p.team_id));
 }
 await checkChair(p,v);
 const age=sessionAge(v),at=now();
 const session=await newSession(db,p,at,age);
 // A fresh verified login is a player/base login: retire any earlier
 // admin-only fallback session so it cannot later switch into player scope.
 await batch(db,[anonymousGuard(db,'main_login',p.id,proof,args,at),
  stmt(db,"DELETE FROM sessions WHERE person_id=? AND hash IN (SELECT session_hash FROM oa_session_identities WHERE active_role='admin')",p.id),
  stmt(db,'DELETE FROM oa_session_identities WHERE NOT EXISTS (SELECT 1 FROM sessions s WHERE s.hash=oa_session_identities.session_hash)'),
  ...sessionStatements(session)]);
 return mainSignedIn(env,p,session.raw,age);
}
async function activeReviewActor(env,actor){
 if(env.OA_MAIN_BRIDGE_ENABLED!=='1')throw err('官网身份续验暂未开放。',404);
 if(!actor||!['chair','admin'].includes(actor.role)||actor.main_linked!==1||!validUuid(actor.subject))refuse();
 const active=activePredicate(actor);
 if(!await one(env.DB,`SELECT 1 AS valid FROM people WHERE id=? AND external_provider=? AND external_subject=? AND ${active.sql}`,actor.id,PROVIDER,actor.subject,...active.params))refuse();
}
async function reviewChallenge(payload,env,actor){
 await activeReviewActor(env,actor);
 if(!payload||Object.keys(payload).length!==1||typeof payload.state!=='string'||!/^[a-f0-9]{64}$/.test(payload.state))throw err('身份续验请求格式不正确。');
 return {body:{accountProof:await digest('pkc-oa-review|'+payload.state+'|'+actor.subject)},status:200};
}
async function reviewProof(payload,env,actor){
 await activeReviewActor(env,actor);
 const verified=await verifiedIdentity(payload,env,{requireSiteAccount:env.OA_REGISTRATION_AUTH_ENABLED!=='1'});
 if(verified.subject!==actor.subject)refuse();
 await checkChair(actor,verified);
 await activeReviewActor(env,actor);
 return {body:{ok:true,expiresAt:Math.min(verified.expiry,Math.floor(Date.now()/1000)+300)},status:200};
}
// Revalidate the same existing cookie and main subject; no new account, role,
// invite, or session can be created by the silent renewal endpoint.
async function sessionChallenge(payload,env,request){
 const row=await rememberedIdentity(request,env);if(!payload||Object.keys(payload).length!==1||typeof payload.state!=='string'||!/^[a-f0-9]{64}$/.test(payload.state))throw err('身份续验请求格式不正确。');
 return {body:{accountProof:await digest('pkc-oa-review|'+payload.state+'|'+row.subject)},status:200};
}
async function sessionRenew(payload,env,request){
 const row=await rememberedIdentity(request,env),v=await verifiedIdentity(payload,env,{requireSiteAccount:env.OA_REGISTRATION_AUTH_ENABLED!=='1'});if(v.subject!==row.subject)refuse();
 await checkChair(row,v);
 let teamCheck='',teamArgs=[];
 if(env.OA_REGISTRATION_AUTH_ENABLED==='1'&&['captain','member'].includes(row.role)){
  if(row.active_role==='admin'){if(Number(row.admin_grant)!==1)refuse();teamCheck=' AND EXISTS(SELECT 1 FROM oa_admin_grants WHERE person_id=p.id)';}
  else{const r=await registration(v);if(!r||r.role!==row.role||r.team_id!==row.team_id||!await participationTeamActive(env,row.team_id))refuse();teamCheck=' AND EXISTS(SELECT 1 FROM teams WHERE id=? AND name=? COLLATE BINARY)'+playerProof(env);teamArgs=[row.team_id,r.team_name,...playerArgs(env,row.team_id)];}
 }else if(env.OA_REGISTRATION_AUTH_ENABLED==='1'&&row.role==='admin'&&(await registration(v)||await historicalParticipation(v,env))){refuse();}
 const at=now(),age=Math.min(sessionAge(v),Math.floor((Date.parse(row.issued)+REMEMBER_SECONDS*1000-Date.now())/1000));if(age<5)refuse();
 const expires=new Date(Date.parse(at)+age*1000).toISOString(),proof="EXISTS(SELECT 1 FROM sessions s JOIN people p ON p.id=s.person_id LEFT JOIN oa_session_identities si ON si.session_hash=s.hash WHERE s.hash=? AND s.created_at=? AND p.id=? AND p.enabled=1 AND s.epoch=p.epoch AND p.epoch=? AND p.version=? AND p.external_provider=? AND p.external_subject=? AND p.role=? AND p.team_id IS ? AND COALESCE(si.active_role,'base')=?"+teamCheck+')';
 await batch(env.DB,[anonymousGuard(env.DB,'main_session_renew',row.id,proof,[row.session_hash,row.issued,row.id,row.epoch,row.version,PROVIDER,row.subject,row.role,row.team_id,row.active_role,...teamArgs],at),stmt(env.DB,'UPDATE sessions SET expires_at=? WHERE hash=?',expires,row.session_hash)]);
 return {body:{ok:true,expiresAt:Math.floor(Date.parse(expires)/1000),proofExpiresAt:Math.min(v.expiry,Math.floor(Date.now()/1000)+300)},status:200};
}
export async function mainAuthAction(path,payload,env,actor,request){
 mainConfig(env);
 if(path==='/api/auth/main/session-challenge')return sessionChallenge(payload,env,request);
 if(path==='/api/auth/main/session-renew')return sessionRenew(payload,env,request);
 if(path==='/api/auth/main/review-challenge')return reviewChallenge(payload,env,actor);
 if(path==='/api/auth/main/review-proof')return reviewProof(payload,env,actor);
 if(path==='/api/auth/main/link')return link(payload,env,actor);
 if(path==='/api/auth/main/login')return login(payload,env);
 throw err('接口不存在。',404);
}
