import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {fixture,A,B,at} from './current-season-business-fixture.mjs';
import {approveOfficial,officialRead,saveOfficialStage,confirmAdvancement,officialPublic,officialArchiveSnapshot,stageStandings} from './official-results.mjs';
import worker from './worker.mjs';
const past='2026-12-01T00:00:00.000Z', C='spring27:33333333-3333-4333-8333-333333333333',D='spring27:44444444-4444-4444-8444-444444444444';
const ok=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
async function seeded(t,extra=[]){
 const f=await fixture(t),{env,run}=f;env.OA_OFFICIAL_RESULTS_ENABLED='1';
 for(const [i,id] of extra.entries()){
  await run('INSERT INTO teams VALUES(?,?,1,?,?)',id,'合成附队'+i,at,at);
  await run('INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)','2027-spring',id.slice(9),'合成附队'+i,i+3);
 }
 await run('INSERT INTO oa_accepted_roster_snapshots VALUES(?,?,?,?,?,?,?)','2027-spring',at,1,'a'.repeat(64),extra.length+2,11,at);
 await run("UPDATE matches SET stage='Stage A',scheduled_at=?,published=1 WHERE id='m'",past);
 async function live(id,a=2,b=1){
  await run("INSERT INTO oa_event_releases VALUES(?,1,1,'publish',?,'chair',1,?)",id,JSON.stringify({code:id}),past);
  await run('INSERT INTO oa_prediction_bindings VALUES(?,1,1,?,?,?,?)',id,'2027-spring','fixture-'+id,'left','right');
  await run('INSERT INTO oa_prediction_results VALUES(?,1,1,?,?,?)',id,a,b,past);
 }
 await live('m');
 async function fixtureMatch(id,round,stage,a,b,scoreA=2,scoreB=1){
  await run('INSERT INTO matches VALUES(?,?,?,?,?,?,3,?,?,1,NULL,NULL,NULL,NULL,1,1,?,?)',id,id,round,stage,a,b,past,'ref',at,at);
  await live(id,scoreA,scoreB);
 }
 async function approve(id,overrides={}){
  const state=await officialRead(env,f.actors.chair),m=state.matches.find(x=>x.id===id);
  assert(m?.candidate,'missing candidate '+id);
  const c=m.candidate;
  return approveOfficial(env,f.actors.chair,{action:'approve',match_id:id,match_version:m.match_version,release_revision:m.release_revision,official_revision:m.official_revision,source_kind:c.source_kind,source_revision:c.source_revision,source_ref:c.source_ref,reason:'Verified game report',confirmed:true,...overrides});
 }
 async function get(table){return (await f.DB.prepare('SELECT COUNT(*) n FROM '+table).first()).n;}
 return {...f,fixtureMatch,approve,get};
}
function cfg(format,terminal,pools,rounds=1){return {stage:'Stage A',format,pools,rounds,criteria:['points'],win_points:3,loss_points:0,terminal};}
async function stage(f,c,rev=0){return saveOfficialStage(f.env,f.actors.chair,{action:'stage',revision:rev,config:c,confirmed:true});}
async function draft(f,params={}){
 const s=(await officialRead(f.env,f.actors.chair)).stages.find(s=>s.config.stage==='Stage A');
 return confirmAdvancement(f.env,f.actors.chair,{action:'advance',stage:'Stage A',stage_revision:s.revision,advancement_revision:s.advancement_revision,evidence_hash:s.evidence_hash,ties:[],pairs:[],next_stage:null,next_round:null,best_of:null,confirmed:true,...params});
}
test('gate, scope, approved Live exact score source, no automatic results or prediction wallet writes',async t=>{
 const f=await seeded(t),{env,actors,DB,run}=f;
 const call=(path,payload,person='chair',origin='https://oa.pkc.example.invalid')=>worker.fetch(new Request(origin+path,{method:payload?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...(person&&{Cookie:'__Host-pkc_oa='+f.tokens[person]})},...(payload&&{body:JSON.stringify(payload)})}),env);
 const before=await officialRead(env,actors.chair);
 assert.equal(before.matches.length,1);assert.equal(before.matches[0].candidate.score_a,2);
 assert.equal((await officialPublic(env)).results.length,0);
 await ok(await call('/api/official-results',null,null),401);await ok(await call('/api/official-results',null,'ref'),403);
 env.OA_OFFICIAL_RESULTS_ENABLED='0';await ok(await call('/api/official-results',null),404);env.OA_OFFICIAL_RESULTS_ENABLED='1';
 const payload={action:'approve',match_id:'m',match_version:1,release_revision:1,official_revision:0,source_kind:'live',source_revision:1,source_ref:'live:1',reason:'Verified live report',confirmed:true};
 await ok(await call('/api/official-results',{...payload,score_a:4}),400);
 await ok(await call('/api/official-results',{...payload,source_revision:2}),409);
 await ok(await call('/api/official-results',payload,'ref'),403);
 await ok(await call('/api/official-results',payload),200);
 await ok(await call('/api/official-results',payload),409);
 assert.equal(await f.get('oa_official_results'),1);assert.equal(await f.get('oa_prediction_point_releases'),0);assert.equal(await f.get('oa_prediction_point_outbox'),0);
 const publicResponse=await worker.fetch(new Request('https://oa.pkc.example.invalid/api/official-results/public',{headers:{Origin:'https://pkc.example.invalid'}}),env);
 const pub=await ok(publicResponse);assert.equal(pub.results[0].score_a,2);assert.equal(pub.results[0].score_b,1);assert.equal(pub.results[0].review_pending,false);assert(!JSON.stringify(pub).includes('source_ref'));assert(!JSON.stringify(pub).includes('approved_by'));assert(!JSON.stringify(pub).includes('Verified live report'));
 await assert.rejects(()=>run("UPDATE oa_official_results SET score_b=0 WHERE match_id='m'"),/immutable|abort/i);
 await assert.rejects(()=>officialArchiveSnapshot(env),/不可归档/);
});
test('immutable pending correction blocks approval, accepted correction requires fresh formal approval and invalidates stage seal',async t=>{
 const f=await seeded(t),{env,run,actors}=f;
 await f.approve('m');
 await stage(f,cfg('knockout',true,[{name:'Final',teams:[A,B],qualify:0}]));
 await draft(f);assert.equal((await officialArchiveSnapshot(env)).stages.length,1);
 await run("INSERT INTO oa_prediction_charts VALUES('m',1,1,'g',1,?,?,?)",'a'.repeat(64),past,past);
 const correctionId='c'.repeat(64);
 await run("INSERT INTO oa_prediction_corrections VALUES(?,'m',1,1,'g',1,0,2,1,'pending',?,NULL,NULL)",correctionId,past);
 const pending=await officialRead(env,actors.chair);assert.equal(pending.matches[0].candidate,null);assert.equal(pending.matches[0].fresh,false);assert.equal(pending.stages[0].approved_snapshot,null);
 assert.equal((await officialPublic(env)).results[0].review_pending,true);
 await assert.rejects(()=>officialArchiveSnapshot(env),/不可归档/);
 await run("UPDATE oa_prediction_corrections SET status='accepted',decided_by='chair',decided_at=? WHERE correction_id=?",past,correctionId);
 await f.approve('m');assert.equal(await f.get('oa_official_results'),2);
 assert.equal((await officialPublic(env)).results[0].outcome,'b_win');
 await draft(f);assert.equal((await officialArchiveSnapshot(env)).results[0].score_b,2);
 assert.equal(await f.get('oa_official_advancements'),2);
});
test('complete group ranking advances all qualified teams with explicit pairing, only drafts; rejects omission and stale candidate',async t=>{
 const f=await seeded(t,[C,D]),{env,actors}=f;
 await f.fixtureMatch('m2',1,'Stage A',C,D);
 await f.approve('m');await f.approve('m2');
 await assert.rejects(()=>stage(f,cfg('groups',false,[{name:'Only',teams:[A,B],qualify:1}])),/至少|分组|未覆盖/);
 await stage(f,cfg('groups',false,[{name:'G1',teams:[A,B],qualify:1},{name:'G2',teams:[C,D],qualify:1}]));
 const count=await f.get('matches');
 const s=(await officialRead(env,actors.chair)).stages[0];
 assert.equal(s.calculation.blockers.length,0);assert.equal(s.calculation.pools[0].standings[0].team_id,A);
 await assert.rejects(()=>draft(f,{pairs:[[A,D]],next_stage:'Final',next_round:2,best_of:5}),/配对/);
 await assert.rejects(()=>draft(f,{evidence_hash:'f'.repeat(64),pairs:[[A,C]],next_stage:'Final',next_round:2,best_of:5}),/变更/);
 await draft(f,{pairs:[[A,C]],next_stage:'Final',next_round:2,best_of:5});
 assert.equal(await f.get('matches'),count);
 const approved=(await officialRead(env,actors.chair)).stages[0];assert.deepEqual(approved.approved_snapshot.qualified,[A,C]);assert.equal(approved.pairs[0].best_of,5);
 // Downstream subset only accepts exact confirmed prior qualifier set and target stage.
 await f.fixtureMatch('final',2,'Final',A,C);
 await saveOfficialStage(env,actors.chair,{action:'stage',revision:0,confirmed:true,config:{...cfg('knockout',true,[{name:'Final',teams:[A,C],qualify:0}]),stage:'Final'}});
 assert.equal((await officialRead(env,actors.chair)).stages.find(x=>x.config.stage==='Final').config.predecessor.stage,'Stage A');
});
test('Swiss cutoff tie requires explicit full tied order and reason; cannot infer pairing or missing fixture',async t=>{
 const f=await seeded(t,[C,D]),{env,actors}=f;
 // All four teams tied after two wins/losses; explicit rank ordering required.
 await f.fixtureMatch('m2',1,'Stage A',C,D,2,0);
 await f.fixtureMatch('m3',2,'Stage A',A,D,0,2);
 await f.fixtureMatch('m4',2,'Stage A',B,C,2,0);
 for(const id of ['m','m2','m3','m4'])await f.approve(id);
 await stage(f,cfg('swiss',false,[{name:'Swiss',teams:[A,B,C,D],qualify:2}],2));
 const s=(await officialRead(env,actors.chair)).stages[0];assert.equal(s.calculation.blockers.length,0);assert.equal(s.calculation.pools[0].standings.every(x=>x.rank===1&&x.tied),true);
 await assert.rejects(()=>draft(f,{pairs:[[A,C]],next_stage:'Next',next_round:3,best_of:3}),/同分/);
 await assert.rejects(()=>draft(f,{ties:[{pool:'Swiss',teams:[A,C],reason:'Independently confirmed tie'}],pairs:[[A,C]],next_stage:'Next',next_round:3,best_of:3}),/同分/);
 await draft(f,{ties:[{pool:'Swiss',teams:[A,C,B,D],reason:'Independently confirmed tie'}],pairs:[[A,C]],next_stage:'Next',next_round:3,best_of:3});
 assert.deepEqual((await officialRead(env,actors.chair)).stages[0].approved_snapshot.qualified,[A,C]);
});
test('fixture integrity and official double-forfeit effects are fail-closed',()=>{
 const accepted=[{id:A,name:'A'},{id:B,name:'B'}],row={match_id:'m',match_version:1,release_revision:1,release_version:1,release_action:'publish',published:1,scheduled_at:past,team_a:A,team_b:B,round:1,best_of:3,official_revision:1,official_match_version:1,official_release_revision:1,official_source:'ruling',official_source_revision:1,official_source_ref:'case',official_outcome:'double_forfeit',official_effect:'both_loss',official_a:0,official_b:0,ruling_count:1,ruling_id:'case',ruling_version:1,ruling_effect:JSON.stringify({type:'double_forfeit',score:{a:0,b:0},winner_side:null,standings_effect:'both_loss'})};
 const swiss=cfg('swiss',true,[{name:'Swiss',teams:[A,B],qualify:0}]);const x=stageStandings(swiss,[row],accepted);
 assert.deepEqual(x.blockers,[]);assert.equal(x.pools[0].standings.every(r=>r.wins===0&&r.losses===1),true);
 assert(stageStandings(cfg('knockout',true,[{name:'Final',teams:[A,B],qualify:0}]),[row],accepted).blockers.includes('ruling_format_conflict'));
 assert(stageStandings(swiss,[],accepted).blockers.includes('fixtures_incomplete'));
 assert(stageStandings(swiss,[{...row,ruling_count:2}],accepted).blockers.includes('results_pending'));
});

