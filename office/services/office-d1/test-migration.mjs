import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createTestDb} from './test-db.mjs';
import {authenticate} from './auth.mjs';
import {documentDetail} from './documents.mjs';
const canonical=s=>s.replace(/\r\n/g,'\n');
const expected='bb61d940f3e7957f331ba6370c73a5c7a9f4201b5cea0570d2d2904716186ebd';
const original=await readFile(new URL('./schema.sql',import.meta.url),'utf8');assert.equal(createHash('sha256').update(canonical(original)).digest('hex'),expected,'deployed phase1 schema must not change');
const DB=await createTestDb({phase2:false});const at=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString(),run=(sql,...a)=>DB.prepare(sql).bind(...a).run();
for(const t of ['a','b'])await run('INSERT INTO teams VALUES(?,?,1,?,?)',t,t,at,at);
let i=0;for(const [id,role,team] of [['chair','chair',null],['ref','admin',null],['cap_a','captain','a'],['cap_b','captain','b']]){i++;await run('INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?,?)',id,id,role,team,String(i).padStart(64,'0'),at,at);}
const raw='f'.repeat(64),hash=createHash('sha256').update(raw).digest('hex');await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,'chair',future,at);
await run('INSERT INTO matches(id,code,round,stage,team_a,team_b,best_of,scheduled_at,referee_id,referee_epoch,published,version,created_at,updated_at) VALUES(?,?,?,?,?,?,3,?,?,1,1,1,?,?)','m','M1',1,'Swiss','a','b',future,'ref',at,at);
await run('INSERT INTO documents(id,kind,title,match_id,team_id,match_version,author_id,author_epoch,cap_a,cap_a_epoch,cap_b,cap_b_epoch,state,version,body,created_at,updated_at) VALUES(?,?,?,?,?,1,?,1,?,1,?,1,\'draft\',1,?,?,?)','doc','report','Existing draft','m','a','cap_a','cap_a','cap_b',JSON.stringify({summary:'Existing draft body',details:'',reference:''}),at,at);
await run('INSERT INTO audit VALUES(?,?,?,?,?,1)','audit','chair','previous_event','doc',at);
const oldTables=['people','sessions','teams','matches','documents','receipts','invites','audit','release_control'];const snapshot=async()=>Object.fromEntries(await Promise.all(oldTables.map(async t=>[t,(await DB.prepare('SELECT * FROM '+t).all()).results])));const before=await snapshot();
const dir=new URL('./migrations/',import.meta.url),files=(await readdir(dir)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort();assert(files.length>=5);
for(const file of files){const sql=await readFile(new URL(file,dir),'utf8');assert(!/^\s*(?:DROP\s+TABLE|ALTER\s+TABLE|DELETE\s+FROM|UPDATE\s+(?:people|sessions|teams|matches|documents|release_control)\s)/im.test(sql),'No phase1 table rewrite allowed'); DB.native.exec(sql);}
const actor=await authenticate(new Request('https://oa.pkc.example.invalid/api/session',{headers:{Cookie:'__Host-pkc_oa='+raw}}),{DB});assert.equal(actor.id,'chair');
for(let round=0;round<2;round++)for(const file of files){const sql=await readFile(new URL(file,dir),'utf8');assert(!/^\s*(?:DROP\s+TABLE|ALTER\s+TABLE|DELETE\s+FROM|UPDATE\s+(?:people|sessions|teams|matches|documents|release_control)\s)/im.test(sql),'No phase1 table rewrite allowed'); DB.native.exec(sql);}
assert.deepEqual(await snapshot(),before,'phase1 identities/sessions/drafts/audit/flags unchanged after additive migration twice');
const after=await authenticate(new Request('https://oa.pkc.example.invalid/api/session',{headers:{Cookie:'__Host-pkc_oa='+raw}}),{DB});assert.deepEqual(after,actor);const view=await documentDetail({DB,OA_FORMAL_ENABLED:'0'},after,'doc');assert.equal(view.document.kind,'report');assert.equal(view.document.body.summary,'Existing draft body');assert.equal(view.actions.length,0);
assert.deepEqual(await DB.prepare('SELECT * FROM oa_phase2_control').first(),{singleton:1,operations_enabled:0,adjudication_enabled:0,staff_cases_enabled:0});
console.log('Phase1 schema checksum unchanged; populated chair/session/draft/match/audit byte-preserved through repeat additive migration; same login session remains valid');
