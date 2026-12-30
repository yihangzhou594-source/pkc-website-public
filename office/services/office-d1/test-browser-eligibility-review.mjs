import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import worker from './worker.mjs';
import {createTestDb} from './test-db.mjs';
import {syntheticCard} from './card-fixture.mjs';
const req=createRequire(import.meta.url);
const {chromium}=req(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const {Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
const home=fileURLToPath(new URL('.',import.meta.url));
const main='https://example-project.supabase.invalid',PUBLIC_KEY='LOCAL_ONLY_PUBLISHABLE_KEY';
const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const adminSubject=uuid(12),playerSubject=uuid(13),otherSubject=uuid(14),chairSubject=uuid(11);
const adminToken='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:main+'/auth/v1',sub:adminSubject,exp:Math.floor(Date.now()/1000)+1800,role:'authenticated'})).toString('base64url')+'.signature';
const subjectFrom=header=>{const token=String(header||'').replace(/^Bearer /,'');try{return JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub}catch{return null}};
const DB=await createTestDb(),native=DB.native,image=syntheticCard(),at=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
const adminId=uuid(2),chairId=uuid(1),playerId=uuid(3);
native.prepare('INSERT INTO teams(id,name,version,created_at,updated_at) VALUES(?,?,1,?,?)').run('demo','合成测试队',at,at);
for(const row of [[chairId,'合成主席','chair',null,chairSubject],[adminId,'合成审核员','admin',null,adminSubject],[playerId,'合成队员','member','demo',playerSubject]]){
 native.prepare(`INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at)
  VALUES(?,?,?,?,1,1,1,?,'hkul-main',?,?,?)`).run(row[0],row[1],row[2],row[3],createHash('sha256').update('disabled-'+row[0]).digest('hex'),row[4],at,at);
}
native.prepare('INSERT INTO oa_card_scope(singleton,jurisdiction,delete_at,pics_version,card_version) VALUES(1,?,?,?,?)').run('2027-spring',future,'demo-pics-v1','demo-card-v1');
native.prepare('INSERT INTO oa_card_operator(person_id,person_epoch,revision,enabled,granted_by,changed_at) VALUES(?,1,1,1,?,?)').run(adminId,chairId,at);
const cases=[{id:uuid(101),applicant:playerSubject,version:3},{id:uuid(102),applicant:otherSubject,version:2}];
const mf=new Miniflare({workers:[{config:{name:'cards-review-synthetic',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{CARDS:{type:'r2',name:'cards-review-synthetic'}}}}]});
const bucket=await mf.getR2Bucket('CARDS');
for(const item of cases){
 const key='spring27/cards/'+item.id+'.png';
 await bucket.put(key,image,{httpMetadata:{contentType:'image/png'}});
 native.prepare(`INSERT INTO oa_card_file(id,applicant,application_version,pics_version,card_version,nonce_hash,object_key,expires_at,state,status_at,next_clear_at,byte_count,decision,reason_code)
  VALUES(?,?,?,?,?,NULL,?,?, 'ready',?,?,?,NULL,NULL)`).run(item.id,item.applicant,item.version,'demo-pics-v1','demo-card-v1',key,future,at,future,image.length);
}
const proofs=new Map([[playerSubject,{subject:playerSubject,season:'2027-spring',version:3,picsVersion:'demo-pics-v1',cardVersion:'demo-card-v1',picsAccepted:true,cardAccepted:true,available:true}],
 [otherSubject,{subject:otherSubject,season:'2027-spring',version:2,picsVersion:'demo-pics-v1',cardVersion:'demo-card-v1',picsAccepted:true,cardAccepted:true,available:true}]]);
const env={DB,CARD_BUCKET:bucket,OA_CARD_ENABLED:'1',OA_CARD_LEDGER_KEY:'b'.repeat(64),OA_BOOTSTRAP_SECRET:'a'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:PUBLIC_KEY,
 CARD_AUTHORITY:{async fetch(url,init){const data=JSON.parse(init.body);const proof=proofs.get(data?.subject);return proof?Response.json(proof):new Response(null,{status:404});}},
 ASSETS:{async fetch(request){const pathname=new URL(request.url).pathname,filename=pathname==='/'?'/index.html':pathname;try{return new Response(await fs.readFile(home+'public'+filename),{headers:{'Content-Type':filename.endsWith('.js')?'text/javascript':filename.endsWith('.css')?'text/css':'text/html; charset=utf-8'}})}catch{return new Response('not found',{status:404})}}}};
const realFetch=globalThis.fetch;
globalThis.fetch=async (url,options={})=>{
 const parsed=new URL(url);
 assert.equal(parsed.origin,main,'worker may only call the HKUL origin in this test');
 const subject=subjectFrom(options.headers?.Authorization);
 if(parsed.pathname==='/auth/v1/user'){assert(subject);return Response.json({id:subject,is_anonymous:false});}
 if(parsed.pathname==='/rest/v1/site_accounts'){assert(subject);return Response.json([{user_id:subject}]);}
 if(parsed.pathname==='/rest/v1/rpc/is_current_user_admin')return Response.json(false);
 throw Error('unexpected worker upstream '+parsed.pathname);
};
const server=http.createServer(async(request,res)=>{const chunks=[];for await(const chunk of request)chunks.push(chunk);try{const body=Buffer.concat(chunks);const reply=await worker.fetch(new Request(env.OA_PUBLIC_ORIGIN+request.url,{method:request.method,headers:request.headers,...(['GET','HEAD'].includes(request.method)?{}:{body})}),env);res.statusCode=reply.status;for(const [k,v] of reply.headers)res.setHeader(k,v);res.end(Buffer.from(await reply.arrayBuffer()));}catch(e){console.error(e);res.statusCode=500;res.end('test server failure');}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));env.OA_PUBLIC_ORIGIN='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};;
try{
 const context=await browser.newContext({viewport:{width:390,height:844}});
 const errors=[];const cardDecisions=[];const decideCalls=[];const rpcCalls=[];
 let queue=[{id:'ev-1',version:3,alias:'合成甲',name:'SYNTHETIC A',uid_last4:'6789',from:'2026-09-01',to:'2027-06-30',rank:'钻石'},{id:'ev-2',version:5,alias:'合成乙',name:'SYNTHETIC B',uid_last4:'4321',from:'2026-09-01',to:'2027-06-30',rank:'星耀'}];
 await context.route(main+'/**',async route=>{
  const request=route.request(),url=new URL(request.url());
  const cors={'Access-Control-Allow-Origin':env.OA_PUBLIC_ORIGIN,'Access-Control-Allow-Headers':'apikey,authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
  if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  if(url.pathname==='/auth/v1/token'){assert.equal(url.searchParams.get('grant_type'),'password');const posted=request.postDataJSON();assert.equal(posted.email,'3030000000@accounts.legacy.pkc.example.invalid');assert.equal(posted.password,'synthetic-only-password');return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({access_token:adminToken,refresh_token:'not-used'})});}
  if(url.pathname==='/rest/v1/rpc/pkc_spring_review_queue_v2'){
   assert.equal(request.headers()['authorization'],'Bearer '+adminToken);
   assert.equal(request.headers()['apikey'],PUBLIC_KEY);
   return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(queue)});
  }
  if(url.pathname==='/rest/v1/rpc/pkc_spring_decide_v2'){
   assert.equal(request.headers()['authorization'],'Bearer '+adminToken);
   const args=request.postDataJSON();decideCalls.push(args);rpcCalls.push(args);
   if(args.p_evidence==='ev-1'&&args.p_approve===true){
    if(!cardDecisions.some(d=>d.caseId===cases[0].id&&d.result==='approved'))return route.fulfill({status:400,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({message:'card_proof_required'})});
    if(args.p_rank!==''&&args.p_rank!==null&&args.p_rank!==undefined)return route.fulfill({status:400,headers:{...cors,'content-type':'application/json'},body:JSON.stringify({message:'review_denied'})});
   }
   queue=queue.filter(item=>item.id!==args.p_evidence);
   return route.fulfill({status:200,headers:{...cors,'content-type':'application/json'},body:'true'});
  }
  return route.abort();
 });
 await context.route(env.OA_PUBLIC_ORIGIN+'/api/cards/decision',async route=>{
  const request=route.request();if(request.method()==='OPTIONS')return route.continue();const body=request.postDataJSON();cardDecisions.push(body);return route.continue();
 });
 await context.addInitScript(()=>{window.__revokedCardUrls=[];const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=value=>{window.__revokedCardUrls.push(value);return revoke(value);};});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const confirmNext=()=>page.once('dialog',dialog=>dialog.accept());
 await page.goto(env.OA_PUBLIC_ORIGIN);
 await page.getByRole('heading',{name:'官网账号登录',exact:true}).waitFor();
 await page.getByLabel('官网 UID',{exact:false}).fill('3030000000');
 await page.getByLabel('官网密码',{exact:false}).fill('synthetic-only-password');
 await page.getByRole('button',{name:'使用官网账号登录',exact:true}).click();
 await page.getByRole('heading',{name:'管理员工作台',exact:true}).waitFor();
 assert(await page.evaluate(token=>[localStorage,sessionStorage].every(storage=>Object.keys(storage).every(k=>!String(storage.getItem(k)).includes(token)&&!/(?:access|refresh)[_-]?token|sb-.*auth-token/i.test(k))),adminToken),'HKUL token must stay in memory only; unrelated preferences may persist');
 await openSidebar(page);await page.getByRole('navigation').getByRole('button',{name:'资格审核',exact:true}).click();
 await page.getByRole('heading',{name:'2027 春季资格审核',exact:true}).waitFor();
 await page.getByRole('heading',{name:'合成甲',exact:true}).waitFor();
 await page.getByRole('heading',{name:'证件核验 · 申请版本 3',exact:true}).waitFor();
 await page.getByRole('heading',{name:'合成乙',exact:true}).waitFor();
 await page.getByRole('heading',{name:'证件核验 · 申请版本 2',exact:true}).waitFor();
 const bodyText=await page.locator('main').textContent();
 for(const secret of [playerSubject,otherSubject,cases[0].id,cases[1].id,'ev-1','ev-2','spring27/cards/'])assert(!bodyText.includes(secret),'internal identifier leaked: '+secret);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

 const reviewCase=label=>page.locator('article.review-case',{has:page.getByRole('heading',{name:label,exact:true})});
 const cardCase=label=>page.locator('article.card-review-case',{has:page.getByRole('heading',{name:label,exact:true})});
 // Prereg approval is refused until the same-version card decision is delivered and approved.
 const first=reviewCase('合成甲');
 await first.getByLabel(/身份核验备注/).fill('已比对申请资料与证件姓名');
 assert.equal(await first.getByLabel(/赛宝段位凭据/).count(),0,'rank/Saibao credential input must be gone');
 assert((await page.locator('main').textContent()).includes('不设段位门槛'));
 confirmNext();await first.getByRole('button',{name:'记录核验决定',exact:true}).click();
 await first.getByText(/真实模式下尚未收到同一申请版本/).waitFor();
 assert.equal(decideCalls.length,1);
 assert.equal(await page.getByRole('heading',{name:'合成甲',exact:true}).count(),1);
 // Review the private synthetic card only after opening it; decision posts to the OA authority proxy.
 const firstCard=cardCase('证件核验 · 申请版本 3');
 assert.equal(await firstCard.getByRole('button',{name:'证件核验通过',exact:true}).isDisabled(),true);
 assert.equal(await firstCard.getByRole('button',{name:'退回补充',exact:true}).isDisabled(),true);
 const badImage=async route=>route.fulfill({status:200,headers:{'Content-Type':'image/png','Cache-Control':'no-store'},body:Buffer.from('not a png')});
 await context.route(env.OA_PUBLIC_ORIGIN+'/api/cards/review',badImage);
 await firstCard.getByRole('button',{name:'查阅当前版本证件',exact:true}).click();
 await firstCard.getByText('证件图片无法显示，请重新查阅。',{exact:true}).waitFor();
 assert.equal(await firstCard.locator('img.card-preview').getAttribute('src'),null);
 assert.equal(await firstCard.locator('img.card-preview').isVisible(),false);
 assert(await firstCard.getByRole('button',{name:'证件核验通过',exact:true}).isDisabled());
 assert(await firstCard.getByRole('button',{name:'退回补充',exact:true}).isDisabled());
 await context.unroute(env.OA_PUBLIC_ORIGIN+'/api/cards/review',badImage);
 await firstCard.getByRole('button',{name:'查阅当前版本证件',exact:true}).click();
 const image=firstCard.locator('img.card-preview');
 await image.waitFor({state:'visible'});
 assert((await image.getAttribute('src')).startsWith('blob:'));assert(await image.evaluate(el=>el.complete&&el.naturalWidth>0&&el.naturalHeight>0),'private image must actually decode under OA CSP');
 const originalUrl=await image.getAttribute('src');
 await openSidebar(page);await page.getByRole('navigation').getByRole('button',{name:'工作台',exact:true}).click();
 await page.getByRole('heading',{name:'管理员工作台',exact:true}).waitFor();
 assert(await page.evaluate(url=>window.__revokedCardUrls.includes(url),originalUrl),'leaving private review must revoke the preview blob immediately');
 await openSidebar(page);await page.getByRole('navigation').getByRole('button',{name:'资格审核',exact:true}).click();
 await firstCard.getByRole('button',{name:'查阅当前版本证件',exact:true}).click();await image.waitFor({state:'visible'});
 assert.equal(await firstCard.getByRole('button',{name:'证件核验通过',exact:true}).isDisabled(),false);
 await firstCard.getByLabel('退回原因',{exact:true}).selectOption('unreadable');
 assert.equal(await firstCard.getByRole('button',{name:'退回补充',exact:true}).isDisabled(),false);
 confirmNext();await firstCard.getByRole('button',{name:'证件核验通过',exact:true}).click();
 await page.locator('#status').filter({hasText:'证件核验结论已记录：通过。'}).waitFor();
 assert.deepEqual(cardDecisions[0],{caseId:cases[0].id,result:'approved',reason:'manual_checked'});
 const decidedCard=page.locator('article.card-review-case',{has:page.getByRole('heading',{name:'证件核验 · 申请版本 3',exact:true})});
 assert((await decidedCard.textContent()).includes('已通过（人工核对通过）'));
 assert.equal(await decidedCard.getByRole('button',{name:'证件核验通过',exact:true}).count(),0,'decided card has no decision controls');
 assert.equal(await decidedCard.locator('img.card-preview').getAttribute('src'),null,'reviewed image is removed from the page');
 assert.equal(await decidedCard.locator('img.card-preview').isVisible(),false);
 // Navigation deliberately discarded the previous view's draft; re-enter the verified note.
 await first.getByLabel(/身份核验备注/).fill('已比对申请资料与证件姓名');
 // Now the same-version card decision exists; prereg approval succeeds with the independent Saibao reference.
 confirmNext();await first.getByRole('button',{name:'记录核验决定',exact:true}).click();
 await page.locator('#status').filter({hasText:'已记录核验决定：批准。'}).waitFor();
 await page.getByRole('heading',{name:'合成甲',exact:true}).waitFor({state:'detached'});
 const approved=decideCalls.at(-1);
 assert.deepEqual(approved,{p_evidence:'ev-1',p_version:3,p_approve:true,p_identity:'已比对申请资料与证件姓名',p_rank:''});
 // Card return requires a read first and a reason; prereg return uses not_verified when no rank note is given.
 const secondCard=cardCase('证件核验 · 申请版本 2');
 await secondCard.getByRole('button',{name:'查阅当前版本证件',exact:true}).click();
 await secondCard.locator('img.card-preview').waitFor({state:'visible'});
 assert.equal(await secondCard.getByRole('button',{name:'退回补充',exact:true}).isDisabled(),true);
 await secondCard.getByLabel('退回原因',{exact:true}).selectOption('unreadable');
 confirmNext();await secondCard.getByRole('button',{name:'退回补充',exact:true}).click();
 await page.locator('#status').filter({hasText:'证件核验结论已记录：退回。'}).waitFor();
 assert.deepEqual(cardDecisions[1],{caseId:cases[1].id,result:'returned',reason:'unreadable'});
 await page.getByRole('heading',{name:'证件核验 · 申请版本 2',exact:true}).waitFor();
 const refreshed=await page.locator('article.card-review-case',{has:page.getByRole('heading',{name:/申请版本 2/})}).textContent();
 assert(refreshed.includes('已退回（图片不清晰）'));
 const second=reviewCase('合成乙');
 await second.getByLabel(/身份核验备注/).fill('证件过期需补正');
 const decisionSelect=second.getByLabel('核验决定',{exact:true});
 await decisionSelect.selectOption('return');await second.getByLabel('资格退回原因',{exact:true}).selectOption('date');
 confirmNext();await second.getByRole('button',{name:'记录核验决定',exact:true}).click();
 await page.locator('#status').filter({hasText:'已记录核验决定：退回。'}).waitFor();
 assert.deepEqual(decideCalls.at(-1),{p_evidence:'ev-2',p_version:5,p_approve:false,p_identity:'证件过期需补正',p_rank:'date'});
 assert.equal(await page.getByRole('heading',{name:'合成乙',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 // More than one page must remain reachable without exposing internal record identifiers.
 for(let i=0;i<51;i++){const id=crypto.randomUUID();native.prepare(`INSERT INTO oa_card_file(id,applicant,application_version,object_key,state,expires_at,status_at,next_clear_at,decision,reason_code) VALUES(?,?,1,?,'ready',?,?,?,'approved','manual_checked')`).run(id,crypto.randomUUID(),'spring27/cards/'+id+'.png',future,future,future);}
 await page.getByRole('button',{name:'刷新证件队列',exact:true}).click();
 await page.getByRole('button',{name:'下一页',exact:true}).waitFor({state:'visible'});
 assert.equal(await page.locator('article.card-review-case').count(),50);
 await page.getByRole('button',{name:'下一页',exact:true}).click();
 await page.getByText('第 2 页',{exact:true}).waitFor();
 assert.equal(await page.locator('article.card-review-case').count(),3);
 assert(await page.getByRole('button',{name:'下一页',exact:true}).isDisabled());
 await page.getByRole('button',{name:'上一页',exact:true}).click();
 await page.getByText('第 1 页',{exact:true}).waitFor();
 assert.equal(await page.locator('article.card-review-case').count(),50);
 assert.deepEqual(errors,[]);
 // A key-only session has no HKUL bearer token and is clearly told to re-verify instead of calling APIs.
 const other=await browser.newContext({viewport:{width:1280,height:900}});const otherPage=await other.newPage();
 const key='c'.repeat(64);native.prepare('UPDATE people SET key_hash=? WHERE id=?').run(createHash('sha256').update(key).digest('hex'),chairId);
 await otherPage.goto(env.OA_PUBLIC_ORIGIN);await otherPage.getByLabel('登录密钥',{exact:false}).fill(key);await otherPage.getByRole('button',{name:'登录',exact:true}).click();
 await otherPage.getByRole('heading',{name:'主席工作台',exact:true}).waitFor();
 await openSidebar(otherPage);await otherPage.getByRole('navigation').getByRole('button',{name:'资格审核',exact:true}).click();
 await otherPage.getByText('请退出登录后使用「官网账号登录」重新进入工作台，再打开本页。',{exact:true}).waitFor();
 await other.close();
 console.log('OA eligibility review Edge: HKUL queue + card proxy queue, consent-before-decide, same-version card proof required, card approve/return audit, no rank/Saibao credential gate, return without rank note, no raw IDs, memory-only token, key-session guidance passed');
}finally{globalThis.fetch=realFetch;await browser.close();server.close();await mf.dispose();DB.native.close();}