test('017 real effective ruling must be delivered; superseding outcome invalidates official approval, no guessed score',async t=>{
 const f=await seeded(t),{env,DB,run,actors}=f;env.OA_FORMAL_RULINGS_ENABLED='1';
 if(!(await DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='oa_formal_rulings'").first())){
  if(!process.env.PKC_FORMAL_RULINGS_TEST_MIGRATION){t.skip('017 integration available after merge');return;}
  const sql=await readFile(process.env.PKC_FORMAL_RULINGS_TEST_MIGRATION,'utf8');
  for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))await DB.prepare(part).run();
 }
 const add=async(id,kind,version,effect,supersedes=null)=>{
  await run("INSERT INTO oa_formal_rulings(id,match_id,match_version,source_kind,source_id,source_version,supersedes_id,effect_json,authority_id,authority_epoch,reviewer_id,reviewer_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,basis,reason,created_at) VALUES(?,'m',1,?,?,?,? ,?,'chair',1,'review',1,'a1',1,'b1',1,'approved fixture','reviewed',?)",id,kind,'source-'+id,version,supersedes,JSON.stringify(effect),past);
 };
 const event=(id,action)=>run('INSERT INTO oa_formal_ruling_events VALUES(?,?,?,? ,?)',id,action,'chair',past,'{}');
 const effect=(a,b)=>({type:'correction',score:{a,b},winner_side:a>b?'a':'b',standings_effect:'normal',operation_id:'fixture',operation_version:1,games:[]});
 await add('r1','document',1,effect(0,2));
 assert.equal((await officialRead(env,actors.chair)).matches[0].candidate.source_kind,'live');
 await assert.rejects(()=>event('r1','effective'));
 for(const type of ['issued','delivered_a','delivered_b','effective'])await event('r1',type);
 let m=(await officialRead(env,actors.chair)).matches[0];assert.equal(m.candidate.source_kind,'ruling');assert.equal(m.candidate.score_b,2);
 await f.approve('m');assert.equal((await officialPublic(env)).results[0].outcome,'b_win');
 await add('r2','document',1,effect(2,1),'r1');
 for(const type of ['issued','delivered_a','delivered_b','effective'])await event('r2',type);
 m=(await officialRead(env,actors.chair)).matches[0];assert.equal(m.fresh,false);assert.equal(m.candidate.source_ref,'r2');
 await f.approve('m');assert.equal((await officialPublic(env)).results[0].outcome,'a_win');
 await add('r3','document',1,{type:'continuation',score:{a:1,b:0},winner_side:null,standings_effect:'normal',operation_id:'op-continue',operation_version:1,games:[{number:1,winner_side:'a'}]},'r2');
 for(const type of ['issued','delivered_a','delivered_b','effective'])await event('r3',type);
 m=(await officialRead(env,actors.chair)).matches[0];assert.equal(m.candidate,null);assert.equal(m.fresh,false);
 assert.equal(await f.get('oa_official_results'),2);assert.equal(await f.get('oa_prediction_point_releases'),0);
 const state={phase:'complete',score:{a:2,b:1},game:null,completed_games:[{number:1,winner_side:'a'},{number:2,winner_side:'b'},{number:3,winner_side:'a'}],formal_continuations:['r3']};
 await run("INSERT INTO oa_match_operations(id,match_id,match_version,snapshot_json,state_json,version,created_at,updated_at,started_at) VALUES('op-continue','m',1,'{}',?,5,?,?,?)",JSON.stringify(state),past,past,past);
 await run("INSERT INTO oa_match_operation_events VALUES('evt-apply','op-continue','m',2,'ref','apply_continuation',?,?)",past,JSON.stringify({ruling_id:'r3',games:[{number:1,winner_side:'a'}]}));
 for(const [version,side] of [[3,'b'],[5,'a']])await run("INSERT INTO oa_match_operation_events VALUES(?, 'op-continue','m',?,'ref','finish_game',?,?)",'evt-'+version,version,past,JSON.stringify({winner_side:side}));
 m=(await officialRead(env,actors.chair)).matches[0];assert.equal(m.candidate.source_kind,'ruling');assert.match(m.candidate.source_ref,/^continuation:r3:/);assert.equal(m.candidate.score_a,2);assert.equal(m.candidate.score_b,1);
 await f.approve('m');assert.equal(await f.get('oa_official_results'),3);assert.equal(await f.get('oa_prediction_point_releases'),0);
});

