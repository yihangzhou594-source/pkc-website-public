import {err, now, id, token, digest, text, privateText, int, one, stmt, batch, guard, anonymousGuard, publicUser,registrationMode,registeredTeam,validUuid,participationEnabled,participationActiveSql,participationTeamActive} from './common.mjs';

// Opaque bearer tokens, never placed in URL, audit, logs, or localStorage.
const CREDENTIAL=/^[a-f0-9]{64}$/;
const COOKIE='__Host-pkc_oa';
const SESSION_SECONDS=12*60*60;
export const REMEMBER_SECONDS=7*24*60*60;
export const rememberEnabled=env=>env.OA_PERSISTENT_SESSION_ENABLED==='1'&&env.OA_MAIN_BRIDGE_ENABLED==='1';
const INVITE_SECONDS=24*60*60;
const PERSON_COLS='id,alias,role,team_id,enabled,version,epoch';
const expires=(at,seconds)=>new Date(Date.parse(at)+seconds*1000).toISOString();
const cookie=(raw,age=SESSION_SECONDS)=>`${COOKIE}=${raw}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const expiredCookie=()=>cookie('',0);
const deny=()=>{throw err('访问凭证无效或已过期。',401);};
const conflict=()=>{throw err('当前数据已变更或该操作与现有记录冲突，请刷新后重试。',409);};
const noAccess=()=>{throw err('您没有执行该操作的权限。',403);};
const requireChair=a=>{if(!a||a.role!=='chair')noAccess();};
const validRole=r=>{if(!['admin','captain','member'].includes(r))throw err('角色无效。');return r;};
const normalTeam=t=>t===undefined||t===null||t===''?null:text(t,64);
const scopeOK=(role,team)=>((role==='admin'&&team===null)||(['captain','member'].includes(role)&&team!==null));
function scope(role,team){if(!scopeOK(role,team))throw err('管理员不得关联队伍；队长和队员必须选择所属队伍。');}
const activeEnabled=v=>{if(v!==true&&v!==false&&v!==0&&v!==1)throw err('账号状态无效。');return v?1:0;};
const chairSQL="EXISTS(SELECT 1 FROM people ca WHERE ca.id=? AND ca.enabled=1 AND ca.role='chair')";
// Validated role/scope plus proof that a selected team really exists at mutation time.
const teamSQL='(? IS NULL OR EXISTS(SELECT 1 FROM teams sc WHERE sc.id=?))';
const captainSQL="(?<>'captain' OR NOT EXISTS(SELECT 1 FROM people c WHERE c.team_id=? AND c.role='captain' AND c.enabled=1))";
const pendingCaptainSQL="(?<>'captain' OR NOT EXISTS(SELECT 1 FROM invites c WHERE c.team_id=? AND c.role='captain' AND c.used_at IS NULL AND c.revoked_at IS NULL AND c.expires_at>?))";
const aliasAvailableSQL='NOT EXISTS(SELECT 1 FROM people p WHERE p.alias=? COLLATE NOCASE)';

function readCookie(request){
  const pairs=(request.headers.get('cookie')??'').split(';').map(v=>v.trim());
  const vals=pairs.filter(v=>v.startsWith(COOKIE+'=')).map(v=>v.slice(COOKIE.length+1));
  if(vals.length!==1||!CREDENTIAL.test(vals[0]))return null;
  return vals[0];
}

export function sessionActor(row,activeRole='base'){
 const grant=Number(row.admin_grant)===1,player=['captain','member'].includes(row.role);
 if(activeRole==='admin'){
  if(!grant||!player||row.enabled===0||row.enabled===false||row.team_id==null)deny();
  return {...row,role:'admin',team_id:null,admin_grant:1,account_role:row.role,account_team_id:row.team_id,own_team_id:row.team_id,active_identity:'admin',active_role:'admin'};
 }
 return {...row,admin_grant:grant?1:0,account_role:row.role,account_team_id:row.team_id,own_team_id:player?row.team_id:null,active_identity:player?'player':(row.role==='chair'?'chair':'admin'),active_role:'base'};
}
export async function authenticate(request,env){
  const raw=readCookie(request);if(!raw)deny();
  const h=await digest(raw);
  const person=await one(env.DB,`SELECT p.id,p.alias,p.role,p.team_id,p.enabled,p.version,p.epoch,CASE WHEN p.external_provider='hkul-main' AND p.external_subject IS NOT NULL THEN 1 ELSE 0 END AS main_linked,(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=p.id) AS admin_grant,COALESCE(si.active_role,'base') AS active_role,s.hash AS session_hash,s.created_at AS issued,s.expires_at AS expiry,p.external_subject AS subject FROM sessions s JOIN people p ON p.id=s.person_id LEFT JOIN oa_session_identities si ON si.session_hash=s.hash WHERE s.hash=? AND p.enabled=1 AND s.epoch=p.epoch AND s.expires_at>? AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`,h,now());
  if(!person)deny();
  const {issued,expiry,subject,active_role,...row}=person;
  const actor=sessionActor({...row,enabled:1},active_role);
  if(registrationMode(env)&&(['captain','member'].includes(actor.role)||actor.active_role==='admin')){
    const lifetime=Date.parse(expiry)-Date.parse(issued);
    const leaseOK=rememberEnabled(env)?Date.parse(expiry)<=Date.now()+900000&&Date.parse(issued)>=Date.now()-REMEMBER_SECONDS*1000:lifetime<=900000;
    const eligible=env.OA_MAIN_AUTH_ENABLED==='1'&&actor.main_linked===1&&validUuid(subject)&&lifetime>0&&leaseOK&&Date.parse(issued)<=Date.now();
    const playerOK=['captain','member'].includes(actor.role)&&registeredTeam(actor.team_id);
    if(!eligible||(['captain','member'].includes(actor.role)&&!playerOK))deny();
  }
  const participationGate=participationEnabled(env);
  const playerAccessBlocked=participationGate&&actor.own_team_id&&!await participationTeamActive(env,actor.own_team_id);
  if(playerAccessBlocked&&['captain','member'].includes(actor.role))deny();
  let rosterConflictKey=null;
  if(registrationMode(env)&&env.OA_ROSTER_SYNC_ENABLED==='1'&&actor.role==='admin'&&actor.active_role==='base'&&actor.main_linked===1&&validUuid(subject)){
    rosterConflictKey=await digest('pkc-roster-v1\0'+'2027-spring'+'\0'+subject.toLowerCase());
    if(await one(env.DB,"SELECT 1 FROM oa_accepted_roster_members WHERE season='2027-spring' AND subject_key=?",rosterConflictKey))deny();
  }
  // Pseudonymous key is internal only. Recheck inside every D1 mutation and
  // sensitive projection; the authoritative roster may have committed while
  // this request was in flight. Never expose the key through publicUser.
  return {...actor,issued,expiry,subject,participation_gate:participationGate,player_access_blocked:!!playerAccessBlocked,...(rosterConflictKey?{roster_conflict_key:rosterConflictKey}:{})};
}

// A remembered cookie may outlive the short authorized lease; it proves only
// which existing session to renew. Never authorize a business route from this lookup.
export async function rememberedIdentity(request,env){
 if(!rememberEnabled(env))deny();const raw=readCookie(request);if(!raw)deny();
 const hash=await digest(raw),cutoff=new Date(Date.now()-REMEMBER_SECONDS*1000).toISOString();
 const row=await one(env.DB,`SELECT p.id,p.role,p.team_id,p.enabled,p.version,p.epoch,p.external_subject AS subject,p.external_provider,COALESCE(si.active_role,'base') AS active_role,s.created_at AS issued,s.expires_at AS expiry,s.hash AS session_hash,(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=p.id) AS admin_grant FROM sessions s JOIN people p ON p.id=s.person_id LEFT JOIN oa_session_identities si ON si.session_hash=s.hash WHERE s.hash=? AND p.enabled=1 AND p.epoch=s.epoch AND s.created_at>? AND p.external_provider='hkul-main' AND p.external_subject IS NOT NULL`,hash,cutoff);
 if(!row||!validUuid(row.subject)||Date.parse(row.issued)>Date.now()||Date.parse(row.expiry)<=Date.parse(row.issued)||Date.parse(row.expiry)>Date.parse(row.issued)+REMEMBER_SECONDS*1000)deny();
 sessionActor(row,row.active_role);return row;
}
export async function newSession(db,person,at,age=SESSION_SECONDS,active='base',issued=at){
  const raw=token(),hash=await digest(raw);
  return {raw,statement:stmt(db,'INSERT INTO sessions(hash,person_id,epoch,expires_at,created_at) VALUES(?,?,?,?,?)',hash,person.id,person.epoch,expires(at,age),issued),
   ...(active==='admin'?{identity:stmt(db,'INSERT INTO oa_session_identities(session_hash,active_role) VALUES(?,?)',hash,'admin')}:{})};
}
export const sessionStatements=session=>session.identity?[session.statement,session.identity]:[session.statement];
async function newPerson(db,{alias,role,team_id},at){
  const loginKey=token(),keyHash=await digest(loginKey);
  const person={id:id(),alias,role,team_id,enabled:1,version:1,epoch:1};
  const insert=stmt(db,'INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',person.id,person.alias,person.role,person.team_id,1,1,1,keyHash,at,at);
  const session=await newSession(db,person,at);
  return {person,loginKey,session,insert};
}
async function transact(db,statements){
  try{return await batch(db,statements);}
  catch(e){if(e?.status)throw e; conflict();}
}
export const signedIn=(person,raw,loginKey,age=SESSION_SECONDS,active='base',cookieAge=age)=>({body:{user:publicUser(sessionActor({...person,admin_grant:Number(person.admin_grant)===1?1:0},active)),...(loginKey?{loginKey}:{})},cookie:cookie(raw,cookieAge),status:200});
async function secretMatches(secret,expected){
  if(typeof secret!=='string'||typeof expected!=='string'||!CREDENTIAL.test(secret)||!CREDENTIAL.test(expected))return false;
  // Hash both fixed-length credentials and compare every byte; never compare raw secrets.
  const [a,b]=await Promise.all([digest(secret),digest(expected)]);let mismatch=0;
  for(let i=0;i<a.length;i++)mismatch|=a.charCodeAt(i)^b.charCodeAt(i);
  return mismatch===0;
}

async function bootstrap(p,env){
  if(!await secretMatches(p.secret,env.OA_BOOTSTRAP_SECRET))deny();
  const db=env.DB,at=now(),alias=privateText(p.alias,40);
  const created=await newPerson(db,{alias,role:'chair',team_id:null},at);
  await transact(db,[anonymousGuard(db,'bootstrap',created.person.id,
    "NOT EXISTS(SELECT 1 FROM people WHERE role='chair') AND "+aliasAvailableSQL,[alias],at),created.insert,...sessionStatements(created.session)]);
  return signedIn(created.person,created.session.raw,created.loginKey);
}
async function login(p,env){
  if(typeof p.key!=='string'||!CREDENTIAL.test(p.key))deny();
  const db=env.DB,keyHash=await digest(p.key),at=now();
  const person=await one(db,`SELECT ${PERSON_COLS},(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=people.id) AS admin_grant FROM people WHERE key_hash=? AND enabled=1`,keyHash);
  if(!person||(env.OA_REGISTRATION_AUTH_ENABLED==='1'&&['captain','member'].includes(person.role)))deny();
  const session=await newSession(db,person,at);
  await transact(db,[anonymousGuard(db,'login',person.id,
    'EXISTS(SELECT 1 FROM people WHERE id=? AND key_hash=? AND enabled=1 AND epoch=? AND version=?)',[person.id,keyHash,person.epoch,person.version],at),...sessionStatements(session)]);
  return signedIn(person,session.raw);
}
async function redeem(p,env){
  if(registrationMode(env))deny();
  if(typeof p.token!=='string'||!CREDENTIAL.test(p.token))deny();
  const db=env.DB,at=now(),hash=await digest(p.token);
  const inv=await one(db,"SELECT i.id,i.alias,i.role,i.team_id,i.version,i.created_by FROM invites i JOIN people q ON q.id=i.created_by WHERE i.token_hash=? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND i.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND q.role='chair' AND q.enabled=1",hash,at);
  if(!inv||!scopeOK(inv.role,inv.team_id))deny();
  const created=await newPerson(db,{alias:inv.alias,role:inv.role,team_id:inv.team_id},at);
  const proof='EXISTS(SELECT 1 FROM invites i WHERE i.id=? AND i.token_hash=? AND i.version=? AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND i.expires_at>strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')) AND '+chairSQL+' AND '+teamSQL+' AND '+aliasAvailableSQL+' AND '+captainSQL;
  const params=[inv.id,hash,inv.version,at,inv.created_by,inv.team_id,inv.team_id,inv.alias,inv.role,inv.team_id];
  await transact(db,[anonymousGuard(db,'redeem_invite',created.person.id,proof,params,at),created.insert,
    stmt(db,'UPDATE invites SET used_at=?,version=version+1 WHERE id=? AND version=?',at,inv.id,inv.version),...sessionStatements(created.session)]);
  return signedIn(created.person,created.session.raw,created.loginKey);
}
async function logout(actor,env,request){
  if(actor)await transact(env.DB,[guard(env.DB,actor,'logout',actor.id,'1',[],now()),stmt(env.DB,'DELETE FROM sessions WHERE hash=?',actor.session_hash)]);
  else if(rememberEnabled(env)){const raw=readCookie(request);if(raw){const hash=await digest(raw);await batch(env.DB,[stmt(env.DB,'DELETE FROM oa_session_identities WHERE session_hash=?',hash),stmt(env.DB,'DELETE FROM sessions WHERE hash=?',hash)]);}}
  return {body:{ok:true},cookie:expiredCookie(),status:200};
}
async function createTeam(p,env,actor){
  if(registrationMode(env))noAccess();
  requireChair(actor);const db=env.DB,at=now(),name=privateText(p.name,60),team=id();
  await transact(db,[guard(db,actor,'create_team',team,chairSQL+' AND NOT EXISTS(SELECT 1 FROM teams WHERE name=? COLLATE NOCASE)',[actor.id,name],at),
    stmt(db,'INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?)',team,name,at,at)]);
  return {body:{id:team,name,version:1},status:201};
}
async function createInvite(p,env,actor){
  requireChair(actor);const db=env.DB,at=now(),alias=privateText(p.alias,40),role=validRole(p.role),team=normalTeam(p.team_id);if(env.OA_REGISTRATION_AUTH_ENABLED==='1'&&role!=='admin')noAccess();scope(role,team);
  const raw=token(),hash=await digest(raw),invite=id(),expiration=expires(at,INVITE_SECONDS);
  const proof=chairSQL+' AND '+teamSQL+' AND '+aliasAvailableSQL+" AND NOT EXISTS(SELECT 1 FROM invites i WHERE i.alias=? COLLATE NOCASE AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?) AND "+captainSQL+' AND '+pendingCaptainSQL;
  await transact(db,[guard(db,actor,'create_invite',invite,proof,[actor.id,team,team,alias,alias,at,role,team,role,team,at],at),
    stmt(db,'INSERT INTO invites(id,token_hash,alias,role,team_id,expires_at,used_at,revoked_at,version,created_by,created_at) VALUES(?,?,?,?,?,?,NULL,NULL,1,?,?)',invite,hash,alias,role,team,expiration,actor.id,at)]);
  return {body:{id:invite,alias,role,team_id:team,expires_at:expiration,version:1,token:raw},status:201};
}
async function revokeInvite(p,env,actor){
  requireChair(actor);const db=env.DB,at=now(),invite=text(p.id,64),version=int(p.version,1,Number.MAX_SAFE_INTEGER-1);
  await transact(db,[guard(db,actor,'revoke_invite',invite,chairSQL+' AND EXISTS(SELECT 1 FROM invites WHERE id=? AND version=? AND used_at IS NULL AND revoked_at IS NULL)',[actor.id,invite,version],at),
    stmt(db,'UPDATE invites SET revoked_at=?,version=version+1 WHERE id=? AND version=?',at,invite,version)]);
  return {body:{id:invite,version:version+1},status:200};
}
async function updatePerson(p,env,actor){
  requireChair(actor);const db=env.DB,at=now(),person=text(p.id,64),version=int(p.version,1,Number.MAX_SAFE_INTEGER-1),role=validRole(p.role),team=normalTeam(p.team_id),enabled=activeEnabled(p.enabled);scope(role,team);
  if(env.OA_REGISTRATION_AUTH_ENABLED==='1'){
    const current=await one(db,'SELECT role,team_id,version FROM people WHERE id=?',person);
    if(!current||current.version!==version||current.role!==role||current.team_id!==team)noAccess();
  }
  // No change to chair account, no customer-chosen actor and no silent no-op.
  // Existing captain may remain captain in that same team, but no other captain/invite can conflict.
  const proof=chairSQL+' AND '+teamSQL+" AND EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.version=? AND p.role<>'chair' AND (p.role<>? OR p.team_id IS NOT ? OR p.enabled<>?)) AND (?=0 OR ?<>'captain' OR NOT EXISTS(SELECT 1 FROM people c WHERE c.team_id=? AND c.role='captain' AND c.enabled=1 AND c.id<>?)) AND (?=0 OR ?<>'captain' OR NOT EXISTS(SELECT 1 FROM invites i WHERE i.team_id=? AND i.role='captain' AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?))";
  const args=[actor.id,team,team,person,version,role,team,enabled,enabled,role,team,person,enabled,role,team,at];
  await transact(db,[guard(db,actor,'update_person',person,proof,args,at),
    stmt(db,'UPDATE people SET role=?,team_id=?,enabled=?,version=version+1,epoch=epoch+1,updated_at=? WHERE id=? AND version=? AND role<>\'chair\'',role,team,enabled,at,person,version),
    stmt(db,'DELETE FROM oa_session_identities WHERE session_hash IN (SELECT hash FROM sessions WHERE person_id=?)',person)]);
  return {body:{id:person,version:version+1},status:200};
}
async function setAdminGrant(p,env,actor){
 requireChair(actor);
 const db=env.DB,at=now(),person=text(p.id,64),version=int(p.version,1,Number.MAX_SAFE_INTEGER-1),grant=p.grant;
 if(typeof grant!=='boolean')throw err('请选择是否授予管理员身份。');
 const current=await one(db,`SELECT p.id,p.role,p.team_id,p.enabled,p.version,(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=p.id) AS admin_grant FROM people p WHERE p.id=?`,person);
 if(!current||current.version!==version||current.role==='chair'||!['captain','member'].includes(current.role)||!current.team_id||current.enabled!==1)throw err('仅可为在籍且已关联队伍的队长或队员授予或撤销管理员身份。',409);
 if((Number(current.admin_grant)===1)===grant)throw err('管理员身份状态未变化。',409);
 const cond=`${chairSQL} AND EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.version=? AND p.enabled=1 AND p.role IN ('captain','member') AND p.team_id IS NOT NULL) AND ${grant?'NOT EXISTS':'EXISTS'}(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=?)`;
 const statements=[guard(db,actor,grant?'admin_grant.grant':'admin_grant.revoke',person,cond,[actor.id,person,version,person],at)];
 if(grant)statements.push(stmt(db,'INSERT INTO oa_admin_grants(person_id,granted_by,granted_at) VALUES(?,?,?)',person,actor.id,at));
 else statements.push(stmt(db,'DELETE FROM oa_admin_grants WHERE person_id=?',person));
 statements.push(stmt(db,'UPDATE people SET version=version+1,epoch=epoch+1,updated_at=? WHERE id=? AND version=?',at,person,version),
  stmt(db,'DELETE FROM oa_session_identities WHERE session_hash IN (SELECT hash FROM sessions WHERE person_id=?)',person),
  stmt(db,'DELETE FROM sessions WHERE person_id=?',person));
 await transact(db,statements);
 return {body:{id:person,version:version+1,admin_grant:grant?1:0},status:200};
}
async function switchIdentity(p,env,actor){
 if(!actor)deny();
 const target=p?.identity;if(!['admin','player'].includes(target))throw err('请选择有效身份。');
 const db=env.DB,row=await one(db,`SELECT p.id,p.alias,p.role,p.team_id,p.enabled,p.version,p.epoch,p.external_provider,p.external_subject,(SELECT count(*) FROM oa_admin_grants ag WHERE ag.person_id=p.id) AS admin_grant,s.created_at AS issued,s.expires_at AS expiry FROM people p JOIN sessions s ON s.person_id=p.id WHERE p.id=? AND s.hash=? AND p.enabled=1 AND p.epoch=? AND s.epoch=p.epoch AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')`,actor.id,actor.session_hash,actor.epoch);
 if(!row||Number(row.admin_grant)!==1||!['captain','member'].includes(row.role))noAccess();
 const wantAdmin=target==='admin',activeRole=wantAdmin?'admin':'base';
 if(actor.active_role===activeRole)throw err('当前已是该身份。',409);
 const lifetimeMs=Date.parse(row.expiry)-Date.parse(row.issued);
 let age=SESSION_SECONDS;
 if(registrationMode(env)){
  if(env.OA_MAIN_AUTH_ENABLED!=='1'||row.external_provider!=='hkul-main'||!validUuid(row.external_subject))noAccess();
  if(!(lifetimeMs>0&&(rememberEnabled(env)?Date.parse(row.expiry)<=Date.now()+900000&&Date.parse(row.issued)>=Date.now()-REMEMBER_SECONDS*1000:lifetimeMs<=900000))||Date.parse(row.issued)>Date.now())deny();
  age=Math.floor((Date.parse(row.expiry)-Date.now())/1000);if(age<5)deny();
  if(!wantAdmin){
   if(!registeredTeam(row.team_id)||!await participationTeamActive(env,row.team_id))noAccess();
   // An admin-only session issued after upstream registration loss must not
   // re-enter player identity without a fresh verified player login.
   const last=await one(db,`SELECT action FROM audit WHERE target=? AND (action IN ('registration_login','main_login','main_login_admin') OR action GLOB 'registration_revoke_*') ORDER BY rowid DESC LIMIT 1`,row.id);
   if(!last||!['registration_login','main_login'].includes(last.action))noAccess();
  }
 }
 sessionActor({...row,enabled:1},activeRole); // validates the target identity before issuing
 const at=now(),remember=registrationMode(env)&&rememberEnabled(env),session=await newSession(db,row,at,age,activeRole,remember?row.issued:at);
 let proof=wantAdmin
  ? `EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.enabled=1 AND p.role IN ('captain','member') AND p.team_id IS NOT NULL AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=p.id))`
  : `EXISTS(SELECT 1 FROM people p WHERE p.id=? AND p.enabled=1 AND p.role IN ('captain','member') AND p.team_id IS NOT NULL AND EXISTS(SELECT 1 FROM oa_admin_grants ag WHERE ag.person_id=p.id))`+(registrationMode(env)?` AND (SELECT action FROM audit WHERE target=? AND (action IN ('registration_login','main_login','main_login_admin') OR action GLOB 'registration_revoke_*') ORDER BY rowid DESC LIMIT 1) IN ('registration_login','main_login')`:'');
 if(!wantAdmin&&participationEnabled(env))proof+=' AND '+participationActiveSql('(SELECT team_id FROM people WHERE id=?)');
 await transact(db,[guard(db,actor,'identity_switch',row.id,proof,[row.id,...(!wantAdmin&&registrationMode(env)?[row.id]:[]),...(!wantAdmin&&participationEnabled(env)?[row.id]:[])],at),
  stmt(db,'DELETE FROM oa_session_identities WHERE session_hash=?',actor.session_hash),
  stmt(db,'DELETE FROM sessions WHERE hash=? AND person_id=?',actor.session_hash,row.id),
  ...sessionStatements(session)]);
 return signedIn({...row,enabled:1},session.raw,undefined,age,activeRole,remember?Math.max(1,Math.floor((Date.parse(row.issued)+REMEMBER_SECONDS*1000-Date.now())/1000)):age);
}

export async function authAction(path,payload,request,env,actor=null){
  const p=payload??{};
  switch(path){
    case '/api/auth/bootstrap':return bootstrap(p,env);
    case '/api/auth/redeem':return redeem(p,env);
    case '/api/auth/login':return login(p,env);
    case '/api/auth/logout':return logout(actor,env,request);
    case '/api/team':return createTeam(p,env,actor);
    case '/api/invite':return createInvite(p,env,actor);
    case '/api/invite/revoke':return revokeInvite(p,env,actor);
    case '/api/person/update':return updatePerson(p,env,actor);
    case '/api/person/admin':return setAdminGrant(p,env,actor);
    case '/api/auth/identity':return switchIdentity(p,env,actor);
    default:throw err('接口不存在。',404);
  }
}
