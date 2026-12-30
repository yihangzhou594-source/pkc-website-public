// OA's authoritative publication projection. Never modifies the match, bracket or context record.
import {readRecord,writeRecord} from './data-api.mjs';
import {readBoundedJson} from './ocr.mjs';
import {planRosterImport} from './accepted-roster-import.mjs';
import {checkRosterEnvelope,plain,fail,SEASON} from '../assets/accepted-roster-schema.mjs';
export const syncPath='/api/internal/oa-live-sync';
const marker='pkc-oa-live-sync-v1';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const integer=n=>Number.isSafeInteger(n)&&n>0;
const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const code=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=80&&!/[@\x00-\x1f\x7f]|[0-9]{8}/.test(s);
export const fixtureKey=id=>'oa:'+id;
function clean(input,now){
 const guarded=Object.hasOwn(input||{},'participation_checked_at');
 if(!plain(input,guarded?['schema','roster','fixtures','participation_checked_at']:['schema','roster','fixtures'])||input.schema!==marker||!Array.isArray(input.fixtures)||input.fixtures.length>1000)fail('invalid_snapshot');
 const roster=checkRosterEnvelope(input.roster,now);
 const checked=input.participation_checked_at;if(guarded&&(!iso(checked)||Date.parse(checked)<now-10*60000||Date.parse(checked)>now+60000))fail('stale_participation',409);
 if(Date.parse(roster.as_of)<now-10*60000)fail('stale_snapshot',409);
 const teamIds=new Set(roster.teams.map(t=>t.id)),seen=new Set();
 const fixtures=input.fixtures.map(f=>{
  if(!plain(f,['match_id','match_version','release_revision','action','code','round','best_of','scheduled_at','left_id','right_id',...(guarded?['frozen']:[])])||guarded&&typeof f.frozen!=='boolean'||!uuid.test(f.match_id)||!integer(f.match_version)||!integer(f.release_revision)||!['publish','withdraw'].includes(f.action)||!code(f.code)||!integer(f.round)||![3,5,7].includes(f.best_of)||!iso(f.scheduled_at)||!teamIds.has(f.left_id)||!teamIds.has(f.right_id)||f.left_id===f.right_id||seen.has(f.match_id))fail('invalid_fixture');
  seen.add(f.match_id);return {match_id:f.match_id,match_version:f.match_version,release_revision:f.release_revision,action:f.action,code:f.code,round:f.round,best_of:f.best_of,scheduled_at:f.scheduled_at,left_id:f.left_id,right_id:f.right_id,...(guarded?{frozen:f.frozen}:{})};
 }).sort((a,b)=>a.match_id.localeCompare(b.match_id));
 return {roster,fixtures,...(guarded?{participation_checked_at:checked}:{})};
}
export function planOaLiveSync(library,input,related={},now=Date.now()){
 const {roster,fixtures,participation_checked_at}=clean(input,now);
 const original=library?.series?.find(s=>String(s.id)===SEASON),previous=original?.oaSchedule;
 if(!roster.teams.length&&!original)return {library,added:0,published:0,withdrawn:0,fixtures:[]};
 if(previous?.participation_checked_at&&(!participation_checked_at||Date.parse(participation_checked_at)<Date.parse(previous.participation_checked_at)))fail('stale_participation',409);
 if(previous&&(previous.source!==marker||!iso(previous.as_of)||!Array.isArray(previous.fixtures)||Date.parse(roster.as_of)<Date.parse(previous.as_of)))fail('stale_snapshot',409);
 const rosterPlan=planRosterImport(library,roster);
 const old=new Map((previous?.fixtures||[]).map(f=>[f.match_id,f]));
 const incoming=new Map(fixtures.map(f=>[f.match_id,f]));
 for(const id of old.keys())if(!incoming.has(id))fail('incomplete_schedule',409);
 const games=related.matches?.games?.[SEASON]||[],bp=Object.values(related.matches?.bpGames||{}).filter(g=>g?.seriesId===SEASON),bracket=related.bracket?.[SEASON];
 if(!Array.isArray(games)||!Array.isArray(bp))fail('target_has_existing_records',409);
 // Do not adopt an unmanaged season which already contains contest results or bracket decisions.
 if(!previous&&(games.length||bp.length||bracket&&Object.keys(bracket).length||related.context?.seriesId===SEASON&&related.context?.matchKey))fail('target_has_existing_records',409);
 const observed=f=>games.some(g=>g.matchKey===fixtureKey(f.match_id))||bp.some(g=>g.matchKey===fixtureKey(f.match_id))||related.context?.seriesId===SEASON&&related.context?.matchKey===fixtureKey(f.match_id);
 const locked=f=>f.action==='publish'&&Date.parse(f.scheduled_at)<=now||observed(f);
 const canonical=({frozen,...f})=>JSON.stringify(f);
 for(const f of fixtures){
  const p=old.get(f.match_id);
  if(p){
   if(f.release_revision<p.release_revision||f.match_version<p.match_version||f.release_revision===p.release_revision&&canonical(f)!==canonical(p))fail('stale_fixture',409);
   // Status overlay can be changed on the same immutable release. A real
   // explicit tombstone for a frozen, elapsed but never observed fixture is safe.
   const frozenWithdrawal=p.action==='publish'&&f.action==='withdraw'&&p.frozen===true&&!observed(p)&&f.match_version===p.match_version&&canonical({...f,action:p.action,release_revision:p.release_revision})===canonical(p);
   if(canonical(f)!==canonical(p)&&locked(p)&&!frozenWithdrawal)fail('started_fixture',409);
  }else if(f.action==='publish'&&Date.parse(f.scheduled_at)<=now)fail('started_fixture',409);
 }
 const published=fixtures.filter(f=>f.action==='publish').length,withdrawn=fixtures.length-published;
 const unchanged=previous&&JSON.stringify(previous.fixtures)===JSON.stringify(fixtures)&&previous.participation_checked_at===participation_checked_at&&!rosterPlan.added;
 if(unchanged)return {library,added:0,published,withdrawn,fixtures};
 const nextLibrary={...rosterPlan.library,series:rosterPlan.library.series.map(s=>String(s.id)===SEASON?{...s,oaSchedule:{source:marker,as_of:roster.as_of,fixtures,...(participation_checked_at?{participation_checked_at}:{})}}:s)};
 return {library:nextLibrary,added:rosterPlan.added,published,withdrawn,fixtures};
}
function credential(env,request){const secret=env.PKC_OA_LIVE_SYNC_SECRET,header=request.headers.get('Authorization')||'';if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret)||header.length!==71)return false;let mismatch=0;const expected='Bearer '+secret;for(let i=0;i<71;i++)mismatch|=expected.charCodeAt(i)^header.charCodeAt(i);return mismatch===0;}
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private,no-store'}});
export async function handleOaLiveSync(request,env,hooks={}){
 const url=new URL(request.url);if(url.pathname!==syncPath)return null;
 if(env.PKC_OA_LIVE_SYNC_ENABLED!=='1'||url.origin!=='https://live.pkc.example.invalid')return json({error:'disabled'},404);
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(request.headers.has('Origin')||!credential(env,request))return json({error:'access_denied'},403);
 try{
  const input=await readBoundedJson(request,512*1024);const cleanInput=clean(input,Date.now());
  const projection_hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify({schema:marker,...cleanInput})))),b=>b.toString(16).padStart(2,"0")).join("");
  const read=hooks.readRecord||readRecord,write=hooks.writeRecord||writeRecord;
  const [library,matches,bracket,context]=await Promise.all(['library','matches','bracket','context'].map(k=>read(env,k)));
  const plan=planOaLiveSync(library.data,input,{matches:matches.data,bracket:bracket.data,context:context.data});
  let revision=Number(library.revision);
  if(plan.library!==library.data){const written=await write(env,'library',plan.library,revision,'oa-schedule-sync');revision=Number(written.revision);}
  return json({ok:true,season:SEASON,added:plan.added,published:plan.published,withdrawn:plan.withdrawn,revision,projection_hash});
 }catch(e){return json({error:e.code||'sync_failed'},e.status||500);}
}
