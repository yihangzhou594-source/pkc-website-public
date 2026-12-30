import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createTestDb} from './test-db.mjs';
import {documentList,documentDetail,documentSave,documentAct} from './documents.mjs';

async function fixture(phase2=true){
  const created=await createTestDb({phase2});const db=created.db??created;const env={DB:db,OA_FORMAL_ENABLED:'0'};
  const t=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
  const run=(sql,...p)=>db.prepare(sql).bind(...p).run();
  const first=(sql,...p)=>db.prepare(sql).bind(...p).first();
  for(const [k,n] of [['a','甲队'],['b','乙队'],['c','丙队']])await run('INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?)',k,n,t,t);
  const rows=[['chair','主席','chair',null],['ref','裁判','admin',null],['rev','审核员','admin',null],['crew','导播','admin',null],['a1','甲队长','captain','a'],['b1','乙队长','captain','b'],['c1','丙队长','captain','c'],['c2','丙队员','member','c']];
  const users={};let i=0;
  for(const [uid,alias,role,team] of rows){i++;const kh=i.toString(16).padStart(64,'0'),sh=(100+i).toString(16).padStart(64,'0');await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?)',uid,alias,role,team,kh,t,t);await run('INSERT INTO sessions(hash,person_id,epoch,expires_at,created_at) VALUES(?,?,1,?,?)',sh,uid,future,t);users[uid]={id:uid,alias,role,team_id:team,enabled:1,version:1,epoch:1,session_hash:sh};}
  await run('INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,director_id,commentator_id,referee_epoch,director_epoch,commentator_epoch,published,version,created_at,updated_at) VALUES(?,?,?,?,?,?,3,?,?,?,?,1,1,NULL,1,1,?,?)','m','M1',1,'第一轮','a','b',future,'ref','crew',null,t,t);
  const enable=async()=>{env.OA_FORMAL_ENABLED='1';await run('UPDATE release_control SET internal_enabled=1 WHERE singleton=1');};
  const draft=(actor,kind='checkin',team=null)=>documentSave(env,actor,{kind,title:'赛前确认',match_id:'m',match_version:1,team_id:team,body:{summary:'双方已进行名单确认',details:'仅记录实际情况',reference:'R1'}});
  const act=(actor,{id,version},action,extras={})=>documentAct(env,actor,{id,version,action,confirmed:true,...extras});
  const audit=async()=>Number((await first('SELECT count(*) AS n FROM audit')).n);
  return {env,db,users,enable,draft,act,run,first,audit};
}

test('new drafts bind the exact displayed match version, including concurrent revisions',async()=>{
 const {env,db,users:u,run,audit,first}=await fixture();
 const input={kind:'report',title:'本队报备',match_id:'m',team_id:'a',body:{summary:'核对本场信息'}};
 await assert.rejects(documentSave(env,u.a1,input),{status:400});
 await assert.rejects(documentSave(env,u.a1,{...input,match_version:'1'}),{status:400});
 const submit=()=>documentSave(env,u.a1,{...input,match_version:1});
 const draft=await submit();
 assert.equal((await documentDetail(env,u.a1,draft.id)).document.match_version,1);
 const before=await audit(),originalBatch=db.batch;
 // Advance the match after any preflight checks, immediately before the D1 batch.
 db.batch=async statements=>{db.batch=originalBatch;await run("UPDATE matches SET version=version+1 WHERE id='m'");return originalBatch(statements);};
 await assert.rejects(submit(),{status:409});
 await assert.rejects(documentSave(env,u.a1,{...input,...draft,match_version:2}),{status:409});
 assert.equal((await first('SELECT count(*) n FROM documents')).n,1);
 assert.equal(await audit(),before);
});

test('an unpublished match permits referee drafts only, and publication never revives those drafts',async()=>{
 const {env,users:u,draft,act,run,enable,audit}=await fixture();await enable();
 await run("UPDATE matches SET published=0 WHERE id='m'");
 const d=await draft(u.ref,'violation','a'),before=await audit();
 await assert.rejects(draft(u.a1,'report','a'),{status:409});
 assert.deepEqual((await documentDetail(env,u.ref,d.id)).actions,['edit']);
 await assert.rejects(act(u.ref,d,'submit'),{status:409});
 await run("UPDATE matches SET published=1,version=2 WHERE id='m'");
 assert.deepEqual((await documentDetail(env,u.ref,d.id)).actions,[]);
 await assert.rejects(act(u.ref,d,'submit'),{status:409});
 assert.equal(await audit(),before);
});

