import test from 'node:test';import assert from 'node:assert/strict';
import {validateWeeklyResponse,weeklyPayload,votePayload,createWeeklyAvailability} from '../site/season2027/weekly-availability.js';
const start='2027-01-25T18:00+08:00',next='2027-01-25T20:00+08:00',last='2027-01-25T22:00+08:00';
const week={week_start:'2027-01-25',first:true,deadline:'2027-01-24T04:00:00Z',can_submit:true,revision:0,mode:null,intervals:[],submitted_at:null,status:'missing',available_days:['2027-01-25'],slots:[{start,end:next,available_count:2},{start:next,end:last,available_count:1},{start:last,end:'2027-01-26T00:00+08:00',available_count:0}],member_count:5,responded_count:2,my_selection:[],my_revision:0,my_needs_review:false,can_vote:true,my_note:'',team_notes:[{alias:'Player',note:'After class'}],note:''};
const result={enabled:true,context_key:'a'.repeat(64),consent_required:false,consent_version:'weekly-rally-20261229-v1',team_name:'Synthetic team',is_captain:true,accepted:false,policy_revision:1,weeks:[week]};
test('vote sends only own allowed slots and note, including explicit empty vote',()=>{
 assert.deepEqual(votePayload(result,week,{context_key:result.context_key,slots:[next,start],note:'  After class  '}),{week_start:week.week_start,policy_revision:1,context_key:result.context_key,revision:0,slots:[start,next],note:'After class'});
 assert.deepEqual(votePayload({...result,is_captain:false},week,{context_key:result.context_key,slots:[],note:''}).slots,[]);
 assert.throws(()=>votePayload(result,week,{context_key:result.context_key,slots:['2027-01-25T10:00+08:00'],note:''}));assert.throws(()=>votePayload(result,week,{context_key:result.context_key,slots:[start,start],note:''}));
 assert.throws(()=>votePayload(result,week,{context_key:result.context_key,slots:[],note:'Call 12345678'}));assert.throws(()=>votePayload(result,{...week,can_vote:false},{context_key:result.context_key,slots:[],note:''}));
});
test('captain final submission preserves adjacent exact two-hour slots; members cannot write',()=>{
 assert.deepEqual(weeklyPayload(result,week,{context_key:result.context_key,mode:'ranges',slots:[start,next],note:'Final note'}).intervals,[{start,end:next},{start:next,end:last}]);
 assert.deepEqual(weeklyPayload(result,week,{context_key:result.context_key,mode:'all',slots:[start],note:''}).intervals,[]);
 assert.throws(()=>weeklyPayload(result,week,{context_key:result.context_key,mode:'ranges',slots:[],note:''}));assert.throws(()=>weeklyPayload({...result,is_captain:false},week,{context_key:result.context_key,mode:'none',slots:[],note:''}));
 assert.throws(()=>weeklyPayload(result,{...week,can_submit:false},{context_key:result.context_key,mode:'all',slots:[],note:''}));
});
test('strict current response and observed slots cannot report impossible aggregation or duplicate days',()=>{
 assert.deepEqual(validateWeeklyResponse(result),result);assert.throws(()=>validateWeeklyResponse({...result,weeks:[week,week]}));
 assert.throws(()=>validateWeeklyResponse({...result,weeks:[{...week,slots:[{...week.slots[0],available_count:3}]}]}));
 assert.throws(()=>validateWeeklyResponse({...result,weeks:[{...week,slots:[{start:'2027-01-25T10:00+08:00',end:'2027-01-25T12:00+08:00',available_count:1}]}]}));
 assert.equal(validateWeeklyResponse({...result,weeks:[{...week,status:'needs_review',my_needs_review:true}]}).weeks[0].my_needs_review,true);
});
test('same numeric revisions in another membership epoch cannot reuse a vote or captain draft',()=>{
 const nextContext={...result,context_key:'b'.repeat(64)};
 const oldVote={context_key:result.context_key,slots:[start],note:'Old private note'};
 assert.throws(()=>votePayload(nextContext,week,oldVote),/context/);
 assert.throws(()=>weeklyPayload(nextContext,week,{...oldVote,mode:'ranges'}),/context/);
 assert.throws(()=>votePayload(result,week,{slots:[start],note:''}),/context/);
 assert.throws(()=>validateWeeklyResponse({...result,context_key:null}));
 assert.throws(()=>validateWeeklyResponse({...result,context_key:'A'.repeat(64)}));
 assert.equal(validateWeeklyResponse({...result,enabled:false,team_name:null,context_key:null,weeks:[]}).context_key,null);
});

test('organizer-only notes never enter member response state; consent masks private note data',()=>{
 const supplied={...result,is_captain:false,weeks:[{...week,can_submit:false,note:'Organizer only'}]};
 const safe=validateWeeklyResponse(supplied);assert.equal(safe.weeks[0].note,'');assert.equal(safe.weeks[0].team_notes[0].note,'After class');assert.equal(supplied.weeks[0].note,'Organizer only');
 const consent={...result,consent_required:true,weeks:[{...week,can_submit:false,can_vote:false,slots:week.slots.map(s=>({...s,available_count:null})),note:'Organizer only',my_note:'Private personal',team_notes:[{alias:'Player',note:'Private team'}]}]};
 const masked=validateWeeklyResponse(consent).weeks[0];assert.equal(masked.note,'');assert.equal(masked.my_note,'');assert.deepEqual(masked.team_notes,[]);
});

