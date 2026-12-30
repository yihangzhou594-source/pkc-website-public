import {phase2Flags} from './phase2.mjs';
import {activePredicate,all,one,stmt,digest,err,now,validUuid,seasonMatchSql} from './common.mjs';
import {verifiedIdentity} from './main-auth.mjs';
import {listMatches} from './matches.mjs';
import {documentList,documentDetail} from './documents.mjs';
import {adjudicationList} from './adjudication.mjs';
import {eventRead,eventAuthority,admitted} from './event.mjs';
import {eventMatchesJoin,validRelease,enrolled} from './event-matches.mjs';

const main='https://pkc.example.invalid', season='2027-spring', hkul='https://example-project.supabase.invalid';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9:_.-]{1,100}$/.test(v);
const safeTime=v=>typeof v==='string'&&v.length<45&&Number.isFinite(Date.parse(v))?v:null;
const item=(kind,id,revision,scope,action,section,time=null)=>({kind,id,revision,scope,action,section,time:safeTime(time)});
const list=v=>Array.isArray(v)?v:[];
const seenKind=new Set(['registration_start','registration_returned','registration_cancelled','registration_pending','registration_approved','registration_accepted','registration_withdrawn','registration_disqualified','team_join_request','team_create','team_commitment','team_submit','permission','match','availability','document','reschedule','adjudication','formal_ruling','official_result']);
const keyFor=async x=>digest(JSON.stringify([season,x.kind,x.id,String(x.revision),x.scope]));
const recipient=async a=>digest('pkc-notification-recipient-v1\0'+a);
const keyReceipt=a=>a.subject&&validUuid(a.subject)?'main:'+a.subject.toLowerCase():'oa:'+a.id;

