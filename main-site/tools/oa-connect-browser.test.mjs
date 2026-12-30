import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import worker from './pkc-public-html-worker.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const site='https://pkc.example.invalid';
const office='https://oa.pkc.example.invalid';
const exchange='/api/auth/main/bridge/exchange';
const key='sb-example-project-auth-token';
const state='b'.repeat(64);
const token='fixture.head.signature';
const files=new Set(['oa-connect.html','oa-connect.js','request-timeout.js','season2027/style.css','hoks-logo-transparent.png','season2027/vendor/supabase-2.112.0.js','season2027/main-session.js','season2027/supabase-public.js',
 '_next/static/media/geist_latin-s.p.09~u27dqhyhd6.woff2']);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge'});
try{
 for(const width of [390,1280]){
  const scenarios=[
   {name:'existing session',receipt:office+'/?view=documents',success:true},
   {name:'missing session',session:null},
   {name:'expired session without refresh',session:{expires_at:1,refresh_token:null}},
   {name:'expired session with refresh',session:{expires_at:1},receipt:office+'/?view=documents',success:true,refresh:true},
   {name:'anonymous session',session:{user:{is_anonymous:true}}},
   {name:'duplicate state',query:'?state='+state+'&state='+state},
   {name:'unsafe redirect domain',receipt:'https://live.pkc.example.invalid/?view=documents'},
   {name:'ambiguous return',receipt:office+'/?view=home&view=documents'},
   {name:'replayed state',failure:409},
   {name:'account switched during exchange',receipt:office+'/?view=documents',switchAccount:true},
   {name:'embedded launcher',embed:true}
  ];
  for(const scenario of scenarios){
   const context=await browser.newContext({viewport:{width,height:840}});
   try{
    const page=await context.newPage();
    const attempted=Object.hasOwn(scenario,'receipt')||!!scenario.failure;
    if(scenario.session!==null)await page.addInitScript(({key,token,session})=>{
     if(location.origin==='https://pkc.example.invalid')localStorage.setItem(key,JSON.stringify({
      access_token:token,refresh_token:'synthetic-refresh',expires_in:3600,token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+300,user:{id:'synthetic-user',is_anonymous:false},...session
     }));
    },{key,token,session:scenario.session||{}});
    await context.addCookies([{name:'bridge-fixture',value:'browser-bound',url:office,secure:true,httpOnly:true,sameSite:'Strict'}]);
    const errors=[];
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
    page.on('pageerror',error=>errors.push(error.message));
    let posts=0,refreshes=0,cleanup=0;
    let unsafe=false;
    await context.route('**/*',async route=>{
     const req=route.request();
     const url=new URL(req.url());
     if(url.origin==='https://example-project.supabase.invalid'&&url.pathname==='/auth/v1/token'){
      const cors={'Access-Control-Allow-Origin':site,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'};
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
      assert.equal(scenario.refresh,true);refreshes++;
      return route.fulfill({headers:cors,json:{access_token:token,refresh_token:'synthetic-new-refresh',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,token_type:'bearer',user:{id:'synthetic-user',is_anonymous:false}}});
     }
     if(url.origin===office&&url.pathname==='/api/auth/main/bridge/logout'){
      const cors={'Access-Control-Allow-Origin':site,'Access-Control-Allow-Credentials':'true','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'content-type'};
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
      cleanup++;assert.equal(req.postDataJSON().accountProof,createHash('sha256').update('pkc-main-logout|synthetic-user').digest('hex'));
      return route.fulfill({status:200,headers:cors,json:{ok:true}});
     }
     if(url.origin===office&&url.pathname===exchange){
      const cors={'Access-Control-Allow-Origin':site,'Access-Control-Allow-Credentials':'true',
       'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'content-type, authorization'};
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
      posts++;
      assert.equal(page.url(),site+'/oa-connect');
      assert.equal(req.method(),'POST');
      assert.deepEqual(req.postDataJSON(),{state});
      const headers=await req.allHeaders();
      assert.equal(headers.authorization,'Bearer '+token);
      assert.equal(headers.origin,site);
      assert.equal(headers.referer,undefined);
      assert.match(headers.cookie||'',/bridge-fixture=browser-bound/);
      if(scenario.switchAccount)await page.evaluate(k=>{const value=JSON.parse(localStorage.getItem(k));value.user.id='synthetic-new-user';value.access_token='new.fixture.token';localStorage.setItem(k,JSON.stringify(value));dispatchEvent(new StorageEvent('storage',{key:k,newValue:JSON.stringify(value)}));},key);
      return route.fulfill({status:scenario.failure||200,headers:cors,
       json:scenario.failure?{message:'fixture refusal'}:{redirect:scenario.receipt}});
     }
     if(url.origin===office&&url.pathname==='/'){
      assert.equal(scenario.success,true);
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>合成工作台</h1>'});
     }
     if(scenario.embed&&url.origin==='https://embed-fixture.example'){
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<iframe src="'+site+'/oa-connect?state='+state+'"></iframe>'});
     }
     if(url.origin===site){
      const file=url.pathname==='/oa-connect'?'oa-connect.html':url.pathname.slice(1);
      if(files.has(file)){
       const body=await readFile(path.join(process.env.PKC_CANDIDATE_PUBLIC||'site',file));
       if(url.pathname==='/oa-connect'&&!scenario.embed){
        const response=await worker.fetch(new Request(url.href,{headers:{Accept:'text/html'}}),{ASSETS:{fetch:()=>new Response(body,{headers:{'Content-Type':types['.html']}})}});
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
       }
       return route.fulfill({body,contentType:types[path.extname(file)]});
      }
     }
     if(url.hostname==='live.pkc.example.invalid')unsafe=true;
     return route.abort();
    });
    if(scenario.embed){
     await page.goto('https://embed-fixture.example');
     const content=page.frameLocator('iframe');
     await content.getByText('请在浏览器标签页直接打开赛事工作台。',{exact:true}).waitFor();
     assert.equal(posts,0);
     continue;
    }
    await page.goto(site+'/oa-connect'+(scenario.query||'?state='+state));
    if(scenario.success){
     const destination=page.getByRole('heading',{name:'合成工作台'});
     await destination.or(page.getByRole('link',{name:'重新连接',exact:true})).or(page.getByRole('link',{name:'登录官网',exact:true})).waitFor({timeout:12000}).catch(error=>{throw new Error(JSON.stringify({current:page.url(),posts,errors})+' '+error.message);});
     if(!await destination.isVisible())assert.fail(JSON.stringify({current:page.url(),posts,errors,status:await page.getByRole('status').textContent()}));
     assert.equal(page.url(),office+'/?view=documents');
    }else{
     const needsLogin=!attempted&&!scenario.query;
     const visible=page.getByRole('link',{name:needsLogin?'登录官网':'重新连接',exact:true});
     const hidden=page.getByRole('link',{name:needsLogin?'重新连接':'登录官网',exact:true});
     await visible.waitFor({state:'visible',timeout:7000}).catch(async e=>{throw Error(JSON.stringify({scenario:scenario.name,status:await page.getByRole('status').textContent(),posts,refreshes,errors})+' '+e.message)});
     assert.equal(await hidden.isVisible(),false);
     assert.equal(page.url(),site+'/oa-connect');
     assert.equal(await visible.getAttribute('href'),needsLogin?'/login':office+'/oa-bridge/start?view=home');
     assert.equal(await page.getByRole('link',{name:'返回赛事工作台'}).getAttribute('href'),office+'/');
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     if(scenario.name==='missing session'&&process.env.PKC_SCREENSHOTS){
      await mkdir(process.env.PKC_SCREENSHOTS,{recursive:true});
      await page.locator('img').evaluate(img=>img.decode());
      await page.screenshot({path:path.join(process.env.PKC_SCREENSHOTS,'oa-connect-'+width+'.png')});
     }
    }
    assert.equal(posts,attempted?1:0,scenario.name);assert.equal(refreshes,scenario.refresh?1:0,scenario.name);
    assert.equal(cleanup,scenario.switchAccount?1:0,scenario.name);
    assert.equal(unsafe,false,scenario.name);
   }finally{await context.close();}
  }
 }
 console.log('Edge: OA handoff at 390/1280, state scrub, origin-bound session cookie, safe return, and invalid session/redirect refusal passed');
}finally{await browser.close();}

