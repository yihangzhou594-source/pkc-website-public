import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registrationProgress,registrationStepStatus,registrationViewAccess,verifiedCaptainRoster,receiptTransition} from '../site/season2027/registration-wizard.js';
const base={season:{archived:false},open:true,application:{state:'not_started'},review:null,lobby:null};
const progress=patch=>registrationProgress({...base,...patch});
test('three-stage guidance follows verified state, not synthetic eligibility gates',()=>{
 assert.equal(progress({}).key,'fill');
 assert.equal(progress({application:{state:'pending'},cardStatusConfirmed:true,cardStatus:{case:null}}).key,'upload');
 assert.equal(progress({application:{state:'pending'},cardStatusConfirmed:true,cardStatus:{case:{state:'ready',decision:null}}}).key,'review');
 assert.equal(progress({application:{state:'pending'},cardStatusConfirmed:true,cardStatus:{case:{state:'ready',decision:'returned'}}}).key,'returned');
 assert.equal(progress({application:{state:'pending'},cardStatusConfirmed:false}).key,'unavailable');
 assert.equal(progress({application:{state:'returned'}}).key,'returned');
 const approved={application:{state:'approved'},review:{state:'no_team'},lobby:{own:null,teams:[]}};
 assert.equal(progress(approved).step,2);assert.equal(progress({...approved,lobby:{own:null,teams:[{request_pending:true}]}}).key,'awaitTeam');
 const member={...approved,lobby:{own:{captain:false}},review:{role:'member',can_confirm:true,state:'incomplete',version:'att-v1',terms:'Fixture text',membership_id:'member'}};
 assert.equal(progress(member).key,'confirm');assert.equal(registrationStepStatus(progress(member),2),'teamManaged');assert.equal(registrationStepStatus(progress(member),3),'active');assert.equal(progress({...member,review:{...member.review,confirmed_at:'fixture'}}).key,'member');
 for(const patch of [{version:null},{terms:' '},{membership_id:null},{can_confirm:false}])assert.equal(progress({...member,review:{...member.review,...patch}}).key,'unavailable');
 const captain={...approved,lobby:{own:{team:'fixture',captain:true}},review:{team_id:'fixture',role:'captain',confirmed_at:'fixture',state:'incomplete',members:[{alias:'Captain',self:true,confirmed:true}]}};
 assert.equal(progress(captain).key,'recruit');assert.equal(registrationStepStatus(progress(captain),2),'teamManaged');
 const ready={...captain.review,state:'ready',revision:'a'.repeat(64),members:roster()};
 assert.equal(progress({...captain,review:ready}).key,'captain');
 assert.equal(progress({...captain,review:{...ready,team_id:'another'}}).key,'unavailable');
 const accepted={application:{state:'approved'},review:{state:'accepted',slot:3,accepted_at:'2027-01-12T04:30:00Z',team_status:'active',team_status_revision:0},lobby:null};assert.equal(progress(accepted).key,'registered');assert.equal(progress({...accepted,review:{...accepted.review,team_status:'withdrawn'}}).key,'terminal');assert.equal(progress({...accepted,season:{archived:true}}).key,'archived');
 assert.equal(progress({...accepted,review:{state:'accepted'}}).key,'unavailable');
 for(const state of ['reserved','uploading','retired'])assert.equal(progress({application:{state:'pending'},cardStatusConfirmed:true,cardStatus:{case:{state}}}).key,'cardProgress');
 assert.equal(progress({...approved,open:false}).key,'blocked');assert.equal(registrationStepStatus(progress({...captain,open:false}),2),'closed');
});

function roster(){return Array.from({length:5},(_,i)=>({alias:'Player '+i,confirmed:true,self:i===0}));}
test('show exact completion only for one consistent captain and team, never derive readiness from a count',()=>{
 const own={team:'fixture',captain:true};
 const review={team_id:own.team,role:'captain',confirmed_at:'2027-01-20T00:00:00Z',state:'ready',revision:'b'.repeat(64),members:roster()};
 const status=(patch,team=own)=>verifiedCaptainRoster(team,{...review,...patch});
 assert.deepEqual(status({}),{total:5,confirmed:5,ready:true});
 for(const patch of [{state:'pending'},{confirmed_at:null},{revision:null},{members:roster().slice(1).map((m,i)=>({...m,self:i===0}))}])assert.equal(status(patch).ready,false);
 assert.deepEqual(status({members:roster().map((m,i)=>({...m,confirmed:i!==1}))}),{total:5,confirmed:4,ready:false});
 for(const patch of [{team_id:'other'},{team_id:''},{role:'member'},{members:null},{members:[]},{members:roster().slice(1)},{members:[...roster(),roster()[0]]},{members:[...roster(),{alias:'x',self:false,confirmed:'yes'}]}])assert.equal(status(patch),null);
 assert.equal(status({},{...own,captain:false}),null);
});
test('receipt updates require the same verified season, slot, time and a newer event revision',()=>{
 const a={state:'accepted',slot:3,accepted_at:'2027-01-12T04:30:00Z',team_status:'active',team_status_revision:0};
 const b={...a,team_status:'withdrawn',team_status_revision:1};
 const c={...a,team_status_revision:2};
 assert.equal(receiptTransition(a,b,'season','season'),'terminal');
 assert.equal(receiptTransition(a,{...b,team_status:'disqualified'},'season','season'),'terminal');
 assert.equal(receiptTransition(b,c,'season','season'),'reactivate');
 assert.equal(receiptTransition(a,b,null,null),null);
 assert.equal(receiptTransition(a,b,'season','other'),null);
 for(const patch of [{slot:5},{accepted_at:null},{state:'pending'},{team_status:'other'},{team_status_revision:null},{team_status_revision:1},{team_status_revision:0}])assert.equal(receiptTransition(b,{...c,...patch},'season','season'),null);
});


test('addressable registration views never offer future steps without the exact current team role',()=>{
 const first=progress({});assert.deepEqual(registrationViewAccess(first,{}),{mode:'wizard',allowed:[1],recommended:1});
 const state={application:{state:'approved'},review:{state:'no_team'},lobby:{own:null,teams:[]}};
 assert.deepEqual(registrationViewAccess(progress(state),state),{mode:'wizard',allowed:[1,2],recommended:2});
 const team={...state,review:{state:'incomplete',role:'member',team_id:'fixture',confirmed_at:'fixture'},lobby:{own:{team:'fixture',captain:false}}};
 assert.deepEqual(registrationViewAccess(progress(team),team),{mode:'wizard',allowed:[1,2,3],recommended:3});
 const malformed={...team,review:{...team.review,team_id:undefined},lobby:{own:{captain:false}}};assert.deepEqual(registrationViewAccess(progress(malformed),malformed),{mode:'wizard',allowed:[1,2],recommended:2});
 const wrong={...team,lobby:{own:{team:'different',captain:false}}};assert.deepEqual(registrationViewAccess(progress(wrong),wrong),{mode:'wizard',allowed:[1,2],recommended:2});
 const accepted={...state,review:{state:'accepted'}};assert.deepEqual(registrationViewAccess(progress(accepted),accepted),{mode:'receipt',allowed:[3],recommended:3});
});