test('odd Swiss needs explicitly chosen bye and score policy, odd qualifier draft keeps selected bye separate',async t=>{
 const f=await seeded(t,[C]),{env,actors}=f;
 await f.approve('m');
 const config=cfg('swiss',false,[{name:'Swiss',teams:[A,B,C],qualify:3}],1);
 await stage(f,config);
 let s=(await officialRead(env,actors.chair)).stages[0];assert(s.calculation.blockers.includes('fixtures_incomplete'));
 await assert.rejects(()=>stage(f,{...config,byes:[{round:1,team_id:C}],bye_points:2,bye_counts_win:null},1),/轮空/);
 await stage(f,{...config,byes:[{round:1,team_id:C}],bye_points:2,bye_counts_win:false},1);
 s=(await officialRead(env,actors.chair)).stages[0];assert.deepEqual(s.calculation.blockers,[]);const c=s.calculation.pools[0].standings.find(x=>x.team_id===C);assert.equal(c.points,2);assert.equal(c.played,0);assert.equal(c.wins,0);assert.equal(c.bye_count,1);
 await assert.rejects(()=>draft(f,{pairs:[[A,B]],next_stage:'Stage B',next_round:2,best_of:3}),/轮空/);
 await draft(f,{pairs:[[A,B]],next_bye:C,next_stage:'Stage B',next_round:2,best_of:3});
 s=(await officialRead(env,actors.chair)).stages[0];assert.equal(s.approved_snapshot.next_bye,C);assert.equal(s.pairs.length,1);
 assert.deepEqual((await officialPublic(env)).stages[0].pairs,[]);assert(!JSON.stringify(await officialPublic(env)).includes('next_bye'));
 assert.equal(await f.get('matches'),2);
});