test('seven document transitions require a boolean confirmation, and review data stays private',async()=>{
 const {env,users:u,draft,act,enable,audit}=await fixture();await enable();
 let d=await draft(u.a1,'report','a');
 for(const [actor,action,extra] of [[u.a1,'submit'],[u.chair,'assign_review',{reviewer_id:'rev'}],[u.rev,'review_return',{reason:'补充依据'}],
  [u.a1,'submit'],[u.chair,'assign_review',{reviewer_id:'rev'}],[u.rev,'review_accept'],[u.chair,'approve'],[u.chair,'send'],[u.a1,'ack']]){
   const before=await audit();
   for(const confirmed of [undefined,false,'true',1])await assert.rejects(act(actor,d,action,{...extra,confirmed}),{status:400},action);
   assert.equal(await audit(),before);d=await act(actor,d,action,extra);
   const detail=await documentDetail(env,u.a1,d.id);
   if(action==='review_return')assert.equal(detail.document.review_reason,'补充依据');
   if(action==='assign_review')assert.equal((await documentDetail(env,u.chair,d.id)).document.reviewer_id,'rev');
   assert(!('reviewer_id' in detail.document));assert(!('reviewer_id' in (await documentList(env,u.a1))[0]));
   assert.equal(detail.audit.some(a=>a.actor_alias==='审核员'),false);
 }
});

test('duty records stop after approval and cannot generate receipts',async()=>{
 const {env,users:u,draft,act,enable,audit,first}=await fixture();await enable();
 let d=await draft(u.ref,'duty');d=await act(u.ref,d,'submit');
 d=await act(u.chair,d,'assign_review',{reviewer_id:'rev'});d=await act(u.rev,d,'review_accept');d=await act(u.chair,d,'approve');
 const before=await audit();
 assert.deepEqual((await documentDetail(env,u.chair,d.id)).actions,[]);
 await assert.rejects(act(u.chair,d,'send'),{status:409});
 assert.equal((await first('SELECT count(*) n FROM receipts')).n,0);assert.equal(await audit(),before);
});

test('historical misdirected duty receipts remain auditable but never readable or acknowledgeable by a team',async()=>{
 const {env,users:u,draft,act,enable,run,audit,first}=await fixture();await enable();
 const d=await draft(u.ref,'duty');
 await run("UPDATE documents SET state='sent',reviewer_id='rev',reviewer_epoch=1,version=6 WHERE id=?",d.id);
 await run("INSERT INTO receipts(doc_id,doc_version,recipient_id,team_id,sent_at) VALUES(?,6,'a1','a',?)",d.id,new Date().toISOString());
 const before=await audit();
 assert.equal((await documentDetail(env,u.chair,d.id)).receipts.length,1);
 assert.deepEqual(await documentList(env,u.a1),[]);
 await assert.rejects(documentDetail(env,u.a1,d.id),{status:404});
 await assert.rejects(act(u.a1,{id:d.id,version:6},'ack'),{status:409});
 assert.equal((await first('SELECT acked_at FROM receipts WHERE doc_id=?',d.id)).acked_at,null);assert.equal(await audit(),before);
});

