import {requestTimeout} from './request-timeout.js';
import {SUPABASE_URL,SUPABASE_KEY} from './season2027/supabase-public.js';

import {SESSION_KEY as sessionKey,sessionSnapshot} from './season2027/main-session.js';
const testClient=window.__PKC_POINTS_SHOP_TEST_CLIENT__||null;
const $=id=>document.getElementById(id);
const el={
  guest:$('shopGuest'),account:$('shopAccount'),balance:$('shopBalance'),badge:$('shopAccountBadge'),
  pending:$('shopPendingCount'),picked:$('shopPickedCount'),status:$('shopStatus'),catalogStatus:$('shopCatalogStatus'),recovery:$('shopPendingRecovery'),
  window:$('shopWindow'),products:$('shopProducts'),empty:$('shopEmpty'),refresh:$('shopRefresh'),
  ordersSection:$('shopOrdersSection'),orders:$('shopOrders'),ledgerSection:$('shopLedgerSection'),ledger:$('shopLedger'),
  dialog:$('shopConfirmDialog'),confirmBody:$('shopConfirmBody'),confirmStatus:$('shopConfirmStatus'),
  confirmButtons:[$('shopConfirmSubmit'),$('shopConfirmSubmitEn')],
  langZh:$('shopLangZh'),langEn:$('shopLangEn')
};

