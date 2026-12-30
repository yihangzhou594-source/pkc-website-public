import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',oa='https://oa.pkc.example.invalid',hkul='https://example-project.supabase.invalid';
const output=process.env.PKC_NOTIFICATION_SCREENSHOTS||'.wrangler/notification-qa';await mkdir(output,{recursive:true});
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const mainRoot=path.resolve('main-site/site'),oaRoot=path.resolve('office/services/office-d1/public');
const sessionKey='sb-example-project-auth-token',subject='40d390b0-8e63-4d53-9d16-d120ad15dd4b';
const browser=await chromium.launch({channel:'msedge',headless:true});
async function serve(route,base,file){const f=path.resolve(base,'.'+file);if(!f.startsWith(base+path.sep))return route.abort();try{return route.fulfill({body:await readFile(f),contentType:MIME[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}}
try{
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:900},locale:'zh-HK'});
  await ctx.addInitScript(([key,subject])=>{if(location.origin!=='https://pkc.example.invalid')return;localStorage.setItem(key,JSON.stringify({access_token:'synthetic-bearer',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:subject,is_anonymous:false}}));},[sessionKey,subject]);
  let mainSeen=false,oaSeen=false,reads=0,mainCalls=0;const staff=width===1280;const page=await ctx.newPage();
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===hkul){
    const headers={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(url.pathname==='/auth/v1/user')return route.fulfill({json:{id:subject,is_anonymous:false},headers});
    if(url.pathname.endsWith('pkc_event_public_v1'))return route.fulfill({json:{id:'2027-spring',registration_open:true,closes_at:'2027-01-24T04:00:00Z',capacity:20,full:false,archived:false},headers});
    if(url.pathname.endsWith('pkc_spring_application_v2'))return route.fulfill({json:{state:'pending',version:1},headers});
    return route.fulfill({json:{},headers});
   }
   if(url.origin===oa&&url.pathname.startsWith('/api/')){
    if(url.pathname.startsWith('/api/notifications')){
     const fromMain=req.headers().origin===main,headers=fromMain?{'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}:{};
     if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
     if(fromMain){mainCalls++;assert.equal(req.headers().authorization,'Bearer synthetic-bearer');}
     const key='a'.repeat(64),readAt='2027-01-01T00:00:00Z';
     if(req.method()==='POST'){assert.deepEqual(req.postDataJSON(),{key});if(fromMain)mainSeen=true;else oaSeen=true;reads++;return route.fulfill({json:{seen_at:readAt},headers});}
     return route.fulfill({json:{items:[{key,kind:fromMain?'team_join_request':'formal_ruling',action:true,section:fromMain?'registration':'adjudications',time:null,seen_at:(fromMain?mainSeen:oaSeen)?readAt:null},...(fromMain?[...['registration_cancelled','registration_pending','registration_withdrawn','registration_disqualified','registration_returned','team_create','team_submit'].map((kind,i)=>({key:String(i+1).repeat(64),kind,action:false,section:'registration',time:null,seen_at:readAt})),{key:'f'.repeat(64),kind:'match',action:false,section:'schedule',time:readAt,seen_at:readAt},{key:'e'.repeat(64),kind:'official_result',action:false,section:'schedule',time:readAt,seen_at:readAt}]:staff?[{key:'b'.repeat(64),kind:'availability',action:false,section:'event-availability',time:readAt,seen_at:readAt},{key:'c'.repeat(64),kind:'match',action:false,section:'matches',time:readAt,seen_at:readAt}]:[])],unread:(fromMain?mainSeen:oaSeen)?0:1,action_count:1},headers});
    }
    if(url.pathname==='/api/dashboard')return route.fulfill({json:{user:{id:'captain',alias:'Synthetic user',role:staff?'admin':'captain',team_id:staff?null:'t',version:1},teams:[],matches:[],documents:[],people:[],invites:[],formalEnabled:false}});
    if(url.pathname==='/api/event/public')return route.fulfill({json:{id:'2027-spring',registration_open:true,closes_at:'2027-01-24T04:00:00Z',capacity:20,full:false,archived:false},headers:{'Access-Control-Allow-Origin':main}});
    return route.fulfill({status:404,json:{}});
   }
   if(url.origin===main)return serve(route,mainRoot,url.pathname==='/season2027/notifications'?'/season2027/notifications.html':url.pathname);
   if(url.origin===oa){if(url.pathname==='/')return serve(route,oaRoot,'/index.html');if(url.pathname.endsWith('.png')||url.pathname.endsWith('.woff2')||url.pathname.endsWith('.svg'))return serve(route,path.resolve('office/site'),url.pathname);return serve(route,oaRoot,url.pathname);}
   return route.abort();
  });
  await page.goto(main+'/season2027/my-registration.html?lang=zh');
  await page.locator('#registration-center').waitFor();
  await page.waitForFunction(()=>document.querySelector('#registration-center')?.getAttribute('aria-busy')!=='true');
  assert.equal(await page.locator('#notification-center').count(),0);
  assert.equal(await page.locator('script[src="/season2027/notifications.js"]').count(),0);
  assert.equal(mainCalls,0);
  const overview=page.locator('[aria-labelledby=season-status-title]'),progress=page.locator('.rc-registration-progress');
  await progress.waitFor();
  assert.equal(await overview.count(),1);
  assert.equal(await overview.evaluate(el=>el.nextElementSibling?.classList.contains('rc-registration-progress')),true);
  assert.ok((await overview.boundingBox()).y<(await progress.boundingBox()).y);
  await page.evaluate(()=>window.pkcLanguage.set('en'));
  assert.equal(mainCalls,0);
  assert.equal(await overview.evaluate(el=>el.nextElementSibling?.classList.contains('rc-registration-progress')),true);
  await page.goto(main+'/season2027/notifications?lang=zh');
  const notice=page.locator('#notification-center');
  assert.equal(await page.getByRole('link',{name:'我的报名',exact:true}).getAttribute('href'),'/season2027/my-registration');
  await notice.getByText('队伍有待处理的加入申请',{exact:true}).waitFor();
  for(const copy of ['预注册已撤回','预注册已提交，查看证件上传与核验进度','队伍已正式退赛','队伍已取消参赛资格','报名资料已退回','尚未组队','队伍尚未完成正式报名'])await notice.getByText(copy,{exact:true}).waitFor();
  assert.equal(await notice.getByRole('link',{name:'查看详情',exact:true}).count(),9);await notice.getByText(/开赛时间/).waitFor();await notice.getByText(/赛果确认时间/).waitFor();
  assert.equal(await notice.getByRole('button',{name:'标记已阅'}).count(),1);
  assert.equal(await notice.getByRole('link',{name:'前往办理'}).getAttribute('href'),'/season2027/my-registration#registration-center');
  await notice.getByRole('button',{name:'标记已阅'}).click();await notice.getByText('待办理 · 已阅',{exact:true}).waitFor();
  assert.equal(await notice.getByRole('button',{name:'标记已阅'}).count(),0);
  await page.evaluate(()=>window.pkcLanguage.set('en'));
  await notice.getByText('A team join request needs attention').waitFor();
  for(const copy of ['Pre-registration withdrawn','Pre-registration submitted; check card upload and verification','Team officially withdrawn','Team disqualified','Registration returned','Not yet in a team','Team registration not yet submitted'])await notice.getByText(copy,{exact:true}).waitFor();
  await notice.getByText(/Scheduled start/).waitFor();await notice.getByText(/Result confirmed/).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,'main-'+width+'.png')});
  // Shared language changes before document.lang is updated by my-registration.
  // Reverse using the actual navigation button to ensure the notifications never
  // retain English after the rest of the registration panel changes to Chinese.
  await page.locator('header .language-switch').click();
  await notice.getByText('队伍有待处理的加入申请',{exact:true}).waitFor();
  assert.equal(await notice.getByText('A team join request needs attention',{exact:true}).count(),0);
  await page.goto(oa+'/?view=notifications');
  await page.evaluate(()=>window.pkcLanguage.set('zh'));
  await page.getByText('正式裁决通知（前往原页面处理）',{exact:true}).waitFor();
  await page.getByRole('button',{name:'标记已阅'}).click();await page.getByRole('button',{name:'标记已阅'}).waitFor({state:'hidden'});await page.getByText(staff?'待办理 · 已阅':'待办理',{exact:true}).waitFor();if(staff){const poll=page.locator('.notice-item').filter({hasText:'单场比赛约时收集中'});await poll.waitFor();await poll.getByRole('button',{name:'查看详情',exact:true}).waitFor();assert.equal(await poll.getByRole('button',{name:'前往办理',exact:true}).count(),0);await poll.getByText(/回复截止/).waitFor();}
  assert.equal(await page.getByRole('button',{name:'标记已阅'}).count(),0);
  await page.evaluate(()=>window.pkcLanguage.set('en'));await page.getByText('Formal ruling notice (open original page)',{exact:true}).waitFor();if(staff){await page.getByText('Match availability poll collecting responses',{exact:true}).waitFor();await page.getByText(/Reply deadline/).waitFor();}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,'oa-'+width+'.png')});
  assert.equal(reads,2);if(!staff){await page.goto(oa+'/?view=home');const weekly=page.getByRole('link',{name:'Vote and submit team availability',exact:true});await weekly.waitFor();assert.equal(await weekly.getAttribute('href'),main+'/season2027/my-registration#weekly-availability');}
  await ctx.close();
 }
 console.log('Edge registration + dedicated main inbox + OA: no eager notifications on registration, Chinese/English 390/1280, mark-read retains task and navigation works.');
}finally{await browser.close();}