test('release gate, ownership, assigned independent reviewer, recipient scope, one ack each and CAS rollback',async()=>{
  const {env,users:u,draft,act,enable,audit,first}=await fixture();
  const d=await draft(u.ref);assert.equal(d.version,1);assert.equal((await documentList(env,u.c1)).length,0);assert.equal((await documentList(env,u.c2)).length,0);assert.equal((await documentList(env,u.rev)).length,0);
  assert.deepEqual((await documentDetail(env,u.ref,d.id)).actions,['edit']);
  await assert.rejects(documentDetail(env,u.c1,d.id));await assert.rejects(draft(u.c1,'appeal'));await assert.rejects(draft(u.crew,'checkin'));await assert.rejects(draft(u.ref,'violation','c'));
  const before=await audit();await assert.rejects(act(u.ref,d,'submit'));assert.equal(await audit(),before);await enable();
  let x=await act(u.ref,d,'submit');assert.equal(x.version,2);await assert.rejects(act(u.ref,d,'submit'));await assert.rejects(act(u.chair,x,'assign_review',{reviewer_id:'ref'}));await assert.rejects(act(u.chair,x,'assign_review',{reviewer_id:'crew'}));
  x=await act(u.chair,x,'assign_review',{reviewer_id:'rev'});assert.equal((await documentList(env,u.rev)).length,1);await assert.rejects(act(u.ref,x,'review_accept'));x=await act(u.rev,x,'review_accept');await assert.rejects(act(u.rev,x,'approve'));x=await act(u.chair,x,'approve');await assert.rejects(documentDetail(env,u.a1,d.id));x=await act(u.chair,x,'send');assert.equal(x.version,6);
  const a=await documentDetail(env,u.a1,d.id);assert.equal(a.receipts.length,1);assert.equal(a.receipts[0].recipient_id,'a1');assert.deepEqual(a.actions,['ack']);await assert.rejects(documentDetail(env,u.c1,d.id));
  await assert.rejects(act(u.a1,x,'ack',{confirmed:false}));await assert.rejects(act(u.a1,{...x,version:5},'ack',{confirmed:true}));let n=await audit();
  const both=await Promise.allSettled([act(u.a1,x,'ack',{confirmed:true}),act(u.a1,x,'ack',{confirmed:true})]);assert.equal(both.filter(z=>z.status==='fulfilled').length,1);assert.equal(await audit(),n+1);
  assert.equal((await documentDetail(env,u.a1,d.id)).actions.length,0);await act(u.b1,x,'ack',{confirmed:true});assert.equal(Number((await first('SELECT count(*) AS n FROM receipts WHERE doc_id=? AND acked_at IS NOT NULL',d.id)).n),2);
  assert.equal((await documentDetail(env,u.chair,d.id)).document.version,6);
});

test('team-only violation/requests and freeze after role or match revision change',async()=>{
  const {env,users:u,draft,act,enable,run,audit}=await fixture();await enable();
  let x=await draft(u.ref,'violation','a');x=await act(u.ref,x,'submit');x=await act(u.chair,x,'assign_review',{reviewer_id:'rev'});x=await act(u.rev,x,'review_accept');x=await act(u.chair,x,'approve');x=await act(u.chair,x,'send');assert.equal((await documentDetail(env,u.a1,x.id)).receipts.length,1);await assert.rejects(documentDetail(env,u.b1,x.id));
  let y=await draft(u.a1,'reschedule','a');await assert.rejects(documentDetail(env,u.b1,y.id));y=await act(u.a1,y,'submit');y=await act(u.chair,y,'assign_review',{reviewer_id:'rev'});y=await act(u.rev,y,'review_return',{reason:'请补充时间'});assert.equal((await documentDetail(env,u.a1,y.id)).document.state,'draft');
  const z=await documentSave(env,u.a1,{id:y.id,version:y.version,kind:'reschedule',title:'改期说明',match_id:'m',team_id:'a',body:{summary:'双方均需重新确认'}});assert.equal(z.version,y.version+1);
  await run('UPDATE matches SET version=version+1 WHERE id=?','m');const n=await audit();await assert.rejects(act(u.a1,z,'submit'));await assert.rejects(act(u.a1,x,'ack',{confirmed:true}));assert.equal(await audit(),n);
  await run('UPDATE people SET enabled=0,epoch=epoch+1,version=version+1 WHERE id=?','a1');assert.equal((await documentList(env,u.a1)).length,0);await assert.rejects(documentDetail(env,u.a1,x.id));
});