test('verified silent weekly authority boundaries clear old projections only, never a transport failure or outdated callback',async()=>{
 let next=result,changes=0;const ui=createWeeklyAvailability({rpc:async()=>next,changed:()=>changes++});await ui.load('account|team',{teamName:result.team_name});const old=ui.snapshot();
 assert.equal(ui.observeAuthority(old,null,{status:503}),false);assert.equal(ui.snapshot(),old);assert.equal(changes,0);
 assert.equal(ui.observeAuthority(old,null,{status:403}),true);assert.equal(ui.snapshot(),null);assert.equal(changes,1);
 await ui.load('account|team',{teamName:result.team_name});const fresh=ui.snapshot();assert.equal(ui.observeAuthority(old,null,{status:403}),false);assert.equal(ui.snapshot(),fresh);
 assert.equal(ui.observeAuthority(fresh,{...result,context_key:'b'.repeat(64)}),true);assert.equal(ui.snapshot().context_key,'b'.repeat(64));
 assert.equal(ui.observeAuthority(ui.snapshot(),{...result,context_key:'b'.repeat(64),consent_required:true,weeks:[{...week,can_vote:false,can_submit:false,slots:week.slots.map(slot=>({...slot,available_count:null}))}]}),true);assert.deepEqual(ui.snapshot().weeks[0].team_notes,[]);
 assert.equal(ui.observeAuthority(ui.snapshot(),{...result,enabled:false,context_key:null,team_name:null,policy_revision:null,weeks:[]}),true);assert.deepEqual(ui.snapshot().weeks,[]);assert.equal(ui.snapshot().enabled,false);
});
test('permissions, policy or authorised slots changing invalidate the previous weekly projection; order and aggregate refresh alone do not',async()=>{
 for(const patch of [{policy_revision:2},{weeks:[{...week,can_vote:false}]},{weeks:[{...week,can_submit:false}]},{weeks:[{...week,slots:week.slots.slice(1)}]},{weeks:[{...week,deadline:'2027-01-21T04:00:00Z'}]}]){
  let changes=0;const ui=createWeeklyAvailability({rpc:async()=>result,changed:()=>changes++});await ui.load('fixture');
  const old=ui.snapshot();
  assert.equal(ui.observeAuthority(old,{...result,weeks:[{...week,responded_count:3,slots:week.slots.slice().reverse()}]}),false);
  assert.equal(ui.observeAuthority(old,{...result,...patch}),true);assert.equal(changes,1);
  assert.equal(ui.observeAuthority(old,result),false,'cannot replay an old permission snapshot');
 }
});

test('late captain read lost to a confirmed demotion even without an initial weekly projection',async()=>{
 let release,read=0;
 const member={...result,is_captain:false,weeks:[{...week,can_submit:false}]};
 const ui=createWeeklyAvailability({rpc:async()=>{
  if(++read===1)throw {status:403};
  if(read===2)return new Promise(r=>{release=r;});
  return result;
 },changed:()=>{}});
 await ui.load('fixture',{teamName:result.team_name,role:'captain'});
 assert.equal(ui.snapshot(),null);
 const retry=ui.load('fixture',{notify:true});
 assert.equal(ui.roleChanged('member'),true);
 const accept=ui.suspendRole('member');
 accept(member);
 release(result);await retry;
 assert.equal(ui.snapshot().is_captain,false);
 assert.equal(ui.snapshot().weeks[0].can_submit,false);
 accept(result);
 assert.equal(ui.snapshot().is_captain,false,'role check is one use');
 await ui.load('fixture',{notify:true});
 assert.equal(ui.snapshot(),null,'retry also enforces the verified role');
});

test('competition week label uses actual authorized days and explicitly identifies holiday gaps',async()=>{
 const {weeklyDateSummary}=await import('../site/season2027/weekly-availability.js');
 assert.deepEqual(weeklyDateSummary({week_start:'2027-02-01',available_days:['2027-02-01','2027-02-02','2027-02-03','2027-02-04','2027-02-05']}),{range:'2027-02-01 – 02-05',unavailable:['2027-02-06','2027-02-07']});
 assert.deepEqual(weeklyDateSummary({week_start:'2027-04-05',available_days:['2027-04-05','2027-04-06','2027-04-07','2027-04-08','2027-04-09','2027-04-10']}),{range:'2027-04-05 – 04-10',unavailable:['2027-04-11']});
 assert.deepEqual(weeklyDateSummary({week_start:'2027-01-25',available_days:['2027-01-25','2027-01-26','2027-01-27','2027-01-28','2027-01-29','2027-01-30','2027-01-31']}),{range:'2027-01-25 – 01-31',unavailable:[]});
 assert.deepEqual(weeklyDateSummary({week_start:'2027-02-01',available_days:['2027-02-05','2027-02-02','2027-02-03','2027-02-08','invalid','2027-02-02']}),{range:'2027-02-02 – 02-05',unavailable:['2027-02-01','2027-02-04','2027-02-06','2027-02-07']});
 assert.deepEqual(weeklyDateSummary({week_start:'2027-02-01',available_days:[]},'en'),{range:'2027-02-01 · No eligible match dates',unavailable:[]});
 assert.deepEqual(weeklyDateSummary({week_start:'2027-02-01'}),{range:'2027-02-01 · 无可赛日期',unavailable:[]});
 assert.deepEqual(weeklyDateSummary(null,'en'),{range:'No eligible match dates',unavailable:[]});
 assert.deepEqual(weeklyDateSummary({week_start:'2026-12-28',available_days:['2026-12-31','2027-01-01']}),{range:'2026-12-31 – 2027-01-01',unavailable:['2026-12-28','2026-12-29','2026-12-30','2027-01-02','2027-01-03']});
 // Label handling cannot fabricate a selectable holiday slot.
 assert.throws(()=>votePayload(result,{...week,available_days:['2027-01-25']},{context_key:result.context_key,slots:['2027-01-26T18:00+08:00'],note:''}));
});