test('a contradictory or unfinished current OA operation cannot be approved as an official Live score',async t=>{
 const f=await seeded(t),{run,env,actors}=f;
 const state=(phase,a,b)=>JSON.stringify({phase,score:{a,b},game:null,completed_games:[]});
 await run("INSERT INTO oa_match_operations(id,match_id,match_version,snapshot_json,state_json,version,created_at,updated_at,started_at) VALUES('op','m',1,'{}',?,1,?,?,?)",state('between_games',1,0),past,past,past);
 assert.equal((await officialRead(env,actors.chair)).matches[0].candidate,null);
 await run("UPDATE oa_match_operations SET state_json=?,version=2 WHERE id='op'",state('complete',0,2));
 assert.equal((await officialRead(env,actors.chair)).matches[0].candidate,null);
 await run("UPDATE oa_match_operations SET state_json=?,version=3 WHERE id='op'",state('complete',2,1));
 assert.equal((await officialRead(env,actors.chair)).matches[0].candidate.score_a,2);
 await f.approve('m');
 assert.equal((await officialPublic(env)).results[0].review_pending,false);
});

test('current qualification display holds stale/missing authority and pending or confirmed freeze without rewriting rank history',async t=>{
 const f=await seeded(t,[C,D]),{env,actors,run,DB}=f;const stamp=()=>new Date().toISOString(),season='2027-spring';
 await f.fixtureMatch('m2',1,'Stage A',C,D);await f.approve('m');await f.approve('m2');await stage(f,cfg('groups',false,[{name:'G1',teams:[A,B],qualify:1},{name:'G2',teams:[C,D],qualify:1}]));await draft(f,{pairs:[[A,C]],next_stage:'Final',next_round:2,best_of:5});
 const first=(await officialRead(env,actors.chair)).stages[0],rank=first.approved_snapshot,hash=first.evidence_hash;assert.deepEqual(rank.qualified,[A,C]);assert.equal(first.qualification_pending,false);assert.equal(first.pairs.length,1);
 const publicRoute=()=>worker.fetch(new Request('https://oa.pkc.example.invalid/api/official-results/public',{headers:{Origin:'https://pkc.example.invalid'}}),env);
 async function check(pending){const now=(await officialRead(env,actors.chair)).stages[0];assert.equal(now.qualification_pending,pending);assert.equal(now.evidence_hash,hash);assert.deepEqual(now.approved_snapshot,rank);assert.equal(now.pairs.length,pending?0:1);const response=await publicRoute();assert.equal(response.headers.get('Cache-Control'),'no-store');const pub=await ok(response);assert.equal(pub.results.length,2);assert(pub.results.every(m=>!m.review_pending));assert.equal(pub.stages[0].confirmed,true);assert.equal(pub.stages[0].qualification_pending,pending);assert.equal(pub.stages[0].qualified.length,pending?0:2);assert.deepEqual(pub.stages[0].standings,rank.standings.map(p=>({name:p.name,qualify:p.qualify,standings:p.standings.map(({team_id,...r})=>r)})));assert(!JSON.stringify(pub).includes('private-fixture-reason'));assert(!JSON.stringify(pub).includes('spring27:'));assert(!JSON.stringify(pub).includes('authority'));return pub;}
 // Existing sealed ranking pre-dates activation: missing authority is unknown,
 // not a withdrawn team. No current qualifiers until exact sync is healthy.
 env.OA_PARTICIPATION_FREEZE_ENABLED='1';await check(true);
 await run('INSERT INTO oa_team_participation_sync_state VALUES(?,1,?,1)',season,stamp());
 for(const id of [A,B,C,D])await run("INSERT INTO oa_team_participation_authority VALUES(?,?,'active',0,?)",season,id.slice(9),stamp());
 await check(false);
 await run('UPDATE oa_team_participation_sync_state SET healthy=0 WHERE season=?',season);await check(true);
 await run('UPDATE oa_team_participation_sync_state SET healthy=1,as_of=? WHERE season=?','2020-01-01T00:00:00.000Z',season);await check(true);
 await run('UPDATE oa_team_participation_sync_state SET as_of=? WHERE season=?',stamp(),season);await check(false);
 // A genuinely effective local pending freeze blocks current qualification even
 // before the upstream terminal status receipt arrives; no fixture score changes.
 const now=stamp(),subject=A.slice(9);await run('INSERT INTO oa_team_participation_decisions VALUES(?,?,?,?,?,?,?,?,?)','test-freeze',season,subject,'withdrawn','fixture-decision','private-fixture-reason','chair',1,now);
 await run("INSERT INTO oa_team_participation_decision_events VALUES('test-freeze','reviewed','review',1,?,'verified',NULL)",now);await run("INSERT INTO oa_team_participation_decision_events VALUES('test-freeze','effective','chair',1,?,'effective',NULL)",now);
 await run("INSERT INTO oa_team_participation_freezes VALUES(?,?, 'test-freeze','withdrawn','pending','fixture-decision','private-fixture-reason','chair',?,NULL)",season,subject,now);await check(true);
 await run("UPDATE oa_team_participation_authority SET status='withdrawn',status_revision=1,as_of=? WHERE season=? AND team_id=?",stamp(),season,subject);await run("UPDATE oa_team_participation_freezes SET state='confirmed',confirmed_at=? WHERE season=? AND team_id=?",stamp(),season,subject);await check(true);assert.equal(await f.get('oa_official_advancements'),1);assert.equal(await f.get('oa_official_results'),2);assert.deepEqual(JSON.parse((await DB.prepare('SELECT snapshot_json FROM oa_official_advancements').first()).snapshot_json),rank);
});

