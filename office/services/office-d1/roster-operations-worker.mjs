import {participationEnabled,one} from './common.mjs';
import {autoSyncRoster} from './accepted-roster.mjs';
import {pushLiveSchedule} from './live-schedule-sync.mjs';
// Deployment must be explicitly authorised. No public route or confidential export.
const cron='*/5 * * * *';
const stages=new Set(['rpc_config','rpc_fetch','rpc_status','rpc_body','rpc_json','authority_validate','d1_binding','d1_read','reconcile','d1_commit','d1_postcheck']);
export default {
 async scheduled(controller,env){
  if(controller?.cron!==cron)return {state:'disabled'};
  try{
   const result=await autoSyncRoster(env);
   if(result.state==='synced')console.log(JSON.stringify({event:'accepted_roster.auto_sync',state:'synced',team_count:result.team_count,member_count:result.member_count,schedule_conflicts:result.schedule_conflicts}));
   if(result.state==='synced'){
    try{const delivery=await pushLiveSchedule(env);console.log(JSON.stringify({event:'accepted_roster.live_sync',...delivery}));}
    catch{console.warn(JSON.stringify({event:'accepted_roster.live_sync',state:'unavailable'}));throw new Error('Live roster and schedule sync unavailable');}
   }
   return result;
  }catch(error){
   // On a failed roster/status fetch the local health fence is already closed.
   // If Live is reachable, project that closed overlay immediately; otherwise
   // its last participation timestamp expires independently. Never reopen on failure.
   if(participationEnabled(env))try{if((await one(env.DB,`SELECT healthy FROM oa_team_participation_sync_state WHERE season='2027-spring'`))?.healthy===0)await pushLiveSchedule(env);}catch{}
   const state=error?.status===409?'conflict':'unavailable';
   const stage=stages.has(error?.rosterStage)?error.rosterStage:'unknown';
   console.warn(JSON.stringify({event:'accepted_roster.auto_sync',state,stage}));
   // Report failure to scheduled-worker monitoring without raw upstream or identity data.
   throw new Error('Accepted roster automatic sync '+state);
  }
 },
 async fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});}
};
