import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const siteRoot=path.resolve(fileURLToPath(new URL('../site/',import.meta.url)));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
    const requested=pathname==='/'?'/index.html':pathname;
    const target=path.resolve(siteRoot,'.'+requested);
    if(!target.startsWith(siteRoot+path.sep))throw new Error('outside');
    if(!(await stat(target)).isFile())throw new Error('missing');
    res.writeHead(200,{'Content-Type':mime[path.extname(target).toLowerCase()]||'application/octet-stream','Cache-Control':'no-store'});
    res.end(await readFile(target));
  }catch{res.writeHead(404,{'Content-Type':'text/plain'});res.end('not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;

const uuid=n=>'c0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const voucher=n=>'PKC1'+String(n).repeat(64).slice(0,64).toUpperCase();
const settings=(enabled=true)=>({store_enabled:enabled,state:enabled?'open':'closed',redemption_opens_at:'2026-12-20T04:00:00.000Z',redemption_closes_at:'2027-01-15T16:00:00.000Z',version:2,updated_at:'2026-12-28T01:00:00.000Z'});
const product=n=>({id:uuid(n),name_zh:'合成纪念徽章 '+n,name_en:'Synthetic badge '+n,description_zh:'本地合成测试商品，不是正式商品。',description_en:'Local synthetic test item, not a real product.',image_url:null,points_price:n===1?20:120,stock_total:2,stock_remaining:n===1?1:0,available_from:null,available_until:null,is_active:true,version:1,updated_at:'2026-12-28T01:00:00.000Z',state:n===1?'available':'sold_out'});

async function initPage(browser,{width,signedIn,rpc}){
  const context=await browser.newContext({viewport:{width,height:900},permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error));
  await page.exposeFunction('__shopTestRpc',rpc);
  await page.addInitScript(signedIn=>{
    window.__PKC_POINTS_SHOP_TEST_CLIENT__={signedIn,rpc:(name,args)=>window.__shopTestRpc(name,args)};
  },signedIn);
  await page.goto(base+'/points-shop.html');
  return {context,page,errors};
}

const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  // Real fetch code with intercepted synthetic transport: guests must reach
  // the public catalog and logged-out users must never regain old private data.
  {
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    const page=await context.newPage(),calls=[];
    const closed={season:'all-seasons',settings:settings(false),products:[]};
    const rpcUrl='https://example-project.supabase.invalid/rest/v1/rpc/';
    let releaseOverview;
    const waitingOverview=new Promise(resolve=>{releaseOverview=resolve});
    await page.route(rpcUrl+'**',async route=>{
      const request=route.request();
      const headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey, authorization, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
      const name=new URL(request.url()).pathname.split('/').pop();
      const requestHeaders=await request.allHeaders();
      calls.push({name,authorized:requestHeaders.authorization==='Bearer synthetic-only-token'});
      if(name==='pkc_points_shop_catalog')return route.fulfill({json:closed,headers});
      if(name==='pkc_points_shop_overview'){
        await waitingOverview;
        return route.fulfill({json:{...closed,balance:98765,orders:[],ledger:[]},headers});
      }
      throw new Error('Unexpected transport RPC '+name);
    });
    try{
      await page.goto(base+'/points-shop.html');
      await page.getByText('即将开放',{exact:true}).filter({visible:true}).waitFor({timeout:5000});
      assert.deepEqual(calls,[{name:'pkc_points_shop_catalog',authorized:false}],'guest calls public catalog');
      await page.evaluate(()=>{window.__shopNavMutations=0;const nav=document.querySelector('header.site-header');new MutationObserver(r=>window.__shopNavMutations+=r.filter(x=>x.type==='childList').length).observe(nav,{childList:true,subtree:true});});
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(()=>window.__shopNavMutations),0,'quiescent navigation must not schedule endless mutations');
      await page.evaluate(()=>{
        const key='sb-example-project-auth-token';
        const value=JSON.stringify({access_token:'synthetic-only-token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Date.now()/1000+3600,user:{is_anonymous:false,id:'synthetic'}});
        localStorage.setItem(key,value);dispatchEvent(new StorageEvent('storage',{key,newValue:value}));
      });
      await page.waitForFunction(()=>document.querySelector('#shopStatus').textContent.includes('正在读取'));
      await page.evaluate(()=>{const key='sb-example-project-auth-token';localStorage.removeItem(key);dispatchEvent(new StorageEvent('storage',{key,newValue:null}));});
      assert.equal(await page.locator('#shopOrdersSection').isVisible(),false);
      releaseOverview();
      await page.waitForTimeout(250);
      assert.equal(await page.locator('#shopOrdersSection').isVisible(),false,'late signed-in response cannot reopen private UI');
      assert(!(await page.locator('main').textContent()).includes('98765'),'late private balance must not enter DOM');
      assert(calls.some(c=>c.name==='pkc_points_shop_overview'&&c.authorized));
    }finally{releaseOverview();await context.close();}
  }
  for(const width of [390,1280]){
    const closed={season:'all-seasons',settings:settings(false),products:[]};
    const guest=await initPage(browser,{width,signedIn:false,rpc:async name=>{
      assert.equal(name,'pkc_points_shop_catalog');return structuredClone(closed);
    }});
    try{
      await guest.page.getByRole('heading',{name:'积分商城',exact:true}).first().waitFor();
      await guest.page.getByText('即将开放',{exact:true}).filter({visible:true}).waitFor();
      const mainText=await guest.page.locator('main').textContent();
      assert(mainText.includes('跨赛季累计积分'));
      assert(mainText.includes('竞猜获得的积分随有效赛果自动入账，也可兑换可用商品'));
      assert(!mainText.includes('不再上新')&&!mainText.includes('No new items'));
      assert(mainText.includes('不收现金'));
      assert.equal(await guest.page.locator('header.site-header a[href="/points-shop.html"]').count(),2);
      assert.equal(await guest.page.locator('header.site-header a[href="/points-shop.html"][aria-current="page"]').count(),2);
      if(width===390){
        await guest.page.getByRole('button',{name:'导航菜单'}).click();
        await guest.page.locator('[data-pkc-mobile-links] a[href="/points-shop.html"]').filter({visible:true}).waitFor();
      }
      await guest.page.locator('#shopLangToggle').click();
      await guest.page.getByRole('heading',{name:'Points Shop',exact:true}).first().waitFor();
      await guest.page.getByText('Opening soon',{exact:true}).filter({visible:true}).waitFor();
      assert.equal(await guest.page.locator('header.site-header a[href="/points-shop.html"]').first().textContent(),'Points Shop');
      assert.equal(await guest.page.locator('.shop-quick-links').isVisible(),false);
      assert.equal(await guest.page.locator('#shopWindow').isVisible(),true);
      assert(await guest.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(guest.errors.length,0);
    }finally{await guest.context.close();}
  }

  for(const width of [390,1280]){
    let overview={
      season:'all-seasons',server_time:'2026-12-28T04:00:00.000Z',balance:100,settings:settings(true),
      products:[
        product(1),
        product(2),
        {...product(3),id:uuid(3),name_zh:'未定价测试品',name_en:'Unpriced test item',points_price:null,points_price_display:null,stock_total:1,stock_remaining:1,state:'unpriced'},
        {...product(4),id:uuid(4),name_zh:'已下架测试品',name_en:'Offline test item',state:'offline',is_active:false,stock_total:1,stock_remaining:1}
      ],
      ledger:[
        {entry_id:'legacy-2',occurred_at:'2026-10-02T04:00:00.000Z',source:'stake',delta:-50,balance_after:100},
        {entry_id:'legacy-1',occurred_at:'2026-10-01T04:00:00.000Z',source:'opening_group_points',delta:150,balance_after:150}
      ],
      orders:[{id:uuid(50),request_id:uuid(60),product_id:uuid(1),product_name_zh:'既有待领取测试品',product_name_en:'Existing pending test item',product_description_zh:'既有订单',product_description_en:'Existing order',product_image_url:null,points_price:20,balance_after:80,status:'pending_pickup',redeemed_at:'2026-12-27T04:00:00.000Z',status_updated_at:'2026-12-27T04:00:00.000Z',picked_up_at:null,picked_up_by_label:null,cancelled_at:null,cancel_reason:null,refund_balance_after:null}]
    };
    const redeemCalls=[],firstGate=Promise.withResolvers(),firstEntered=Promise.withResolvers();
    const rpc=async(name,args)=>{
      if(name==='pkc_points_shop_overview')return structuredClone(overview);
      if(name==='pkc_points_shop_order'){
        const order=overview.orders.find(item=>item.id===args.p_order_id);assert(order);
        return {...structuredClone(order),voucher:order.status==='pending_pickup'?(order.id===uuid(70)?voucher(2):voucher(1)):null};
      }
      if(name==='pkc_points_shop_redeem_quoted_v1'){
        redeemCalls.push(structuredClone(args));
        if(redeemCalls.length===1){firstEntered.resolve();await firstGate.promise;throw new Error('合成临时故障');}
        const item=overview.products.find(product=>product.id===args.p_product_id);assert(item);
        assert.equal(item.stock_remaining,1);assert(overview.balance>=item.points_price);assert.equal(args.p_expected_price,item.points_price);assert.equal(args.p_expected_version,item.version);
        overview.balance-=item.points_price;item.stock_remaining-=1;item.version++;item.state='sold_out';
        const order={id:uuid(70),request_id:args.p_request_id,product_id:item.id,product_name_zh:item.name_zh,product_name_en:item.name_en,product_description_zh:item.description_zh,product_description_en:item.description_en,product_image_url:null,points_price:item.points_price,balance_after:overview.balance,status:'pending_pickup',redeemed_at:'2026-12-28T04:00:00.000Z',status_updated_at:'2026-12-28T04:00:00.000Z',picked_up_at:null,picked_up_by_label:null,cancelled_at:null,cancel_reason:null,refund_balance_after:null};
        overview.orders.unshift(order);
        overview.ledger.unshift({entry_id:'shop-order-70',occurred_at:order.redeemed_at,source:'shop_redemption',delta:-item.points_price,balance_after:overview.balance});
        return {...structuredClone(order),voucher:voucher(2)};
      }
      throw new Error('Unexpected RPC '+name);
    };
    const session=await initPage(browser,{width,signedIn:true,rpc});
    try{
      const page=session.page;
      await page.getByText('100',{exact:true}).first().waitFor();
      assert.equal(await page.locator('#shopBalance').textContent(),'100');
      assert.equal(await page.locator('#shopPendingCount').textContent(),'1');
      const quick=page.locator('.shop-quick-links');
      await quick.getByRole('link',{name:'我的订单'}).click();
      assert.equal(new URL(page.url()).hash,'#shopOrdersSection');
      await quick.getByRole('link',{name:'积分流水'}).click();
      assert.equal(new URL(page.url()).hash,'#shopLedgerSection');
      await quick.getByRole('link',{name:'查看商品'}).click();
      assert.equal(new URL(page.url()).hash,'#shopProductsSection');
      assert(await page.locator('#shopWindow').isVisible());
      const available=page.locator('.shop-product').filter({hasText:'合成纪念徽章 1'});
      await available.getByRole('button',{name:'立即兑换'}).waitFor();
      const soldOut=page.locator('.shop-product').filter({hasText:'合成纪念徽章 2'});
      assert(await soldOut.getByRole('button',{name:'库存不足'}).isDisabled());
      const unpriced=page.locator('.shop-product').filter({hasText:'未定价测试品'});
      assert(await unpriced.getByRole('button',{name:'未定价'}).isDisabled());
      const offline=page.locator('.shop-product').filter({hasText:'已下架测试品'});
      assert(await offline.getByRole('button',{name:'已下架'}).isDisabled());

      const existing=page.locator('.shop-order').filter({hasText:'既有待领取测试品'});
      await existing.getByRole('button',{name:'查看订单详情'}).click();
      await existing.locator('code').getByText(voucher(1),{exact:true}).waitFor();
      await existing.getByRole('button',{name:'复制凭证'}).click();
      await existing.getByRole('button',{name:'已复制'}).waitFor();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),voucher(1));
      await existing.getByRole('button',{name:'收起订单详情'}).click();
      assert.equal(await existing.locator('code').count(),0);

      await available.getByRole('button',{name:'立即兑换'}).focus();await page.keyboard.press('Enter');
      const dialog=page.locator('#shopConfirmDialog');
      await dialog.getByRole('heading',{name:'确认兑换'}).waitFor();
      await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();
      await firstEntered.promise;
      assert.equal(await page.locator('#shopConfirmStatus').getAttribute('data-feedback'),'pending');
      await page.keyboard.press('Escape');
      assert(await dialog.isVisible(),'may not close a redemption with a pending server response');
      assert(await dialog.getByRole('button',{name:'取消',exact:true}).isDisabled(),'pending order cannot be abandoned and restarted with a different idempotency key');
      firstGate.resolve();
      await page.locator('#shopConfirmStatus').getByText(/无法确认兑换结果/).waitFor();
      assert.equal(await page.locator('#shopConfirmStatus').getAttribute('role'),'alert');
      assert(await dialog.getByRole('button',{name:'确认兑换',exact:true}).isEnabled());
      await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();
      await dialog.waitFor({state:'hidden'});
      assert.equal(redeemCalls.length,2);
      assert.equal(redeemCalls[0].p_request_id,redeemCalls[1].p_request_id);
      assert.equal(redeemCalls[0].p_product_id,uuid(1));
      await page.getByText('80',{exact:true}).first().waitFor();
      assert.equal(await page.locator('#shopBalance').textContent(),'80');
      const fresh=page.locator('.shop-order').filter({hasText:'合成纪念徽章 1'}).first();
      await fresh.locator('code').getByText(voucher(2),{exact:true}).waitFor();
      await page.getByRole('status').filter({hasText:'兑换成功'}).waitFor();
      assert.equal(await page.locator('#shopStatus').getAttribute('data-feedback'),'success');
      await page.waitForFunction(()=>document.activeElement.id==='shopRefresh'||Boolean(document.activeElement.dataset.productId)||Boolean(document.activeElement.closest('.shop-order')),{},{timeout:1500}).catch(()=>{throw Error('keyboard focus failed after successful redemption')});

      const expensive=page.locator('.shop-product').filter({hasText:'合成纪念徽章 2'});
      assert(await expensive.getByRole('button',{name:'库存不足'}).isDisabled());
      const ledgerText=await page.locator('#shopLedger').textContent();
      for(const value of ['小组赛期初积分','竞猜投入','积分商城兑换','+150 分','-50 分','-20 分'])assert(ledgerText.includes(value),'missing ledger label '+value);

      await page.locator('#shopLangToggle').click();
      await page.getByRole('heading',{name:'Points Shop',exact:true}).first().waitFor();
      const englishMain=await page.locator('main').textContent();
      for(const value of ['Points carry across seasons','no cash','Synthetic badge 1','Out of stock','Opening group-stage points','Points Shop redemption'])assert(englishMain.includes(value),'missing English UI '+value);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.equal(session.errors.length,0);
    }finally{await session.context.close();}
  }
  console.log('Edge 390/1280: guest empty/catalog/language/header entry; signed-in balance, ledger, product states, confirmation retry idempotency, voucher detail/copy, order state and bilingual rendering passed.');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