test('invalid body, immutable scope, reviewer epoch change, dual release lock',async()=>{
  const {env,users:u,draft,act,enable,run,audit}=await fixture();await assert.rejects(documentSave(env,u.ref,{kind:'checkin',title:'核验',match_id:'m',match_version:1,body:{summary:'学生编号1234567890'}}));await assert.rejects(documentSave(env,u.ref,{kind:'checkin',title:'核验',match_id:'m',match_version:1,body:{summary:'所需信息',uid:'secret'}}));
  const d=await draft(u.a1,'report','a');await assert.rejects(documentSave(env,u.a1,{...d,kind:'appeal',title:'改动类型',match_id:'m',team_id:'a',body:{summary:'不允许改变类型'}}));
  env.OA_FORMAL_ENABLED='1';await assert.rejects(act(u.a1,d,'submit'));await enable();env.OA_FORMAL_ENABLED='0';await assert.rejects(act(u.a1,d,'submit'));env.OA_FORMAL_ENABLED='1';
  let x=await act(u.a1,d,'submit');x=await act(u.chair,x,'assign_review',{reviewer_id:'rev'});x=await act(u.rev,x,'review_accept');const n=await audit();await run('UPDATE people SET epoch=epoch+1,version=version+1 WHERE id=?','rev');await assert.rejects(act(u.chair,x,'approve'));assert.equal(await audit(),n);
});

const structuredCases={
  availability:{period_start:'2027-01-25',available_slots:'周六下午、周日晚上',deadline_hkt:'2027-01-24T12:00'},
  captain_change:{channel:'联署',reason:'队长无法继续协调',candidate_alias:'候选昵称',effective_match:'M1'},
  withdrawal:{reason:'时间无法协调',stage_status:'第一轮尚未开赛',affected_matches:'M1'},
  forfeit_ruling:{wait_start_hkt:'2027-01-25T19:30',wait_end_hkt:'2027-01-25T19:35',request:'请求组委会核对缺席情况',checkin_contact_reference:'M1签到记录'},
  schedule_notice:{round_format:'第一轮 BO3',start_hkt:'2027-01-25T19:30',venue:'线上指定房间',exception_reason:'无'},
  case_notice:{case_reference:'CASE-A',notice_category:'受理',request_basis:'核对原案请求',supplement:'提供非个人资料的编号',proposed_deadline_hkt:'2027-01-26T12:00'},
  decision:{case_reference:'CASE-A',facts_basis:'查阅已记录事件',proposed_outcome:'建议补充记录',reasoning_reference:'R1',next_step:'独立复核',affected_party_statement:'相关队伍已提交说明'},
  result_notice:{original_score:'0:0',reported_score:'2:1',basis:'赛宝记录编号 REF-A',correction_reason:'原记录待核对'},
  rules_notice:{rule_version:'2027 春季草案',proposed_change:'建议说明比赛时间',effective_hkt:'2027-01-25T12:00',approval_reference:'R2'}
};
const canonical={availability:'report',captain_change:'report',withdrawal:'report',forfeit_ruling:'forfeit',schedule_notice:'notice',case_notice:'violation',decision:'violation',result_notice:'notice',rules_notice:'notice'};
const captainExtra=new Set(['availability','captain_change','withdrawal','forfeit_ruling']);
const directedExtra=new Set(['case_notice','decision']);
function extraPayload(kind,fields=structuredCases[kind]){return {kind,title:'内部记录',match_id:'m',match_version:1,team_id:captainExtra.has(kind)||directedExtra.has(kind)?'a':null,body:{summary:'用于独立工作台留档',fields}};}