// This projection consumes only scoped RPC results. Never include aliases, names,
// reasons, document titles, admission UID, contact details or adjudication content.
export function registrationItems({application,review,lobby}){
 const result=[];
 if(!application||!['not_started','returned','pending','approved'].includes(application.state))throw err('报名状态暂不可用。',503);
 const version=positive(application.version)?application.version:0;
 if(application.cancelled===true){result.push(item('registration_cancelled','self',version,'personal',false,'registration'));return result;}
 if(application.state!=='approved'){
  result.push(item('registration_'+(application.state==='not_started'?'start':application.state), 'self',version,'personal',application.state!=='pending','registration'));
  return result;
 }
 if(!review||typeof review.state!=='string')throw err('报名状态暂不可用。',503);
 if(review.state==='accepted'&&['withdrawn','disqualified'].includes(review.team_status)){
  // A new terminal state has its own notice key; prior receipt rows remain immutable.
  // Do not pretend the original acceptance time is the time of the terminal decision.
  result.push(item('registration_'+review.team_status,'self',String(safeTime(review.accepted_at)||version)+':'+(positive(review.team_status_revision)?review.team_status_revision:0),'personal',false,'registration'));return result;
 }
 result.push(item('registration_approved','self',version,'personal',false,'registration'));
 if(review.state==='accepted'){
  result.push(item('registration_accepted','self',safeTime(review.accepted_at)||version,'personal',false,'registration',review.accepted_at));
  return result;
 }
 if(review.state==='no_team')result.push(item('team_create','self',version,'personal',true,'registration'));
 if(validUuid(review.team_id)){
  const team=review.team_id;
  if(review.membership_id&&review.confirmed_at===null&&review.can_confirm===true)result.push(item('team_commitment',review.membership_id,review.version||version,team,true,'registration'));
  if(review.role==='captain'&&review.state==='ready')result.push(item('team_submit',team,review.revision||version,team,true,'registration'));
  if(review.role==='captain'&&lobby?.own?.captain===true&&lobby.own.team===team)
   for(const r of list(lobby.requests))if(validUuid(r.request))result.push(item('team_join_request',r.request,lobby.own.revision||0,team,true,'registration'));
 }
 return result;
}
async function rpc(v,name){
 // Fixed allow-list, caller's verified bearer; never use service role or accept arbitrary input RPCs.
 if(!['pkc_spring_application_v2','pkc_spring_review_v2','pkc_spring_lobby_v2','pkc_oa_registration_identity_v1'].includes(name))throw err('not found',404);
 const response=await fetch(hkul+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:v.key,Authorization:'Bearer '+v.access,'Content-Type':'application/json'},body:'{}',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!response.ok||response.redirected)throw err('报名状态暂不可用。',503);
 return response.json();
}
async function publicTeamMatches(env,team){
 const state=await eventAuthority(env,'read');
 if(state.archived||!state.schedule_public)return [];
 const ids=[...admitted(state)];
 if(!ids.includes(team))return [];
 const rows=await all(env.DB,`SELECT m.id,m.version,x.release_revision,m.scheduled_at ${eventMatchesJoin} WHERE ${enrolled} AND ${validRelease} AND ? IN(m.team_a,m.team_b) ORDER BY m.scheduled_at LIMIT 80`,JSON.stringify(ids),team);
 const result=rows.map(m=>item('match',m.id,m.version+':'+m.release_revision,team,false,'schedule',m.scheduled_at));
 if(env.OA_OFFICIAL_RESULTS_ENABLED==='1'&&rows.length&&await one(env.DB,"SELECT 1 FROM sqlite_master WHERE name='oa_official_effective_results'")){
  for(const m of rows){const effective=await one(env.DB,'SELECT revision,approved_at FROM oa_official_effective_results WHERE season=? AND match_id=? AND match_version=? AND release_revision=?',season,m.id,m.version,m.release_revision);if(effective)result.push(item('official_result',m.id,m.version+':'+m.release_revision+':'+effective.revision,team,false,'schedule',effective.approved_at));}
 }
 return result;
}
async function mainItems(env,v){
 const application=await rpc(v,'pkc_spring_application_v2');let review,lobby;
 if(application?.state==='approved'){review=await rpc(v,'pkc_spring_review_v2');if(review?.state!=='accepted'&&review?.role==='captain')lobby=await rpc(v,'pkc_spring_lobby_v2');}
 const state=await eventAuthority(env,null);
 const items=registrationItems({application,review,lobby}),identity=await rpc(v,'pkc_oa_registration_identity_v1');
 if(!state.registration_open||state.archived||state.full)for(const x of items)x.action=false;
 if(identity!==null){
  if(application.cancelled===true||review?.state==='accepted'&&['withdrawn','disqualified'].includes(review.team_status))throw err('授权状态暂不可用。',503);
  if(identity?.season!==season||!validUuid(identity.team_id)||!['captain','member'].includes(identity.role))throw err('授权状态暂不可用。',503);
  const team='spring27:'+identity.team_id;
  items.push(item('permission','player',1,team,false,'office'));
  items.push(...await publicTeamMatches(env,team));
 }
 return items;
}
// Delivery receipt authorization is intentionally stricter than case browsing.
// Existing grant/recipient IDs and epochs must agree, and a delivery event must
// already be present. Never read formal ruling reason, basis, or effect_json.
export async function formalReceiptItems(env,a){
 if(env.OA_FORMAL_RULINGS_ENABLED!=='1'||!['captain','admin','chair'].includes(a.role))return [];
 const phase=await phase2Flags(env);if(a.role==='captain'?!phase.adjudicationEnabled:!phase.staffCasesEnabled)return [];
 if(!await one(env.DB,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_formal_rulings'")||!await one(env.DB,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_formal_ruling_events'"))return [];
 const active=activePredicate(a),side=a.role==='captain'?["a","b"]:["subject"],out=[];
 for(const recipientSide of side){
  const roleScope=recipientSide==='subject'?'r.subject_id=? AND r.subject_epoch=?':`r.cap_${recipientSide}=? AND r.cap_${recipientSide}_epoch=? AND m.team_${recipientSide}=?`;
  const args=recipientSide==='subject'?[a.id,a.epoch]:[a.id,a.epoch,a.team_id];
  const kindScope=recipientSide==='subject'?"r.source_kind='staff'":"r.source_kind IN('adjudication','document')";
  const delivery='delivered_'+recipientSide,ack='ack_'+recipientSide;
  const rows=await all(env.DB,`SELECT r.id,r.match_id,r.match_version,r.source_kind,
   (SELECT MAX(e.at) FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action=?) AS delivered,
   (SELECT MAX(e.at) FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action='effective') AS effective,
   EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action=?) AS formally_acknowledged
   FROM oa_formal_rulings r JOIN matches m ON m.id=r.match_id
   WHERE ${active.sql} AND ${roleScope} AND ${kindScope} AND r.match_version=m.version AND (${seasonMatchSql(env)}) AND EXISTS(SELECT 1 FROM oa_formal_ruling_events e WHERE e.ruling_id=r.id AND e.action=?) ORDER BY delivered DESC LIMIT 100`,
   delivery,ack,...active.params,...args,delivery);
  for(const r of rows)out.push(item('formal_ruling',r.id,r.match_version+':'+r.delivered+':'+(r.effective||'pending'),a.team_id||('role:'+a.role),!r.formally_acknowledged,recipientSide==='subject'?'staff-cases':'adjudications',r.effective||r.delivered));
 }
 return out;
}
async function oaItems(env,a){
 const scope=a.team_id||('role:'+a.role),rows=await listMatches(env,a),items=[];
 items.push(item('permission',a.id,a.version,scope,false,'home'));
 const own=rows.filter(m=>a.role==='chair'||a.team_id||[m.referee_id,m.director_id,m.commentator_id].includes(a.id));
 if(a.team_id&&a.team_id.startsWith('spring27:'))items.push(...await publicTeamMatches(env,a.team_id));
 else for(const m of own.filter(m=>m.published===1&&m.event_release_active===1))
  items.push(item('match',m.id,m.version,scope,false,'matches',m.scheduled_at));
 // Existing access-controlled poll read model; a reply is not marked completed merely
 // by reading the notice. New poll versions or changed replies are distinct.
 const polls=await eventRead('/api/event/availability',env,a);
 for(const p of list(polls))if(safeId(p.match_id)&&positive(p.poll_revision)&&p.deadline)
  if(a.team_id? !p.reply_revision:p.collecting===true)items.push(item('availability',p.match_id,p.poll_revision,scope,!!a.team_id,'event-availability',p.deadline));
 let documentChecks=0;
 for(const d of await documentList(env,a)){
  if(!safeId(d.id)||!positive(d.version)||['draft','closed','cancelled'].includes(d.state))continue;
  let action=false;
  const candidate=(a.role==='captain'&&['sent','returned'].includes(d.state))||(a.role==='chair'&&['submitted','reviewed','approved'].includes(d.state))||(a.role==='admin'&&['review_assigned','returned'].includes(d.state));
  if(candidate&&documentChecks<20){documentChecks++;try{const detail=await documentDetail(env,a,d.id);action=list(detail?.actions).length>0;}catch(e){if([403,404,409].includes(e?.status))continue;throw e;}}
  items.push(item(d.kind==='reschedule'?'reschedule':'document',d.id,d.version+':'+d.state,scope,action,'documents',d.updated_at));
 }
 // Only existing authorized cases/actions and only the closest 10 matches.
 // No case narrative or identifiers go to the browser; the source page re-checks authorization.
 if(a.role!=='member')for(const m of own.filter(m=>m.published===1).slice(0,10)){
  let data;try{data=await adjudicationList(env,a,m.id);}catch(e){if([403,404,409].includes(e?.status))continue;throw e;}
  for(const c of list(data?.cases))if(safeId(c.id)&&positive(c.version))
   items.push(item('adjudication',c.id,c.version+':'+c.state,scope,list(c.actions).length>0,'adjudications'));
 }
 items.push(...await formalReceiptItems(env,a));
 return items;
}
async function project(env,items,who){
 const unique=new Map();
 for(const x of items){if(!seenKind.has(x.kind)||!safeId(x.id)||typeof x.scope!=='string'||String(x.revision).length>150)continue;const key=await keyFor(x);unique.set(key,{key,kind:x.kind,action:!!x.action,section:x.section,time:x.time});}
 const ordered=[...unique.values()].sort((a,b)=>Number(b.action)-Number(a.action)||(b.time||'').localeCompare(a.time||'')).slice(0,200);
 const receipts=await all(env.DB,'SELECT item_key,seen_at FROM oa_notification_receipts WHERE recipient_key=? AND item_key IN(SELECT value FROM json_each(?))',who,JSON.stringify(ordered.map(x=>x.key)));
 const map=new Map(receipts.map(r=>[r.item_key,r.seen_at]));
 return ordered.map(x=>({...x,seen_at:map.get(x.key)||null}));
}
function response(body,status,cors){return Response.json(body,{status,headers:{'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff',...cors}});}
export async function notificationRoute(request,env,{authenticate,body}){
 const url=new URL(request.url),origin=env.OA_PUBLIC_ORIGIN||'https://oa.pkc.example.invalid',from=request.headers.get('Origin'),isMain=from===main,
 cors=isMain?{'Access-Control-Allow-Origin':main,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type',Vary:'Origin'}:{};
 try{
  if(url.origin!==origin||(!isMain&&from!==null&&from!==origin)||(!isMain&&request.headers.has('Sec-Fetch-Site')&&request.headers.get('Sec-Fetch-Site')!=='same-origin'))throw err('来源无效。',403);
  if(request.method==='OPTIONS'){if(!isMain)throw err('来源无效。',403);return new Response(null,{status:204,headers:cors});}
  if(env.OA_NOTIFICATIONS_ENABLED!=='1')throw err('通知中心尚未启用。',404);
  if(!['/api/notifications','/api/notifications/read'].includes(url.pathname))throw err('接口不存在。',404);
  if(request.method!==(url.pathname.endsWith('/read')?'POST':'GET')||(!isMain&&request.method==='POST'&&from!==origin))throw err('方法无效。',403);
  let actor=null,v=null;
  if(isMain){const token=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.get('Authorization')||'')?.[1];if(!token)throw err('请先登录。',401);v=await verifiedIdentity({accessToken:token},env,{requireSiteAccount:false});}
  else actor=await authenticate(request,env);
  const who=await recipient(v?'main:'+v.subject.toLowerCase():keyReceipt(actor));
  const items=await project(env,v?await mainItems(env,v):await oaItems(env,actor),who);
  const refresh=async()=>{if(v){const latest=await verifiedIdentity({accessToken:v.access},env,{requireSiteAccount:false});if(latest.subject!==v.subject)throw err('登录状态已变化。',401);}else{const latest=await authenticate(request,env);if(latest.id!==actor.id||latest.epoch!==actor.epoch||latest.version!==actor.version||latest.role!==actor.role||latest.session_hash!==actor.session_hash)throw err('授权已更新。',401);}};
  if(request.method==='POST'){
   const p=await body(request);
   if(Object.keys(p).length!==1||!hex(p.key)||!items.some(x=>x.key===p.key))throw err('该通知不可见或已更新。',404);
   await refresh();
   const at=now();
   if(actor){const active=activePredicate(actor);await stmt(env.DB,`INSERT OR IGNORE INTO oa_notification_receipts(recipient_key,item_key,seen_at) SELECT ?,?,? WHERE ${active.sql}`,who,p.key,at,...active.params).run();}
   else await stmt(env.DB,'INSERT OR IGNORE INTO oa_notification_receipts(recipient_key,item_key,seen_at) VALUES(?,?,?)',who,p.key,at).run();
   const stored=await one(env.DB,'SELECT seen_at FROM oa_notification_receipts WHERE recipient_key=? AND item_key=?',who,p.key);
   if(!stored)throw err('授权已更新。',401);
   return response({seen_at:stored.seen_at},200,cors);
  }
  await refresh();
  return response({items,unread:items.filter(x=>!x.seen_at).length,action_count:items.filter(x=>x.action).length},200,cors);
 }catch(e){const status=[400,401,403,404,409,413,415].includes(e?.status)?e.status:503;return response({error:status===503?'service_unavailable':'request_rejected'},status,cors);}
}
