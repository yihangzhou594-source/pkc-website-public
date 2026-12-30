import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {createTestDb} from './test-db.mjs';
import {digest} from './common.mjs';
export const A='spring27:11111111-1111-4111-8111-111111111111',B='spring27:22222222-2222-4222-8222-222222222222';
export const at='2026-11-01T00:00:00.000Z',start='2027-03-03T11:00:00.000Z',admitted=new Set([A,B]);
async function miniflareDb(t){
 const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');
 const mf=new Miniflare({workers:[{config:{name:'season-flow-test',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response("fixture")}}'}}},env:{DB:{type:'d1',id:'00000000-0000-4000-8000-000000000001'}}}}]});t.after(()=>mf.dispose());
 const DB=await mf.getD1Database('DB'),dir=new URL('./migrations/',import.meta.url);
 for(const file of [new URL('./schema.sql',import.meta.url),...(await readdir(dir)).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort().map(f=>new URL(f,dir))]){
  const sql=await readFile(file,'utf8');for(const part of sql.split(/\r?\n(?=(?:PRAGMA|CREATE|INSERT|ALTER|DROP)\s)/).map(s=>s.replace(/^--[^\r\n]*(?:\r?\n|$)/gm,'').trim()).filter(Boolean))if(!/^PRAGMA/i.test(part))await DB.prepare(part).run();
 }
 return DB;
}
export async function fixture(t){
 const DB=process.env.PKC_CURRENT_D1_TEST==='1'?await miniflareDb(t):await createTestDb(),env={DB,OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1',OA_ROSTER_SYNC_ENABLED:'1',OA_FORMAL_ENABLED:'1',OA_OPERATIONS_ENABLED:'1',OA_ADJUDICATION_ENABLED:'1',OA_STAFF_CASES_ENABLED:'1'};
 const run=(sql,...args)=>DB.prepare(sql).bind(...args).run(),actors={},tokens={};
 await run('UPDATE release_control SET internal_enabled=1');await run('UPDATE oa_phase2_control SET operations_enabled=1,adjudication_enabled=1,staff_cases_enabled=1');
 for(const [i,t] of [A,B,'old-a','old-b'].entries())await run('INSERT INTO teams VALUES(?,?,1,?,?)',t,'合成队'+i,at,at);
 for(const [i,t] of [A,B].entries())await run('INSERT INTO oa_accepted_roster_teams VALUES(?,?,?,?)','2027-spring',t.slice(9),'合成队'+i,i+1);
 const person=async(name,role,team,subject=crypto.randomUUID())=>{
  const raw=await digest('synthetic-cookie-'+name),hash=await digest(raw),t=team??null;tokens[name]=raw;
  await run('INSERT INTO people VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',name,name,role,t,hash,'hkul-main',subject,at,at);
  await run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,name,new Date(Date.now()+600000).toISOString(),new Date().toISOString());
  await run('INSERT INTO audit VALUES(?,NULL,?,?,?,1)',crypto.randomUUID(),'registration_login',name,at);
  return actors[name]={id:name,role,team_id:t,version:1,epoch:1,session_hash:hash};
 };
 await person('chair','chair');await person('ref','admin');await person('review','admin');
 let substitute;
 for(const [side,t,n] of [['a',A,6],['b',B,5]])for(let i=1;i<=n;i++){
  const name=side+i,role=i===1?'captain':'member',subject=crypto.randomUUID(),key=await digest('pkc-roster-v1\0'+'2027-spring'+'\0'+subject);
  await run('INSERT INTO oa_accepted_roster_members VALUES(?,?,?,?,?)','2027-spring',key,t.slice(9),name,role);
  if(side==='a'&&i===6){substitute={name,role,t,subject};continue;}
  await person(name,role,t,subject);
 }
 await run("INSERT INTO matches VALUES('m','R1-M1',1,'正式赛程',?,?,3,?,'ref',1,NULL,NULL,NULL,NULL,0,1,?,?)",A,B,start,at,at);
 await run("INSERT INTO matches VALUES('old','O1',1,'旧赛程','old-a','old-b',3,?,'ref',1,NULL,NULL,NULL,NULL,1,1,?,?)",'2026-10-01T11:00:00.000Z',at,at);
 return {DB,env,run,actors,person,substitute,tokens};
}
