import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import http from 'node:http';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE||'playwright-core');
const root=await mkdtemp(path.join(tmpdir(),'pkc-office-candidate-'));
const out=path.join(root,'release');
const build=new URL('../../services/office-standalone/build.mjs',import.meta.url);
const env={...process.env,PKC_OFFICE_SUPABASE_URL:'',PKC_OFFICE_SUPABASE_PUBLISHABLE_KEY:''};
const run=spawnSync(process.execPath,[decodeURIComponent(build.pathname.slice(1)),out],{env,encoding:'utf8'});
assert.equal(run.status,0,run.stderr);
const bad=spawnSync(process.execPath,[decodeURIComponent(build.pathname.slice(1)),path.join(root,'wrong')],{env:{...env,PKC_OFFICE_SUPABASE_URL:'https://example-project.supabase.invalid',PKC_OFFICE_SUPABASE_PUBLISHABLE_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'},encoding:'utf8'});
assert.notEqual(bad.status,0);
assert.match(bad.stderr,/do not reuse existing projects/);
const names=await readdir(out);
assert(!names.includes('_next'));assert(!names.includes('accounts'));assert(!names.includes('documents-operations.js'));
const server=http.createServer(async(req,res)=>{
 try{let name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';const target=path.resolve(out,name);
 if(!target.startsWith(out+path.sep))throw Error('forbidden');
 const ext=path.extname(target);res.setHeader('content-type',{'html':'text/html; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png'}[ext]||'text/plain');res.end(await readFile(target));
 }catch{res.statusCode=404;res.end('not found');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 for(const width of [390,1360]){
   const page=await browser.newPage({viewport:{width,height:850}});
   let external=0;await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();external++;return r.abort();});
   await page.goto(origin+'/');await page.getByText('独立工作台数据库尚未接通，暂不开放登录或正式办理。').waitFor();
   assert.equal(await page.locator('#login').isVisible(),false);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.goto(origin+'/documents.html');await page.getByText('独立工作台数据库尚未接通。',{exact:true}).waitFor();
   assert.equal(await page.getByText('切换本地测试身份').count(),0);assert.equal(external,0);
   await page.close();console.log('safe candidate',width);
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));}
console.log('candidate files',names.length,'at',out);
