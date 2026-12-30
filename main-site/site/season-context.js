import {requestTimeout} from './request-timeout.js';
// Season scope is an authority assertion, not inferred from local time, URL or display labels.
// Legacy 2027 endpoints remain pinned until a server-side generic, scoped API is deployed.
export const LEGACY_SEASON_ID = '2027-spring';
export const LEGACY_SCOPE = Object.freeze({id:LEGACY_SEASON_ID, legacy:true});
const own=(o,k)=>Object.hasOwn(o,k);
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validId=v=>typeof v==='string'&&/^20\d{2}-(spring|autumn)$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>=1;
const fail=()=>{throw new Error('Season scope unavailable');};
const explicitEnvelope=value=>own(value,'lifecycle_state')||own(value,'active_season_id')||own(value,'context_revision');

// Only a fixed, explicitly requested legacy season may accept responses from v1 APIs.
// A future v2 response must bind id, active season, lifecycle and context revision together.
function identity(value,scope,idField){
 if(!record(value)||!record(scope)||!validId(scope.id)||value[idField]!==scope.id)return false;
 if(!explicitEnvelope(value))return scope.legacy===true&&scope.id===LEGACY_SEASON_ID;
 if(!validId(value.active_season_id)||!positive(value.context_revision))return false;
 if(!['active','archived'].includes(value.lifecycle_state))return false;
 if(value.lifecycle_state==='active'&&value.active_season_id!==scope.id)return false;
 if(value.lifecycle_state==='archived'&&value.active_season_id===scope.id)return false;
 if(scope.contextRevision!==undefined&&(value.context_revision!==scope.contextRevision||value.active_season_id!==scope.activeSeasonId||value.lifecycle_state!==scope.lifecycleState))return false;
 return true;
}
export function matchesSeasonScope(value,scope=LEGACY_SCOPE,idField='id'){
 if(!['id','season'].includes(idField)||!identity(value,scope,idField))return false;
 if(explicitEnvelope(value)&&own(value,'archived')&&value.archived!==(value.lifecycle_state==='archived'))return false;
 return true;
}
// Strict public context for generic future routes, with no legacy fallback.
// No draft may be returned by this authority endpoint and no season may be selected by guessing its ID.
export function validatePublicSeasonContext(value,{requestedSeason=null}={}){
 if(!record(value)||!validId(value.id)||requestedSeason!==null&&(!validId(requestedSeason)||value.id!==requestedSeason))return fail();
 const scope={id:value.id,legacy:false};
 if(!matchesSeasonScope(value,scope)||!explicitEnvelope(value)||typeof value.archived!=='boolean'||!positive(value.revision))return fail();
 if(requestedSeason===null&&(value.lifecycle_state!=='active'||value.id!==value.active_season_id))return fail();
 if(typeof value.registration_open!=='boolean'||typeof value.full!=='boolean'||typeof value.schedule_public!=='boolean'||!Number.isSafeInteger(value.capacity)||value.capacity<1||value.capacity>200||typeof value.closes_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.closes_at)||!Number.isFinite(Date.parse(value.closes_at)))return fail();
 if(value.archived&&value.registration_open||value.full&&value.registration_open)return fail();
 if(typeof value.rules!=='string'||!['hidden','preview','official'].includes(value.rules)||typeof value.announcement!=='string'||value.announcement.length>5000||!Array.isArray(value.matches)||value.matches.length>1200)return fail();
 if(!value.schedule_public&&value.matches.length)return fail();
 // Match payloads require their own per-feature validation; this scope only permits reads.
 return Object.freeze({id:value.id,legacy:false,lifecycleState:value.lifecycle_state,activeSeasonId:value.active_season_id,contextRevision:value.context_revision,revision:value.revision,readOnly:true,archived:value.archived,registrationOpen:value.registration_open,full:value.full,schedulePublic:value.schedule_public,capacity:value.capacity,closesAt:value.closes_at,rules:value.rules,announcement:value.announcement});
}
const publicContextURL='https://oa.pkc.example.invalid/api/event/season-context';
export async function fetchPublicSeasonScope({requestedSeason=null,fetcher=globalThis.fetch}={}){
 if(requestedSeason!==null&&!validId(requestedSeason))return fail();
 const url=new URL(publicContextURL);if(requestedSeason!==null)url.searchParams.set('season',requestedSeason);
 const response=await fetcher(url.href,{credentials:'omit',cache:'no-store',redirect:'error',signal:requestTimeout(5000)});
 if(!response.ok)return fail();
 return validatePublicSeasonContext(await response.json(),{requestedSeason});
}
// Intentionally do not enable generic writes. This check merely asserts fresh authority before a future
// scoped private read. Server APIs must still verify membership, revision and eligibility themselves.
export function requireScopedPrivateRead(value,scope){
 if(!record(scope)||scope.legacy!==false||scope.lifecycleState!=='active'||scope.readOnly!==true||!matchesSeasonScope(value,scope,'season'))return fail();
 return value;
}
