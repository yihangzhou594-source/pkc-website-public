import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const origin='https://oa.pkc.example.invalid';
const browser=await chromium.launch({channel:'msedge',headless:true});
const orderPending='b0000000-0000-4000-8000-000000000001';
const orderPicked='b0000000-0000-4000-8000-000000000002';
const token='PKC1'+'A'.repeat(64);
const openSidebar=async page=>{
  const toggle=page.locator('#navToggle');await toggle.waitFor({state:'visible'});
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
};

async function scenario(width,role,enabled,race=false){
  const context=await browser.newContext({viewport:{width,height:950}});
  const page=await context.newPage();
  page.on('dialog',dialog=>dialog.accept());
  const user={id:role==='chair'?'a0000000-0000-4000-8000-000000000001':'a0000000-0000-4000-8000-000000000002',alias:'合成'+role,role,enabled:true,version:1};
  const dashboard={user,pointsShopEnabled:enabled,predictionsEnabled:false,formalEnabled:false,teams:[],matches:[],documents:[],people:[],invites:[]};
  const now='2026-12-28T04:00:00.000Z';
  let settings={store_enabled:false,state:'closed',redemption_opens_at:null,redemption_closes_at:null,version:1,updated_at:now};
  let products=[],orders=[
    {id:orderPending,user_id:'d0000000-0000-4000-8000-000000000001',product_id:'c0000000-0000-4000-8000-000000000001',product_name_zh:'合成纪念徽章',product_name_en:'Synthetic badge',points_price:20,balance_after:80,status:'pending_pickup',redeemed_at:now,status_updated_at:now,picked_up_at:null,picked_up_by_label:null,cancelled_at:null,cancel_reason:null,refund_balance_after:null},
    {id:orderPicked,user_id:'d0000000-0000-4000-8000-000000000002',product_id:'c0000000-0000-4000-8000-000000000001',product_name_zh:'合成纪念徽章',product_name_en:'Synthetic badge',points_price:20,balance_after:80,status:'picked_up',redeemed_at:now,status_updated_at:now,picked_up_at:now,picked_up_by_label:'合成主席',cancelled_at:null,cancel_reason:null,refund_balance_after:null}
  ];
  let audits=[{id:1,action:'settings.updated',actor_id:user.id,actor_label:user.alias,target_type:'settings',target_id:'singleton',details:{},created_at:now}];
  const writes=[],reads=[];
  let holdPending=null,holdVerify=null,holdDashboard=null,mutationMode=null,failDashboard=false;
  const invalidToken='PKC1'+'B'.repeat(64);
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/session'||url.pathname==='/api/dashboard')return route.fulfill({json:dashboard});
    if(url.pathname==='/api/points-shop/dashboard'){
      assert.equal(request.method(),'GET');reads.push(url.searchParams.get('status')||'');
      const status=url.searchParams.get('status');
      if(failDashboard)return route.fulfill({status:503,json:{message:'Synthetic refresh failure'}});
      if(holdDashboard){const gate=holdDashboard;holdDashboard=null;await gate.promise;return route.fulfill({status:401,json:{message:'Old view request'}});}
      if(status==='pending_pickup'&&holdPending)await holdPending.promise;
      return route.fulfill({json:{server_time:now,settings,products,orders:status?orders.filter(o=>o.status===status):orders,audits}});
    }
    if(url.pathname==='/api/points-shop/settings'){
      const body=request.postDataJSON();writes.push({path:url.pathname,body});
      if(mutationMode==='malformed')return route.fulfill({body:'not json',status:200,contentType:'text/plain'});
      settings={...settings,store_enabled:body.store_enabled,redemption_opens_at:body.redemption_opens_at,redemption_closes_at:body.redemption_closes_at,version:settings.version+1,state:body.store_enabled?'open':'closed',updated_at:now};
      audits.unshift({id:audits.length+1,action:'settings.updated',actor_id:user.id,actor_label:user.alias,target_type:'settings',target_id:'singleton',details:{},created_at:now});
      if(mutationMode==='refresh-fails')failDashboard=true;
      return route.fulfill({json:settings});
    }
    if(url.pathname==='/api/points-shop/product'){
      const body=request.postDataJSON();writes.push({path:url.pathname,body});
      if(body.id){
        const index=products.findIndex(item=>item.id===body.id);assert(index>=0);assert.equal(body.version,products[index].version);
        products[index]={...products[index],...body,version:body.version+1,state:body.is_active?'available':body.points_price==null?'unpriced':'offline',updated_at:now};
        return route.fulfill({json:products[index]});
      }
      const saved={...body,id:'c0000000-0000-4000-8000-000000000003',version:1,state:body.is_active?'available':'offline',updated_at:now};
      products.push(saved);return route.fulfill({json:saved});
    }
    if(url.pathname==='/api/points-shop/verify'){
      const body=request.postDataJSON();writes.push({path:url.pathname,body});
      if(body.token!==token)return route.fulfill({status:404,json:{message:'核销凭证无效。'}});
      if(holdVerify)await holdVerify.promise;
      return route.fulfill({json:{...orders[0],status:'pending_pickup'}});
    }
    if(url.pathname==='/api/points-shop/pickup'){
      const body=request.postDataJSON();writes.push({path:url.pathname,body});
      assert.equal(body.token,token);orders[0]={...orders[0],status:'picked_up',picked_up_at:now,picked_up_by_label:user.alias};
      return route.fulfill({json:orders[0]});
    }
    if(url.pathname==='/api/points-shop/cancel'){
      const body=request.postDataJSON();writes.push({path:url.pathname,body});
      assert.match(body.request_id,/^[0-9a-f-]{36}$/);assert.equal(body.reason,'合成取消退款');
      orders[0]={...orders[0],status:'cancelled',cancelled_at:now,cancel_reason:body.reason,refund_balance_after:100};
      return route.fulfill({json:orders[0]});
    }
    if(!['/','/index.html','/app.css','/app.js','/event.js','/prediction-admin.js','/points-shop-admin.js','/eligibility-review.js'].includes(url.pathname))return route.fulfill({status:404});
    const pathname=url.pathname==='/'?'/index.html':url.pathname;
    const contentType=pathname.endsWith('.js')?'text/javascript; charset=utf-8':pathname.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8';
    return route.fulfill({body:await readFile(new URL('public'+pathname,import.meta.url)),contentType});
  });
  try{
    await page.goto(origin+'/');
    await openSidebar(page);
    const nav=page.getByRole('navigation');
    await nav.getByRole('button',{name:'工作台',exact:true}).waitFor();
    const entry=nav.getByRole('button',{name:'积分商城管理',exact:true});
    if(role==='captain'||!enabled){
      assert.equal(await entry.count(),0);assert.equal(reads.length,0);return;
    }
    await entry.click();
    await page.getByRole('heading',{name:'积分商城管理',exact:true}).waitFor();
    await page.getByText(/当前状态：商城关闭/).waitFor();

    if(race){
      const verifyInput=page.getByLabel('一次性核销凭证'),verifyButton=page.getByRole('button',{name:'核验凭证',exact:true});
      const pickup=page.getByRole('button',{name:'确认已实际交付并标记已领取'});
      await verifyInput.fill(token);await verifyButton.click();await pickup.waitFor();
      await verifyInput.fill(invalidToken);
      assert.equal(await pickup.count(),0,'changing verified token immediately removes pickup');
      await verifyButton.click();await page.getByRole('status').getByText('核销凭证无效。').waitFor();
      assert.equal(await pickup.count(),0,'failed verification cannot preserve a prior token');
      assert.equal(writes.filter(w=>w.path.endsWith('/pickup')).length,0);
      holdVerify=Promise.withResolvers();
      await verifyInput.fill(token);await verifyButton.click();
      await page.waitForFunction(()=>document.activeElement!==null);
      await verifyInput.fill(invalidToken);holdVerify.resolve();holdVerify=null;
      await page.waitForTimeout(100);
      assert.equal(await pickup.count(),0,'late verification for old token is ignored');
      const create=page.locator('details.shop-create');
      await create.locator('summary').click();
      await create.getByLabel('中文名称').fill('未保存草稿');
      const filter=page.getByLabel('订单状态筛选');
      holdPending=Promise.withResolvers();await filter.selectOption('pending_pickup');
      await filter.selectOption('picked_up');
      await page.getByText(/已领取 · 订单/).waitFor();
      holdPending.resolve();holdPending=null;
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.shop-order-row').count(),1);
      assert.match(await page.locator('.shop-order-row').textContent(),/已领取/);
      assert.equal(await create.getByLabel('中文名称').inputValue(),'未保存草稿','filter read preserves product drafts');
      const settingsForm=page.getByRole('form',{name:'保存商城总开关'});
      mutationMode='malformed';
      await settingsForm.getByRole('button',{name:'保存商城设置'}).click();
      await page.getByRole('status').getByText(/回复格式|不能确认/).waitFor();
      assert.equal(await page.getByRole('status').getByText('商城设置已保存。').count(),0);
      await page.getByRole('button',{name:'刷新',exact:true}).click();
      await page.getByText(/当前状态：商城关闭/).waitFor();
      await filter.selectOption('pending_pickup');
      await page.getByText(/待领取 · 订单/).waitFor();
      mutationMode='refresh-fails';
      await settingsForm.getByRole('button',{name:'保存商城设置'}).click();
      await page.getByRole('status').getByText(/已收到.*刷新失败/).waitFor();
      assert.equal(await page.locator('.shop-order-row').count(),0,'refresh failure invalidates stale refund controls');
      failDashboard=false;
      holdDashboard=Promise.withResolvers();const old=holdDashboard;
      await page.getByRole('button',{name:'刷新',exact:true}).click();
      await nav.getByRole('button',{name:'工作台',exact:true}).click();
      old.resolve();await page.waitForTimeout(100);
      assert.equal(await page.getByRole('heading',{name:'赛事工作台',exact:true}).count(),0,'late 401 from detached shop view must not clear current view');
      return;
    }

    const settingsForm=page.getByRole('form',{name:'保存商城总开关'});
    await settingsForm.getByLabel('开启积分兑换').check();
    await settingsForm.getByLabel('兑换开始时间（香港时间，可留空）').fill('2026-12-20T12:00');
    await settingsForm.getByLabel('兑换结束时间（香港时间，可留空）').fill('2027-01-16T00:00');
    await settingsForm.getByRole('button',{name:'保存商城设置'}).click();
    await page.getByText(/当前状态：兑换开放中/).waitFor();
    assert.equal(writes[0].path,'/api/points-shop/settings');
    assert.deepEqual(writes[0].body,{version:1,store_enabled:true,redemption_opens_at:'2026-12-20T04:00:00.000Z',redemption_closes_at:'2027-01-15T16:00:00.000Z'});

    const create=page.locator('details').filter({hasText:'新建商品'});
    await create.locator('summary').click();
    const createForm=create.getByRole('form',{name:'新建商品'});
    await createForm.getByLabel('中文名称').fill('合成纪念徽章');
    await createForm.getByLabel('English name').fill('Synthetic badge');
    await createForm.getByLabel('中文简介').fill('不是正式商品');
    await createForm.getByLabel('English description').fill('Not a real item');
    await createForm.getByLabel('积分价格（留空即未定价）').fill('20');
    await createForm.getByLabel('库存总数').fill('3');
    await createForm.getByLabel('剩余库存').fill('3');
    await createForm.getByLabel('上架').check();
    await createForm.getByRole('button',{name:'创建商品'}).click();
    await page.getByRole('status').getByText('商品已创建，默认不会自动开启商城。').waitFor();
    assert.equal(writes[1].path,'/api/points-shop/product');
    assert.equal(writes[1].body.points_price,20);assert.equal(writes[1].body.stock_remaining,3);assert.equal(writes[1].body.is_active,true);

    const productDetails=page.locator('details.shop-product').filter({hasText:'合成纪念徽章'}).first();
    await productDetails.locator('summary').click();
    const edit=productDetails.getByRole('form',{name:'编辑商品 合成纪念徽章'});
    await edit.getByLabel('积分价格（留空即未定价）').fill('25');
    await edit.getByLabel('上架').uncheck();
    await edit.getByRole('button',{name:'保存商品'}).click();
    await page.getByRole('status').getByText('商品已保存，修改与价格/库存变化已留审计。').waitFor();
    assert.equal(writes[2].body.id,'c0000000-0000-4000-8000-000000000003');
    assert.equal(writes[2].body.version,1);assert.equal(writes[2].body.points_price,25);assert.equal(writes[2].body.is_active,false);

    const filter=page.getByLabel('订单状态筛选');
    await filter.selectOption('pending_pickup');
    await page.waitForFunction(()=>document.querySelectorAll('.shop-order-row').length===1);
    assert.equal(reads.at(-1),'pending_pickup');
    const pending=page.locator('.shop-order-row').filter({hasText:'待领取'});
    const cancelDetails=pending.locator('details').filter({hasText:'取消订单并退款'});
    await cancelDetails.locator('summary').click();
    const cancelForm=cancelDetails.getByRole('form',{name:'取消订单 b0000000'});
    await cancelForm.getByLabel('取消与退款原因').fill('合成取消退款');
    const cancelButton=cancelForm.getByRole('button',{name:'取消并退款'});
    assert(await cancelButton.isDisabled());
    await cancelForm.getByLabel('我确认原子退回积分与库存，保留订单和审计。').check();
    await cancelButton.click();
    await page.getByRole('status').getByText('订单已取消，积分与库存已补偿。').waitFor();
    assert.equal(writes.at(-1).path,'/api/points-shop/cancel');

    await filter.selectOption('');
    await page.getByLabel('一次性核销凭证').fill(token.slice(0,12)+' '+token.slice(12));
    await page.getByRole('form',{name:'核验一次性凭证'}).getByRole('button',{name:'核验凭证'}).click();
    await page.getByRole('heading',{name:'凭证有效 · 待确认实际交付'}).waitFor();
    assert.equal(writes.at(-1).path,'/api/points-shop/verify');assert.equal(writes.at(-1).body.token,token);
    await page.getByRole('button',{name:'确认已实际交付并标记已领取'}).click();
    await page.getByText('订单已标记为已领取，凭证已失效并留审计。').waitFor();
    assert.equal(writes.at(-1).path,'/api/points-shop/pickup');
    const text=await page.locator('main').textContent();
    assert(text.includes('最近审计'));assert(text.includes('订单与核销记录'));
    assert(!text.includes('server-only-synthetic-key'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }finally{await context.close();}
}

try{
  for(const width of [390,1280])await scenario(width,'chair',true);
  await scenario(390,'admin',true);
  await scenario(390,'captain',true);
  await scenario(390,'chair',false);
  await scenario(1280,'chair',true,true);
  console.log('OA points-shop management on Edge: 390/1280 chair, admin allowed, captain/disabled hidden, switch, create/edit product, order filter, cancellation, voucher preview/pickup and no overflow passed.');
}finally{
  await browser.close();
}