test('nine extensions preserve canonical constraints, immutable type and exact structured fields',async()=>{
 const {env,users:u,first,run,audit}=await fixture();
 for(const [kind,mapped] of Object.entries(canonical)){
   const author=captainExtra.has(kind)?u.a1:u.ref;const wrong=captainExtra.has(kind)?u.ref:u.a1;
   const input=extraPayload(kind),d=await documentSave(env,author,input);
   const row=await first('SELECT d.kind AS canonical,x.original_kind FROM documents d JOIN document_extensions x ON x.document_id=d.id WHERE d.id=?',d.id);
   assert.equal(row.canonical,mapped);assert.equal(row.original_kind,kind);
   const detail=await documentDetail(env,author,d.id);assert.equal(detail.document.kind,kind);assert.deepEqual(detail.document.body.fields,structuredCases[kind]);
   assert.equal((await documentList(env,author)).find(x=>x.id===d.id).kind,kind);
   await assert.rejects(documentSave(env,wrong,input));await assert.rejects(documentSave(env,author,{...input,body:{summary:'缺少结构字段'}}));
   await assert.rejects(documentSave(env,author,{...input,body:{summary:'未知字段',fields:{...input.body.fields,student_id:'1234567890'}}}));
   const before=await audit();await assert.rejects(documentSave(env,author,{...input,id:d.id,version:d.version,kind:mapped,body:{summary:'尝试伪装为旧类'}}));assert.equal(await audit(),before);
   const next=await documentSave(env,author,{...input,id:d.id,version:d.version,title:'新版记录'});assert.equal(next.version,2);assert.equal((await documentDetail(env,author,d.id)).document.kind,kind);
   await assert.rejects(run('UPDATE document_extensions SET original_kind=? WHERE document_id=?','availability',d.id));await assert.rejects(run('DELETE FROM document_extensions WHERE document_id=?',d.id));
 }
 await assert.rejects(documentSave(env,u.ref,{...extraPayload('case_notice'),team_id:null}));await assert.rejects(documentSave(env,u.ref,{...extraPayload('decision'),team_id:'c'}));await assert.rejects(documentSave(env,u.ref,{...extraPayload('schedule_notice'),team_id:'a'}));
 await assert.rejects(documentSave(env,u.a1,extraPayload('availability',{period_start:'2027-02-30',available_slots:'周末'})));
 await assert.rejects(documentSave(env,u.a1,extraPayload('forfeit_ruling',{...structuredCases.forfeit_ruling,wait_end_hkt:'2027-01-25T19:00'})));
 await assert.rejects(documentSave(env,u.ref,extraPayload('result_notice',{reported_score:'9:9',basis:'参考'})));
 await assert.rejects(documentSave(env,u.a1,extraPayload('captain_change',{channel:'联署',reason:'申请',candidate_alias:'账号1234567890'})));
});

test('directed case and decision remain isolated; shared notices and captain requests keep recipient scope',async()=>{
 const {env,users:u,enable,act,first,audit}=await fixture();
 const finish=async(kind,author)=>{let d=await documentSave(env,author,extraPayload(kind));let n=await audit();await assert.rejects(act(author,d,'submit'));assert.equal(await audit(),n);await enable();d=await act(author,d,'submit');d=await act(u.chair,d,'assign_review',{reviewer_id:'rev'});await assert.rejects(documentDetail(env,u.b1,d.id));d=await act(u.rev,d,'review_accept');d=await act(u.chair,d,'approve');d=await act(u.chair,d,'send');env.OA_FORMAL_ENABLED='0';return d;};
 for(const kind of ['case_notice','decision','withdrawal']){let d=await finish(kind,captainExtra.has(kind)?u.a1:u.ref);assert.equal((await documentDetail(env,u.a1,d.id)).document.kind,kind);await assert.rejects(documentDetail(env,u.b1,d.id));assert.equal(Number((await first('SELECT COUNT(*) n FROM receipts WHERE doc_id=?',d.id)).n),1);}
 let d=await finish('schedule_notice',u.ref);assert.equal((await documentDetail(env,u.a1,d.id)).document.kind,'schedule_notice');assert.equal((await documentDetail(env,u.b1,d.id)).document.kind,'schedule_notice');assert.equal(Number((await first('SELECT COUNT(*) n FROM receipts WHERE doc_id=?',d.id)).n),2);
});

