import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
const req=createRequire(import.meta.url);
const {Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
const {build}=req(process.env.PKC_ESBUILD_MODULE||'esbuild');
const {fileURLToPath}=await import('node:url');
const bundle=await build({entryPoints:[fileURLToPath(new URL('./worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'browser'});
const mf=new Miniflare({workers:[{config:{name:'office-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000001'},OA_PUBLIC_ORIGIN:{type:'text',value:'https://oa.example.test'},OA_FORMAL_ENABLED:{type:'text',value:'1'},OA_OPERATIONS_ENABLED:{type:'text',value:'1'},OA_ADJUDICATION_ENABLED:{type:'text',value:'1'},OA_STAFF_CASES_ENABLED:{type:'text',value:'1'},OA_BOOTSTRAP_SECRET:{type:'text',value:'a'.repeat(64)}}}}]});
try{
 const db=await mf.getD1Database('DB');const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
 // D1 exec supports newline-delimited complete SQL; collapse multiline table
 // definitions, split only before top-level migration statements, retain trigger bodies.
 const statements=schema.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean);
 for(const statement of statements){if(/^PRAGMA/i.test(statement))continue;try{await db.prepare(statement).run();}catch(e){console.error(statement.slice(0,120));throw e;}}
 // Verify migration against pre-existing phase-one records, not a blank replacement schema.
 await db.prepare('INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,?,?,?)').bind('old-team','Phase1 preserved team',1,'2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z').run();
 const previous=await db.prepare('SELECT * FROM teams WHERE id=?').bind('old-team').first();
 const migrationsDir=new URL('./migrations/',import.meta.url);
 for(const file of (await readdir(migrationsDir)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort()){
  const sql=await readFile(new URL(file,migrationsDir),'utf8');const parts=sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean);
  for(const part of parts)if(!/^PRAGMA/i.test(part))await db.prepare(part).run();
 }
 assert.deepEqual(await db.prepare('SELECT * FROM teams WHERE id=?').bind('old-team').first(),previous);
 assert.deepEqual(await db.prepare('SELECT operations_enabled,adjudication_enabled,staff_cases_enabled FROM oa_phase2_control WHERE singleton=1').first(),{operations_enabled:0,adjudication_enabled:0,staff_cases_enabled:0});
 assert.equal((await db.prepare('SELECT internal_enabled FROM release_control WHERE singleton=1').first()).internal_enabled,0);
 const url='https://oa.example.test';const post=(path,body,cookie,origin=url)=>mf.dispatchFetch(url+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(cookie&&{Cookie:cookie})},body:JSON.stringify(body)});const get=(path,cookie)=>mf.dispatchFetch(url+path,{headers:cookie?{Cookie:cookie}:{}});
 const cookie=r=>r.headers.get('Set-Cookie')?.split(';')[0];const checked=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json();};
 assert.equal((await get('/api/session')).status,401);
 const boots=await Promise.all([post('/api/auth/bootstrap',{alias:'Chair',secret:'a'.repeat(64)}),post('/api/auth/bootstrap',{alias:'Chair2',secret:'a'.repeat(64)})]);assert.equal(boots.filter(r=>r.status===200).length,1);const c=cookie(boots.find(r=>r.status===200));
 const a=await checked(await post('/api/team',{name:'Team A'},c),201),b=await checked(await post('/api/team',{name:'Team B'},c),201),z=await checked(await post('/api/team',{name:'Team Z'},c),201);
 const invite=async(alias,role,team_id)=>{const i=await checked(await post('/api/invite',{alias,role,team_id},c),201),r=await post('/api/auth/redeem',{token:i.token});const u=await checked(r);return {...u,cookie:cookie(r)};};
 const ref=await invite('Ref','admin',null),review=await invite('Review','admin',null),ca=await invite('Captain A','captain',a.id),cb=await invite('Captain B','captain',b.id),cz=await invite('Captain Z','captain',z.id);
 const base={code:'R1-M1',round:1,stage:'Swiss',team_a:a.id,team_b:b.id,best_of:3,scheduled_at:new Date(Date.now()+86400000).toISOString(),referee_id:ref.user.id};
 const m=await checked(await post('/api/match/save',base,c));assert.equal((await post('/api/match/publish',{id:m.id,version:m.version},c)).status,403);
 const auditBefore=(await db.prepare('SELECT count(*) n FROM audit').first()).n;
 const collisions=await post('/api/match/save',{...base,code:'R1-M2',team_b:z.id},c);assert.equal(collisions.status,409);assert.equal((await db.prepare('SELECT count(*) n FROM audit').first()).n,auditBefore);
 assert.equal((await checked(await get('/api/dashboard',cz.cookie))).matches.length,0);
 const prepare={kind:'briefing',title:'Briefing',match_id:m.id,match_version:m.version,body:{summary:'Internal briefing only'}};
 const draft=await checked(await post('/api/document/save',prepare,ref.cookie));
 assert.equal((await checked(await get('/api/dashboard',ca.cookie))).matches.length,0);
 assert.equal((await post('/api/document/act',{...draft,confirmed:true,action:'submit'},ref.cookie)).status,403);
 await db.prepare('UPDATE release_control SET internal_enabled=1 WHERE singleton=1').run();
 const tryDraft=()=>post('/api/document/act',{...draft,action:'submit',confirmed:true},ref.cookie);
 assert.equal((await tryDraft()).status,409);
 const published=await checked(await post('/api/match/publish',m,c));
 assert.equal((await tryDraft()).status,409);
 const doc=await checked(await post('/api/document/save',{...prepare,match_version:published.version},ref.cookie));
 assert.equal((await post('/api/document/act',{...doc,action:'submit'},ref.cookie)).status,400);
 const act=async(who,version,action,extra={})=>checked(await post('/api/document/act',{id:doc.id,version,action,confirmed:true,...extra},who));
 const sub=await act(ref.cookie,doc.version,'submit');const assigned=await act(c,sub.version,'assign_review',{reviewer_id:review.user.id});const reviewed=await act(review.cookie,assigned.version,'review_accept');const approved=await act(c,reviewed.version,'approve');const sent=await act(c,approved.version,'send');
 assert.equal((await get('/api/document?id='+doc.id,cz.cookie)).status,404);
 const ack=await Promise.all([post('/api/document/act',{id:doc.id,version:sent.version,action:'ack',confirmed:true},ca.cookie),post('/api/document/act',{id:doc.id,version:sent.version,action:'ack',confirmed:true},cb.cookie)]);assert(ack.every(r=>r.status===200));assert.equal((await db.prepare('SELECT count(*) n FROM receipts WHERE doc_id=? AND acked_at IS NOT NULL').bind(doc.id).first()).n,2);
 const auditCount=(await db.prepare('SELECT count(*) n FROM audit').first()).n;assert.equal((await post('/api/document/act',{id:doc.id,version:sent.version,action:'ack',confirmed:true},ca.cookie)).status,409);assert.equal((await db.prepare('SELECT count(*) n FROM audit').first()).n,auditCount);
 // Actual Workerd D1 phase-2 code paths, not just SQL schema loading.
 const disabled=await post('/api/operations/act',{match_id:m.id,match_version:m.version,action:'initialize',version:0},c);assert.equal(disabled.status,403);
 await db.prepare('UPDATE oa_phase2_control SET operations_enabled=1,adjudication_enabled=1,staff_cases_enabled=1 WHERE singleton=1').run();
 for(let i=0;i<4;i++){await invite('Member A '+i,'member',a.id);await invite('Member B '+i,'member',b.id);}
 const requestDoc=await checked(await post('/api/document/save',{kind:'availability',title:'Availability',match_id:m.id,match_version:published.version,body:{summary:'Internal template',fields:{period_start:'2027-01-01',available_slots:'Available evenings'}}},ca.cookie));
 assert.equal((await checked(await get('/api/document?id='+requestDoc.id,ca.cookie))).document.kind,'availability');
 const op=await checked(await post('/api/operations/act',{match_id:m.id,match_version:published.version,action:'initialize',version:0},c));
 const opView=await checked(await get('/api/operations?match_id='+m.id,ref.cookie));assert.equal(opView.operation.roster.a.length,5);assert.equal(opView.operation.roster.b.length,5);
 assert.equal((await post('/api/match/save',{...base,id:m.id,version:published.version},c)).status,409);
 let staff=await checked(await post('/api/staff-cases/act',{match_id:m.id,match_version:published.version,action:'report',subject_id:ref.user.id,facts:'Confidential report',confirmed:true},ca.cookie));
 const staffAct=async(who,action,extra={})=>checked(await post('/api/staff-cases/act',{match_id:m.id,case_id:staff.id,version:staff.version,action,confirmed:true,...extra},who));
 staff=await staffAct(c,'assign',{investigator_id:review.user.id,chair_conflict:false});staff=await staffAct(review.cookie,'accept',{conflict_free:true});staff=await staffAct(review.cookie,'notify',{facts:'Internal notice',basis:'Clause 1.6'});staff=await staffAct(ref.cookie,'statement',{statement:'Internal response'});staff=await staffAct(review.cookie,'recommend',{recommendation:'no_action',reason:'Candidate only'});
 const captainStaff=await checked(await get('/api/staff-cases?match_id='+m.id,ca.cookie));assert.equal(captainStaff.cases.length,0);assert.equal(captainStaff.own_reports[0].report,'Confidential report');assert.equal((await checked(await get('/api/staff-cases?match_id='+m.id,cb.cookie))).own_reports.length,0);
 const first=await checked(await post('/api/adjudications/act',{match_id:m.id,match_version:published.version,action:'forfeit_request',reason:'Internal candidate A',confirmed:true},ca.cookie));
 let candidate=await checked(await post('/api/adjudications/act',{match_id:m.id,match_version:published.version,action:'forfeit_request',case_id:first.id,version:first.version,reason:'Internal candidate B',confirmed:true},cb.cookie));
 const candidateAct=async(who,action,extra={})=>checked(await post('/api/adjudications/act',{match_id:m.id,case_id:candidate.id,version:candidate.version,action,...extra},who));
 candidate=await candidateAct(c,'assign_investigator',{investigator_id:review.user.id,stage_format:'swiss',format_basis:'Synthetic stage',confirmed:true});
 candidate=await candidateAct(review.cookie,'recommend',{decision:'both',reason:'Internal candidate only',confirmed:true,conflict_free:true});candidate=await candidateAct(c,'chair_approve',{confirmed:true});
 const adjud=await checked(await get('/api/adjudications?match_id='+m.id,c));assert.equal(adjud.cases.find(x=>x.id===candidate.id).recommendation.candidate_effect,'both_loss');
 assert.equal((await db.prepare('SELECT version FROM matches WHERE id=?').bind(m.id).first()).version,published.version);
 await checked(await post('/api/person/update',{id:ref.user.id,version:ref.user.version,role:'admin',team_id:null,enabled:false},c));assert.equal((await get('/api/session',ref.cookie)).status,401);
 // Run the source Worker with the same real Miniflare D1 binding. Keep the
 // external Auth and caller-only RPC in process, with no upstream connection.
 const main='https://example-project.supabase.invalid',realFetch=globalThis.fetch;
 const registered={DB:db,OA_PUBLIC_ORIGIN:url,OA_FORMAL_ENABLED:'1',OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'};
 const identities=new Map(['East','West'].map(label=>[crypto.randomUUID(),{season:'2027-spring',team_id:crypto.randomUUID(),team_name:label,role:'captain',alias:label+' player'}]));
 const auto=(path,session,body)=>worker.fetch(new Request(url+path,{headers:{Origin:url,Cookie:session||'','Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})}),registered);
 const loginMain=sub=>auto('/api/auth/main/login','',{accessToken:'header.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature'});
 try{
  globalThis.fetch=async(endpoint,opts)=>{
   const source=new URL(typeof endpoint==='string'||endpoint instanceof URL?endpoint:endpoint.url);
    if(['localhost','127.0.0.1','[::1]'].includes(source.hostname))return realFetch(endpoint,opts);
    assert.equal(source.origin,main);
   const sub=JSON.parse(Buffer.from(opts.headers.Authorization.split('.')[1],'base64url')).sub;
   if(source.pathname==='/auth/v1/user')return Response.json({id:sub});
   if(source.pathname==='/rest/v1/site_accounts')return Response.json([{user_id:sub}]);
   if(source.pathname==='/rest/v1/rpc/pkc_oa_registration_identity_v1')return Response.json(identities.get(sub)??null);
   throw Error('Unexpected fixture route');
  };
  const [east,west]=identities.keys(),firstLogin=await loginMain(east),eastCookie=cookie(firstLogin);
  const team_a=(await checked(firstLogin)).user.team_id,team_b=(await checked(await loginMain(west))).user.team_id;
  const summary=await checked(await auto('/api/dashboard',c));assert.equal(summary.teams.length,2);assert.equal(summary.formalEnabled,false);
  const draftMatch=await checked(await auto('/api/match/save',c,{...base,code:'Registered',team_a,team_b,scheduled_at:new Date(Math.max(Date.now()+86400000,Date.parse('2027-03-03T11:00:00Z'))).toISOString(),referee_id:review.user.id}));
  assert.equal((await auto('/api/match/publish',c,draftMatch)).status,403);
  assert.deepEqual((await checked(await auto('/api/dashboard',eastCookie))).matches,[]);
  await db.prepare('UPDATE matches SET published=1,version=2 WHERE id=?').bind(draftMatch.id).run();
  await checked(await auto('/api/document/save',eastCookie,{match_id:draftMatch.id,match_version:2,kind:'report',title:'Current draft',team_id:team_a,body:{summary:'Our team'}}));
  identities.delete(east);assert.equal((await loginMain(east)).status,403);
  assert.equal((await auto('/api/dashboard',eastCookie)).status,401);
  assert.deepEqual((await checked(await auto('/api/dashboard',c))).teams.map(t=>t.id),[team_b]);
 }finally{globalThis.fetch=realFetch;}
 console.log('Local Miniflare D1: bootstrap, rollback, scope, review, receipts, phase2, automatic season identities, draft-only locks and revocation pass');
}finally{await mf.dispose();}
