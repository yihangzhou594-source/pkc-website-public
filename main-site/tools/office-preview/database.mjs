import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
export const { PGlite } = require('@electric-sql/pglite');
export const accounts = [
  '管理员', '另一位管理员', '甲队队长', '乙队队长', '甲队选手一', '甲队选手二', '甲队选手三', '甲队选手四', '乙队选手'
].map((label, i) => ({ label, id: '10000000-0000-4000-8000-' + String(i+1).padStart(12,'0') }));
export const teams = ['20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002'];
export const match = '30000000-0000-4000-8000-000000000001';
export async function createDatabase() {
  const db = new PGlite();
  await db.exec(await readFile(new URL('fixture.sql', import.meta.url),'utf8'));
  for (const [i, user] of accounts.entries()) {
    const team = i < 2 ? null : teams[i === 3 || i === 8 ? 1 : 0];
    await db.query('insert into preview_users values ($1,$2,$3,$4,$5)',[user.id,user.label,team,i < 2,i === 2 || i === 3]);
  }
  await db.exec('insert into teams select team_id,id from preview_users where captain');
  await db.query("insert into tournament_matches(id,match_code,team_one_id,team_two_id) values ($1,'R16-M1',$2,$3)",[match,...teams]);
  for (const file of ['official-results.sql','official-documents.sql','official-executor.sql','official-captains.sql','official-deadlines.sql','official-discipline.sql','official-corrections.sql','official-withdrawal.sql']) {
    await db.exec(await readFile(new URL('../../database/'+file,import.meta.url),'utf8'));
  }
  await db.exec(await readFile(new URL('corrections.sql',import.meta.url),'utf8'));
  return db;
}
export function rpc(db,user,action,payload={}) {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    await tx.exec('set local role authenticated');
    const [namespace,operation] = action.split(':');
    const procedure = namespace === 'clock' ? 'pkc_case_clock' : namespace === 'discipline' ? 'pkc_discipline' : 'pkc_documents';
    const {rows} = await tx.query('select public.'+procedure+'($1,$2::jsonb) as value',[operation || action,JSON.stringify(payload)]);
    return rows[0].value;
  });
}


