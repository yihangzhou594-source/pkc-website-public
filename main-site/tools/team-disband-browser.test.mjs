import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const site=fileURLToPath(new URL('../site/',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 const file=path.resolve(site,'.'+pathname);
 if(!file.startsWith(site)||req.method!=='GET'){res.writeHead(404).end();return;}
 try{const body=await readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const provider='https://example-project.supabase.invalid';
const cors={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info,x-supabase-api-version','Access-Control-Allow-Methods':'POST,OPTIONS'};
const team='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
const member='33333333-3333-4333-8333-333333333333';
const revision='a'.repeat(64), nextRevision='b'.repeat(64);
const label={zh:'解散队伍',en:'Disband team'};

async function exercise(browser,{lang='zh',role='captain',open=true,accepted=false,conflict=false}={}){
 const context=await browser.newContext({locale:lang==='en'?'en-US':'zh-HK',serviceWorkers:'block'});
 const calls=[];
 const failures=[];
 let own=true,current=5,roster=revision;
 await context.addInitScript(()=>localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic.disband.token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'synthetic-user',is_anonymous:false}})));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===base)return route.continue();
  // No real Supabase request is ever sent, even for unknown paths.
  if(url.origin!==provider)return route.abort();
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const name=url.pathname.replace('/rest/v1/rpc/','');
  const args=route.request().postDataJSON()||{};
  calls.push({name,args});
  let status=200,body;
  switch(name){
   case 'pkc_event_public_v1':body={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:open};break;
   case 'pkc_spring_application_v2':body={version:2,state:'approved',real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};break;
   case 'pkc_spring_review_v2':
    body=accepted?{state:'accepted',team_name:'Fixture team',slot:3,accepted_at:'2027-01-12T04:30:00Z'}:own?{state:'pending',team_id:team,role,team_name:'Fixture team',version:'att-v1',terms:'Synthetic fixture only',membership_id:member,confirmed_at:null,can_confirm:true,members:[{alias:'Fixture captain',confirmed:role==='captain',self:role==='captain'},{alias:'Fixture member',confirmed:true,self:role==='member'}]}:{state:'no_team',version:'att-v1',terms:'Synthetic fixture only',can_confirm:false};break;
   case 'pkc_spring_lobby_v2':
    body={teams:[{team:other,name:'Other team',revision:2,lanes:['中路'],contact:'fixture_contact'}],free_players:[],requests:own?[{request:'fixture-request',alias:'Fixture guest'}]:[],own:own?{team,name:'Fixture team',revision:current,disband_revision:roster,captain:role==='captain',lanes:['中路']}:null};break;
   case 'pkc_spring_team_contacts_v2':body={members:[]};break;
   case 'pkc_weekly_availability_v1':
    assert.deepEqual(args,{p_action:'read',p_payload:{}});
    body={enabled:false,context_key:null,is_captain:false,accepted:false,team_name:null,policy_revision:null,weeks:[],consent_required:false,consent_version:'weekly-rally-20261229-v1'};break;
   case 'pkc_spring_team_action_v2':
    if(args.p_action!=='disband'){failures.push('Unexpected mutation: '+args.p_action);status=400;body={message:'team_unavailable'};break;}
    if(conflict&&current===5){current=6;roster=nextRevision;status=409;body={message:'team_unavailable'};break;}
    own=false;body={own:null,teams:[],free_players:[],requests:[]};break;
   default:failures.push('Unknown RPC: '+name);status=404;body={message:'unknown_fixture_rpc'};
  }
  return route.fulfill({status,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});
 });
 try{
  const page=await context.newPage();
  await page.goto(base+'/season2027/my-registration.html?lang='+lang);
  const button=page.getByRole('button',{name:label[lang],exact:true});
  const writes=()=>calls.filter(call=>call.name==='pkc_spring_team_action_v2');
  if(accepted){
   await page.locator('#accepted-card').waitFor();
   assert.equal(await button.count(),0);
  }else if(role!=='captain'){
   await page.locator('#team-card').getByText('Fixture team',{exact:false}).first().waitFor();
   assert.equal(await button.count(),0);
  }else if(!open){
   await page.locator('#team-card').getByText('Fixture team',{exact:false}).first().waitFor();
   assert(await button.count()===0||await button.isDisabled());
  }else{
   await button.waitFor();
   assert(await button.isEnabled());
   page.once('dialog',async dialog=>{assert.equal(dialog.type(),'confirm');await dialog.dismiss();});
   await button.click();
   assert.equal(writes().length,0,'cancel must not send a disband RPC');
   assert(await button.isVisible());
   const confirm=()=>{page.once('dialog',async dialog=>{assert.equal(dialog.type(),'confirm');await dialog.accept();});return button.click();};
   const expected=(v,r)=>({p_action:'disband',p_payload:{team,revision:v,roster_revision:r,confirm:true}});
   const refresh=conflict?page.waitForResponse(res=>res.url().endsWith('/pkc_spring_lobby_v2')):null;
   await confirm();
   if(conflict){
    // Wait for the stale response to refresh both review and lobby before retrying.
    await page.waitForFunction(()=>document.querySelector('#team-card')?.textContent.includes('Fixture team'));
    await refresh;
    assert.deepEqual(writes().map(c=>c.args),[expected(5,revision)]);
    await button.waitFor();
    await confirm();
   }
   await page.getByRole('heading',{name:lang==='zh'?'创建队伍':'Create a team',exact:true}).waitFor();
   await page.getByRole('button',{name:lang==='zh'?'申请加入':'Request to join',exact:true}).waitFor();
   assert.equal(await button.count(),0);
   assert.deepEqual(writes().map(c=>c.args),conflict?[expected(5,revision),expected(6,nextRevision)]:[expected(5,revision)]);
  }
  if(role!=='captain'||!open||accepted)assert.equal(writes().length,0);
  assert.deepEqual(failures,[]);
 }finally{await context.close();}
}
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const scenario of [{},{lang:'en'},{conflict:true},{role:'member'},{accepted:true},{open:false}])await exercise(browser,scenario);
 console.log('Team disband Edge: zh/en confirmation, cancellation, refresh, stale retry, role/accepted/closed gates passed');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