let language=window.pkcLanguage?.get()||(()=>{const explicit=new URLSearchParams(location.search).get('lang');if(explicit==='zh'||explicit==='en')return explicit;try{return localStorage.getItem('hoks-language')==='en'?'en':'zh'}catch{return /^en/i.test(document.documentElement.lang)?'en':'zh'}})();
let catalog=null,overview=null,activeProduct=null,activeRequestId=null,autoOpenOrderId=null,loadRevision=0,overviewOwner=null,redeemingRequest=null;
const unresolvedRedemptions=new Map();
const pendingKey='pkc.shop.pending.v1';
let privateOwner=null,privateGeneration=0,ownerScope=null,overviewFresh=false;
let dialogFocusOrigin=null,shopWindowMode='loading';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validQuote=p=>p&&uuid(p.id)&&Number.isSafeInteger(p.version)&&p.version>0&&Number.isSafeInteger(p.points_price)&&p.points_price>0&&p.points_price<=10000000;
function dropStoredPending(){try{sessionStorage.removeItem(pendingKey);}catch{}}
function persistPending(){
  if(!ownerScope||privateOwner!==sessionIdentity())return;
  try{
    if(!unresolvedRedemptions.size){dropStoredPending();return;}
    // Same-tab only. No raw owner ID, token, voucher, order or product description.
    sessionStorage.setItem(pendingKey,JSON.stringify({scope:ownerScope,requests:[...unresolvedRedemptions.values()].map(({product,requestId})=>({requestId,id:product.id,version:product.version,points_price:product.points_price}))}));
  }catch{}
}
async function restorePending(owner,revision){
  let scope;try{scope=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('pkc-shop-pending-v1|'+owner))),b=>b.toString(16).padStart(2,'0')).join('');}catch{return;}
  if(revision!==loadRevision||privateOwner!==owner||sessionIdentity()!==owner)return;
  ownerScope=scope;
  try{
    const raw=sessionStorage.getItem(pendingKey);if(!raw)return;
    const value=JSON.parse(raw);
    if(value?.scope!==scope||!Array.isArray(value.requests)||value.requests.length>200||!value.requests.every(p=>validQuote(p)&&uuid(p.requestId))){dropStoredPending();return;}
    for(const p of value.requests)if(!unresolvedRedemptions.has(p.id))unresolvedRedemptions.set(p.id,{product:{id:p.id,version:p.version,points_price:p.points_price},requestId:p.requestId,owner});
  }catch{dropStoredPending();}
}
function forgetPending(productId){unresolvedRedemptions.delete(productId);persistPending();}
// Validate the entire response before replacing the last authoritative snapshot.
// Do not infer a price, stock, balance or delta from null/string coercions.
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const nonnegative=value=>Number.isSafeInteger(value)&&value>=0;
const timestamp=value=>typeof value==='string'&&value.length>0&&Number.isFinite(Date.parse(value));
const optionalTimestamp=value=>value===null||timestamp(value);
const optionalText=value=>value==null||typeof value==='string';
const label=value=>typeof value==='string'&&value.trim().length>0;
const unique=(values,key)=>new Set(values.map(key)).size===values.length;
const validWindow=(from,until)=>optionalTimestamp(from)&&optionalTimestamp(until)&&(from===null||until===null||Date.parse(from)<Date.parse(until));
function validSettings(settings){
  return record(settings)&&typeof settings.store_enabled==='boolean'&&['closed','scheduled','ended','open'].includes(settings.state)&&
    (settings.store_enabled?settings.state!=='closed':settings.state==='closed')&&Number.isSafeInteger(settings.version)&&settings.version>0&&
    validWindow(settings.redemption_opens_at,settings.redemption_closes_at)&&
    (settings.state!=='scheduled'||timestamp(settings.redemption_opens_at))&&(settings.state!=='ended'||timestamp(settings.redemption_closes_at));
}
function validProduct(product,settings){
  if(!record(product)||!uuid(product.id)||!Number.isSafeInteger(product.version)||product.version<1||!label(product.name_zh)||!label(product.name_en)||
     typeof product.description_zh!=='string'||typeof product.description_en!=='string'||typeof product.is_active!=='boolean'||
     !nonnegative(product.stock_total)||product.stock_total>10000000||!nonnegative(product.stock_remaining)||product.stock_remaining>product.stock_total||
     product.points_price!==null&&(!Number.isSafeInteger(product.points_price)||product.points_price<1||product.points_price>10000000)||
     !validWindow(product.available_from,product.available_until)||
     product.image_url!==null&&(typeof product.image_url!=='string'||!(/^(https:\/\/[^\s<>"']+|\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)$/.test(product.image_url))))return false;
  // The server decides time-based availability. Confirm consistency of its
  // discrete state with the exact supplied quote, inventory and shop status.
  if(!product.is_active)return product.state==='offline';
  if(product.points_price===null)return product.state==='unpriced';
  if(product.stock_remaining===0)return product.state==='sold_out';
  if(settings.state!=='open')return product.state===settings.state;
  if(product.state==='scheduled')return timestamp(product.available_from);
  if(product.state==='ended')return timestamp(product.available_until);
  return product.state==='available';
}
function validLedgerEntry(entry){
  if(!record(entry)||!label(entry.entry_id)||!timestamp(entry.occurred_at)||!label(entry.source)||!Number.isSafeInteger(entry.delta)||!nonnegative(entry.balance_after))return false;
  // Preserve recognized permanent-wallet directions without deriving a
  // balance from a partial 500-entry history or rejecting legacy sources.
  if(entry.source==='legacy_carry')return entry.delta>=0;
  if(entry.source==='prediction_award'||entry.source==='shop_refund')return entry.delta>0;
  if(entry.source==='shop_redemption')return entry.delta<0;
  return true;
}
function validOrder(order,quote=null){
  return record(order)&&uuid(order.id)&&uuid(order.product_id)&&uuid(order.request_id)&&Number.isSafeInteger(order.points_price)&&order.points_price>0&&order.points_price<=10000000&&
    nonnegative(order.balance_after)&&['pending_pickup','picked_up','cancelled'].includes(order.status)&&label(order.product_name_zh)&&label(order.product_name_en)&&timestamp(order.redeemed_at)&&
    optionalText(order.product_description_zh)&&optionalText(order.product_description_en)&&optionalText(order.picked_up_by_label)&&optionalText(order.cancel_reason)&&
    (order.status!=='picked_up'||timestamp(order.picked_up_at))&&(order.status!=='cancelled'||timestamp(order.cancelled_at)&&label(order.cancel_reason)&&nonnegative(order.refund_balance_after))&&
    (!quote||order.product_id===quote.product.id&&order.request_id===quote.requestId&&order.points_price===quote.product.points_price);
}
function validCatalog(value){
  return record(value)&&value.season==='all-seasons'&&validSettings(value.settings)&&Array.isArray(value.products)&&
    value.products.every(p=>validProduct(p,value.settings))&&unique(value.products,p=>p.id.toLowerCase());
}
function validOverview(value){
  return validCatalog(value)&&nonnegative(value.balance)&&Array.isArray(value.orders)&&value.orders.every(o=>validOrder(o))&&
    unique(value.orders,o=>o.id.toLowerCase())&&unique(value.orders,o=>o.request_id.toLowerCase())&&Array.isArray(value.ledger)&&value.ledger.length<=500&&
    value.ledger.every(validLedgerEntry)&&unique(value.ledger,e=>e.entry_id);
}
function confirmedOrderText(order,restored=false){
  if(order.status==='cancelled')return restored?t('上次兑换已核对：订单已取消，积分已退还。','Previous redemption verified: the order was cancelled and points refunded.'):t('订单已取消，积分已退还。','The order was cancelled and points refunded.');
  if(order.status==='picked_up')return restored?t('上次兑换已核对：订单已领取。','Previous redemption verified: the order has already been collected.'):t('订单已领取。','The order has already been collected.');
  return restored?t('上次兑换已确认：订单待领取，凭证在下方订单详情。','Previous redemption confirmed: pending pickup. Your voucher is in the order details below.'):t(`兑换成功：${order.product_name_zh}，请在下方订单详情查看凭证。`,`Redeemed: ${order.product_name_en}. Open the order details below for your voucher.`);
}

const t=(zh,en)=>language==='en'?en:zh;
const make=(tag,cls='',text='')=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!=='')node.textContent=text;return node};
const shortId=value=>String(value||'').slice(0,8);
const dateTime=value=>{
  const date=new Date(value);
  if(Number.isNaN(+date))return t('时间待核对','Time unavailable');
  return new Intl.DateTimeFormat(language==='en'?'en-GB':'zh-HK',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Hong_Kong'}).format(date)+(language==='en'?' HKT':' 香港时间');
};
const signedIn=()=>testClient?testClient.signedIn!==false:Boolean(storedIdentity());
function storedIdentity(){
  try{
    const stored=JSON.parse(localStorage.getItem(sessionKey));
    if(typeof stored?.access_token==='string'&&stored.access_token&&stored.user?.id&&stored.user.is_anonymous!==true&&
      ((Number.isFinite(stored.expires_at)&&stored.expires_at>Date.now()/1000)||(typeof stored.refresh_token==='string'&&stored.refresh_token)))return stored.user.id;
  }catch{}
  return null;
}
const states=()=>({
  available:t('可兑换','Available'),closed:t('商城关闭','Shop closed'),scheduled:t('未到开放时间','Not yet open'),
  ended:t('已结束','Ended'),sold_out:t('库存不足','Out of stock'),unpriced:t('未定价','Not priced'),offline:t('已下架','Offline')
});
const orderStates=()=>({pending_pickup:t('待领取','Pending pickup'),picked_up:t('已领取','Collected'),cancelled:t('已取消','Cancelled')});
const sourceLabel=(source,delta)=>{
  const labels=language==='en'?{
    legacy_carry:'Previous-season balance carried forward',prediction_award:'Confirmed prediction points',
    opening_group_points:'Opening group-stage points',stake:'Prediction stake',cancel:'Cancelled prediction refund',
    refund:'Voided prediction refund',settlement:'Prediction settlement',newcomer_grant:'Newcomer grant',
    floor_grant:'Stage floor grant',winning_team_compensation:'Winning-team compensation',
    missed_match_compensation:'Missed-match compensation',shop_redemption:'Points Shop redemption',shop_refund:'Order cancellation refund'
  }:{
    legacy_carry:'历届余额结转',prediction_award:'竞猜积分入账',
    opening_group_points:'小组赛期初积分',stake:'竞猜投入',cancel:'取消竞猜退款',refund:'盘口作废退款',
    settlement:'竞猜结算',newcomer_grant:'新人启用积分',floor_grant:'阶段保底',winning_team_compensation:'胜队成员补偿',
    missed_match_compensation:'未下注补偿',shop_redemption:'积分商城兑换',shop_refund:'订单取消退还积分'
  };
  return Object.hasOwn(labels,source)?labels[source]:(delta>0?t('积分增加','Points credit'):delta<0?t('积分扣减','Points debit'):t('积分记录','Points entry'));
};

function sessionIdentity(){return testClient?(testClient.signedIn!==false?'synthetic-test-session':null):storedIdentity();}
function authenticateError(){return Object.assign(new Error(t('请先使用官网账号登录。','Please sign in with your website account.')),{auth:true});}
async function rpc(name,args={},expectedOwner=null){
  if(testClient)return testClient.rpc(name,args);
  // Public catalog is anonymous even when a stale/invalid session exists.
  let token=null;
  if(name!=='pkc_points_shop_catalog'){
    const snapshot=await sessionSnapshot();
    if(snapshot.state==='unavailable')throw new Error(t('暂时无法核对登录状态，请重试。','Could not verify sign-in right now. Try again.'));
    if(snapshot.state!=='authenticated'||!expectedOwner||snapshot.session.user.id!==expectedOwner||sessionIdentity()!==expectedOwner)throw authenticateError();
    token=snapshot.session.access_token;
  }
  let response;
  try{
    response=await fetch(SUPABASE_URL+'/rest/v1/rpc/'+name,{
      method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal:requestTimeout(12000),
      headers:{apikey:SUPABASE_KEY,...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},
      body:JSON.stringify(args)
    });
  }catch{throw new Error(t('暂时无法连接积分商城，请稍后重试。','Unable to reach the Points Shop. Please try again.'));}
  let data=null;
  try{data=await response.json()}catch{}
  if(response.status===401||response.status===403)throw authenticateError();
  if(!response.ok)throw Object.assign(new Error('shop_rpc_failed'),{status:response.status,backendMessage:typeof data?.message==='string'?data.message:'',backendCode:data?.code});
  return data;
}

const errorRules=[
  [/商品价格或库存已变更/,'商品价格或库存已变更，请重新核对并选择兑换。','The item price or stock changed. Refresh and confirm again.'],
  [/未开放/,'积分商城当前未开放。','The Points Shop is currently closed.'],
  [/不在兑换开放时间/,'当前不在兑换开放时间。','The Points Shop is outside its redemption window.'],
  [/对账中/,'积分对账中，暂时不可兑换。','Points reconciliation is in progress; redemption is temporarily unavailable.'],
  [/余额不足|历史积分余额不足/,'积分余额不足。','Not enough points.'],
  [/库存不足/,'库存不足。','This item is out of stock.'],
  [/已下架/,'商品已下架。','This item is offline.'],
  [/尚未定价/,'商品尚未定价。','This item has not been priced.'],
  [/不可兑换|商品不存在/,'商品当前不可兑换。','This item is not currently redeemable.'],
  [/请先登录/,'请先使用官网账号登录。','Please sign in first.'],
  [/订单不存在|无权查看/,'订单不存在或不属于当前账号。','Order not found or not available to this account.']
];
function knownError(error){return errorRules.find(([pattern])=>pattern.test(error?.backendMessage||error?.message||''));}
function readableError(error){
  if(error?.auth)return t('请先使用官网账号登录。','Please sign in with your website account.');
  if(error?.message==='invalid_snapshot')return t('商城回复数据异常，暂时无法核对，请刷新后重试。','Invalid Points Shop response. Unable to verify the data; refresh and try again.');
  const match=knownError(error);if(match)return t(match[1],match[2]);
  // Never expose unknown database exception text, internal query details or credentials.
  return t('暂时无法完成操作，请稍后重试。','Unable to complete the action. Please try again.');
}
function definitiveRedemptionError(error){
  return Boolean(knownError(error)&&!error?.auth&&Number.isInteger(error?.status)&&error.status>=400&&error.status<600&&error.status!==408&&error.status!==429&&['40001','55000','22023','P0002'].includes(error.backendCode));
}

function setStatus(node,message='',error=false,state='pending'){node.classList.toggle('error',error);node.dataset.feedback=error?'error':state;node.setAttribute('role',error?'alert':'status');node.setAttribute('aria-live',error?'assertive':'polite');node.setAttribute('aria-atomic','true');node.textContent=message;}
// Restore focus only when our render removed the exact previously focused
// control, without changing another focus target or crossing account generations.
function rememberFocus(region,key){
  const node=document.activeElement;
  if(!node||!region.contains(node))return null;
  const anchor=node.closest(key==='productId'?'[data-product-id]':'[data-order-id]');
  const id=anchor?.dataset[key];
  return id?{node,region,key,id,generation:privateGeneration,owner:sessionIdentity()}:null;
}
function restoreRemovedFocus(previous){
  if(!previous||previous.node.isConnected||el.dialog.open||previous.generation!==privateGeneration||previous.owner!==sessionIdentity())return;
  // Edge can leave focus on a now-hidden confirm button after native close.
  const active=document.activeElement;
  if(active!==document.body&&active!==document.documentElement&&!el.dialog.contains(active))return;
  const replacement=[...previous.region.querySelectorAll('button,a')].find(node=>node.dataset[previous.key]===previous.id&&!node.disabled&&node.getClientRects().length);
  (replacement||el.refresh).focus({preventScroll:true});
}
function applyLanguage(){
  document.documentElement.lang=language==='en'?'en':'zh-HK';
  document.title=t('积分商城 | 薄扶林王者杯','Points Shop | Pokfulam King’s Cup');
  el.langZh.classList.toggle('active',language==='zh');el.langEn.classList.toggle('active',language==='en');
  el.dialog.querySelector('.shop-dialog-close').setAttribute('aria-label',t('关闭','Close'));
  $('shopLangToggle').setAttribute('aria-label',t('Switch to English','切换为中文'));
  document.dispatchEvent(new CustomEvent('pkc-language-change',{detail:{language}}));
  renderState();
}
function switchLanguage(){
  language=language==='en'?'zh':'en';
  if(window.pkcLanguage)window.pkcLanguage.set(language);else try{localStorage.setItem('hoks-language',language)}catch{}
  applyLanguage();
}

document.addEventListener('pkc:language',event=>{if(language!==event.detail.language){language=event.detail.language;applyLanguage();}});
function windowText(settings){
  if(!settings?.store_enabled)return t('积分商城当前关闭，仍可登录查看历史订单。','The Points Shop is closed. Signed-in users may still view historical orders.');
  if(settings.state==='scheduled')return t(`兑换将于 ${dateTime(settings.redemption_opens_at)} 开放。`,`Redemption opens ${dateTime(settings.redemption_opens_at)}.`);
  if(settings.state==='ended')return t(`本轮兑换已于 ${dateTime(settings.redemption_closes_at)} 结束。`,`This redemption round ended ${dateTime(settings.redemption_closes_at)}.`);
  if(settings.redemption_opens_at||settings.redemption_closes_at){
    const from=settings.redemption_opens_at?dateTime(settings.redemption_opens_at):t('即时','now');
    const until=settings.redemption_closes_at?dateTime(settings.redemption_closes_at):t('另行通知','further notice');
    return t(`兑换开放时间：${from} 至 ${until}。`,`Redemption window: ${from} to ${until}.`);
  }
  return t('兑换当前开放；结束时间以组委会后台设置为准。','Redemption is open; the closing time is controlled by the Committee.');
}

// Distinguish an unresolved/failed read from a verified empty or closed shop.
function paintShopWindow(){
  const snapshot=overview||catalog;
  if(!snapshot){el.window.textContent=shopWindowMode==='unavailable'?t('暂时无法核实商城状态，请刷新重试。','Shop status is temporarily unavailable. Refresh to try again.'):t('正在读取商城状态…','Loading shop state…');return;}
  const state=windowText(snapshot.settings);
  el.window.textContent=overview&&!overviewFresh?t('上次核对的商城状态：','Last verified shop state: ')+state:state;
}
function setShopWindow(mode){shopWindowMode=mode;paintShopWindow();}

function clearPrivate({dropStored=true}={}){
  if(dropStored)dropStoredPending();
  privateGeneration++;privateOwner=null;ownerScope=null;overviewFresh=false;dialogFocusOrigin=null;
  unresolvedRedemptions.clear();redeemingRequest=null;setRedemptionBusy(false);
  el.recovery.replaceChildren();el.recovery.hidden=true;
  overview=null;overviewOwner=null;activeProduct=null;activeRequestId=null;autoOpenOrderId=null;
  el.account.hidden=true;el.ordersSection.hidden=true;el.ledgerSection.hidden=true;
  el.balance.textContent='—';el.pending.textContent='—';el.picked.textContent='—';
  el.orders.replaceChildren();el.ledger.replaceChildren();el.confirmBody.replaceChildren();
  if(el.dialog.open)el.dialog.close();
}
function renderGuest(){
  clearPrivate();catalog=null;el.products.replaceChildren();el.guest.hidden=false;
  el.badge.textContent=t('未登录','Signed out');el.status.setAttribute('aria-busy','false');setStatus(el.status,'');
}

async function loadGuestCatalog(){
  const revision=++loadRevision;
  renderGuest();el.empty.hidden=true;setShopWindow('loading');el.catalogStatus.setAttribute('aria-busy','true');
  setStatus(el.catalogStatus,t('正在读取商城状态…','Loading the Points Shop…'));
  try{
    const next=await rpc('pkc_points_shop_catalog');
    if(revision!==loadRevision)return;
    if(!validCatalog(next))throw Error('invalid_snapshot');
    catalog=next;setShopWindow('ready');
    setStatus(el.catalogStatus,'');renderState();
  }catch(error){
    if(revision!==loadRevision)return;
    catalog=null;el.products.replaceChildren();el.empty.hidden=true;setShopWindow('unavailable');
    setStatus(el.catalogStatus,readableError(error),true);
  }finally{if(revision===loadRevision)el.catalogStatus.setAttribute('aria-busy','false');}
}

async function loadOverview(){
  if(!signedIn()){await loadGuestCatalog();return;}
  const revision=++loadRevision,owner=sessionIdentity();
  if(privateOwner!==owner){clearPrivate({dropStored:privateOwner!==null});privateOwner=owner;catalog=null;el.products.replaceChildren();el.empty.hidden=true;}
  const generation=privateGeneration;
  overviewFresh=false;el.guest.hidden=true;setShopWindow('loading');
  if(overview)renderCatalog();
  el.badge.textContent=overview?t('上次已核对 · 更新中','Last verified · refreshing'):t('正在核对','Checking');
  el.status.setAttribute('aria-busy',String(!overview));
  el.catalogStatus.setAttribute('aria-busy',String(!overview));
  setStatus(el.status,t('正在读取积分、商品和订单…','Loading points, items and orders…'));
  setStatus(el.catalogStatus,overview?'':t('正在读取商品…','Loading items…'));
  const current=()=>revision===loadRevision&&generation===privateGeneration&&signedIn()&&sessionIdentity()===owner;
  function syncChangedIdentity(){if(revision===loadRevision&&generation===privateGeneration&&sessionIdentity()!==owner)void (signedIn()?loadOverview():loadGuestCatalog());}
  try{
    if(!ownerScope)await restorePending(owner,revision);
    if(!current()){syncChangedIdentity();return;}
    const next=await rpc('pkc_points_shop_overview',{},owner);
    if(!current()){syncChangedIdentity();return;}
    if(!validOverview(next))throw Error('invalid_snapshot');
    const matched=[];
    for(const [productId,pending] of unresolvedRedemptions){
      const order=next.orders.find(order=>order.request_id===pending.requestId);
      if(order&&validOrder(order,pending)){matched.push(order);unresolvedRedemptions.delete(productId);}
    }
    persistPending();
    overview=next;overviewOwner=owner;overviewFresh=true;setShopWindow('ready');
    el.guest.hidden=true;el.account.hidden=false;el.ordersSection.hidden=false;el.ledgerSection.hidden=false;
    if(matched.length){autoOpenOrderId=matched[0].id;setStatus(el.status,matched.length===1?confirmedOrderText(matched[0],true):t(`已核对 ${matched.length} 笔未确认兑换，详细状态见本人订单。`,`Reconciled ${matched.length} previous redemption requests. See your orders for their exact states.`),false,'success');}
    else setStatus(el.status,'');
    renderState();
  }catch(error){
    if(!current()){syncChangedIdentity();return;}
    overviewFresh=false;
    if(error?.auth){
      // Keep opaque unresolved identifiers for this same owner, not cached private data. Explicit logout/switch clears them.
      overview=null;overviewOwner=null;catalog=null;el.products.replaceChildren();el.account.hidden=true;el.ordersSection.hidden=true;el.ledgerSection.hidden=true;el.orders.replaceChildren();el.ledger.replaceChildren();el.balance.textContent='—';el.pending.textContent='—';el.picked.textContent='—';el.guest.hidden=false;el.empty.hidden=true;
    }else if(overview)renderCatalog();
    setShopWindow('unavailable');
    el.badge.textContent=overview?t('上次已核对','Last verified'):t('状态未确认','Unconfirmed');
    setStatus(el.status,overview?(error?.message==='invalid_snapshot'?t('商城回复数据异常，当前显示上次已核对的余额、库存和订单。刷新成功前不能新兑换。','Invalid Points Shop response. Showing last verified balance, stock and orders; new redemptions are disabled until refreshed.'):t('更新失败，当前显示上次已核对的余额、库存和订单。刷新成功前不能新兑换。','Refresh failed. Showing last verified balance, stock and orders. New redemptions are disabled until refreshed.')):readableError(error),true);
    renderPendingRecovery();
  }finally{if(current()){el.status.setAttribute('aria-busy','false');el.catalogStatus.setAttribute('aria-busy','false');setStatus(el.catalogStatus,'');}}
}

function renderState(){
  if(overview){
    catalog={settings:overview.settings,products:overview.products};
    el.balance.textContent=String(overview.balance);
    el.pending.textContent=String((overview.orders||[]).filter(order=>order.status==='pending_pickup').length);
    el.picked.textContent=String((overview.orders||[]).filter(order=>order.status==='picked_up').length);
    el.badge.textContent=overviewFresh?(({closed:t('商城关闭','Shop closed'),scheduled:t('尚未开放','Not open yet'),ended:t('本轮已结束','Round ended'),open:t('兑换开放中','Redemption open')})[overview.settings.state]||overview.settings.state):t('上次已核对','Last verified');
    renderCatalog();renderOrders();renderLedger();renderPendingRecovery();
  }else if(catalog){
    el.badge.textContent=t('未登录','Signed out');renderCatalog();
  }
  paintShopWindow();
}

function productWindow(product){
  if(!product.available_from&&!product.available_until)return '';
  const from=product.available_from?dateTime(product.available_from):t('即时','now');
  const until=product.available_until?dateTime(product.available_until):t('另行通知','further notice');
  return t(`商品开放：${from} 至 ${until}`,`Item window: ${from} to ${until}`);
}

function renderCatalog(){
  const source=overview||catalog;
  if(!source)return;
  const products=Array.isArray(source.products)?source.products:[];
  const previousFocus=rememberFocus(el.products,'productId');
  el.products.replaceChildren();
  el.empty.hidden=products.length>0;
  if(!products.length){
    if(el.empty.querySelectorAll('strong').length>=2){
      el.empty.querySelectorAll('strong')[0].textContent=t('即将开放','Opening soon');
      el.empty.querySelectorAll('strong')[1].textContent=t('即将开放','Opening soon');
    }
    restoreRemovedFocus(previousFocus);return;
  }
  const names=states();
  for(const product of products){
    const card=make('article','shop-product');
    const media=make('div','shop-product-media');
    if(product.image_url){
      const image=make('img');image.src=product.image_url;image.alt=(language==='en'?product.name_en:product.name_zh)||'';image.loading='lazy';image.decoding='async';image.referrerPolicy='no-referrer';
      image.addEventListener('error',()=>{media.replaceChildren(make('div','shop-placeholder',t('图片暂不可用','Image unavailable')))});
      media.append(image);
    }else media.append(make('div','shop-placeholder',t('暂无图片','No image')));
    const body=make('div','shop-product-body'),top=make('div','shop-product-top');
    const heading=make('h3','',(language==='en'?product.name_en:product.name_zh)||t('未命名商品','Unnamed item'));heading.id='shop-item-'+product.id;top.append(heading);
    top.append(make('span','shop-state shop-state-'+product.state,names[product.state]||product.state));
    const description=(language==='en'?product.description_en:product.description_zh)||t('暂无简介','No description');
    const priceRow=make('div','shop-price-row');
    priceRow.append(make('span','shop-price',product.points_price==null?t('未定价','Not priced'):t(`${product.points_price} 积分`,`${product.points_price} pts`)),make('span','shop-stock',t(`剩余 ${product.stock_remaining} / ${product.stock_total}` ,`${product.stock_remaining} of ${product.stock_total} left`)));
    body.append(top,make('p','shop-product-desc',description),priceRow);
    const availability=productWindow(product);
    if(availability)body.append(make('p','shop-stock',availability));
    if(!overview){
      const login=make('a','btn','');login.href='/login';login.textContent=t('登录后兑换','Sign in to redeem');login.dataset.productId=product.id;login.setAttribute('aria-describedby',heading.id);body.append(login);
    }else{
      const pending=unresolvedRedemptions.size>0;
      const action=make('button','btn',pending?t('待核对原兑换','Previous redemption unconfirmed'):!overviewFresh?t('请先刷新','Refresh first'):product.state==='available'?t('立即兑换','Redeem'):names[product.state]||t('不可兑换','Unavailable'));
      action.type='button';action.disabled=!overviewFresh||pending||product.state!=='available';action.dataset.productId=product.id;action.setAttribute('aria-describedby',heading.id);
      action.addEventListener('click',()=>openConfirm(product));body.append(action);
    }
    card.append(media,body);el.products.append(card);
  }
  restoreRemovedFocus(previousFocus);
}

function renderPendingRecovery(){
  const previousFocus=rememberFocus(el.recovery,'productId');
  el.recovery.replaceChildren();el.recovery.hidden=unresolvedRedemptions.size===0;
  if(!unresolvedRedemptions.size){restoreRemovedFocus(previousFocus);return;}
  const warning=make('p','shop-status');setStatus(warning,t('有未确认的兑换请求，请先核对订单；此时不能发起新的兑换。仅可明确确认后重试原请求，不会自动重新兑换。','A previous redemption is unconfirmed. Check your orders first; new redemption requests are paused. Retry the original request only after explicit confirmation; nothing is purchased automatically.'),false,'warning');el.recovery.append(warning);
  for(const pending of unresolvedRedemptions.values()){
    const latest=overview?.products?.find(p=>p.id===pending.product.id);const product={...latest,...pending.product};
    const row=make('div','shop-pending-row'),description=make('span','',`${(language==='en'?product.name_en:product.name_zh)||t('商品','Item')+' '+shortId(product.id)} · ${product.points_price} ${t('积分','pts')}`);description.id='shop-recovery-'+product.id;row.append(description);
    const retry=make('button','btn ghost',t('重试原兑换','Retry original redemption'));retry.type='button';retry.disabled=!overview||Boolean(redeemingRequest);retry.dataset.productId=product.id;retry.setAttribute('aria-describedby',description.id);retry.addEventListener('click',()=>openConfirm(product));row.append(retry);el.recovery.append(row);
  }
  restoreRemovedFocus(previousFocus);
}
function setRedemptionBusy(busy){
  for(const button of el.dialog.querySelectorAll('button[type="submit"],.shop-dialog-close'))button.disabled=busy;
}
function openConfirm(product){
  if(!overview||redeemingRequest||overviewOwner!==sessionIdentity())return;
  const retry=unresolvedRedemptions.get(product.id);
  if(!retry&&(!overviewFresh||unresolvedRedemptions.size>0))return;
  dialogFocusOrigin=rememberFocus(el.products,'productId')||rememberFocus(el.recovery,'productId');
  product=retry?{...product,...retry.product}:product;
  activeProduct=product;activeRequestId=retry?retry.requestId:crypto.randomUUID();
  setRedemptionBusy(false);
  el.confirmBody.replaceChildren();
  const item=make('div','shop-dialog-item');
  item.append(make('strong','',(language==='en'?product.name_en:product.name_zh)||t('商品','Item')+' '+shortId(product.id)),
    make('span','',t(`${product.points_price} 积分 · 当前余额 ${overview.balance} · 兑换后 ${overview.balance-product.points_price}`,`${product.points_price} points · current balance ${overview.balance} · after redemption ${overview.balance-product.points_price}`)));
  el.confirmBody.append(item);setStatus(el.confirmStatus,'');
  const enough=Boolean(retry)||overview.balance>=product.points_price;
  for(const button of el.confirmButtons){button.disabled=!enough;button.textContent=!enough?t('积分不足','Not enough points'):t('确认兑换','Confirm');}
  if(retry)setStatus(el.confirmStatus,t('上次兑换尚未确认。重试沿用原报价和请求编号；若尚未成交，确认后可能完成本次兑换。','Previous redemption is unconfirmed. Retrying uses the original quote and request ID; if not yet purchased, confirmation may complete that redemption.'),false,'warning');
  else if(!enough)setStatus(el.confirmStatus,t('可用积分不足，不能兑换。','Not enough available points.'),true);
  if(typeof el.dialog.showModal==='function'&&!el.dialog.open)el.dialog.showModal();else el.dialog.setAttribute('open','');
}

async function submitRedemption(){
  if(!activeProduct||!activeRequestId||!signedIn()||redeemingRequest)return;
  const owner=sessionIdentity(),product=activeProduct,requestId=activeRequestId;
  if(!overview||owner!==overviewOwner){clearPrivate();await loadOverview();return;}
  if(!validQuote(product))return;
  if(!overviewFresh&&unresolvedRedemptions.get(product.id)?.requestId!==requestId){setStatus(el.confirmStatus,t('商品状态尚未重新核对，请关闭后刷新。','Item status is unconfirmed. Close and refresh first.'),true);return;}
  if(el.confirmButtons.every(button=>button.disabled))return;
  const operation={product,requestId,owner,generation:privateGeneration};
  const current=()=>operation.generation===privateGeneration&&sessionIdentity()===owner&&signedIn()&&activeRequestId===requestId;
  redeemingRequest=operation;
  unresolvedRedemptions.set(product.id,operation);persistPending();renderPendingRecovery();
  setRedemptionBusy(true);
  for(const button of el.confirmButtons)button.disabled=true;
  setStatus(el.confirmStatus,t('服务器正在核验余额、库存与状态…','The server is checking points, stock and state…'));
  try{
    const order=await rpc('pkc_points_shop_redeem_quoted_v1',{p_product_id:product.id,p_request_id:requestId,p_expected_version:product.version,p_expected_price:product.points_price},owner);
    if(!current())return;
    if(!validOrder(order,operation))throw new Error('invalid_receipt');
    forgetPending(product.id);
    if(el.dialog.open)el.dialog.close('success');
    activeProduct=null;activeRequestId=null;autoOpenOrderId=order.id;
    await loadOverview();
    if(operation.generation!==privateGeneration||sessionIdentity()!==owner||!signedIn())return;
    const authoritative=overview?.orders?.find(item=>item.id===order.id&&validOrder(item,operation));
    if(authoritative){
      setStatus(el.status,confirmedOrderText(authoritative),false,'success');
    }else{
      setStatus(el.status,order.status==='pending_pickup'?t('兑换已成功确认，但订单详情暂未同步。请刷新订单查看凭证，无需再次兑换。','Redemption confirmed, but order details are not yet refreshed. Refresh your orders for the voucher; do not redeem again.'):confirmedOrderText(order),false,'warning');
    }
  }catch(error){
    if(!current())return;
    if(definitiveRedemptionError(error)){
      forgetPending(product.id);
      if(el.dialog.open)el.dialog.close();
      await loadOverview();
      if(operation.generation===privateGeneration&&sessionIdentity()===owner)setStatus(el.status,readableError(error)+(overviewFresh?'':t(' 最新状态尚未核对，请刷新后再兑换。',' Current state is unconfirmed; refresh before redeeming.')),true);
      return;
    }
    overviewFresh=false;renderCatalog();el.badge.textContent=t('上次已核对','Last verified');
    setStatus(el.confirmStatus,t('无法确认兑换结果。请核对订单，或使用同一个请求编号明确重试。','Redemption could not be confirmed. Check your orders or explicitly retry the same request ID.'),true);
    for(const button of el.confirmButtons)button.disabled=false;

  }finally{
    if(redeemingRequest===operation){redeemingRequest=null;setRedemptionBusy(false);renderPendingRecovery();}
  }
}

function renderOrders(){
  const previousFocus=rememberFocus(el.orders,'orderId');
  el.orders.replaceChildren();
  const orders=Array.isArray(overview?.orders)?overview.orders:[];
  if(!orders.length){el.orders.append(make('p','shop-muted',t('暂无订单。','No orders yet.')));restoreRemovedFocus(previousFocus);return;}
  const names=orderStates();
  for(const order of orders){
    const card=make('article','shop-order'),head=make('div','shop-order-head');
    card.dataset.orderId=order.id;const heading=make('h3','',(language==='en'?order.product_name_en:order.product_name_zh)||t('商品订单','Item order'));heading.id='shop-order-title-'+order.id;head.append(heading);
    const stateBadge=make('span','shop-state shop-state-'+(order.status==='picked_up'?'available':order.status==='cancelled'?'closed':'scheduled'),names[order.status]||order.status);head.append(stateBadge);
    const meta=make('p','shop-order-meta',t(`订单 ${shortId(order.id)} · ${order.points_price} 积分 · 兑换 ${dateTime(order.redeemed_at)}`,`Order ${shortId(order.id)} · ${order.points_price} points · redeemed ${dateTime(order.redeemed_at)}`));
    const actions=make('div','shop-order-actions'),toggle=make('button','btn ghost',t('查看订单详情','View order details'));toggle.type='button';
    meta.id='shop-order-meta-'+order.id;toggle.dataset.orderId=order.id;toggle.setAttribute('aria-describedby',heading.id+' '+meta.id);
    const detail=make('div','shop-order-detail');detail.id='shop-order-detail-'+order.id;detail.hidden=true;let detailFailed=false;toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',detail.id);
    toggle.addEventListener('click',async()=>{
      if(!detail.hidden&&!detailFailed){detail.hidden=true;detail.replaceChildren();toggle.textContent=t('查看订单详情','View order details');toggle.setAttribute('aria-expanded','false');return;}
      toggle.disabled=true;detailFailed=false;detail.hidden=false;toggle.setAttribute('aria-expanded','true');detail.replaceChildren(make('p','shop-muted',t('正在安全读取本人订单…','Loading your order securely…')));
      const owner=sessionIdentity(),generation=privateGeneration;
      const current=()=>detail.isConnected&&signedIn()&&sessionIdentity()===owner&&privateGeneration===generation;
      try{
        const full=await rpc('pkc_points_shop_order',{p_order_id:order.id},owner);
        if(!current())return;
        if(!validOrder(full,{product:{id:order.product_id,points_price:order.points_price},requestId:order.request_id})||full.id!==order.id||(full.status==='pending_pickup'?!/^PKC1[A-F0-9]{64}$/.test(full.voucher||''):Boolean(full.voucher)))throw Error('invalid_order');
        if(full.status!==order.status){
          const {voucher:privateVoucher,...summary}=full;Object.assign(order,summary);stateBadge.textContent=names[order.status];stateBadge.className='shop-state shop-state-'+(order.status==='picked_up'?'available':order.status==='cancelled'?'closed':'scheduled');
          el.pending.textContent=String(overview.orders.filter(item=>item.status==='pending_pickup').length);el.picked.textContent=String(overview.orders.filter(item=>item.status==='picked_up').length);
          overviewFresh=false;renderCatalog();el.badge.textContent=t('订单已更新 · 余额待核对','Order updated · balance unconfirmed');setStatus(el.status,t('订单状态已变化，请刷新积分与订单。','Order status changed. Refresh points and orders.'),false,'warning');
        }
        renderOrderDetail(detail,full);
        toggle.textContent=t('收起订单详情','Hide order details');
      }catch(error){if(current()){detailFailed=true;const notice=make('p','shop-status error',readableError(error));notice.setAttribute('role','alert');detail.replaceChildren(notice);toggle.textContent=t('重试','Retry');}}
      finally{toggle.disabled=false;}
    });
    actions.append(toggle);card.append(head,meta,actions,detail);el.orders.append(card);
    if(order.id===autoOpenOrderId){autoOpenOrderId=null;queueMicrotask(()=>toggle.click());}
  }
  restoreRemovedFocus(previousFocus);
}

function renderOrderDetail(container,order){
  container.replaceChildren();
  const description=(language==='en'?order.product_description_en:order.product_description_zh)||'';
  if(description)container.append(make('p','shop-muted',description));
  container.append(make('p','shop-order-meta',t(`成交价格 ${order.points_price} 积分 · 成交后余额 ${order.balance_after}`,`Price at redemption: ${order.points_price} points · balance after: ${order.balance_after}`)));
  if(order.status==='pending_pickup'&&order.voucher){
    const box=make('div','shop-voucher-box');
    box.append(make('small','',t('一次性核销凭证 · 仅限本人查看','One-time pickup voucher · private to your account')));
    const code=make('code','',order.voucher);box.append(code);
    const copy=make('button','btn','');copy.type='button';copy.textContent=t('复制凭证','Copy voucher');
    copy.addEventListener('click',async()=>{
      let ok=false;
      try{await navigator.clipboard.writeText(order.voucher);ok=true;}catch{}
      if(!ok){const range=document.createRange();range.selectNodeContents(code);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);try{ok=document.execCommand('copy')}catch{}}
      copy.textContent=ok?t('已复制','Copied'):t('请长按选择复制','Select and copy');
    });
    box.append(copy,make('p','shop-voucher-warning',t('请勿公开转发。工作人员核销成功后凭证立即失效；订单取消后也会失效。','Do not share publicly. The voucher stops working after staff confirmation or if the order is cancelled.')));
    container.append(box);
  }else if(order.status==='picked_up'){
    container.append(make('p','shop-status',t(`已核销领取：${dateTime(order.picked_up_at)}${order.picked_up_by_label?' · '+order.picked_up_by_label:''}`,`Collected ${dateTime(order.picked_up_at)}${order.picked_up_by_label?' · '+order.picked_up_by_label:''}`)));
  }else if(order.status==='cancelled'){
    container.append(make('p','shop-status error',t(`订单已取消：${order.cancel_reason||'未填写原因'} · 已退还 ${order.points_price} 积分`,`Order cancelled: ${order.cancel_reason||'no reason recorded'} · ${order.points_price} points refunded`)));
  }
}

function renderLedger(){
  el.ledger.replaceChildren();
  const entries=Array.isArray(overview?.ledger)?overview.ledger:[];
  if(!entries.length){el.ledger.append(make('p','shop-muted',t('暂无积分流水。','No points ledger entries.')));return;}
  const table=make('table','shop-ledger-table'),head=make('thead'),headRow=make('tr');
  for(const label of [t('时间','Time'),t('来源 / 用途','Source / use'),t('增减','Change'),t('余额','Balance')])headRow.append(make('th','',label));
  head.append(headRow);table.append(head);
  const body=make('tbody');
  for(const entry of entries){
    const row=make('tr'),delta=entry.delta;
    row.append(make('td','',dateTime(entry.occurred_at)),make('td','',sourceLabel(entry.source,delta)),make('td','num '+(delta>=0?'shop-delta-plus':'shop-delta-minus'),(delta>0?'+':'')+delta+' '+t('分','pts')),make('td','num',String(entry.balance_after)));
    body.append(row);
  }
  table.append(body);el.ledger.append(table);
}

for(const button of el.confirmButtons)button.addEventListener('click',()=>void submitRedemption());
el.dialog.addEventListener('cancel',event=>{if(redeemingRequest)event.preventDefault();});
el.dialog.querySelector('form')?.addEventListener('submit',event=>{if(redeemingRequest)event.preventDefault();});
el.dialog.addEventListener('close',()=>{activeProduct=null;activeRequestId=null;setStatus(el.confirmStatus,'');const origin=dialogFocusOrigin;dialogFocusOrigin=null;restoreRemovedFocus(origin);});
el.refresh.addEventListener('click',()=>{setStatus(el.catalogStatus,'');void (signedIn()?loadOverview():loadGuestCatalog());});
$('shopLangToggle').addEventListener('click',switchLanguage);
window.addEventListener('storage',event=>{if(event.key===sessionKey||event.key===null)void (signedIn()?loadOverview():loadGuestCatalog());});
// A new document already starts its initial read below. Only a restored
// BFCache document needs this additional identity/cache recheck.
window.addEventListener('pageshow',event=>{if(!event.persisted)return;if(signedIn()&&(!overview||overviewOwner!==sessionIdentity()))void loadOverview();else if(!signedIn()&&privateOwner)void loadGuestCatalog();});
applyLanguage();
void (signedIn()?loadOverview():loadGuestCatalog());
