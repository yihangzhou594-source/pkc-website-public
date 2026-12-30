import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const {chromium}=createRequire(import.meta.url)(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const siteRoot=path.resolve(process.env.PKC_SHOP_TEST_SITE_ROOT||fileURLToPath(new URL('../site/',import.meta.url)));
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

const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}});
const key='sb-example-project-auth-token',pendingKey='pkc.shop.pending.v1';
const accountA=uuid(101),accountB=uuid(102),bearerA='synthetic-token-a',bearerB='synthetic-token-b';
const session=(id,token)=>JSON.stringify({access_token:token,refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,user:{id,is_anonymous:false}});
const page=await context.newPage();
let failOverview=true,failDetail=true,wrongDetail=false,malformed=null,guestMalformed=false,mode='lost',writes=[],detailCalls=0,spends=0,refunds=0,request=null;
const item={...product(1),stock_remaining:5,stock_total:5},other={...product(2),id:uuid(2),stock_remaining:2,state:'available',points_price:10};
const orders=[],ledger=[];let holdOverview=null;
const snapshot=()=>({season:'all-seasons',server_time:'2026-12-30T04:00:00Z',balance:100-spends*20+refunds*20,settings:settings(true),products:[item,other],orders:orders.map(o=>({...o,voucher:null})),ledger});
const orderFor=(req,status='pending_pickup')=>({id:uuid(500),request_id:req.p_request_id,product_id:req.p_product_id,product_name_zh:item.name_zh,product_name_en:item.name_en,points_price:req.p_expected_price,balance_after:80,status,redeemed_at:'2026-12-30T04:00:00Z',voucher:status==='pending_pickup'?voucher(3):null});
const changeAccount=(id,token)=>page.evaluate(({key,value})=>{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);dispatchEvent(new StorageEvent('storage',{key,newValue:value}));},{key,value:id?session(id,token):null});
try{
 await context.addInitScript(({key,value})=>{if(!localStorage.getItem(key))localStorage.setItem(key,value)},{key,value:session(accountA,bearerA)});
 await context.route('https://example-project.supabase.invalid/**',async route=>{
  const r=route.request(),url=new URL(r.url()),headers={'Access-Control-Allow-Origin':base,'Access-Control-Allow-Headers':'apikey, authorization, content-type, x-client-info','Access-Control-Allow-Methods':'GET,POST, OPTIONS'};
  const reply=(json,status=200)=>route.fulfill({json,status,headers});
  if(r.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const auth=r.headers().authorization;
  if(url.pathname==='/auth/v1/user')return reply({id:auth==='Bearer '+bearerB?accountB:accountA,is_anonymous:false});
  const name=url.pathname.split('/').pop();
  if(name==='pkc_points_shop_catalog')return reply({season:'all-seasons',settings:settings(false),products:guestMalformed?[null]:[]});
  if(name==='pkc_points_shop_overview'){
   if(holdOverview){const gate=holdOverview;holdOverview=null;gate.entered();await gate.release;}
   if(failOverview)return reply({message:'Synthetic unavailable'},503);
   if(auth==='Bearer '+bearerB)return reply({...snapshot(),balance:7,orders:[],ledger:[]});
   const next=snapshot();if(malformed==='product_null'){return reply({...next,balance:99999,products:[{...item,name_zh:'INVALID_SNAPSHOT_PRODUCT'},null]});}
   if(malformed==='quote'){return reply({...next,balance:99999,products:[{...item,name_en:'INVALID_SNAPSHOT_PRICE',points_price:'20',stock_remaining:0,state:'available'},other]});}
   if(malformed==='ledger'){return reply({...next,balance:99999,ledger:[{entry_id:'bad-ledger',occurred_at:'2026-12-30T04:00:00Z',source:'prediction_award',delta:'not-a-number',balance_after:99999}]});}
   if(malformed==='duplicate'){return reply({...next,balance:99999,products:[item,item]});}
   return reply(next);
  }
  if(name==='pkc_points_shop_order'){
   detailCalls++;if(failDetail)return reply({message:'Synthetic unavailable'},503);
   const args=r.postDataJSON(),found=orders.find(o=>o.id===args.p_order_id);assert(found);return reply(wrongDetail?{...found,id:uuid(999)}:found);
  }
  if(name==='pkc_points_shop_redeem_quoted_v1'){
   assert.equal(auth,'Bearer '+bearerA);const args=r.postDataJSON();writes.push(args);
   if(mode==='balance')return reply({code:'55000',message:'积分余额不足或钱包扣减失败'},400);
   if(mode==='quote')return reply({code:'40001',message:'商品价格或库存已变更，请刷新后重新核对'},400);
   if(mode==='unknown')return reply({message:'Synthetic unavailable'},503);
   assert.equal(mode,'lost');request=args;spends++;item.stock_remaining--;item.version++;orders.push(orderFor(args));ledger.unshift({entry_id:'synthetic',occurred_at:'2026-12-30T04:00:00Z',source:'shop_redemption',delta:-20,balance_after:80});return reply({message:'Synthetic lost ACK'},503);
  }
  return reply({message:'Unexpected fixture'},404);
 });
 // Avoid arbitrary outside traffic; all data and actions are synthesized locally.
 await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===base||u.hostname==='example-project.supabase.invalid')return r.fallback();return r.abort()});
 await page.goto(base+'/points-shop.html');
 await page.locator('#shopStatus[role=alert]').waitFor({state:'visible',timeout:7000});
 assert.equal(await page.locator('#shopAccount').isVisible(),false);assert.equal(await page.locator('#shopGuest').isVisible(),false);
 failOverview=false;await page.locator('#shopRefresh').click();await page.getByText('100',{exact:true}).first().waitFor();
 const itemCard=page.locator('.shop-product').filter({has:page.getByRole('heading',{name:item.name_zh,exact:true})}),dialog=page.locator('#shopConfirmDialog');
 const accessibilityIssues=[];
 const inspectContrast=await page.evaluate(()=>{const lum=rgb=>rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);const ratio=(fg,bg)=>{let a=lum(fg),b=lum(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};const color=el=>getComputedStyle(el).color.match(/\d+/g).slice(0,3).map(Number);return [ratio(color(document.querySelector('.shop-eyebrow')),[255,255,255]),ratio(color(document.querySelector('.shop-placeholder')),[238,242,246])];});if(inspectContrast.some(x=>x<4.5))accessibilityIssues.push('small-text contrast '+inspectContrast.map(x=>x.toFixed(2)));
 const description=await itemCard.getByRole('button').evaluate(e=>(e.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' '));if(!description.includes(item.name_zh))accessibilityIssues.push('product action lacks exact item description');
 // Reject the entire malformed 200 snapshot before altering any previously verified balance or catalog.
 malformed='product_null';await page.locator('#shopRefresh').click();await page.locator('#shopStatus').getByText(/商城回复数据异常/).waitFor({timeout:5000});assert.equal(await page.locator('#shopBalance').textContent(),'100');assert(!((await page.locator('main').textContent()).includes('INVALID_SNAPSHOT_PRODUCT')));assert(await itemCard.getByRole('button').isDisabled());
 malformed=null;await page.locator('#shopRefresh').click();await itemCard.getByRole('button',{name:'立即兑换'}).waitFor();
 malformed='duplicate';await page.locator('#shopRefresh').click();await page.locator('#shopStatus').getByText(/商城回复数据异常/).waitFor();assert.equal(await page.locator('.shop-product').count(),2);assert.equal(await page.locator('#shopBalance').textContent(),'100');malformed=null;await page.locator('#shopRefresh').click();await itemCard.getByRole('button',{name:'立即兑换'}).waitFor();

 // Failed refresh retains the balance but disallows a new quoted purchase.
 failOverview=true;await page.locator('#shopRefresh').click();await page.locator('#shopStatus[role=alert]').waitFor();assert.equal(await page.locator('#shopBalance').textContent(),'100');assert(await itemCard.getByRole('button').isDisabled());
 failOverview=false;await page.locator('#shopRefresh').click();await itemCard.getByRole('button',{name:'立即兑换'}).waitFor();
 // English maps the actual backend rejection, not generic error. A definitive failure never creates a pending request.
 await page.setViewportSize({width:1280,height:900});await page.locator('#shopLangToggle').click();await page.getByRole('heading',{name:'Points Shop',exact:true}).first().waitFor();for(const bad of ['quote','ledger']){malformed=bad;await page.locator('#shopRefresh').click();await page.locator('#shopStatus').getByText(/Invalid Points Shop response/).waitFor();assert.equal(await page.locator('#shopBalance').textContent(),'100');assert(!((await page.locator('main').textContent()).includes('INVALID_SNAPSHOT_PRICE')));assert(await page.locator('.shop-product').filter({hasText:item.name_en}).getByRole('button').isDisabled());malformed=null;await page.locator('#shopRefresh').click();await page.locator('.shop-product').filter({hasText:item.name_en}).getByRole('button',{name:'Redeem'}).waitFor();}mode='balance';await page.locator('.shop-product').filter({hasText:item.name_en}).getByRole('button',{name:'Redeem'}).click();if(await dialog.locator('.shop-dialog-close').getAttribute('aria-label')!=='Close')accessibilityIssues.push('English dialog close label remains Chinese');await dialog.getByRole('button',{name:'Confirm',exact:true}).click();await page.locator('#shopStatus').getByText('Not enough points.',{exact:false}).waitFor();const focusAfterReject=await page.evaluate(()=>({tag:document.activeElement.tagName,id:document.activeElement.id,product:document.activeElement.dataset.productId}));if(focusAfterReject.id!=='shopRefresh'&&focusAfterReject.product!==item.id)accessibilityIssues.push('focus lost after async redemption error '+JSON.stringify(focusAfterReject));assert.equal(spends,0);assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),null);
 await page.setViewportSize({width:390,height:844});await page.locator('#shopLangToggle').click();await page.getByRole('heading',{name:'积分商城',exact:true}).first().waitFor();mode='lost';await itemCard.getByRole('button',{name:'立即兑换'}).click();if(await dialog.locator('.shop-dialog-close').getAttribute('aria-label')!=='关闭')accessibilityIssues.push('Chinese dialog close label incorrect');await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();await page.locator('#shopConfirmStatus[role=alert]').waitFor();assert.equal(spends,1);
 const stored=await page.evaluate(k=>sessionStorage.getItem(k),pendingKey);assert(stored&&stored.includes(request.p_request_id));assert(!stored.includes(accountA)&&!stored.includes(bearerA)&&!stored.includes(voucher(3))&&!stored.includes('商品')&&!stored.includes(uuid(500)));
 // A matching order next to a corrupt ledger is not accepted as a verified whole snapshot. The opaque recovery key remains.
 await dialog.getByRole('button',{name:'取消',exact:true}).click();malformed='ledger';await page.locator('#shopRefresh').click();await page.locator('#shopStatus').getByText(/商城回复数据异常/).waitFor();assert.equal(await page.locator('#shopBalance').textContent(),'100');assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),stored);assert.equal(spends,1);assert.equal(writes.length,2);malformed=null;

 // Full document reload: authoritative matching order is explicitly reconciled, without a second write.
 await page.reload();await page.locator('#shopStatus').getByText(/上次兑换已确认/).waitFor();assert.equal(spends,1);assert.equal(writes.length,2);assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),null);const ord=page.locator('.shop-order').filter({hasText:item.name_zh});
 await ord.getByRole('button',{name:'重试'}).waitFor();const orderDescription=await ord.getByRole('button',{name:'重试'}).evaluate(e=>(e.getAttribute('aria-describedby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' '));if(!orderDescription.includes(item.name_zh)||!orderDescription.includes('订单'))accessibilityIssues.push('order action lacks exact order description');failDetail=false;await ord.getByRole('button',{name:'重试'}).click();await ord.locator('code').getByText(voucher(3),{exact:true}).waitFor();assert.equal(detailCalls,2,'one retry must perform one fresh read');
 // Wrong-order payload is rejected; then a real terminal cancellation returned by the owner-detail RPC removes the old voucher and makes balance stale.
 await ord.getByRole('button',{name:'收起订单详情'}).click();wrongDetail=true;await ord.getByRole('button',{name:'查看订单详情'}).click();await ord.getByRole('button',{name:'重试'}).waitFor();assert.equal(await ord.locator('code').count(),0);wrongDetail=false;
 orders[0]={...orders[0],status:'cancelled',voucher:null,cancel_reason:'Synthetic committee cancellation',refund_balance_after:100,cancelled_at:'2026-12-30T04:02:00Z'};refunds++;item.stock_remaining++;item.version++;ledger.unshift({entry_id:'synthetic-refund',occurred_at:'2026-12-30T04:02:00Z',source:'shop_refund',delta:20,balance_after:100});
 await ord.getByRole('button',{name:'重试'}).click();await ord.getByText(/订单已取消/).waitFor();assert.equal(await ord.locator('code').count(),0);assert(await itemCard.getByRole('button').isDisabled());assert.equal(await page.locator('#shopPendingCount').textContent(),'0');
 await page.locator('#shopRefresh').click();await page.locator('#shopBalance').getByText('100',{exact:true}).waitFor();await page.locator('#shopLedger').getByText('订单取消退还积分',{exact:true}).waitFor();assert.equal(spends,1);assert.equal(refunds,1);

 // A genuinely uncertain request may be explicitly reconciled/retried with exactly the original quote after reload.
 mode='unknown';await itemCard.getByRole('button',{name:'立即兑换'}).click();await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();await page.locator('#shopConfirmStatus[role=alert]').waitFor();const previous=writes.at(-1);item.version++;item.points_price=25;
 await page.reload();await page.getByRole('button',{name:'重试原兑换'}).waitFor();assert(await page.locator('.shop-product').filter({hasText:other.name_zh}).getByRole('button').isDisabled(),'unconfirmed request pauses all new redemptions');assert.equal(writes.length,3,'reload never purchases');mode='quote';await page.getByRole('button',{name:'重试原兑换'}).click();let enterOverview,releaseOverview;const enteredOverview=new Promise(r=>enterOverview=r),releaseGate=new Promise(r=>releaseOverview=r);holdOverview={entered:enterOverview,release:releaseGate};await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();try{await Promise.race([enteredOverview,new Promise((_,r)=>setTimeout(()=>r(Error('overview not requested after definitive failure')),5000))]);await dialog.waitFor({state:'hidden'});await page.locator('#shopLangToggle').focus();}finally{releaseOverview();}await page.locator('#shopStatus').getByText(/商品价格或库存已变更/).waitFor();assert.equal(await page.evaluate(()=>document.activeElement.id),'shopLangToggle','async rerender must not steal new user focus');assert.deepEqual(writes.at(-1),previous);assert.equal(spends,1);assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),null);
 // Account switch removes the old same-tab pending state and private voucher. No background retry occurs.
 mode='unknown';await itemCard.getByRole('button',{name:'立即兑换'}).click();await dialog.getByRole('button',{name:'确认兑换',exact:true}).click();await page.locator('#shopConfirmStatus[role=alert]').waitFor();const lastCount=writes.length;await changeAccount(accountB,bearerB);await page.locator('#shopBalance').getByText('7',{exact:true}).waitFor();assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),null);assert.equal(await page.locator('code').count(),0);assert.equal(writes.length,lastCount);guestMalformed=true;await changeAccount(null,null);await page.locator('#shopGuest').waitFor({state:'visible'});await page.locator('#shopCatalogStatus').getByText(/商城回复数据异常/).waitFor();assert.equal(await page.locator('.shop-product').count(),0);assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),pendingKey),null);assert.equal(await page.locator('#shopAccount').isVisible(),false);
 assert.deepEqual(accessibilityIssues,[]);
 console.log('Edge shop recovery: atomic malformed 200 rejection (product/null/quote/duplicate/ledger), retained valid snapshot and pending key, guest rejects malformed catalog, visible initial failure, stale block, bilingual known rejection, lost ACK full reload, single detail retry, mismatched detail rejected, terminal cancellation + refund, exact quote retry, private account switch/logout, no duplicate spend.');
}finally{await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));}
