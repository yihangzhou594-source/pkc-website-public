import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {readFile,mkdir} from 'node:fs/promises';import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://pkc.example.invalid',provider='https://example-project.supabase.invalid',storage='sb-example-project-auth-token';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function session(n){const user={id:uid(n),is_anonymous:false,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'},exp=Math.floor(Date.now()/1000)+3600;return {access_token:Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:user.id,aud:'authenticated',role:'authenticated',exp})).toString('base64url')+'.synthetic',refresh_token:'synthetic',expires_at:exp,expires_in:3600,token_type:'bearer',user};}
const team=uid(7),season={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T04:00:00Z',full:false,registration_open:true};
const day='2027-01-25',s1=day+'T18:00+08:00',s2=day+'T20:00+08:00',s3=day+'T22:00+08:00';
const demoDays=Array.from({length:7},(_,i)=>'2027-01-'+String(25+i));
const demoSlots=demoDays.flatMap((d,i)=>Array.from({length:i<5?3:8},(_,j)=>{const hour=(i<5?18:8)+j*2,start=d+'T'+String(hour).padStart(2,'0')+':00+08:00',end=hour===22?new Date(Date.parse(d+'T00:00Z')+86400000).toISOString().slice(0,10)+'T00:00+08:00':d+'T'+String(hour+2).padStart(2,'0')+':00+08:00';return {start,end,available_count:(i+j+2)%3};}));
const createWeek=(start,days,first=true)=>({week_start:start,first,deadline:'2027-01-24T04:00:00Z',can_submit:first,revision:0,mode:null,intervals:[],submitted_at:null,status:first?'missing':'closed_missing',available_days:days,slots:first?demoSlots:[],member_count:5,responded_count:2,my_selection:[],my_revision:0,my_needs_review:false,can_vote:first,my_note:'',team_notes:[{alias:'Other player',note:'After class'}],note:''});
let contactMode='normal',wrongTeam=false,forceCaptain=false;
let weeks=[createWeek(day,demoDays),createWeek('2027-02-01',['2027-02-01'],false)],mode='captain',failSave=true,denyVote=false,readMode='normal',readCount=0,holdVote=false,releaseHeld=null,heldStarted=false,contextKey='a'.repeat(64),saves=[],votes=[],consented=new Set();
const response=()=>{const who=mode==='member'?2:1,consent=!consented.has(who);return {enabled:true,context_key:mode==='member'?'d'.repeat(64):contextKey,consent_required:consent,consent_version:'weekly-rally-20261229-v1',team_name:'Synthetic Team',is_captain:forceCaptain||!['member','demoted'].includes(mode),accepted:['accepted','member','demoted'].includes(mode),policy_revision:3,weeks:weeks.map(w=>consent?{...w,mode:null,intervals:[],note:'',member_count:null,responded_count:null,my_selection:[],my_revision:0,my_note:'',team_notes:[],slots:w.slots.map(s=>({...s,available_count:null})),can_vote:false,can_submit:false}:{...w,can_submit:!['member','demoted'].includes(mode)&&w.can_submit,my_note:mode==='member'?'':w.my_note,my_selection:mode==='member'?[]:w.my_selection})};};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const c=await browser.newContext({viewport:{width:390,height:844},locale:'zh-CN'});await c.addInitScript(([k,s])=>{if(!localStorage.getItem(k))localStorage.setItem(k,JSON.stringify(s));},[storage,session(1)]);
 await c.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Content-Type':'application/json'};
  if(u.origin===provider){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});if(u.pathname==='/auth/v1/user')return route.fulfill({headers,json:session(mode==='member'?2:1).user});
   if(u.pathname.endsWith('/pkc_event_public_v1'))return route.fulfill({headers,json:season});
   if(u.pathname.endsWith('/pkc_spring_application_v2'))return route.fulfill({headers,json:{state:'approved',version:1,real_intake:true,pics_version:'pics-20261229',card_version:'card-manual-20261229'}});
   if(u.pathname.endsWith('/pkc_spring_review_v2'))return route.fulfill({headers,json:mode==='captain'?{state:'incomplete',role:'captain',team_id:team,team_name:'Synthetic Team',version:'attendance',terms:'Synthetic',membership_id:uid(8),members:[],can_confirm:true}:{state:'accepted',team_name:'Synthetic Team',slot:1,accepted_at:'2027-01-20T00:00:00Z',team_status:mode==='withdrawn'?'withdrawn':'active',team_status_revision:mode==='withdrawn'?1:0}});
   if(u.pathname.endsWith('/pkc_spring_lobby_v2'))return route.fulfill({headers,json:{own:{team:wrongTeam?uid(15):team,name:'Synthetic Team',captain:true,revision:1,lanes:[]},teams:[],free_players:[],requests:[]}});
   if(u.pathname.endsWith('/pkc_weekly_availability_v1')){const body=req.postDataJSON();if(body.p_action==='read'){readCount++;if(readMode==='deny')return route.fulfill({status:403,headers,json:{message:'permission_denied'}});if(readMode==='offline')return route.fulfill({status:503,headers,json:{message:'temporary failure'}});if(readMode==='disabled')return route.fulfill({headers,json:{enabled:false,context_key:null,team_name:null,is_captain:false,accepted:false,policy_revision:null,weeks:[],consent_required:false,consent_version:'weekly-rally-20261229-v1'}});}if(body.p_action==='consent'){assert.deepEqual(body.p_payload,{version:'weekly-rally-20261229-v1',confirmed:true});consented.add(mode==='member'?2:1);}if(body.p_action==='vote'){votes.push(body.p_payload);if(holdVote){heldStarted=true;const old=response();await new Promise(r=>{releaseHeld=r;});return route.fulfill({headers,json:{...old,weeks:old.weeks.map((w,i)=>i? w:{...w,my_revision:w.my_revision+1,my_selection:body.p_payload.slots,my_note:body.p_payload.note})}});}if(body.p_payload.context_key!==(mode==='member'?'d'.repeat(64):contextKey))return route.fulfill({status:400,headers,json:{code:'P0001',message:'availability_context_stale'}});if(denyVote)return route.fulfill({status:403,headers,json:{message:'permission_denied'}});if(failSave)return route.fulfill({status:503,headers,json:{message:'temporary failure'}});assert.equal(body.p_payload.revision,weeks[0].my_revision);weeks=[{...weeks[0],my_revision:weeks[0].my_revision+1,my_needs_review:false,my_selection:body.p_payload.slots,my_note:body.p_payload.note,responded_count:3},weeks[1]];}if(body.p_action==='save'){saves.push(body.p_payload);if(body.p_payload.context_key!==contextKey)return route.fulfill({status:400,headers,json:{code:'P0001',message:'availability_context_stale'}});assert.equal(mode==='member',false);assert.equal(body.p_payload.revision,weeks[0].revision);weeks=[{...weeks[0],revision:weeks[0].revision+1,mode:body.p_payload.mode,intervals:body.p_payload.intervals,note:body.p_payload.note,status:'submitted',submitted_at:'2027-01-20T00:00:00Z'},weeks[1]];}return route.fulfill({headers,json:response()});}
   if(u.pathname.endsWith('/pkc_spring_team_contacts_v2')&&contactMode==='deny')return route.fulfill({status:403,headers,json:{message:'permission_denied'}});
   if(u.pathname.endsWith('/pkc_spring_team_contacts_v2')&&contactMode==='offline')return route.fulfill({status:503,headers,json:{message:'temporary'}});
   if(u.pathname.endsWith('/pkc_spring_team_contacts_v2')&&contactMode==='changed')return route.fulfill({headers,json:{role:'member',members:[{role:'member',alias:'Synthetic teammate'}]}});
   if(u.pathname.endsWith('/pkc_spring_team_contacts_v2'))return route.fulfill({headers,json:{
    role:mode==='member'?'member':'captain',
    members:mode==='member'?[]:[{alias:'Team contact fixture',role:'member',contact:'synthetic-contact',primary:'mid',secondary:null,rank:null,heroes:[]}]
   }});
   return route.fulfill({status:404,headers,json:{}});
  }
  if(u.origin==='https://oa.pkc.example.invalid'){if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});return route.fulfill({headers,json:{case:null}});}
  if(u.origin!==origin||req.method()!=='GET')return route.abort();const local=u.pathname==='/season2027/my-registration'?'/season2027/my-registration.html':u.pathname,file=path.resolve('site','.'+local);if(!file.startsWith(path.resolve('site')))return route.abort();try{return route.fulfill({body:await readFile(file),contentType:mime[path.extname(file)]||'application/octet-stream'});}catch{return route.fulfill({status:404});}
 });
 const page=await c.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/season2027/my-registration#weekly-availability');const panel=page.locator('#weekly-availability');await panel.getByRole('heading',{name:'每周约时'}).waitFor();await page.waitForFunction(()=>document.getElementById('weekly-availability').getBoundingClientRect().top<innerHeight&&scrollY>0);
 assert.equal(await panel.getByText('After class',{exact:true}).count(),0);assert.equal(await panel.locator('[data-slot]').count(),0);assert.equal(await panel.getByRole('button',{name:'同意并继续'}).isDisabled(),true);
 await panel.locator('#weekly-consent').check();await panel.getByRole('button',{name:'同意并继续'}).click();await panel.locator('[data-slot]').first().waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'mobile page no overflow');assert.equal(await panel.locator('.weekly-days').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'no horizontal time-grid swipe on a phone');
 assert.equal(await panel.locator('[data-slot]').count(),31);
 assert.equal(await panel.locator('[data-slot]').evaluateAll(nodes=>nodes.every(n=>n.offsetHeight>=44&&n.getBoundingClientRect().left>=0&&n.getBoundingClientRect().right<=innerWidth)),true);
 await panel.locator('[data-slot="'+s1+'"]').click();await panel.locator('[data-slot="'+s2+'"]').click();await panel.locator('#weekly-team-note').fill('After lab');
 const triggerRead=async kind=>{readMode=kind;const before=readCount;await page.evaluate(()=>{const realNow=Date.now;Date.now=()=>realNow()+6000;window.dispatchEvent(new Event('focus'));});for(let i=0;i<100&&readCount===before;i++)await new Promise(r=>setTimeout(r,30));assert(readCount>before);await page.waitForTimeout(120);};
 // Contact authorization is independent of weekly availability. A denial must
 // remove the contact projection, not suppress the authoritative weekly read.
 await page.locator('[data-registration-view="2"]').first().click();await page.locator('#team-contacts').getByText('Team contact fixture',{exact:true}).waitFor();await page.locator('[data-registration-view="3"]').first().click();
 contactMode='deny';await panel.locator('#weekly-team-note').fill('Weekly remains authorized');
 await triggerRead('normal');assert.equal(await page.locator('#team-contacts').count(),0);assert.equal(await panel.locator('#weekly-team-note').inputValue(),'Weekly remains authorized');assert.equal(await panel.getByText('After class',{exact:true}).count(),1);
 await triggerRead('deny');await panel.getByText('当前无此操作权限或已截止，请刷新核对。',{exact:true}).waitFor({timeout:3000});assert.equal(await panel.locator('#weekly-team-note').count(),0);assert.equal(await panel.getByText('After class',{exact:true}).count(),0);
 contactMode='normal';readMode='normal';await panel.getByRole('button',{name:'重新读取',exact:true}).click();await panel.locator('#weekly-team-note').waitFor();
 await panel.locator('#weekly-team-note').fill('Keep this on transport failure');
 await triggerRead('offline');assert.equal(await panel.locator('#weekly-team-note').inputValue(),'Keep this on transport failure');assert.equal(await panel.getByText('After class',{exact:true}).count(),1);
 await triggerRead('deny');await page.setViewportSize({width:1280,height:900});await page.setViewportSize({width:390,height:844});assert.equal(await panel.locator('[data-slot]').count(),0);await panel.getByText('当前无此操作权限或已截止，请刷新核对。',{exact:true}).waitFor({timeout:3000});assert.equal(await panel.locator('#weekly-team-note').count(),0);assert.equal(await panel.getByText('After class',{exact:true}).count(),0);
 readMode='normal';await panel.getByRole('button',{name:'重新读取',exact:true}).click();await panel.locator('#weekly-team-note').waitFor();assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');
 await panel.locator('#weekly-team-note').fill('Old membership');holdVote=true;await panel.getByRole('button',{name:'保存我的偏好',exact:true}).click();for(let i=0;i<100&&!heldStarted;i++)await new Promise(r=>setTimeout(r,30));assert(heldStarted);contextKey='b'.repeat(64);await triggerRead('normal');await panel.getByText('队伍身份或已保存版本已变化，旧草稿已清除。请刷新并重新选择。',{exact:true}).waitFor({timeout:3000});assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');holdVote=false;releaseHeld();await page.waitForTimeout(120);assert.equal(await panel.locator('#weekly-team-note').inputValue(),'');
 consented.clear();await triggerRead('normal');await panel.locator('#weekly-consent').waitFor();assert.equal(await panel.getByText('After class',{exact:true}).count(),0);await panel.locator('#weekly-consent').check();await panel.getByRole('button',{name:'同意并继续'}).click();await panel.locator('#weekly-team-note').waitFor();
 await triggerRead('disabled');assert.equal(await panel.locator('#weekly-team-note').count(),0);await panel.getByText('本队当前没有可办理的周度约时。',{exact:true}).waitFor();await page.reload();await panel.getByText('本队当前没有可办理的周度约时。',{exact:true}).waitFor();readMode='normal';await panel.getByRole('button',{name:'重新读取',exact:true}).click();await panel.locator('#weekly-team-note').waitFor();
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));assert.equal(await panel.count(),0);await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await panel.locator('#weekly-team-note').waitFor();
 // A contact transport error also cannot hide an actual scheduling revocation.
 contactMode='offline';await triggerRead('deny');
 assert.equal(await panel.locator('[data-slot]').count(),0);
 contactMode='normal';readMode='normal';await page.reload();await panel.locator('#weekly-team-note').waitFor();
 // Two independently versioned channels in two windows. Never lift an old draft onto a new revision.
 failSave=false;
 const switchTab=i=>panel.locator('.weekly-tabs button').nth(i).click();
 await switchTab(1);
 await panel.locator('#weekly-official-note').fill('Do not replay');
 await switchTab(0);
 await panel.locator('#weekly-team-note').fill('Current team note');
 weeks[0]={...weeks[0],revision:1,status:'submitted',mode:'all',note:'From other window',submitted_at:'2027-01-20T00:00:00Z'};
 await panel.getByRole('button',{name:'保存我的偏好',exact:true}).click();
 await panel.getByRole('button',{name:'更新我的偏好',exact:true}).waitFor({timeout:3000});
 await switchTab(1);
 assert.equal(await panel.locator('#weekly-official-note').inputValue(),'From other window');
 assert.equal(await panel.locator('input[name=weekly-mode]:checked').inputValue(),'all');
 assert.equal(saves.length,0);
 await panel.locator('#weekly-official-note').fill('Current official note');
 await switchTab(0);await panel.locator('#weekly-team-note').fill('Stale personal');
 await switchTab(1);
 assert.equal(await panel.locator('#weekly-official-note').inputValue(),'Current official note');
 weeks[0]={...weeks[0],my_revision:weeks[0].my_revision+1,my_note:'Fresh on phone',my_selection:[s2]};
 await panel.getByRole('button',{name:'更新正式提交',exact:true}).click();
 await panel.getByText('已保存。',{exact:true}).waitFor({timeout:3000});
 assert.equal(saves.length,1);assert.equal(saves[0].revision,1);
 await switchTab(0);
 assert.equal(await panel.locator('#weekly-team-note').inputValue(),'Fresh on phone');
 assert.equal(await panel.locator('[aria-pressed=true][data-slot]').getAttribute('data-slot'),s2);
 await panel.locator('#weekly-team-note').fill('Only on this screen');
 weeks[0]={...weeks[0],revision:2+1,note:'New captain choice'};
 await triggerRead('normal');
 assert.equal(await panel.locator('#weekly-team-note').inputValue(),'Only on this screen','unaffected channel retains its draft');
 await switchTab(1);assert.equal(await panel.locator('#weekly-official-note').inputValue(),'New captain choice');
 // Losing authority while a draft is present must not leave detached buttons usable.
 const oldSave=await panel.getByRole('button',{name:'更新正式提交',exact:true}).elementHandle();
 weeks[0]={...weeks[0],can_submit:false};
 await triggerRead('normal');
 assert.equal(await panel.locator('#weekly-official-note').count(),0);
 await oldSave.evaluate(n=>n.click());assert.equal(saves.length,1);
 contactMode='changed';await triggerRead('normal');
 assert.equal(await panel.locator('[data-slot]').count(),0,'role conflict withdraws previous UI');
 contactMode='normal';wrongTeam=true;const before=readCount;
 await page.reload();await page.getByText('队伍资料有变化，请重新读取并核对身份。',{exact:true}).waitFor({timeout:3000});
 assert.equal(await panel.count(),0);assert.equal(readCount,before);
 // A role change can arrive while the first weekly read is still unavailable.
 wrongTeam=false;mode='accepted';readMode='deny';
 await page.reload();
 const deniedReload=panel.getByRole('button',{name:'重新读取',exact:true});
 await deniedReload.waitFor({timeout:3000});
 const oldReload=await deniedReload.elementHandle();
 mode='demoted';contactMode='changed';await triggerRead('normal');
 await panel.getByRole('button',{name:'本队正式偏好',exact:true}).waitFor({timeout:3000});
 const currentReads=readCount;forceCaptain=true;
 await oldReload.evaluate(el=>el.click());
 await page.waitForTimeout(120);
 assert.equal(readCount,currentReads,'detached retry cannot refresh a different membership');
 assert.equal(await panel.locator('#weekly-official-note').count(),0);
 await panel.locator('.weekly-tabs button').nth(1).click();
 assert.equal(await panel.getByText('New captain choice',{exact:false}).count(),0);
 forceCaptain=false;contactMode='normal';
 // The confirmed member role matters even when the team directory is empty.
 mode='member';wrongTeam=false;consented.add(2);readMode='deny';
 await page.evaluate(([key,s])=>localStorage.setItem(key,JSON.stringify(s)),[storage,session(2)]);
 await page.reload();
 const reloadWeek=panel.getByRole('button',{name:'重新读取',exact:true});
 await reloadWeek.waitFor({timeout:4000});
 readMode='normal';forceCaptain=true;
 const responseDone=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/pkc_weekly_availability_v1'));
 await reloadWeek.click();await (await responseDone).finished();
 await page.waitForFunction(()=>document.querySelector('#weekly-availability .weekly-tabs')||
  document.querySelector('#weekly-availability')?.textContent.includes('旧草稿已清除'),null,{timeout:3000});
 assert.equal(await panel.locator('[data-slot]').count(),0,'a stale captain response must not promote a member on retry');
 assert.equal(await panel.getByText('New captain choice',{exact:false}).count(),0);
 forceCaptain=false;await reloadWeek.click();await panel.locator('#weekly-team-note').waitFor({timeout:4000});
 await panel.locator('.weekly-tabs button').nth(1).click();
 assert.equal(await panel.locator('#weekly-official-note').count(),0);
 assert.equal(await panel.getByText('New captain choice',{exact:false}).count(),0);
 assert.deepEqual(errors,[]);console.log('Edge weekly silent read: transport preservation, authoritative 403, exact membership epoch, consent revocation, known disabled anchor, BFCache.');
}finally{await browser.close();}