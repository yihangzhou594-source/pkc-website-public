import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',hkul='https://example-project.supabase.invalid',store='sb-example-project-auth-token',old='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const session=id=>({access_token:'synthetic-'+id,refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id,is_anonymous:false}});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const root=path.resolve('main-site/site'),seen='2027-01-01T00:00:00Z',key=c=>c.repeat(64),row=(c,kind,action,section='registration',time=null,seen_at=null)=>({key:key(c),kind,action,section,time,seen_at});
const pageData=items=>({items,unread:items.filter(x=>!x.seen_at).length,action_count:items.filter(x=>x.action).length});
let getMode='badinitial',ackMode='normal',acked=false,gets=0,writes=0,oldHeld=false,releaseOld=null;
const baseline=()=>pageData([row('a','team_create',true,'registration',null,acked?seen:null),row('b','permission',false,'office')]);
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const c=await browser.newContext({viewport:{width:390,height:850},locale:'zh-HK'});
 await c.addInitScript(([store,value])=>{if(location.origin==='https://pkc.example.invalid'&&!localStorage.getItem(store))localStorage.setItem(store,JSON.stringify(value));},[store,session(old)]);
 const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await c.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),headers={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
  if(u.origin===hkul){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});if(u.pathname==='/auth/v1/user')return route.fulfill({headers,json:session(old).user});return route.fulfill({headers,json:{}});}
  if(u.origin===oa&&u.pathname.startsWith('/api/notifications')){
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   const subject=req.headers().authorization?.slice('Bearer synthetic-'.length);assert([old,other].includes(subject));
   if(req.method()==='POST'){writes++;assert.deepEqual(req.postDataJSON(),{key:key('a')});acked=true;return route.fulfill({headers,json:{seen_at:ackMode==='malformed'?'not-a-time':seen}});}
   gets++;
   if(subject===other)return route.fulfill({headers,json:pageData([row('d','registration_pending',false)])});
   if(getMode==='held'){oldHeld=true;await new Promise(r=>{releaseOld=r;});try{return await route.fulfill({headers,json:baseline()});}catch{return;}}
   if(getMode==='badinitial')return route.fulfill({headers,json:{items:null,unread:0,action_count:0}});
   if(getMode==='badrow')return route.fulfill({headers,json:pageData([row('a','team_create',true,'registration','invalid-date')])});
   if(getMode==='closed')return route.fulfill({headers,json:pageData([row('a','team_create',false,'registration',null,acked?seen:null),row('b','permission',false,'office')])});if(getMode==='cancelled')return route.fulfill({headers,json:pageData([row('c','registration_cancelled',false)])});
   if(typeof getMode==='number')return route.fulfill({status:getMode,headers,json:{}});
   return route.fulfill({headers,json:baseline()});
  }
  if(u.origin!==main)return route.abort();const file=path.resolve(root,'.'+(u.pathname==='/season2027/notifications'?'/season2027/notifications.html':u.pathname));if(!file.startsWith(root+path.sep))return route.abort();try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const box=page.locator('#notification-center'),status=()=>box.getByRole('status').first();
 const refresh=async()=>{await box.getByRole('button',{name:/^(重试|刷新|通知状态已更新，点击刷新)$/}).click();};
 const trigger=async mode=>{getMode=mode;const before=gets;await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));for(let i=0;i<100&&gets===before;i++)await new Promise(r=>setTimeout(r,20));assert(gets>before);};
 const stale=async()=>{await box.getByText(/上次核对记录，当前未能核实/).waitFor({timeout:3000});assert.equal(await box.getByRole('link',{name:'前往办理',exact:true}).count(),0);assert.equal(await box.getByRole('button',{name:'标记已阅'}).count(),0);};
 await page.goto(main+'/season2027/notifications?lang=zh');
 await box.getByText('暂时无法读取通知，请重试。',{exact:true}).waitFor({timeout:3000});assert.equal(await box.getByText('暂无待办或通知。',{exact:true}).count(),0);
 getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();assert.equal(await box.getByText('已具备工作台选手权限',{exact:true}).count(),1);
 await trigger('badrow');await stale();assert.equal(await box.getByText('上次已获工作台选手授权',{exact:true}).count(),1);getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();
 await trigger(503);await stale();getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();
 // A malformed acknowledgement is not proof that a receipt was saved; the
 // explicit subsequent GET reconciles the real saved receipt, without a replay.
 ackMode='malformed';await box.locator('.pkc-notice-row').filter({hasText:'创建或加入队伍'}).getByRole('button',{name:'标记已阅'}).click();await box.getByText(/未能确认已阅/).waitFor();assert.equal(writes,1);await refresh();await box.locator('.pkc-notice-row').filter({hasText:'创建或加入队伍'}).getByText('待办理 · 已阅',{exact:true}).waitFor();assert.equal(writes,1);
 await trigger('closed');await box.getByText('尚未组队',{exact:true}).waitFor();assert.equal(await box.getByRole('link',{name:'前往办理',exact:true}).count(),0);assert.equal(await box.locator('.pkc-notice-row').filter({hasText:'尚未组队'}).getByText('通知 · 已阅',{exact:true}).count(),1);
 await trigger('cancelled');await box.getByRole('button',{name:'通知状态已更新，点击刷新',exact:true}).waitFor();assert.equal(await box.getByText('创建或加入队伍',{exact:true}).count(),0);assert.equal(await box.getByText('已具备工作台选手权限',{exact:true}).count(),0);assert.equal(await box.getByText('暂无待办或通知。',{exact:true}).count(),0);await refresh();await box.getByText('预注册已撤回',{exact:true}).waitFor();
 await trigger(403);await box.getByText('当前通知不可查看，请重新核对。',{exact:true}).waitFor();assert.equal(await box.locator('.pkc-notice-row').count(),0);getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();
 await trigger(401);await box.getByText('登录状态需要重新核对，请登录账号中心。',{exact:true}).waitFor();assert.equal(await box.locator('.pkc-notice-row').count(),0);assert.equal(await box.getByRole('link',{name:'登录账号中心',exact:true}).getAttribute('href'),'/login');getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();
 await trigger(404);await box.getByText('通知中心当前未启用。',{exact:true}).waitFor();assert.equal(await box.locator('.pkc-notice-row').count(),0);getMode='normal';await refresh();await box.getByText('创建或加入队伍',{exact:true}).waitFor();
 // Browser back-forward cache stores a cleared projection; a different account
 // must get only its own current snapshot even if an earlier response arrives.
 await trigger('held');for(let i=0;i<100&&!oldHeld;i++)await new Promise(r=>setTimeout(r,20));assert(oldHeld);
 await page.evaluate(([store,value])=>{window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));const oldValue=localStorage.getItem(store),newValue=JSON.stringify(value);localStorage.setItem(store,newValue);window.dispatchEvent(new StorageEvent('storage',{key:store,oldValue,newValue}));},[store,session(other)]);
 assert.equal(await box.locator('.pkc-notice-row').count(),0);
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await box.getByText('预注册已提交，查看证件上传与核验进度',{exact:true}).waitFor({timeout:3000});releaseOld();await page.waitForTimeout(100);assert.equal(await box.getByText('已具备工作台选手权限',{exact:true}).count(),0);assert.equal(await box.getByText('创建或加入队伍',{exact:true}).count(),0);assert.equal(writes,1);assert.deepEqual(errors,[]);
 await page.evaluate(()=>window.pkcLanguage.set('en'));await box.getByText('Pre-registration submitted; check card upload and verification',{exact:true}).waitFor();
 await c.close();console.log('Edge notification snapshot: initial malformed, stale 200/503, exact receipt reconciliation, authoritative action removal, 401/403/404, account race/BFCache, CN/EN.');
}finally{await browser.close();}