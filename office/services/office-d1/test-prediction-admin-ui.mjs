import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid';
const browser=await chromium.launch({channel:'msedge',headless:true});
const openSidebar=async p=>{const t=p.locator('#navToggle');await t.waitFor({state:'visible'});if(await t.getAttribute('aria-expanded')==='false')await t.click()};
const match={match_id:'synthetic',match_version:2,release_revision:4,code:'TEST-1',
  team_a_name:'合成青龙队',team_b_name:'合成白虎队',scheduled_at:'2027-01-25T11:00:00Z',best_of:3};
const versions={match_id:match.match_id,match_version:match.match_version,release_revision:match.release_revision};

async function scenario(width,role,enabled) {
  const context=await browser.newContext({viewport:{width,height:950}});
  const page=await context.newPage();
  const user={id:role,alias:'合成账号',role,enabled:true};
  const dashboard={user,predictionsEnabled:enabled,formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]};
  const writes=[];
  let reads=0,binding=null,cancelled=false,corrected=false;
  const correctionId='a'.repeat(64);
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname==='/api/session'||url.pathname==='/api/dashboard') return route.fulfill({json:dashboard});
    if (url.pathname==='/api/predictions/manage') {
      assert.equal(role,'chair');
      assert.equal(enabled,true);
      const settled={...match,match_id:'settled',code:'TEST-2',status:'settled',chart:true,
        result:corrected?{a:1,b:2}:{a:2,b:1},result_revision:corrected?2:1,correction_pending:!corrected,
        corrections:[{correction_id:correctionId,a:1,b:2,base_revision:1,status:corrected?'accepted':'pending',
          reported_at:'2027-01-25T12:00:00Z',game_id:'finished-game',chart_revision:2}],
        binding:{series_id:'finished',match_key:'final',left_id:'left',right_id:'right'},can_bind:false,can_cancel:false};
      if (request.method()==='GET') {
        reads++;
        return route.fulfill({json:{matches:[{...match,status:cancelled?'cancelled':'open',chart:null,result:null,binding,
          can_bind:!binding,can_cancel:!!binding&&!cancelled},settled]}});
      }
      const payload=request.postDataJSON();
      writes.push(payload);
      if (writes.length===1) return route.fulfill({status:409});
      if (payload.action==='bind') binding={series_id:payload.series_id,match_key:payload.match_key,left_id:payload.left_id,right_id:payload.right_id};
      if (payload.action==='cancel') cancelled=true;
      if (payload.action==='correction') corrected=true;
      return route.fulfill({json:{}});
    }
    if (!['/','/prediction-admin.js','/event.js','/app.js','/app.css'].includes(url.pathname)) return route.fulfill({status:404});
    const pathname=url.pathname==='/'?'/index.html':url.pathname;
    const contentType=pathname.endsWith('.js')?'text/javascript':pathname.endsWith('.css')?'text/css':'text/html; charset=utf-8';
    return route.fulfill({body:await readFile(new URL('public'+pathname,import.meta.url)),contentType});
  });

  try {
    await page.goto(origin+'/');
    const nav=page.getByRole('navigation');
    await openSidebar(page);await nav.getByRole('button',{name:'工作台',exact:true}).waitFor();
    const entry=nav.getByRole('button',{name:'竞猜管理',exact:true});
    if (role!=='chair'||!enabled) {
      assert.equal(await entry.count(),0);
      assert.equal(reads,0);
      return;
    }

    await entry.click();
    assert.equal(await entry.getAttribute('aria-current'),'page');
    await page.getByText('共 2 场 · 2 场需处理',{exact:true}).waitFor();
    const record=page.locator('details').filter({hasText:'TEST-1'});
    assert((await record.locator(':scope > summary').innerText()).includes('待绑定直播'));
    await record.locator(':scope > summary').click();
    const bind=record.getByRole('form',{name:'绑定直播场次'});
    await bind.getByLabel('直播系列 ID').fill('series-1');
    await bind.getByLabel('直播场次键').fill('game-1');
    await bind.getByLabel('合成青龙队（直播左方）队伍 ID').fill('side-a');
    await bind.getByLabel('合成白虎队（直播右方）队伍 ID').fill('side-a');
    const submit=bind.getByRole('button',{name:'保存直播绑定'});
    assert(await submit.isDisabled());
    await bind.getByLabel('直播场次键').press('Enter');
    assert.equal(writes.length,0);
    await bind.getByLabel('我已核对直播场次及双方队伍。').check();
    await submit.click();
    await page.getByRole('status').getByText('双方直播队伍 ID 必须不同。').waitFor();
    assert.equal(writes.length,0);
    await bind.getByLabel('合成白虎队（直播右方）队伍 ID').fill('side-b');
    await submit.click();
    await page.getByRole('status').getByText('记录已被修改或操作不符合当前状态，请刷新后重新核对。').waitFor();
    await page.getByRole('button',{name:'刷新场次'}).click();
    await record.locator(':scope > summary').click();
    assert(await bind.getByLabel('直播系列 ID').inputValue()==='');
    assert(await submit.isDisabled());
    await bind.getByLabel('直播系列 ID').fill('series-1');
    await bind.getByLabel('直播场次键').fill('game-1');
    await bind.getByLabel('合成青龙队（直播左方）队伍 ID').fill('side-a');
    await bind.getByLabel('合成白虎队（直播右方）队伍 ID').fill('side-b');
    await bind.getByLabel('我已核对直播场次及双方队伍。').check();
    await submit.click();
    await page.getByRole('status').getByText('直播绑定已保存。').waitFor();
    const bound={action:'bind',confirmed:true,...versions,series_id:'series-1',match_key:'game-1',left_id:'side-a',right_id:'side-b'};
    assert.deepEqual(writes,[bound,bound]);

    const cancel=record.getByRole('form',{name:'取消本场竞猜'});
    const cancelButton=cancel.getByRole('button',{name:'取消本场竞猜'});
    assert(await cancelButton.isDisabled());
    await cancel.getByLabel('我确认取消本场竞猜。').check();
    await cancelButton.click();
    assert.equal(writes.length,2);
    await cancel.getByLabel('取消原因').selectOption('场次取消');
    await cancelButton.click();
    await page.getByRole('status').getByText('本场竞猜已取消。').waitFor();
    assert.deepEqual(writes[2],{action:'cancel',confirmed:true,...versions,reason:'场次取消'});
    assert.equal(await cancelButton.count(),0);
    const settled=page.locator('details').filter({hasText:'TEST-2'});
    await settled.locator(':scope > summary').click();
    await settled.getByText('最终比分：合成青龙队 2 : 1 合成白虎队').waitFor();
    assert.equal(await settled.getByRole('button',{name:'取消本场竞猜'}).count(),0);
    const correction=settled.getByRole('form',{name:'处理 合成青龙队 1 : 2 合成白虎队 更正'});
    const correctButton=correction.getByRole('button',{name:'提交更正决定'});
    assert(await correctButton.isDisabled());
    await correction.getByLabel('我已核对直播报告与当前比分。').check();
    await correctButton.click();
    assert.equal(writes.length,3);
    await correction.getByLabel('本次决定').selectOption('accepted');
    await correctButton.click();
    await page.getByRole('status').getByText('更正已批准，竞猜结果已更新。').waitFor();
    assert.deepEqual(writes[3],{action:'correction',confirmed:true,...versions,match_id:'settled',decision:'accepted',
      correction_id:correctionId,result_revision:1});
    await settled.getByText('最终比分：合成青龙队 1 : 2 合成白虎队').waitFor();
    assert.equal(await correctButton.count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  } finally {
    await context.close();
  }
}

try {
  for (const width of [390,1280]) await scenario(width,'chair',true);
  for (const role of ['admin','captain','member']) await scenario(390,role,true);
  await scenario(390,'chair',false);
  console.log('OA prediction management on Edge: bind/cancel, confirmation, 409 refresh, settlement correction, scoped navigation, 390/1280px.');
} finally {
  await browser.close();
}
