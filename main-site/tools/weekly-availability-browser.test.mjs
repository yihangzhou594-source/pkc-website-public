import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFile,mkdir} from 'node:fs/promises';import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',storage='sb-example-project-auth-token';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function session(n){const user={id:uid(n),is_anonymous:false,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'},exp=Math.floor(Date.now()/1000)+3600;return {access_token:Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:user.id,aud:'authenticated',role:'authenticated',exp})).toString('base64url')+'.synthetic',refresh_token:'synthetic',expires_at:exp,expires_in:3600,token_type:'bearer',user};}
const team=uid(7),season={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T04:00:00Z',full:false,registration_open:true};
const day='2027-01-25',s1=day+'T18:00+08:00',s2=day+'T20:00+08:00',s3=day+'T22:00+08:00';
const demoDays=Array.from({length:7},(_,i)=>'2027-01-'+String(25+i));
const demoSlots=demoDays.flatMap((d,i)=>Array.from({length:i<5?3:8},(_,j)=>{const hour=(i<5?18:8)+j*2,start=d+'T'+String(hour).padStart(2,'0')+':00+08:00',end=hour===22?new Date(Date.parse(d+'T00:00Z')+86400000).toISOString().slice(0,10)+'T00:00+08:00':d+'T'+String(hour+2).padStart(2,'0')+':00+08:00';return {start,end,available_count:(i+j+2)%3};}));
const createWeek=(start,days,first=true)=>({week_start:start,first,deadline:'2027-01-24T04:00:00Z',can_submit:first,revision:0,mode:null,intervals:[],submitted_at:null,status:first?'missing':'closed_missing',available_days:days,slots:first?demoSlots.slice().reverse():[],member_count:5,responded_count:2,my_selection:[],my_revision:0,my_needs_review:false,can_vote:first,my_note:'',team_notes:[{alias:'Other player',note:'After class'}],note:''});
let receiptRevision=0,weeklyReads=0,failRecovery=false;
let weeks=[createWeek(day,demoDays),createWeek('2027-02-01',['2027-02-01','2027-02-02','2027-02-03','2027-02-04','2027-02-05'],false)],mode='captain',failSave=true,denyVote=false,holdVote=false,releaseHeld=null,heldStarted=false,contextKey='a'.repeat(64),saves=[],votes=[],consented=new Set();
const response=()=>{const who=mode==='member'?2:1,consent=!consented.has(who);return {enabled:true,context_key:mode==='member'?'d'.repeat(64):contextKey,consent_required:consent,consent_version:'weekly-rally-20261229-v1',team_name:'Synthetic Team',is_captain:!['member','demoted'].includes(mode),accepted:mode==='accepted'||mode==='member',policy_revision:3,weeks:weeks.map(w=>consent?{...w,mode:null,intervals:[],note:'',member_count:null,responded_count:null,my_selection:[],my_revision:0,my_note:'',team_notes:[],slots:w.slots.map(s=>({...s,available_count:null})),can_vote:false,can_submit:false}:{...w,can_submit:!['member','demoted'].includes(mode)&&w.can_submit,my_note:mode==='member'?'':w.my_note,my_selection:mode==='member'?[]:w.my_selection})};};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'zh-CN'});await c.addInitScript(([k,s])=>{if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(s));},[storage,session(1)]);
 await c.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Content-Type':'application/json'};
  if(u.origin===provider){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});if(u.pathname==='/auth/v1/user')return route.fulfill({headers,json:session(mode==='member'?2:1).user});
   if(u.pathname.endsWith('/pkc_spring_review_v2')&&failRecovery==='auth'){
    failRecovery=false;
    await page.evaluate(()=>{window.failNextSessionRead=true;});
   }
   if(u.pathname.endsWith('/pkc_spring_review_v2')&&failRecovery==='armed')failRecovery='onReload';
   if(u.pathname.endsWith('/pkc_event_public_v1')&&failRecovery==='onReload'){
    failRecovery=false;
    return route.fulfill({status:503,headers,json:{message:'temporary failure'}});
   }
   if(u.pathname.endsWith('/pkc_event_public_v1'))return route.fulfill({headers,json:season});
   if(u.pathname.endsWith('/pkc_spring_application_v2'))return route.fulfill({headers,json:{state:'approved',version:1,real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'}});
   if(u.pathname.endsWith('/pkc_spring_review_v2'))return route.fulfill({headers,json:mode==='captain'?{state:'incomplete',role:'captain',team_id:team,team_name:'Synthetic Team',version:'attendance',terms:'Synthetic',membership_id:uid(8),members:[],can_confirm:true}:{state:'accepted',team_name:'Synthetic Team',slot:1,accepted_at:'2027-01-20T00:00:00Z',team_status:mode==='withdrawn'?'withdrawn':'active',team_status_revision:receiptRevision}});
   if(u.pathname.endsWith('/pkc_spring_lobby_v2'))return route.fulfill({headers,json:{own:{team,name:'Synthetic Team',captain:true,revision:1,lanes:[]},teams:[],free_players:[],requests:[]}});
   if(u.pathname.endsWith('/pkc_weekly_availability_v1')){const body=req.postDataJSON();if(body.p_action==='read')weeklyReads++;if(body.p_action==='consent'){assert.deepEqual(body.p_payload,{version:'weekly-rally-20261229-v1',confirmed:true});consented.add(mode==='member'?2:1);}if(body.p_action==='vote'){votes.push(body.p_payload);if(holdVote){heldStarted=true;const old=response();await new Promise(r=>{releaseHeld=r;});return route.fulfill({headers,json:{...old,weeks:old.weeks.map((w,i)=>i? w:{...w,my_revision:w.my_revision+1,my_selection:body.p_payload.slots,my_note:body.p_payload.note})}});}if(body.p_payload.context_key!==(mode==='member'?'d'.repeat(64):contextKey))return route.fulfill({status:400,headers,json:{code:'P0001',message:'availability_context_stale'}});if(denyVote)return route.fulfill({status:403,headers,json:{message:'permission_denied'}});if(failSave)return route.fulfill({status:503,headers,json:{message:'temporary failure'}});assert.equal(body.p_payload.revision,weeks[0].my_revision);weeks=[{...weeks[0],my_revision:weeks[0].my_revision+1,my_needs_review:false,my_selection:body.p_payload.slots,my_note:body.p_payload.note,responded_count:3},weeks[1]];}if(body.p_action==='save'){saves.push(body.p_payload);if(body.p_payload.context_key!==contextKey)return route.fulfill({status:400,headers,json:{code:'P0001',message:'availability_context_stale'}});assert.equal(mode==='member',false);assert.equal(body.p_payload.revision,weeks[0].revision);weeks=[{...weeks[0],revision:weeks[0].revision+1,mode:body.p_payload.mode,intervals:body.p_payload.intervals,note:body.p_payload.note,status:'submitted',submitted_at:'2027-01-20T00:00:00Z'},weeks[1]];}return route.fulfill({headers,json:response()});}
   if(u.pathname.endsWith('/pkc_spring_team_contacts_v2'))return route.fulfill({headers,json:{role:['member','demoted'].includes(mode)?'member':'captain',members:[]}});
   return route.fulfill({status:404,headers,json:{}});
  }
  if(u.origin==='https://oa.pkc.example.invalid'){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});return route.fulfill({headers,json:{case:null}});}
  if(u.origin!==origin||req.method()!=='GET')return route.abort();const local=u.pathname==='/season2027/my-registration'?'/season2027/my-registration.html':u.pathname,file=path.resolve('site','.'+local);if(!file.startsWith(path.resolve('site')))return route.abort();if(local.endsWith('/main-session.js')){
   // Exercise the actual sessionSnapshot fallback with one transient SDK error.
   const code=await readFile(file,'utf8');
   assert(code.includes('await a.getSession()'));
   const injected=code.replace('await a.getSession()',"(window.failNextSessionRead?(window.failNextSessionRead=false,{data:{},error:{status:503}}):await a.getSession())");
   return route.fulfill({body:injected,contentType:mime['.js']});
  }
  try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const page=await c.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/season2027/my-registration#weekly-availability');const panel=page.locator('#weekly-availability');
 // Advance only the fixture wall clock, past the real silent focus throttle.
 const focusRead=async()=>{
  const checked=page.waitForResponse(r=>r.url().endsWith('/pkc_spring_review_v2')&&r.request().method()==='POST');
  await page.evaluate(()=>{const before=Date.now;Date.now=()=>before()+6100;window.dispatchEvent(new Event('focus'));});
  await checked;
 };
 await panel.getByRole('heading',{name:'每周约时'}).waitFor();await page.waitForFunction(()=>document.getElementById('weekly-availability').getBoundingClientRect().top<innerHeight&&scrollY>0);
 assert(await panel.evaluate(el=>el===document.activeElement),'weekly deep link must move keyboard focus to the same visible section');
 assert.equal(await panel.getByText('After class',{exact:true}).count(),0);assert.equal(await panel.locator('[data-slot]').count(),0);assert.equal(await panel.getByRole('button',{name:'同意并继续'}).isDisabled(),true);
 await panel.locator('#weekly-consent').check();await panel.getByRole('button',{name:'同意并继续'}).click();await panel.locator('[data-slot]').first().waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'mobile page no overflow');assert.equal(await panel.locator('.weekly-days').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'no horizontal time-grid swipe on a phone');
 assert.equal(await panel.locator('[data-slot]').count(),31);
 assert.equal(await panel.locator('[data-slot]').evaluateAll(nodes=>nodes.every(n=>n.offsetHeight>=44&&n.getBoundingClientRect().left>=0&&n.getBoundingClientRect().right<=innerWidth)),true);
 const firstTouch=await panel.evaluate(el=>Math.round(el.querySelector('[data-slot]').getBoundingClientRect().top-el.getBoundingClientRect().top));
 assert(firstTouch<500,'show the first playable slot within 500px of the schedule heading (actual '+firstTouch+')');
 console.log('390px weekly availability, first choice offset:',firstTouch);
 const views=panel.locator('.weekly-tabs button');
 assert.equal(await views.count(),2);
 assert.equal(await views.nth(1).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)','view switch does not look like a red submit');
 await views.nth(1).press('Enter');
 assert.equal(await views.nth(1).evaluate(el=>document.activeElement===el),true);
 assert.equal(votes.length+saves.length,0);
 await views.nth(0).press('Space');
 assert.equal(await views.nth(0).evaluate(el=>document.activeElement===el),true);
 await panel.locator('#weekly-week').selectOption('2027-02-01');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'weekly-week');
 assert.equal(await panel.locator('#weekly-week option:checked').textContent(),'2027-02-01 – 02-05');
 assert.match(await panel.locator('#weekly-meta').innerText(),/本周不可赛日期：2027-02-06、2027-02-07/);
 assert.equal(await panel.locator('[data-slot]').count(),0);
 await panel.locator('#weekly-week').selectOption(day);
 const order=await panel.locator('[data-slot]').evaluateAll(nodes=>nodes.map(n=>n.dataset.slot));
 assert.deepEqual(order,demoSlots.map(s=>s.start));
 const cell=panel.locator('[data-slot="'+s1+'"]');
 await cell.press('Space');await panel.locator('[data-slot="'+s2+'"]').click();await panel.locator('#weekly-team-note').fill('After lab');
 assert.equal(await panel.locator('.weekly-selection').textContent(),'已选 2 个时段');
 await panel.locator('.weekly-explainer summary').click();
 assert.equal(await panel.getByText(/首周在报名截止前提交/).isVisible(),true);
 await panel.locator('.weekly-explainer summary').click();
 assert.equal(await panel.locator('#weekly-team-note').inputValue(),'After lab');
 const readsBeforeResize=weeklyReads;
 await cell.focus();
 for(const width of [1280,390,320,768,390]){
  await page.setViewportSize({width,height:870});
  await panel.locator(width>700?'table.weekly-grid':'.weekly-days').waitFor();
  await page.waitForFunction(slot=>document.activeElement?.dataset.slot===slot,s1,{timeout:2000});
  assert.equal(await panel.locator('[data-slot]').count(),31);
  assert.equal(await panel.locator('[aria-pressed=true][data-slot]').count(),2);
  assert.equal(await panel.locator('#weekly-team-note').inputValue(),'After lab');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 }
 assert.equal(weeklyReads,readsBeforeResize);assert.equal(votes.length+saves.length,0);
 assert.match(await panel.locator('[data-slot="'+s3+'"]').getAttribute('aria-label'),/22:00–24:00/);
 const screenshotDir=process.env.PKC_RALLY_SCREENSHOT_DIR;if(screenshotDir){await mkdir(screenshotDir,{recursive:true});const captureStyle=await page.addStyleTag({content:'.site-header{opacity:0!important}'});await panel.screenshot({path:path.join(screenshotDir,'weekly-rally-personal-mobile.png')});await page.setViewportSize({width:1280,height:900});await panel.locator('table.weekly-grid').waitFor();await panel.screenshot({path:path.join(screenshotDir,'weekly-rally-personal-desktop.png')});await page.setViewportSize({width:390,height:844});await captureStyle.evaluate(e=>e.remove());}
 await page.locator('#lang-toggle').click();await panel.getByRole('heading',{name:'Weekly availability'}).waitFor();
 assert.equal(await panel.locator('.weekly-tabs').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 if(screenshotDir)await panel.screenshot({style:'.site-header{opacity:0!important}',path:path.join(screenshotDir,'weekly-rally-personal-en-mobile.png')});assert.equal(await panel.locator('[data-slot="'+s1+'"]').getAttribute('aria-pressed'),'true');assert.equal(await panel.locator('#weekly-team-note').inputValue(),'After lab');
 await panel.getByRole('button',{name:'Save my availability',exact:true}).click();await panel.getByText(/The save was not confirmed/).waitFor();assert.equal(await panel.locator('#weekly-team-note').inputValue(),'After lab');assert.equal(await panel.getByRole('button',{name:'Save my availability',exact:true}).isDisabled(),true);
 failSave=false;await panel.getByRole('button',{name:'Reload',exact:true}).click();await panel.getByRole('button',{name:'Save my availability',exact:true}).click();await panel.getByText('Saved.',{exact:true}).waitFor();assert.deepEqual(votes.at(-1).slots,[s1,s2]);assert.equal(votes.at(-1).note,'After lab');
 await panel.getByRole('button',{name:'Team availability'}).click();assert.equal(await panel.locator('[data-slot][aria-pressed=true]').count(),0,'captain does not inherit personal selections automatically');await panel.locator('[data-slot="'+s1+'"]').click();await panel.locator('[data-slot="'+s2+'"]').click();await panel.locator('#weekly-official-note').fill('Organizer only');
 if(screenshotDir){await page.locator('#lang-toggle').click();const captureStyle=await page.addStyleTag({content:'.site-header{opacity:0!important}'});await page.setViewportSize({width:1280,height:900});await panel.screenshot({path:path.join(screenshotDir,'weekly-rally-captain-desktop.png')});await page.setViewportSize({width:390,height:844});await panel.locator('.weekly-days').waitFor();await panel.screenshot({path:path.join(screenshotDir,'weekly-rally-captain-mobile.png')});await captureStyle.evaluate(e=>e.remove());await page.locator('#lang-toggle').click();}await panel.getByRole('button',{name:'Submit to organizers',exact:true}).click();await panel.getByText('Saved.',{exact:true}).waitFor();assert.deepEqual(saves.at(-1).intervals,[{start:s1,end:s2},{start:s2,end:s3}]);assert.equal(saves.at(-1).note,'Organizer only');
 mode='accepted';season.registration_open=false;await page.reload();
 await panel.getByRole('heading',{name:'Weekly availability'}).waitFor();assert.equal(await panel.isVisible(),true);
 assert.equal(await page.locator('.rc-registration-progress,.rc-weekly-jump').count(),0,'accepted view now opens weekly directly, without the obsolete progress CTA');
 await page.waitForFunction(()=>location.hash==='#weekly-availability'&&document.activeElement.id==='weekly-availability');
 await panel.getByRole('heading',{name:'Weekly availability'}).waitFor();await panel.getByRole('button',{name:'Team availability'}).click();await panel.getByRole('radio',{name:'Available for all open slots'}).check();await panel.getByRole('button',{name:'Update official submission',exact:true}).click();await panel.getByText('Saved.',{exact:true}).waitFor();assert.equal(saves.at(-1).revision,1);assert.deepEqual(saves.at(-1).intervals,[]);
 await panel.locator('#weekly-week').selectOption('2027-02-01');await panel.getByText('Official preferences are closed or cannot be edited.',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:/submit to organizers|update official submission/i}).count(),0);
 // Same account, same displayed team, same numeric revisions after a leave/rejoin: new opaque key must discard all local drafts.
 await panel.locator('#weekly-week').selectOption(day);await panel.getByRole('button',{name:'My availability',exact:true}).click();await panel.locator('#weekly-team-note').fill('Old membership private draft');holdVote=true;await panel.getByRole('button',{name:'Update my availability',exact:true}).click();for(let i=0;i<100&&!heldStarted;i++)await new Promise(r=>setTimeout(r,30));assert(heldStarted);assert.equal(votes.at(-1).context_key,'a'.repeat(64));
 contextKey='b'.repeat(64);weeks=[{...createWeek(day,demoDays),my_needs_review:true},weeks[1]];await focusRead();await panel.getByText('Team membership or the saved version changed. The old draft was cleared. Reload and choose again.',{exact:true}).waitFor();assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');assert.equal(await panel.locator('[data-slot][aria-pressed=true]').count(),0);assert.equal(await panel.getByRole('button',{name:'Save my availability',exact:true}).count(),1);await panel.getByText('Available dates changed. Your old response is not counted in the overlap. Review and submit again.',{exact:true}).waitFor();
 holdVote=false;releaseHeld();await page.waitForTimeout(150);assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');assert.equal(await panel.locator('[data-slot][aria-pressed=true]').count(),0);
 // An old captain's form submitted against a newly recreated membership must receive the actual PostgREST P0001 HTTP 400 and not be re-keyed or replayed.
 await panel.getByRole('button',{name:'Team availability'}).click();await panel.locator('[data-slot="'+s1+'"]').click();await panel.locator('#weekly-official-note').fill('Old formal note');contextKey='c'.repeat(64);const countBefore=saves.length;await panel.getByRole('button',{name:'Submit to organizers',exact:true}).click();await panel.getByText('Team membership or the saved version changed. The old draft was cleared. Reload and choose again.',{exact:true}).waitFor();assert.equal(saves.length,countBefore+1);assert.equal(saves.at(-1).context_key,'b'.repeat(64));assert.equal(await panel.locator('[data-slot]').count(),0);assert.equal(await panel.locator('#weekly-official-note').count(),0);
 await panel.getByRole('button',{name:'Reload',exact:true}).click();await panel.getByRole('button',{name:'Team availability'}).click();assert.equal(await panel.locator('#weekly-official-note').inputValue(),'');assert.equal(await panel.locator('[data-slot][aria-pressed=true]').count(),0);assert.equal(saves.length,countBefore+1,'reload does not replay the old draft');await panel.getByRole('radio',{name:'Available for all open slots'}).check();await panel.getByRole('button',{name:'Submit to organizers',exact:true}).click();await panel.getByText('Saved.',{exact:true}).waitFor();assert.equal(saves.at(-1).context_key,'c'.repeat(64));
 await panel.locator('#weekly-official-note').fill('Do not retain this captain draft');mode='demoted';await focusRead();await panel.getByRole('button',{name:'Team’s official preferences'}).waitFor();await panel.getByRole('button',{name:'Team’s official preferences'}).click();assert.equal(await panel.locator('#weekly-official-note').count(),0);assert.equal(await panel.getByText('Do not retain this captain draft',{exact:false}).count(),0);mode='accepted';await focusRead();await panel.getByRole('button',{name:'Team availability'}).waitFor();await panel.getByRole('button',{name:'Team availability'}).click();assert.equal(await panel.locator('#weekly-official-note').inputValue(),'');
 receiptRevision=1;mode='withdrawn';await focusRead();await page.getByText('This team has officially withdrawn.',{exact:false}).waitFor();assert.equal(await panel.count(),0);assert.equal(await page.locator('#team-contacts').count(),0);await page.getByRole('heading',{name:'Registration history'}).waitFor();
 assert.equal(await page.locator('.rc-weekly-jump').count(),0);
 await page.locator('#lang-toggle').click();
 await page.getByText('本队已正式退赛。',{exact:false}).waitFor();
 await page.locator('#lang-toggle').click();
 const beforeRecovery=weeklyReads;
 mode='accepted';receiptRevision=0;await focusRead();
 await page.getByText('This team has officially withdrawn.',{exact:false}).waitFor();
 assert.equal(await panel.count(),0);assert.equal(weeklyReads,beforeRecovery);
 // A retry after a failed reinstatement must not turn an earlier active response into a new authorisation.
 page.on('dialog',d=>d.accept());
 failRecovery='armed';receiptRevision=2;await focusRead();
 const retry=page.getByRole('button',{name:'Try again',exact:true});
 await retry.waitFor({timeout:4000});
 receiptRevision=0;await retry.click();
 await page.getByText('This team has officially withdrawn.',{exact:false}).waitFor({timeout:4000});
 assert.equal(await panel.count(),0);assert.equal(weeklyReads,beforeRecovery);
 failRecovery='auth';receiptRevision=2;await focusRead();
 await retry.waitFor({timeout:4000});
 receiptRevision=0;await retry.click();
 await page.getByText('This team has officially withdrawn.',{exact:false}).waitFor({timeout:4000});
 assert.equal(await panel.count(),0);assert.equal(weeklyReads,beforeRecovery);
 receiptRevision=2;await focusRead();await panel.getByRole('heading',{name:'Weekly availability'}).waitFor();
 weeks[0].note='Organizer-only leak fixture';mode='member';await page.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[storage,session(2)]);await page.reload();await panel.getByRole('heading',{name:'Consent to team scheduling use'}).waitFor();assert.equal(await panel.getByText('After lab',{exact:true}).count(),0);await panel.locator('#weekly-consent').check();await panel.getByRole('button',{name:'Agree and continue'}).click();await panel.locator('[data-slot]').first().waitFor();assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');await panel.locator('[data-slot="'+s3+'"]').click();await panel.locator('#weekly-team-note').fill('Member note');await panel.getByRole('button',{name:/my availability/i,exact:false}).filter({hasText:/Update my availability|Save my availability/}).click();await panel.getByText('Saved.',{exact:true}).waitFor();assert.deepEqual(votes.at(-1).slots,[s3]);assert.equal(votes.at(-1).note,'Member note');
 await panel.getByRole('button',{name:'Team’s official preferences'}).click();assert.equal(await panel.getByRole('button',{name:/submit to organizers|update official submission/i}).count(),0);assert.equal(await panel.locator('#weekly-official-note').count(),0);assert.equal(await panel.getByText('Organizer-only leak fixture',{exact:false}).count(),0);assert.equal(await panel.getByText('Available for all open slots',{exact:true}).count(),1);
 denyVote=true;await panel.getByRole('button',{name:'My availability',exact:true}).click();await panel.getByRole('button',{name:/update my availability|save my availability/i}).click();await panel.getByText('Not authorized or deadline passed. Refresh to check.',{exact:true}).waitFor();assert.equal(await panel.getByText('After class',{exact:true}).count(),0);assert.equal(await panel.locator('[data-slot]').count(),0);assert.equal(await panel.locator('#weekly-team-note').count(),0);
 await page.setViewportSize({width:1280,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'desktop no overflow');assert.deepEqual(errors,[]);console.log('Edge Rally: consent, actual registration route, mobile/desktop, own vote, aggregate, private notes, captain independent final selection, retry, language preservation, member role, deadline.');
}finally{await browser.close();}