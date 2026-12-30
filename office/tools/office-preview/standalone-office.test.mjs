import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from './database.mjs';
const base='../../database/';
const ids={chair:'90000000-0000-4000-8000-000000000001',member:'90000000-0000-4000-8000-000000000002',outsider:'90000000-0000-4000-8000-000000000003'};
const setup=async(db)=>{
 // Local-only emulation of Supabase auth claims. Never packaged as a migration.
 await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('sub',auth.uid(),'is_anonymous',coalesce(nullif(current_setting('request.jwt.claim.is_anonymous',true),''),'false')::boolean)$$;`);
 const files=['standalone-office-base.sql','official-results.sql','official-documents.sql','official-auth.sql','official-executor.sql','official-captains.sql','official-deadlines.sql','official-discipline.sql','official-corrections.sql','official-withdrawal.sql','official-operations.sql','standalone-office-authority.sql'];
 for(const file of files)await db.exec(await readFile(new URL(base+file,import.meta.url),'utf8'));
 for(const id of Object.values(ids))await db.query('insert into auth.users values ($1)',[id]);
 await db.query("insert into office_private.people(user_id,alias,role_name,enabled) values ($1,'测试主席','chair',true),($2,'测试队员','member',true)",[ids.chair,ids.member]);
};
const as=(db,actor,sql,args=[],anonymous=false,role='authenticated')=>db.transaction(async tx=>{
 await tx.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.is_anonymous',$2,true)",[actor||'',String(anonymous)]);
 await tx.exec('set local role '+role);
 return tx.query(sql,args);
});
test('独立库真实账号边界、默认关闭、角色与隐私隔离',async t=>{
 const db=new PGlite();t.after(()=>db.close());await setup(db);
 const identity=id=>as(db,id,'select public.pkc_office_identity() as data');
 let row=(await identity(ids.chair)).rows[0].data;
 assert.equal(row.role,'主席');assert.equal(row.documents_enabled,false);assert.equal(row.operations_enabled,false);
 assert.equal((await identity(ids.member)).rows[0].data.role,'队员');
 await db.exec("insert into public.teams(name) values('甲队'),('乙队');insert into public.tournament_matches(match_code,team_one_id,team_two_id,best_of,stage,round_no,match_no,published) select 'DRAFT',a.id,b.id,3,'swiss',1,1,false from public.teams a cross join public.teams b where a.name='甲队' and b.name='乙队';");
 const schedule=id=>as(db,id,'select public.get_tournament_schedule() as data');
 assert.equal((await schedule(ids.chair)).rows[0].data.matches.length,1);
 assert.equal((await schedule(ids.member)).rows[0].data.matches.length,0,'unrelated member must not read draft schedule');
 assert.equal((await schedule(ids.outsider)).rows[0].data.matches.length,0);
 await assert.rejects(identity(ids.outsider),/未获赛事工作台授权/);
 await assert.rejects(as(db,ids.chair,'select public.pkc_office_identity()',[],true),/未获赛事工作台授权/);
 await assert.rejects(as(db,ids.chair,'select public.pkc_documents($1,$2)', ['context','{}']),/尚未开放/);
 await assert.rejects(as(db,ids.chair,'select public.pkc_operations($1,$2)', ['list','{}']),/尚未开放/);
 await assert.rejects(as(db,ids.chair,'select * from public.teams'),/permission denied/);
 await assert.rejects(as(db,ids.chair,'select public.get_public_teams()'),/permission denied/);
 await assert.rejects(as(db,ids.chair,'select public.pkc_documents_implementation($1,$2)', ['context','{}']),/permission denied/);
 await db.exec("update office_private.release_control set documents_enabled=true");
 assert.equal((await as(db,ids.chair,'select public.pkc_documents($1,$2) as data',['context','{}'])).rows[0].data.chair,true);
 assert.equal((await as(db,ids.member,'select public.pkc_documents($1,$2) as data',['context','{}'])).rows[0].data.chair,false);
 await db.query('update office_private.people set enabled=false where user_id=$1',[ids.chair]);
 await assert.rejects(identity(ids.chair),/未获赛事工作台授权/);
 await assert.rejects(as(db,ids.chair,'select public.pkc_documents($1,$2)', ['context','{}']),/未获赛事工作台授权/);
});
