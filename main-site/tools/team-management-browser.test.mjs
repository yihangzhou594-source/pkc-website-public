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
const team='11111111-1111-4111-8111-111111111111', captainMembership='22222222-2222-4222-8222-222222222222', target='33333333-3333-4333-8333-333333333333', request='44444444-4444-4444-8444-444444444444';
const roster='a'.repeat(64),rev=7;
const labels={zh:{remove:'移除队员',offer:'转让队长',accept:'接受转让',decline:'拒绝转让',cancel:'取消转让'},en:{remove:'Remove member',offer:'Offer captaincy',accept:'Accept transfer',decline:'Decline transfer',cancel:'Cancel transfer'}};
async function scenario(browser,{lang='zh',role='captain',open=true,accepted=false,pending=null,action=null,obsolete=false,blockedTarget=false,capacityFixture=null}={}){
 const context=await browser.newContext({locale:lang==='en'?'en-US':'zh-HK',serviceWorkers:'block'});
 let stateRole=role,transfer=pending,removed=false,current=rev,currentRoster=roster;
 const writes=[],failures=[];
 await context.addInitScript(()=>localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic.manage.token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'synthetic-user',is_anonymous:false}})));
 await context.route('**/*',async route=>{
  const url=new URL(route.request().url()); if(url.origin===base)return route.continue(); if(url.origin!==provider)return route.abort(); if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const name=url.pathname.replace('/rest/v1/rpc/','');const args=route.request().postDataJSON()||{};let status=200,body;
  const own=()=>({team,name:'Fixture team',revision:current,disband_revision:currentRoster,management_revision:currentRoster,captain:stateRole==='captain',lanes:[],...(stateRole==='captain'?{management_members:removed?[]:[{membership_id:target,alias:'Fixture teammate',role:'member',can_transfer:!blockedTarget}]}:{}),...(transfer?{management_transfer:{status:'pending',request,alias:stateRole==='captain'?'Fixture teammate':'Fixture captain',direction:stateRole==='captain'?'outgoing':'incoming'}}:{})});
  switch(name){
  case 'pkc_event_public_v1':body={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:open};break;
  case 'pkc_spring_application_v2':body={version:2,state:'approved',real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};break;
  case 'pkc_spring_review_v2':body=accepted?{state:'accepted',team_name:'Fixture team',slot:3,accepted_at:'2027-01-12T04:30:00Z'}:{state:'pending',team_id:team,role:stateRole,team_name:'Fixture team',version:'att-v1',terms:'Synthetic fixture only',membership_id:stateRole==='captain'?captainMembership:target,confirmed_at:null,can_confirm:true,...(stateRole==='captain'?{members:capacityFixture==='unknown'?null:Number.isInteger(capacityFixture)?Array.from({length:capacityFixture},(_,i)=>({alias:i===0?'Fixture captain':'Fixture teammate '+i,self:i===0,confirmed:true})):[{alias:'Fixture captain',self:true,confirmed:true},{alias:'Fixture teammate',self:false,confirmed:false}]}:{})};break;
  case 'pkc_spring_lobby_v2':body={teams:[{name:'Other team'}],free_players:[],requests:capacityFixture!==null?[{request,alias:'Fixture applicant'}]:[],own:own()};break;
  case 'pkc_spring_team_contacts_v2':body={role:stateRole,members:[{alias:'Fixture captain',role:stateRole==='captain'?'captain':'member',contact:'captain_wechat',primary:'中路',heroes:[]},...(!removed?[{alias:'Fixture teammate',role:stateRole==='captain'?'member':'captain',contact:'member_wechat',primary:'打野',heroes:[]}]:[])]};break;
  case 'pkc_weekly_availability_v1':assert.deepEqual(args,{p_action:'read',p_payload:{}});body={enabled:false,context_key:null,is_captain:false,accepted:false,team_name:null,policy_revision:null,weeks:[],consent_required:false,consent_version:'weekly-rally-20261229-v1'};break;
  case 'pkc_spring_team_action_v2':
   writes.push(args);if(obsolete&&writes.length===1){current=8;currentRoster='b'.repeat(64);status=409;body={message:'team_unavailable'};break;}
   if(args.p_action==='remove'){removed=true;transfer=null;}
   else if(args.p_action==='transfer_offer')transfer=true;
   else if(args.p_action==='transfer_accept'){transfer=null;stateRole='captain';}
   else if(args.p_action==='transfer_decline'||args.p_action==='transfer_cancel')transfer=null;
   else {failures.push('Unexpected action: '+args.p_action);status=400;}
   current++;currentRoster='c'.repeat(64);body={teams:[],free_players:[],requests:capacityFixture!==null?[{request,alias:'Fixture applicant'}]:[],own:own()};break;
  default:failures.push('Unknown RPC: '+name);status=404;body={message:'unknown_fixture_rpc'};
  }
  return route.fulfill({status,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(body)});
 });
 try{
  const page=await context.newPage();await page.goto(base+'/season2027/my-registration.html?lang='+lang);
  await page.locator(accepted?'#accepted-card':'#team-card').getByText('Fixture team',{exact:false}).first().waitFor();
  const button=key=>page.getByRole('button',{name:labels[lang][key],exact:false});
  for(const id of [team,target,request,captainMembership,roster])assert(!(await page.locator('body').innerText()).includes(id),'opaque identifier visible');
  if(capacityFixture!==null){
   const save=page.getByRole('button',{name:lang==='en'?'Save recruiting lanes':'保存招募分路',exact:true});
   const accept=page.getByRole('button',{name:lang==='en'?'Accept Fixture applicant':'接纳 Fixture applicant',exact:true});
   const lanes=page.locator('.rc-lanes input');
   const full=page.getByText(lang==='en'?'Your team is full (6 players).':'队伍已满（6人）。',{exact:false});
   const unknown=page.getByText(lang==='en'?'Roster size could not be confirmed.':'暂时无法确认名单人数',{exact:false});
   if(accepted){assert.equal(await save.count(),0);assert.equal(await accept.count(),0);assert.equal(await full.count(),0);assert.equal(await unknown.count(),0);}
   else{
    const enabled=open&&capacityFixture===5;
    const fold=page.locator('.rc-full-recruitment');
    // When intake is closed no applicant details may be shown. Inspect the
    // original disabled fields inside the full-team disclosure as well.
    if(capacityFixture===6&&!open){
     assert.equal(await fold.evaluate(el=>el.open),false);
     await fold.locator('summary').click();
    }else assert.equal(await fold.count(),0,'never fold a pending request');
    assert.equal(await save.isEnabled(),enabled);if(open){
     assert.equal(await accept.isEnabled(),enabled);
     assert(await page.evaluate(()=>!!(document.querySelector('#join-requests').compareDocumentPosition(document.querySelector('.rc-lanes'))&Node.DOCUMENT_POSITION_FOLLOWING)));
    }else{
     assert.equal(await accept.count(),0);
     assert.equal(await page.getByText('Fixture applicant',{exact:false}).count(),0,'closed recruitment must remove applicant details');
    }
    assert.equal(await lanes.count(),5);
    for(const lane of await lanes.all())assert.equal(await lane.isEnabled(),enabled);
    assert.equal(await full.count(),capacityFixture===6?1:0);assert.equal(await unknown.count(),capacityFixture==='unknown'?1:0);
    if(open)assert(await button('remove').isEnabled(),'full or unknown roster must preserve existing independent management');
   }
   assert.deepEqual(writes,[]);assert.deepEqual(failures,[]);return;
  }
  if(blockedTarget){assert(await button('remove').isEnabled());assert(await button('offer').isDisabled());assert.equal(writes.length,0);return;}
  if(accepted||!open||!action){for(const key of Object.keys(labels[lang]))assert(await button(key).count()===0||await button(key).isDisabled());assert.equal(writes.length,0);return;}
  const key=action.replace('transfer_','');const b=button(key);await b.waitFor();assert(await b.isEnabled());
  if(role==='member'){assert.equal(await button('remove').count(),0);assert.equal(await button('offer').count(),0);assert.equal(await button('cancel').count(),0);}
  page.once('dialog',async dialog=>{assert.equal(dialog.type(),'confirm');await dialog.dismiss();});await b.click();assert.equal(writes.length,0);
  const expect=(revision,roster_revision)=>({p_action:action,p_payload:{team,revision,roster_revision,...(action==='remove'||action==='transfer_offer'?{membership_id:target}:{request}),confirm:true}});
  const mutation=async()=>{page.once('dialog',async dialog=>{assert.equal(dialog.type(),'confirm');await dialog.accept();});const refresh=page.waitForResponse(r=>r.url().endsWith('/pkc_spring_lobby_v2'));await b.click();await refresh;};
  await mutation();assert.deepEqual(writes,[expect(rev,roster)]);
  if(obsolete){await b.waitFor();await mutation();assert.deepEqual(writes,[expect(rev,roster),expect(8,'b'.repeat(64))]);}
  if(action==='remove')await b.waitFor({state:'detached'});
  if(action==='transfer_offer')await button('cancel').waitFor();
  if(action==='transfer_accept'){await button('remove').waitFor();assert.equal(await button('accept').count(),0);}
  if(action==='transfer_cancel'||action==='transfer_decline')await b.waitFor({state:'detached'});
  assert.deepEqual(failures,[]);
 }finally{await context.close();}
}
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 for(const s of [{action:'remove'},{lang:'en',action:'remove',obsolete:true},{action:'transfer_offer'},{lang:'en',pending:true,action:'transfer_cancel'},{role:'member',pending:true,action:'transfer_accept'},{lang:'en',role:'member',pending:true,action:'transfer_decline'},{blockedTarget:true},{role:'member'},{open:false,pending:true},{accepted:true,pending:true},{capacityFixture:5},{lang:"en",capacityFixture:6},{capacityFixture:"unknown"},{capacityFixture:6,open:false},{capacityFixture:6,accepted:true}])await scenario(browser,s);
 console.log('Team management Edge: zh/en remove, transfer offer/cancel/accept/decline, stale retry, role/cutoff/accepted gates, no raw IDs passed');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