test('additive migration leaves pre-existing canonical drafts byte-stable and prevents v1 body overwrite',async()=>{
 const {env,db,users:u,run,first,audit}=await fixture(false);const t=new Date().toISOString();
 const oldBody=JSON.stringify({summary:'旧草稿',details:'保留原文',reference:'R1'});
 await run(`INSERT INTO documents(id,kind,title,match_id,team_id,match_version,author_id,author_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,state,version,body,created_at,updated_at) VALUES('old','report','旧文书','m','a',1,'a1',1,'a1',1,'b1',1,'draft',1,?,?,?)`,oldBody,t,t);
 const before=await first('SELECT * FROM documents WHERE id=?','old');
 const migration=await readFile(new URL('./migrations/002-doc-extensions.sql',import.meta.url),'utf8');db.native.exec(migration);db.native.exec(migration);
 db.native.exec(await readFile(new URL('./migrations/011-dual-identity.sql',import.meta.url),'utf8'));
 assert.deepEqual(await first('SELECT * FROM documents WHERE id=?','old'),before);
 assert.equal((await documentDetail(env,u.a1,'old')).document.kind,'report');assert.equal((await documentList(env,u.a1))[0].kind,'report');
 const revised=await documentSave(env,u.a1,{id:'old',version:1,kind:'report',title:'旧文书修改',match_id:'m',team_id:'a',body:{summary:'旧文书新摘要'}});assert.equal(revised.version,2);
 assert.equal(Number((await first('SELECT count(*) AS n FROM document_extensions')).n),0);
 await assert.rejects(run('INSERT INTO document_extensions(document_id,original_kind) VALUES(?,?)','old','availability'));
 const d=await documentSave(env,u.a1,extraPayload('availability')),saved=await first('SELECT body,version FROM documents WHERE id=?',d.id);
 assert.equal(JSON.parse(saved.body)._extensionKind,'availability');assert.equal(Object.hasOwn((await documentDetail(env,u.a1,d.id)).document.body,'_extensionKind'),false);
 await assert.rejects(run('UPDATE documents SET title=?,body=?,version=version+1 WHERE id=?','模拟旧 Worker 覆写',JSON.stringify({summary:'旧版仅保留摘要',details:'',reference:''}),d.id));
 assert.deepEqual(await first('SELECT body,version FROM documents WHERE id=?',d.id),saved);
 await assert.rejects(documentSave(env,u.a1,{...extraPayload('availability'),body:{...extraPayload('availability').body,_extensionKind:'withdrawal'}}));
 const docsBefore=Number((await first('SELECT count(*) AS n FROM documents')).n),auditBefore=await audit();
 db.native.exec("CREATE TRIGGER synthetic_extension_failure BEFORE INSERT ON document_extensions BEGIN SELECT RAISE(ABORT,'synthetic extension failure'); END;");
 await assert.rejects(documentSave(env,u.ref,extraPayload('schedule_notice')));
 assert.equal(Number((await first('SELECT count(*) AS n FROM documents')).n),docsBefore);assert.equal(await audit(),auditBefore);
});

test('all 17 original match-linked templates plus notice compatibility alias support actual drafts',async()=>{
 const {env,users:u,first}=await fixture();
 const prior={report:{agreed_start_hkt:'2027-01-25T19:30',match_format:'BO3'},reschedule:{reason:'申请改期',proposed_start_hkt:'2027-01-26T20:00'},forfeit:{proposed_score:'0:0'},appeal:{game_no:'1',request:'请求核对'},briefing:{proposed_ban_slots:'0',briefed_items:'赛前事项'},checkin:{verification_result:'已核对',lineup_aliases:'公开昵称甲\n公开昵称乙'},violation:{incident:'内部事件记录'},duty:{duty_date:'2027-01-25'},notice:{}};
 for(const [kind,fields] of Object.entries(prior)){
   const captain=['report','reschedule','forfeit','appeal'].includes(kind),team=captain||kind==='violation'?'a':null;
   const d=await documentSave(env,captain?u.a1:u.ref,{kind,title:'原有文书类型',match_id:'m',match_version:1,team_id:team,body:{summary:'留档',fields}});
   const detail=await documentDetail(env,u.chair,d.id);assert.equal(detail.document.kind,kind);assert.deepEqual(detail.document.body.fields,fields);
   assert.equal(await first('SELECT original_kind FROM document_extensions WHERE document_id=?',d.id),null);
 }
 for(const kind of Object.keys(structuredCases))await documentSave(env,captainExtra.has(kind)?u.a1:u.ref,extraPayload(kind));
 const allTypes=new Set((await documentList(env,u.chair)).map(d=>d.kind));assert.equal(allTypes.size,18);assert.deepEqual([...allTypes].sort(),[...Object.keys(prior),...Object.keys(structuredCases)].sort());
});
