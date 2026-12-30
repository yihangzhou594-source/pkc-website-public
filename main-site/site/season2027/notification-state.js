// Validate only the notification service's current public projection. Never
// retain arbitrary response properties or infer authority from malformed data.
const knownSections={
 registration_start:['registration'],registration_returned:['registration'],registration_cancelled:['registration'],registration_pending:['registration'],registration_approved:['registration'],registration_accepted:['registration'],registration_withdrawn:['registration'],registration_disqualified:['registration'],team_join_request:['registration'],team_create:['registration'],team_commitment:['registration'],team_submit:['registration'],
 permission:['office'],match:['schedule'],official_result:['schedule'],
 // Existing client labels retained for compatible scoped office projections.
 availability:['office','event-availability'],document:['office','documents'],reschedule:['office','documents'],adjudication:['office','adjudications']
};
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validTime=v=>typeof v==='string'&&v.length<45&&Number.isFinite(Date.parse(v));
const nullableTime=v=>v===null||validTime(v);
const validKey=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validateNotificationSnapshot(value){
 if(!record(value)||!Array.isArray(value.items)||value.items.length>200||!Number.isSafeInteger(value.unread)||!Number.isSafeInteger(value.action_count))throw Error('invalid notification snapshot');
 const keys=new Set(),items=value.items.map(row=>{
  if(!record(row)||!validKey(row.key)||keys.has(row.key)||typeof row.kind!=='string'||typeof row.section!=='string'||!Object.hasOwn(knownSections,row.kind)||!knownSections[row.kind].includes(row.section)||typeof row.action!=='boolean'||!nullableTime(row.time)||!nullableTime(row.seen_at))throw Error('invalid notification row');
  keys.add(row.key);return {key:row.key,kind:row.kind,action:row.action,section:row.section,time:row.time,seen_at:row.seen_at};
 });
 if(value.unread!==items.filter(x=>x.seen_at===null).length||value.action_count!==items.filter(x=>x.action).length)throw Error('invalid notification count');
 return items;
}
// A background snapshot can immediately remove or downgrade existing projected
// rights, but does not silently append new items. Read receipts remain separate.
export function retainAuthorizedRows(previous,fresh){
 const current=new Map(fresh.map(x=>[x.key,x])),rows=[];let revoked=false;
 for(const old of previous){const next=current.get(old.key);if(!next){revoked=true;continue;}
  if(next.kind!==old.kind||next.section!==old.section)throw Error('inconsistent notification key');
  if(old.action&&!next.action){rows.push(next);revoked=true;}else rows.push(old);
 }
 return {rows,revoked};
}
export function validateNotificationReceipt(value){if(!record(value)||!validTime(value.seen_at))throw Error('invalid notification receipt');return value.seen_at;}