test('truthful forfeit counts follow exact outcome while scoring and rank criteria remain unchanged',()=>{
 const ids=[A,B,C],accepted=ids.map((id,i)=>({id,name:'Synthetic '+i}));
 const base={match_version:1,release_revision:1,release_version:1,release_action:'publish',published:1,scheduled_at:past,round:1,best_of:3,official_revision:1,official_match_version:1,official_release_revision:1};
 const ruling=(id,a,b,type,effect,score_a,score_b)=>{const outcome=type==='double_forfeit'?'double_forfeit':score_a>score_b?'a_win':'b_win';return {...base,match_id:id,team_a:a,team_b:b,official_source:'ruling',official_source_revision:1,official_source_ref:id,official_outcome:outcome,official_effect:effect,official_a:score_a,official_b:score_b,ruling_count:1,ruling_id:id,ruling_version:1,ruling_effect:JSON.stringify({type,score:{a:score_a,b:score_b},winner_side:type==='double_forfeit'?null:score_a>score_b?'a':'b',standings_effect:effect})};};
 const normal={...base,match_id:'live',team_a:C,team_b:A,live_a:2,live_b:1,live_revision:1,official_source:'live',official_source_revision:1,official_source_ref:'live:1',official_outcome:'a_win',official_effect:'normal',official_a:2,official_b:1};
 const r=stageStandings({...cfg('groups',false,[{name:'G',teams:ids,qualify:2}]),criteria:['points','game_diff','game_wins'],loss_points:-2},[ruling('single',A,B,'single_forfeit','single_forfeit',2,0),ruling('double',B,C,'double_forfeit','no_win_points',0,0),normal],accepted);assert.deepEqual(r.blockers,[]);
 const by=new Map(r.pools[0].standings.map(t=>[t.team_id,t]));assert.deepEqual([...by.values()].map(x=>[x.team_id,x.rank,x.points,x.game_diff,x.game_wins,x.game_losses,x.wins,x.losses,x.forfeits,x.played]),[[C,1,3,1,2,1,1,1,1,2],[A,2,1,1,3,2,1,1,0,2],[B,3,-2,-2,0,2,0,2,2,2]]);
 // Correctly report both losses in other already-supported formats too; do
 // not change Swiss loss-points or knockout no-winner/double-elimination.
 const swiss=stageStandings({...cfg('swiss',true,[{name:'S',teams:[A,B],qualify:0}]),loss_points:-2},[ruling('swiss',A,B,'double_forfeit','both_loss',0,0)],accepted);assert(swiss.pools[0].standings.every(t=>t.losses===1&&t.forfeits===1&&t.points===-2));
 const knockout=stageStandings(cfg('knockout',true,[{name:'K',teams:[A,B],qualify:0}]),[ruling('ko',A,B,'double_forfeit','both_eliminated',0,0)],accepted);assert(knockout.blockers.includes('knockout_no_winner'));assert(knockout.pools[0].standings.every(t=>t.losses===1&&t.forfeits===1&&t.points===0));
});
test('previously sealed old group W-L snapshot remains immutable despite corrected prospective counts',async t=>{
 const f=await seeded(t),{env,actors,run,DB}=f;env.OA_FORMAL_RULINGS_ENABLED='1';
 await run("INSERT INTO oa_formal_rulings(id,match_id,match_version,source_kind,source_id,source_version,supersedes_id,effect_json,authority_id,authority_epoch,reviewer_id,reviewer_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,basis,reason,created_at) VALUES('legacy-ruling','m',1,'document','legacy-source',1,NULL,?,'chair',1,'review',1,'a1',1,'b1',1,'approved fixture','reviewed',?)",JSON.stringify({type:'double_forfeit',score:{a:0,b:0},winner_side:null,standings_effect:'no_win_points'}),past);
 for(const type of ['issued','delivered_a','delivered_b','effective'])await run("INSERT INTO oa_formal_ruling_events VALUES('legacy-ruling',?,'chair',?,'{}')",type,past);
 await f.approve('m');await stage(f,cfg('groups',true,[{name:'G',teams:[A,B],qualify:0}]));const s=(await officialRead(env,actors.chair)).stages[0],pool=s.calculation.pools[0];
 const old={stage:'Stage A',format:'groups',terminal:true,standings:[{...pool,standings:pool.standings.map((r,i)=>({...r,rank:i+1,tied:false,losses:0}))}],qualified:[],ties:[{pool:'G',teams:pool.standings.map(r=>r.team_id),reason:'Synthetic historical published tiebreak'}],next_bye:null};
 const bytes=JSON.stringify(old);await run("INSERT INTO oa_official_advancements VALUES('2027-spring','Stage A',1,1,?,?,'[]','chair',?)",s.evidence_hash,bytes,past);
 const latest=(await officialRead(env,actors.chair)).stages[0];assert(latest.calculation.pools[0].standings.every(r=>r.losses===1&&r.forfeits===1));assert.equal(latest.evidence_hash,s.evidence_hash);assert.deepEqual(latest.approved_snapshot,old);
 const pub=await officialPublic(env);assert(pub.stages[0].standings[0].standings.every(r=>r.losses===0));assert.equal(pub.results[0].outcome,'double_forfeit');assert.equal(pub.results[0].score_a,0);assert.equal(pub.results[0].score_b,0);assert.equal((await DB.prepare('SELECT snapshot_json FROM oa_official_advancements').first()).snapshot_json,bytes);assert.equal(await f.get('oa_official_advancements'),1);assert.equal(await f.get('oa_official_results'),1);assert.equal(await f.get('oa_prediction_point_releases'),0);assert.equal(await f.get('oa_prediction_point_outbox'),0);
});

