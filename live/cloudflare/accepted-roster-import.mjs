// Chair-controlled, append-only import of the OA accepted-roster projection.
import { readRecord, writeRecord } from './data-api.mjs';
import { readBoundedJson } from './ocr.mjs';
import { SEASON, MARKER, fail, plain, checkRosterEnvelope } from '../assets/accepted-roster-schema.mjs';
export { checkRosterEnvelope };
function canonicalMembers(members){return [...members].sort((a,b)=>a.id.localeCompare(b.id)).map(({id,alias,role})=>({id,alias,role}));}
function fingerprint(team){return JSON.stringify({id:team.id,name:team.name,slot:team.slot,members:canonicalMembers(team.members)});}
function projectTeam(t){return {id:t.id,name:t.name,players:t.members.map(m=>m.alias),playerLanes:t.members.map(()=>''),playerMeta:t.members.map(m=>({id:m.id,role:m.role,lane:''})),logo:'',acceptedRoster:{source:MARKER,season:SEASON,slot:t.slot,members:t.members.map(m=>({...m}))}};}
export function planRosterImport(library,input){
 const snapshot=checkRosterEnvelope(input);
 if(!library||!Array.isArray(library.series))fail('library_unavailable',409);
 const targets=library.series.filter(s=>String(s.id)===SEASON);if(targets.length>1)fail('target_not_managed',409);
 const target=targets[0];
 if(!target&&String(library.currentId)===SEASON)fail('target_not_managed',409);
 if(target&&(!Array.isArray(target.teams)||target.acceptedRosterSource!==MARKER||!Number.isFinite(Date.parse(target.acceptedRosterAsOf))))fail('target_not_managed',409);
 if(target&&Date.parse(snapshot.as_of)<Date.parse(target.acceptedRosterAsOf))fail('stale_snapshot',409);
 const incoming=new Map(snapshot.teams.map(t=>[t.id,t]));const existing=new Set();
 for(const team of target?.teams||[]){
  if(existing.has(team.id)||team.acceptedRoster?.source!==MARKER||team.acceptedRoster?.season!==SEASON||!Array.isArray(team.acceptedRoster.members))fail('target_not_managed',409);
  existing.add(team.id);const next=incoming.get(team.id);if(!next)fail('incomplete_snapshot',409);
  const stored={id:team.id,name:team.name,slot:team.acceptedRoster.slot,members:team.acceptedRoster.members};
  if(fingerprint(stored)!==fingerprint(next)||!Array.isArray(team.players)||team.players.length!==stored.members.length||team.players.some((v,i)=>v!==stored.members[i].alias))fail('existing_team_conflict',409);
 }
 const additions=snapshot.teams.filter(t=>!existing.has(t.id));
 let nextLibrary=library;
 if(additions.length){
  const nextTarget=target?{...target,acceptedRosterAsOf:snapshot.as_of,teams:[...target.teams,...additions.map(projectTeam)]}:{id:SEASON,name:'2027 薄扶林王者杯春季赛',acceptedRosterSource:MARKER,acceptedRosterAsOf:snapshot.as_of,teams:additions.map(projectTeam)};
  nextLibrary={...library,series:target?library.series.map(s=>s===target?nextTarget:s):[...library.series,nextTarget]};
 }
 return {library:nextLibrary,added:additions.length,unchanged:existing.size,total:snapshot.teams.length,teams:snapshot.teams.map(t=>({name:t.name,slot:t.slot,members:t.members.map(m=>({alias:m.alias,role:m.role})),status:existing.has(t.id)?'unchanged':'new'}))};
}
export function rosterImportAllowed(env,actor){return String(env.PKC_ROSTER_IMPORT_ENABLED)==='1'&&typeof env.PKC_MIGRATION_ADMIN==='string'&&!!env.PKC_MIGRATION_ADMIN.trim()&&typeof actor==='string'&&!!actor&&env.PKC_MIGRATION_ADMIN.trim().toLowerCase()===actor.toLowerCase();}
async function digest(snapshot){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(checkRosterEnvelope(snapshot))))),x=>x.toString(16).padStart(2,'0')).join('');}
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function handleAcceptedRosterImport(request,env,hooks={}){
 const url=new URL(request.url),path=url.pathname;
 if(!['/api/competition/accepted-roster/preview','/api/competition/accepted-roster/commit'].includes(path))return null;
 if(!rosterImportAllowed(env,hooks.actor))return json({error:'access_denied'},403);
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(request.headers.get('Origin')!==url.origin)return json({error:'origin_rejected'},403);
 const commit=path.endsWith('/commit');
 try{
  let body;try{body=await readBoundedJson(request,128*1024);}catch(error){fail('invalid_request',error.status===413?413:400);}
  if(!plain(body,commit?['snapshot','revision','digest','confirm']:['snapshot']))fail('invalid_request');
  const snapshot=checkRosterEnvelope(body.snapshot),hash=await digest(snapshot);
  const read=hooks.readRecord||readRecord,write=hooks.writeRecord||writeRecord;
  const record=await read(env,'library');
  if(commit){if(body.confirm!==true||body.digest!==hash||!Number.isSafeInteger(body.revision))fail('confirmation_required');if(body.revision!==Number(record.revision))fail('revision_conflict',409);}
  const plan=planRosterImport(record.data,snapshot);
  if(plan.added&&!record.data.series.some(s=>String(s.id)===SEASON)){
   const related=await Promise.all(['matches','bracket','context'].map(key=>read(env,key)));
   if(related.some(item=>JSON.stringify(item.data??null).includes(JSON.stringify(SEASON))))fail('target_has_existing_records',409);
  }
  if(commit&&plan.added){
   const written=await write(env,'library',plan.library,record.revision,hooks.actor); // atomic library CAS + existing audit/backup RPC
   try{await hooks.refreshGameLive?.();}catch{};
   return json({ok:true,added:plan.added,unchanged:plan.unchanged,total:plan.total,revision:Number(written.revision)});
  }
  return json({ok:true,added:plan.added,unchanged:plan.unchanged,total:plan.total,revision:Number(record.revision),...(commit?{}:{digest:hash,as_of:snapshot.as_of,member_count:snapshot.member_count,teams:plan.teams})});
 }catch(error){return json({error:error.code||'import_failed'},error.status||500);}
}