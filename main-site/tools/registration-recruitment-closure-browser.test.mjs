import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const main='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',site=fileURLToPath(new URL('../site/',import.meta.url));
const cors={'Access-Control-Allow-Origin':main,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const team='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-gpu','--renderer-process-limit=1','--disable-background-networking']});
try{
 for(const role of ['captain','ungrouped']){
  const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
  await ctx.addInitScript(()=>localStorage.setItem('sb-example-project-auth-token',JSON.stringify({access_token:'synthetic',refresh_token:'synthetic',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+1800,user:{id:'fixture',is_anonymous:false}})));
  let state='open',reads=0,writes=0;
  await ctx.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===provider){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});let json;
    switch(u.pathname.split('/').pop()){
     case 'pkc_event_public_v1':reads++;if(state==='error')return route.fulfill({status:500,headers:cors,json:{message:'fixture transport'}});json={id:'2027-spring',revision:state==='closed'?2:1,archived:false,schedule_public:false,registration_open:state!=='closed',full:false,capacity:20,closes_at:'2027-01-24T04:00:00Z'};break;
     case 'pkc_spring_application_v2':json={state:'approved',version:2,real_intake:true,recruitment_profile_enabled:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'};break;
     case 'pkc_spring_review_v2':json=role==='captain'?{state:'pending',team_id:team,role:'captain',version:'att-v1',membership_id:other,members:[{alias:'Fixture captain',self:true,confirmed:true},{alias:'Assigned teammate',self:false,confirmed:false}]}:{state:'ungrouped'};break;
     case 'pkc_spring_lobby_v2':json={teams:state==='closed'?[{name:'Other team'}]:[{name:'Other team',team:other,revision:1,lanes:['中路'],contact:'recruit_contact'}],requests:[],free_players:state==='closed'?[]:[{alias:'Free player',contact:'recruit_contact',primary:'中路',rank:''}],own:role==='captain'?{team,name:'My team',revision:1,captain:true,lanes:['中路']}:null};break;
     case 'pkc_spring_team_contacts_v2':json={role:'captain',members:[{alias:'Assigned teammate',role:'member',contact:'assigned_contact',primary:'中路',heroes:[]}]};break;
     case 'pkc_spring_recruitment_profile_v2':return route.fulfill({status:404,headers:cors,json:{code:'PGRST202',message:'Synthetic missing RPC'}});
     case 'pkc_spring_recruitment_profile_v1':json={enabled:true,can_edit:true,revision:1,application_version:2,peak_score:null,declaration:''};break;
     case 'pkc_weekly_availability_v1':json={enabled:true,context_key:'a'.repeat(64),consent_required:false,consent_version:'weekly-rally-20261229-v1',team_name:'My team',is_captain:true,accepted:false,policy_revision:1,weeks:[{week_start:'2027-01-25',first:true,deadline:'2027-01-24T04:00:00Z',can_submit:true,revision:0,mode:null,intervals:[],submitted_at:null,status:'missing',available_days:['2027-01-25'],slots:[{start:'2027-01-25T18:00+08:00',end:'2027-01-25T20:00+08:00',available_count:1}],member_count:2,responded_count:1,my_selection:[],my_revision:0,my_needs_review:false,can_vote:true,my_note:'',team_notes:[],note:''}]};break;
     default:writes++;return route.fulfill({status:404,headers:cors,json:{message:'unexpected fixture request'}});
    }
    return route.fulfill({headers:cors,json});
   }
   if(u.origin!==main)return route.abort();const rel=u.pathname==='/season2027/my-registration'?'/season2027/my-registration.html':u.pathname;const f=path.resolve(site,'.'+rel);if(!f.startsWith(site))return route.abort();try{return route.fulfill({body:await readFile(f),contentType:{'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
  });
  try{
   const page=await ctx.newPage();await page.goto(main+'/season2027/my-registration?lang=zh');await page.getByText('recruit_contact',{exact:false}).waitFor();
   const focusCheck=async()=>{const before=reads;await page.evaluate(()=>dispatchEvent(new Event('focus')));for(let i=0;i<80&&reads===before;i++)await page.waitForTimeout(50);assert(reads>before,'background status request must run');};
   state='error';await focusCheck();await page.waitForTimeout(700);assert(await page.getByText('recruit_contact',{exact:false}).count(),'generic failure must not remove authorized snapshot');
   await page.waitForTimeout(5100);state='closed';await focusCheck();await page.locator('#registration-update-notice').waitFor();
   assert.equal(await page.getByText('recruit_contact',{exact:false}).count(),0,'known closure must remove stale recruitment details without manual refresh');
   if(role==='captain'){assert(await page.getByText('assigned_contact',{exact:false}).count(),'assigned teammate contact remains authorized');assert(await page.locator('#weekly-availability .weekly-cell').first().isEnabled(),'independent authorized Rally remains enabled despite recruitment closure');assert(await page.locator('#recruitment-profile button[type=submit]').isEnabled(),'independently editable profile remains enabled');}
   assert.equal(await page.locator('.rc-registration-progress .rc-step-jump').count(),0,'no dead action links after closure');
   assert.equal(await page.locator('#attendance-commitment input:enabled,#registration-submit input:enabled').count(),0);
   await page.locator('#lang-toggle').click();assert.equal(await page.getByText('recruit_contact',{exact:false}).count(),0,'language toggle cannot resurrect revoked projection');
   if(role==='captain')assert(await page.getByText('assigned_contact',{exact:false}).count());
   assert.equal(writes,0);
  }finally{await ctx.close();}
 }
 console.log('Edge recruitment closure: captain + ungrouped, generic transport failure preserved, confirmed closure removes stale recruitment PII, team contacts and language-safe projection retained');
}finally{await browser.close();}
