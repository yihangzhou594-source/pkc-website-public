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
const contacts=[{alias:'Captain fixture',role:'captain',contact:'fixture_wechat_c',primary:'中路',secondary:'打野',rank:'钻石',heroes:[{name:'Synthetic hero',power:4321}]},{alias:'Member fixture',role:'member',contact:'fixture_wechat_m',primary:'游走',secondary:'对抗路',heroes:[{name:'Other hero',power:9876}]}];
const PRIVATE=['fixture_wechat_c','fixture_wechat_m','Synthetic hero','Other hero','4321','9876'];
const key='sb-example-project-auth-token';
async function exercise(browser,{lang='zh',role='captain',state='draft',logout=false}={}){
 const ctx=await browser.newContext({locale:lang==='en'?'en-US':'zh-HK',serviceWorkers:'block',viewport:{width:390,height:900}});
 const calls=[];const unknown=[];
 await ctx.addInitScript(({key})=>{if(!sessionStorage.getItem('fixture-init')){sessionStorage.setItem('fixture-init','1');localStorage.setItem(key,JSON.stringify({access_token:'synthetic.fixture.token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'fixture-user',is_anonymous:false}}));}},{key});
 await ctx.route('**/*',async route=>{
 const url=new URL(route.request().url());if(url.origin===base)return route.continue();if(url.origin!==provider)return route.abort();
 if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
 const name=url.pathname.replace('/rest/v1/rpc/','');const args=route.request().postDataJSON()||{};calls.push({name,args});let body,status=200;
 switch(name){
 case 'pkc_event_public_v1':body={id:'2027-spring',revision:1,capacity:20,archived:state==='archived',schedule_public:true,closes_at:'2027-01-24T12:00:00+08:00',registration_open:state==='draft'};break;
 case 'pkc_spring_application_v2':body={version:2,state:'approved',real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};break;
 case 'pkc_spring_review_v2':body=state==='accepted'||state==='archived'?{state:'accepted',team_name:'Fixture team',slot:3,accepted_at:'2027-01-12T04:30:00Z'}:state==='ungrouped'?{state:'no_team'}:{state:'pending',team_id:team,role,team_name:'Fixture team',membership_id:member,version:'att-v1',members:role==='captain'?[{alias:'Captain fixture',confirmed:true,self:true},{alias:'Member fixture',confirmed:false}]:undefined};break;
 case 'pkc_spring_lobby_v2':body={teams:[{team:other,name:'Other team',revision:2,lanes:[]}],requests:[],free_players:[],own:state==='ungrouped'?null:{team,name:'Fixture team',revision:5,disband_revision:revision,captain:role==='captain',lanes:[]}};break;
 case 'pkc_weekly_availability_v1':body={enabled:false};break;
 case 'pkc_spring_team_contacts_v2':assert.deepEqual(args,{});assert.equal(route.request().headers().authorization,'Bearer synthetic.fixture.token');body=state==='ungrouped'||state==='archived'?{members:[]}:{role,members:contacts};break;
 default:unknown.push(name);status=404;body={message:'unknown_fixture_rpc'};
 }
 return route.fulfill({status,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});
 });
 try{
 const page=await ctx.newPage();await page.goto(base+'/season2027/my-registration.html?lang='+lang);
 await page.locator(state==='accepted'||state==='archived'?'#accepted-card':'#team-card').waitFor();
 const panel=page.locator('#team-contacts');const captainNotice=panel.locator('.rc-team-contact-reminder');
 if(state==='ungrouped'||state==='archived'){
   assert.equal(await panel.count(),0);for(const secret of PRIVATE)assert(!(await page.locator('body').innerText()).includes(secret));
 }else{
   await panel.waitFor();const text=await panel.innerText();for(const secret of PRIVATE)assert(text.includes(secret),'missing contact detail: '+secret);
   assert.equal(await captainNotice.count(),role==='captain'?1:0);assert(text.includes(lang==='en'?'Primary lane':'首选分路'));assert(text.includes(lang==='en'?'Secondary lane':'次选分路'));assert(text.includes(lang==='en'?'WeChat ID':'微信号'));
   assert.equal(calls.filter(c=>c.name==='pkc_spring_team_contacts_v2').length,1);
   assert(!(await page.evaluate(()=>JSON.stringify(Object.values(localStorage)))).includes('fixture_wechat_m'));
   if(role==='member')assert.equal(await page.getByText(lang==='en'?'Pending confirmation':'待确认',{exact:true}).count(),0);
   if(logout){await page.evaluate(key=>{localStorage.removeItem(key);window.dispatchEvent(new StorageEvent('storage',{key,newValue:null}));},key);await panel.waitFor({state:'detached'});for(const secret of PRIVATE)assert(!(await page.locator('body').innerText()).includes(secret));}
 }
 assert.deepEqual(unknown,[]);
 }finally{await ctx.close();}
}
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const scenario of [{logout:true},{lang:'en',role:'member'},{lang:'en',state:'accepted'},{state:'accepted',role:'member'},{state:'ungrouped'},{state:'archived'},{state:'closed',role:'member'}])await exercise(browser,scenario);
 console.log('Team contacts Edge: both roles, draft/accepted/closed, unauthorized/archived isolation, logout removal and bilingual fields passed');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}