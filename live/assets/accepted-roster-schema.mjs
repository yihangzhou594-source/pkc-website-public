export const SEASON='2027-spring',SCHEMA='pkc-accepted-roster-v1', MARKER='pkc-oa-accepted-roster-v1';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, subject=/^[0-9a-f]{64}$/;
export function fail(code,status=400){throw Object.assign(new Error(code),{code,status});}
export function plain(value,keys){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));}
function label(s){return typeof s==='string'&&s===s.trim()&&s.length>=1&&s.length<=40&&!/[0-9]{8}|@|[\x00-\x1f\x7f]/u.test(s);}
export function checkRosterEnvelope(input,now=Date.now()){
 if(!plain(input,['schema','season','as_of','team_count','member_count','teams'])||input.schema!==SCHEMA||input.season!==SEASON||!Array.isArray(input.teams)||input.teams.length>20)fail('invalid_snapshot');
 const asOf=typeof input.as_of==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.as_of)?Date.parse(input.as_of):NaN;
 if(!Number.isFinite(asOf)||asOf<now-86400000||asOf>now+60000||new Date(asOf).toISOString()!==input.as_of)fail('stale_snapshot',409);
 if(!Number.isSafeInteger(input.team_count)||input.team_count!==input.teams.length||!Number.isSafeInteger(input.member_count)||input.member_count<0)fail('invalid_snapshot_count');
 const teamIds=new Set(),names=new Set(),slots=new Set(),members=new Set();
 const teams=input.teams.map(t=>{
  if(!plain(t,['id','name','slot','members'])||typeof t.id!=='string'||!uuid.test(t.id)||!label(t.name)||!Number.isSafeInteger(t.slot)||t.slot<1||t.slot>20||!Array.isArray(t.members)||t.members.length<5||t.members.length>6||teamIds.has(t.id)||slots.has(t.slot)||names.has(t.name.toLowerCase()))fail('invalid_team');
  teamIds.add(t.id);slots.add(t.slot);names.add(t.name.toLowerCase());let captains=0;
  const roster=t.members.map(m=>{
   if(!plain(m,['id','alias','role'])||typeof m.id!=='string'||!subject.test(m.id)||!label(m.alias)||!['captain','member'].includes(m.role)||members.has(m.id))fail('invalid_member');
   members.add(m.id);if(m.role==='captain')captains++;return {id:m.id,alias:m.alias,role:m.role};
  });
  if(captains!==1)fail('invalid_captain');
  return {id:t.id,name:t.name,slot:t.slot,members:roster};
 });
 if(members.size!==input.member_count)fail('invalid_snapshot_count');
 teams.sort((a,b)=>a.slot-b.slot);return {schema:SCHEMA,season:SEASON,as_of:input.as_of,team_count:input.team_count,member_count:input.member_count,teams};
}