test('counts-only double/single forfeit stage keeps exact explicit qualification and no penalty/prediction effects',async t=>{
 const f=await seeded(t,[C,D]),{env,actors,run}=f;env.OA_FORMAL_RULINGS_ENABLED='1';await f.person('c1','captain',C);await f.person('d1','captain',D);await f.fixtureMatch('m2',1,'Stage A',C,D);
 async function ruling(id,mid,ca,cb,effect){await run('INSERT INTO oa_formal_rulings(id,match_id,match_version,source_kind,source_id,source_version,supersedes_id,effect_json,authority_id,authority_epoch,reviewer_id,reviewer_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,basis,reason,created_at) VALUES(?,?,1,\'document\',?,1,NULL,?,\'chair\',1,\'review\',1,?,1,?,1,\'approved fixture\',\'reviewed\',?)',id,mid,id,JSON.stringify(effect),ca,cb,past);for(const type of ['issued','delivered_a','delivered_b','effective'])await run("INSERT INTO oa_formal_ruling_events VALUES(?,?,'chair',?,'{}')",id,type,past);}
 await ruling('df','m','a1','b1',{type:'double_forfeit',score:{a:0,b:0},winner_side:null,standings_effect:'no_win_points'});await ruling('sf','m2','c1','d1',{type:'single_forfeit',score:{a:0,b:2},winner_side:'b',standings_effect:'single_forfeit'});await f.approve('m');await f.approve('m2');
 await stage(f,{...cfg('groups',false,[{name:'G1',teams:[A,B],qualify:1},{name:'G2',teams:[C,D],qualify:1}]),criteria:['points','wins','game_diff','game_wins']});const s=(await officialRead(env,actors.chair)).stages[0];assert.deepEqual(s.calculation.blockers,[]);assert(s.calculation.pools[0].standings.every(r=>r.losses===1&&r.forfeits===1&&r.points===0&&r.rank===1&&r.tied));assert.equal(s.calculation.pools[1].standings[0].team_id,D);assert.equal(s.calculation.pools[1].standings[1].forfeits,1);
 await draft(f,{ties:[{pool:'G1',teams:[A,B],reason:'Committee-confirmed synthetic stage tiebreak'}],pairs:[[A,D]],next_stage:'Next synthetic',next_round:2,best_of:3});const official=(await officialRead(env,actors.chair)).stages[0];assert.deepEqual(official.approved_snapshot.qualified,[A,D]);assert.equal(await f.get('matches'),3);assert.equal(await f.get('oa_prediction_point_releases'),0);assert.equal(await f.get('oa_prediction_point_outbox'),0);assert.equal(await f.get('oa_team_participation_decisions'),0);assert.equal(await f.get('oa_team_participation_freezes'),0);
});
