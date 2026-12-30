import {one,stmt,batch,guard,assertRole,err,int,now} from './common.mjs';
const season='2027-spring';
const formats=['unconfirmed','groups','swiss','knockout','custom'];
export const defaultMinutes=best=>Number(best)===3?120:Number(best)===5?180:240;
export const matchDuration=m=>`COALESCE((SELECT minutes FROM oa_match_schedule_duration sd WHERE sd.match_id=${m}.id),CASE ${m}.best_of WHEN 3 THEN 120 WHEN 5 THEN 180 ELSE 240 END)`;
export const policyDuration=(p,b)=>p['bo'+b+'_minutes']??defaultMinutes(b);
const day=s=>{if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d$/.test(s))throw err('香港日期格式不正确。');const d=new Date(s+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s)throw err('香港日期无效。');return s;};
const epochMillis=time=>`ROUND(unixepoch(${time},'subsec')*1000)`;
const endDay=(time,duration)=>`date((${epochMillis(time)}+(${duration})*60000-1)/1000.0,'unixepoch','+8 hours')`;
const startDay=time=>`date(${time},'+8 hours')`;
// Whole reserved interval must fit the current policy. No change to old snapshots.
export function scheduleWindowSql(time,duration){
 return `EXISTS(SELECT 1 FROM oa_schedule_policy sp WHERE sp.season='2027-spring' AND ${startDay(time)}>=sp.start_day
 AND (sp.end_day IS NULL OR ${endDay(time,duration)}<=sp.end_day)
 AND NOT EXISTS(SELECT 1 FROM json_each(sp.breaks) br WHERE json_extract(br.value,'$.start')<=${endDay(time,duration)}
 AND json_extract(br.value,'$.end')>=${startDay(time)}))`;
}
export function overlapsSql(time,duration,m='m'){
 return `${epochMillis(time)}<${epochMillis(m+'.scheduled_at')}+(${matchDuration(m)})*60000 AND ${epochMillis(m+'.scheduled_at')}<${epochMillis(time)}+(${duration})*60000`;
}
export function matchConflictsSql(m='m',other='clash',time=m+'.scheduled_at',duration=matchDuration(m)){
 return `NOT EXISTS(SELECT 1 FROM matches ${other} WHERE ${other}.id<>${m}.id AND ${overlapsSql(time,duration,other)}
 AND (${other}.team_a IN(${m}.team_a,${m}.team_b) OR ${other}.team_b IN(${m}.team_a,${m}.team_b)
 OR ${other}.referee_id IN(${m}.referee_id,${m}.director_id,${m}.commentator_id)
 OR ${other}.director_id IN(${m}.referee_id,${m}.director_id,${m}.commentator_id)
 OR ${other}.commentator_id IN(${m}.referee_id,${m}.director_id,${m}.commentator_id)))`;
}
export async function readPolicy(env){const row=await one(env.DB,'SELECT * FROM oa_schedule_policy WHERE season=?',season);if(!row)throw err('赛程配置未初始化。',503);return {...row,breaks:JSON.parse(row.breaks)};}
export function validateReservationDurations(p){
 const bo3_minutes=int(p.bo3_minutes,15,720),bo5_minutes=int(p.bo5_minutes,15,720),bo7_minutes=int(p.bo7_minutes,15,720);
 if(bo3_minutes>bo5_minutes||bo5_minutes>bo7_minutes)throw err('赛程预留时长应随赛制增加。');
 return {bo3_minutes,bo5_minutes,bo7_minutes};
}
export function validatePolicy(p){
 if(!p||p.confirmed!==true||!formats.includes(p.format))throw err('请确认赛事编排设置。');
 const start_day=day(p.start_day),end_day=p.end_day===null||p.end_day===''?null:day(p.end_day);
 if(end_day!==null&&end_day<start_day)throw err('赛事结束日期不得早于开始日期。');
 if(!Array.isArray(p.breaks)||p.breaks.length>24)throw err('休赛期最多24段。');
 const breaks=p.breaks.map(b=>{const start=day(b?.start),end=day(b?.end);if(start>end||start<start_day||(end_day&&end>end_day))throw err('休赛期无效或超出赛季日期。');return {start,end};}).sort((a,b)=>a.start.localeCompare(b.start));
 if(breaks.some((b,i)=>i>0&&b.start<=breaks[i-1].end))throw err('休赛期不得重叠。');
 const {bo3_minutes,bo5_minutes,bo7_minutes}=validateReservationDurations(p);
 return {start_day,end_day,breaks,bo3_minutes,bo5_minutes,bo7_minutes,format:p.format,revision:int(p.revision,1,999999998)};
}
export async function savePolicy(env,actor,payload){
 assertRole(actor,'chair');const p=validatePolicy(payload),db=env.DB,at=now();
 await batch(db,[guard(db,actor,'schedule_policy_update',season,'EXISTS(SELECT 1 FROM oa_schedule_policy WHERE season=? AND revision=?)',[season,p.revision],at),
 stmt(db,'UPDATE oa_schedule_policy SET revision=revision+1,start_day=?,end_day=?,breaks=?,bo3_minutes=?,bo5_minutes=?,bo7_minutes=?,format=?,updated_at=? WHERE season=? AND revision=?',p.start_day,p.end_day,JSON.stringify(p.breaks),p.bo3_minutes,p.bo5_minutes,p.bo7_minutes,p.format,at,season,p.revision)]);
 return readPolicy(env);
}
// Group single-round-robin, BO3 only. Groups and composition are explicit chair choices;
// no ranking, advancement, Swiss pairing or knockout seeding is inferred.
export function groupDraft(groups,allowed){
 if(!Array.isArray(groups)||groups.length<1||groups.length>10)throw err('请选择1至10个小组。');
 const ids=new Set(),labels=new Set(),out=[];
 for(const record of groups){
  const label=int(record?.group,1,10),group=record?.team_ids;if(labels.has(label))throw err('小组不得重复。');labels.add(label);
  if(!Array.isArray(group)||group.length<2||group.length>20)throw err('每组至少2队。');
  for(const id of group){if(typeof id!=='string'||!allowed.has(id)||ids.has(id))throw err('队伍不符合报名条件或重复。');ids.add(id);}
  if(ids.size>20)throw err('队伍最多20支。');
  // Circle rotation; null is a bye, never a fake match or a win.
  const rotation=[...group];if(rotation.length%2)rotation.push(null);
  for(let round=1;round<rotation.length;round++){
   for(let i=0;i<rotation.length/2;i++){const a=rotation[i],b=rotation[rotation.length-1-i];if(a!==null&&b!==null)out.push({group:label,round,team_a:a,team_b:b,best_of:3});}
   rotation.splice(1,0,rotation.pop());
  }
 }
 return out;
}
