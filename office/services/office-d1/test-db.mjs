import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir} from 'node:fs/promises';
const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
export async function createTestDb({phase2=true}={}){
 const native=new DatabaseSync(':memory:');native.exec(schema);
 if(phase2){const folder=new URL('./migrations/',import.meta.url);const files=(await readdir(folder).catch(e=>e.code==='ENOENT'?[]:Promise.reject(e))).filter(f=>/^(00[2-9]|01[0-9]|02[0-9])-.*\.sql$/.test(f)).sort(); for(const f of files)native.exec(await readFile(new URL(f,folder),'utf8'));}
 const prepare=(sql,args=[])=>({bind:(...a)=>prepare(sql,a),first:async(column)=>{const row=native.prepare(sql).get(...args);return row?(column?row[column]:{...row}):null;},all:async()=>({results:native.prepare(sql).all(...args).map(row=>({...row})),success:true}),run:async()=>{const meta=native.prepare(sql).run(...args);return {success:true,meta:{changes:Number(meta.changes)}};},_execute:()=>{const s=native.prepare(sql);if(s.columns().length)return {success:true,results:s.all(...args).map(x=>({...x}))};const r=s.run(...args);return {success:true,meta:{changes:Number(r.changes)}};}});
 return {prepare,batch:async statements=>{native.exec('BEGIN IMMEDIATE');try{const results=statements.map(s=>s._execute());native.exec('COMMIT');return results;}catch(e){native.exec('ROLLBACK');throw e;}},native};
}
