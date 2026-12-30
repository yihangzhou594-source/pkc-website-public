'use strict';

(() => {
  const states={
    available:'可兑换',open:'兑换开放中',closed:'商城关闭',scheduled:'未到开放时间',ended:'已结束',
    sold_out:'库存不足',unpriced:'未定价',offline:'已下架'
  };
  const orderStates={pending_pickup:'待领取',picked_up:'已领取',cancelled:'已取消'};
  const actionLabels={
    'settings.updated':'更新商城设置','product.created':'创建商品','product.updated':'修改商品',
    'customer_redeem':'顾客兑换','voucher.previewed':'核验凭证预览','order.picked_up':'确认领取',
    'order.cancelled':'取消并退款'
  };
  const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const integer=value=>Number.isSafeInteger(value)&&value>=0;
  const id=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const settingsValid=value=>isObject(value)&&typeof value.store_enabled==='boolean'&&integer(value.version)&&value.version>0&&['closed','open','scheduled','ended'].includes(value.state);
  const productValid=value=>isObject(value)&&id(value.id)&&typeof value.name_zh==='string'&&typeof value.name_en==='string'&&integer(value.version)&&value.version>0&&integer(value.stock_total)&&integer(value.stock_remaining)&&value.stock_remaining<=value.stock_total&&(value.points_price===null||integer(value.points_price)&&value.points_price>0)&&typeof value.is_active==='boolean';
  const orderValid=value=>isObject(value)&&id(value.id)&&typeof value.product_name_zh==='string'&&integer(value.points_price)&&value.points_price>0&&Object.hasOwn(orderStates,value.status);
  const dashboardValid=value=>isObject(value)&&settingsValid(value.settings)&&Array.isArray(value.products)&&value.products.every(productValid)&&Array.isArray(value.orders)&&value.orders.every(orderValid)&&Array.isArray(value.audits)&&value.audits.every(isObject);
  const receiptError=()=>Object.assign(new Error('服务回复格式异常，不能确认操作是否完成；请刷新并核对记录。'),{uncertain:true});
  const shopApi=async(path,body,signal)=>{
    let response;
    try{
      response=await fetch(path,{
        method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',
        redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000),
        headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},
        ...(body===undefined?{}:{body:JSON.stringify(body)})
      });
    }catch(error){if(signal?.aborted)throw error;throw Object.assign(new Error(body===undefined?'暂时无法连接积分商城服务，请检查网络后重试。':'暂时无法确认操作结果，请刷新并核对记录。'),{uncertain:body!==undefined});}
    let data=null;
    try{data=await response.json();}catch{}
    if(!response.ok){
      const error=new Error(data?.message||'积分商城服务暂时无法处理请求，请稍后重试。');
      error.status=response.status;if(body!==undefined&&response.status>=500)error.uncertain=true;throw error;
    }
    if(!isObject(data))throw receiptError();
    return data;
  };
  const inputTime=value=>{
    if(!value)return '';
    const date=new Date(value);
    return Number.isNaN(+date)?'':new Date(+date+8*3600000).toISOString().slice(0,16);
  };
  const outputTime=value=>{
    if(!value)return null;
    const date=new Date(value+':00+08:00');
    if(Number.isNaN(+date))throw new Error('时间格式不正确。');
    return date.toISOString();
  };
  const shortId=value=>String(value||'').slice(0,8);
  const optionalInteger=value=>value===''?null:Number(value);

  window.pkcPointsShopAdmin=({view,make,title,panel,empty,badge,stamp,field,checkbox,formButtons,get,button,notify,showError})=>{
    title('积分商城管理','管理跨赛季账户积分兑换。竞猜确认入账与商城兑换使用同一积分余额；赛季榜单独立。所有修改、核销、取消和退款均留审计。');
    const top=panel('商城总开关','关闭后立即停止新兑换，但合法用户仍可登录查看自己的历史订单。默认关闭。');
    const storeState=make('p','help');
    const refresh=button('刷新',()=>load(currentStatus));
    top.append(storeState);
    const settingsHost=make('div');
    top.append(refresh,settingsHost);

    const verifyPanel=panel('一次性凭证核验','输入顾客订单详情中的凭证。先核对对应订单和商品，确认实际交付后再标记为已领取。凭证不会写入日志或浏览器存储。');
    const verifyForm=make('form');
    verifyForm.setAttribute('aria-label','核验一次性凭证');
    verifyForm.autocomplete='off';
    verifyPanel.append(verifyForm);
    const tokenInput=field(verifyForm,'一次性核销凭证','token',{required:true,maxlength:200,autocomplete:'off',placeholder:'PKC1…'});
    const verifySubmit=formButtons(verifyForm,'核验凭证',safeAction(async fd=>{
      invalidateVoucher();
      const token=get(fd,'token').replace(/\s+/g,'');
      if(!token)throw new Error('请输入核销凭证。');
      const generation=voucherGeneration;
      try{
        const order=await shopApi('/api/points-shop/verify',{token});
        if(!connected()||generation!==voucherGeneration||readToken()!==token)return;
        if(!orderValid(order)||order.status!=='pending_pickup')throw receiptError();
        pendingVoucher={token,generation,orderId:order.id};
        renderVerified(order);
      }catch(error){
        if(connected()&&generation===voucherGeneration&&readToken()===token)throw error;
      }
    }));
    verifySubmit.autocomplete='off';
    const verifiedHost=make('div');
    verifyPanel.append(verifiedHost);

    const productsPanel=panel('商品管理','商品使用积分定价，不收现金。未定价、下架或库存不足的商品不能兑换；成交订单保存当时价格和商品快照。');
    const productRefresh=button('刷新商品',()=>load(currentStatus));
    const productHost=make('div');
    productsPanel.append(productRefresh,productHost);

    const ordersPanel=panel('订单与核销记录','每个状态最多显示最近 250 笔订单。可以按状态筛选。取消仅适用于待领取订单，积分与库存补偿在服务端原子完成；已领取订单不能删除或取消。');
    const filter=make('select');
    filter.setAttribute('aria-label','订单状态筛选');
    for(const [value,label] of [['','全部状态'],['pending_pickup','待领取'],['picked_up','已领取'],['cancelled','已取消']]){
      const option=make('option','',label);option.value=value;filter.append(option);
    }
    filter.addEventListener('change',()=>void load(filter.value||null,{ordersOnly:true}));
    const orderHost=make('div');
    ordersPanel.append(filter,orderHost);

    const auditPanel=panel('最近审计','显示最近 60 条操作摘要，不包含凭证或历史钱包敏感内容。');
    const auditHost=make('div');
    auditPanel.append(auditHost);

    let currentStatus=null,pendingVoucher=null,voucherGeneration=0,loadGeneration=0,loadController=null,firstLoad=true;
    const connected=()=>top.isConnected&&verifyPanel.isConnected&&ordersPanel.isConnected;
    const readToken=()=>String(tokenInput.value||'').trim().replace(/\s+/g,'');
    tokenInput.addEventListener('input',()=>invalidateVoucher());
    function invalidateVoucher(){
      voucherGeneration++;
      pendingVoucher=null;
      verifiedHost.replaceChildren();
    }
    function invalidateActions(){
      loadGeneration++;loadController?.abort();
      invalidateVoucher();
      settingsHost.replaceChildren();
      productHost.replaceChildren();
      orderHost.replaceChildren();
      auditHost.replaceChildren();
      storeState.textContent='当前记录待重新核对，请刷新。';
    }
    // The generic app submit handler reports errors globally. Guard every
    // shop action so detached views/old identities cannot clear a newer session.
    function safeAction(fn){
      return async(...args)=>{
        if(!connected())return;
        try{await fn(...args);}
        catch(error){if(connected()){
          if(error?.uncertain)invalidateActions();
          showError(error);
        }}
      };
    }
    async function load(status=null,{ordersOnly=false,receipt=null}={}){
      if(!connected())return;
      const generation=++loadGeneration;
      loadController?.abort();
      const controller=new AbortController();loadController=controller;
      currentStatus=status;filter.value=status||'';
      if(!receipt)notify('');
      // A filter does not reload/edit products or settings. Full refreshes
      // deliberately invalidate all controls until authoritative data arrives.
      orderHost.replaceChildren();
      if(!ordersOnly){
        invalidateVoucher();
        settingsHost.replaceChildren();productHost.replaceChildren();auditHost.replaceChildren();
        storeState.textContent=firstLoad?'':'正在读取商城状态…';filter.disabled=true;
      }
      const finish=firstLoad?(window.pkcInitialLoading?.(settingsHost,'正在读取商城状态…','Loading shop status…')||(()=>{})):(()=>{});firstLoad=false;
      try{
        const result=await shopApi('/api/points-shop/dashboard'+(status?'?status='+encodeURIComponent(status):''),undefined,controller.signal);
        if(!connected()||generation!==loadGeneration)return;
        if(!dashboardValid(result))throw receiptError();
        if(ordersOnly){renderOrders(result.orders);return;}
        const settings=result.settings,state=states[settings.state]||settings.state;
        storeState.textContent=`当前状态：${state} · 设置版本 ${settings.version} · 最近更新 ${stamp(settings.updated_at)}`;
        renderSettings(settings);renderProducts(result.products);renderOrders(result.orders);renderAudits(result.audits);
        if(receipt)notify(receipt);
      }catch(error){
        if(!connected()||generation!==loadGeneration)return;
        if(!ordersOnly){
          storeState.textContent='暂时无法读取积分商城管理数据。';
          settingsHost.replaceChildren();productHost.replaceChildren();auditHost.replaceChildren();
          invalidateVoucher();
        }
        orderHost.replaceChildren(make('p','help','当前订单无法核对，请刷新后重试。'));
        if(receipt)notify('服务端已收到并确认操作，但最新状态刷新失败，请刷新后重新核对。',true);
        else showError(error);
      }finally{finish();if(connected()&&generation===loadGeneration){filter.disabled=false;loadController=null;}}
    }
    async function commit(path,payload,isValid,receipt){
      const result=await shopApi(path,payload);
      if(!connected())return;
      if(!isValid(result))throw receiptError();
      await load(currentStatus,{receipt});
    }

    function renderSettings(settings){
      settingsHost.replaceChildren();
      const form=make('form');form.setAttribute('aria-label','保存商城总开关');
      const version=make('input');version.type='hidden';version.name='version';version.value=String(settings.version);form.append(version);
      const enabled=checkbox(form,'开启积分兑换','store_enabled',settings.store_enabled===true);
      field(form,'兑换开始时间（香港时间，可留空）','redemption_opens_at',{type:'datetime-local',value:inputTime(settings.redemption_opens_at)});
      field(form,'兑换结束时间（香港时间，可留空）','redemption_closes_at',{type:'datetime-local',value:inputTime(settings.redemption_closes_at)});
      formButtons(form,'保存商城设置',safeAction(async()=>{
        if(enabled.checked&&!confirm('确认开启积分商城兑换？请先核对商品、价格、库存和开放时间。'))return;
        await commit('/api/points-shop/settings',{
          version:settings.version,store_enabled:enabled.checked,
          redemption_opens_at:outputTime(form.elements.redemption_opens_at.value),
          redemption_closes_at:outputTime(form.elements.redemption_closes_at.value)
        },settingsValid,'商城设置已保存。');
      }));
      settingsHost.append(form);
    }

    function renderProducts(products){
      productHost.replaceChildren();
      if(!products.length)empty(productHost,'暂无商品。当前为正式空商城，不会显示预填商品或价格。');
      for(const product of products){
        const details=make('details');details.className='shop-product';
        const summary=make('summary');
        summary.append(make('strong','',product.name_zh+' / '+product.name_en),badge(states[product.state]||product.state));
        details.append(summary);
        const info=make('p','help',`${product.points_price==null?'未定价':product.points_price+' 积分'} · 剩余 ${product.stock_remaining}/${product.stock_total} · 版本 ${product.version}${product.is_active?' · 已上架':' · 已下架'}`);
        details.append(info,productForm(product));
        productHost.append(details);
      }
      const create=make('details');create.className='shop-product shop-create';
      create.append(make('summary','','＋ 新建商品'));
      create.append(productForm(null));productHost.append(create);
    }

    function productForm(product){
      const form=make('form');form.setAttribute('aria-label',product?'编辑商品 '+product.name_zh:'新建商品');
      if(product){
        const id=make('input');id.type='hidden';id.name='id';id.value=product.id;form.append(id);
        const version=make('input');version.type='hidden';version.name='version';version.value=String(product.version);form.append(version);
      }
      field(form,'中文名称','name_zh',{required:true,maxlength:80,value:product?.name_zh||''});
      field(form,'English name','name_en',{required:true,maxlength:80,value:product?.name_en||''});
      field(form,'中文简介','description_zh',{type:'textarea',maxlength:1000,value:product?.description_zh||''});
      field(form,'English description','description_en',{type:'textarea',maxlength:1000,value:product?.description_en||''});
      field(form,'图片地址','image_url',{maxlength:1000,value:product?.image_url||'',help:'允许 HTTPS 图片地址或站内 / 路径。'});
      field(form,'积分价格（留空即未定价）','points_price',{type:'number',min:1,max:10000000,step:1,value:product?.points_price??''});
      field(form,'库存总数','stock_total',{type:'number',required:true,min:0,max:10000000,step:1,value:product?.stock_total??0});
      field(form,'剩余库存','stock_remaining',{type:'number',required:true,min:0,max:10000000,step:1,value:product?.stock_remaining??0});
      field(form,'商品开始时间（香港时间，可留空）','available_from',{type:'datetime-local',value:inputTime(product?.available_from)});
      field(form,'商品结束时间（香港时间，可留空）','available_until',{type:'datetime-local',value:inputTime(product?.available_until)});
      const active=checkbox(form,'上架','is_active',product?.is_active===true);
      formButtons(form,product?'保存商品':'创建商品',safeAction(async()=>{
        if(active.checked&&(form.elements.points_price.value===''||Number(form.elements.stock_remaining.value)<=0)&&!confirm('该商品目前未定价或库存为零，上架后仍不可兑换。继续保存？'))return;
        const payload={
          name_zh:form.elements.name_zh.value, name_en:form.elements.name_en.value,
          description_zh:form.elements.description_zh.value,description_en:form.elements.description_en.value,
          image_url:form.elements.image_url.value,points_price:optionalInteger(form.elements.points_price.value),
          stock_total:Number(form.elements.stock_total.value),stock_remaining:Number(form.elements.stock_remaining.value),
          available_from:outputTime(form.elements.available_from.value),available_until:outputTime(form.elements.available_until.value),
          is_active:active.checked
        };
        if(product){payload.id=product.id;payload.version=product.version;}
        await commit('/api/points-shop/product',payload,result=>productValid(result)&&(!product||result.id===product.id),
          product?'商品已保存，修改与价格/库存变化已留审计。':'商品已创建，默认不会自动开启商城。');
      }));
      return form;
    }

    function renderOrders(orders){
      orderHost.replaceChildren();
      if(!orders.length){empty(orderHost,'当前筛选下暂无订单。');return;}
      const list=make('ul','list');
      for(const order of orders){
        const item=make('li','shop-order-row'),info=make('div');
        info.append(make('strong','',order.product_name_zh+' · '+order.points_price+' 积分'),
          make('span','meta',`${orderStates[order.status]||order.status} · 订单 ${shortId(order.id)} · 用户 ${shortId(order.user_id)} · 兑换 ${stamp(order.redeemed_at)}`));
        if(order.picked_up_at)info.append(make('span','meta',`领取：${stamp(order.picked_up_at)} · ${order.picked_up_by_label||'工作人员'}`));
        if(order.cancelled_at)info.append(make('span','meta',`取消：${stamp(order.cancelled_at)} · ${order.cancel_reason||''} · 退款后余额 ${order.refund_balance_after}`));
        item.append(info);
        if(order.status==='pending_pickup'){
          const details=make('details');details.append(make('summary','','取消订单并退款'));
          const form=make('form');form.setAttribute('aria-label','取消订单 '+shortId(order.id));
          field(form,'取消与退款原因','reason',{type:'textarea',required:true,maxlength:300});
          const confirm=checkbox(form,'我确认原子退回积分与库存，保留订单和审计。','confirmed',false,true);
          const submit=formButtons(form,'取消并退款',safeAction(async fd=>{
            if(!confirm.checked)throw new Error('请先勾选确认。');
            await commit('/api/points-shop/cancel',{order_id:order.id,reason:get(fd,'reason'),request_id:crypto.randomUUID()},
              result=>orderValid(result)&&result.id===order.id&&result.status==='cancelled','订单已取消，积分与库存已补偿。');
          }));
          submit.disabled=true;confirm.addEventListener('change',()=>{submit.disabled=!confirm.checked;});
          details.append(form);item.append(details);
        }
        list.append(item);
      }
      orderHost.append(list);
    }

    function renderVerified(order){
      verifiedHost.replaceChildren();
      const card=make('section','shop-verified');
      card.append(make('h3','','凭证有效 · 待确认实际交付'),
        make('p','',`${order.product_name_zh} · ${order.points_price} 积分`),
        make('p','help',`订单 ${order.id} · 用户 ${order.user_id} · 兑换 ${stamp(order.redeemed_at)}`));
      const verification=pendingVoucher;
      const confirmButton=button('确认已实际交付并标记已领取',safeAction(async()=>{
        if(!verification||pendingVoucher!==verification||verification.generation!==voucherGeneration||
           verification.orderId!==order.id||readToken()!==verification.token||!confirmButton.isConnected)
          throw new Error('凭证状态已失效，请重新核验。');
        if(!confirm('请再次确认商品已经实际交给顾客。标记后凭证立即失效，不能撤销为待领取。'))return;
        // Remove the capability synchronously, before a second click or input
        // change can reuse it. The server still atomically checks one-time use.
        invalidateVoucher();verifySubmit.disabled=true;tokenInput.disabled=true;
        try{
          const picked=await shopApi('/api/points-shop/pickup',{token:verification.token});
          if(!connected())return;
          if(!orderValid(picked)||picked.id!==verification.orderId||picked.status!=='picked_up')throw receiptError();
          verifyForm.reset();
          await load(currentStatus,{receipt:'订单已标记为已领取，凭证已失效并留审计。'});
          if(connected())verifiedHost.replaceChildren(make('p','help',`已确认领取：${picked.product_name_zh} · ${stamp(picked.picked_up_at)}`));
        }finally{if(connected()){verifySubmit.disabled=false;tokenInput.disabled=false;}}
      }),'primary');confirmButton.classList.add('primary');
      card.append(confirmButton);verifiedHost.append(card);
    }

    function renderAudits(audits){
      auditHost.replaceChildren();
      if(!audits.length){empty(auditHost,'暂无审计记录。');return;}
      const list=make('ul','list');
      for(const audit of audits){
        const item=make('li'),info=make('div');
        info.append(make('strong','',actionLabels[audit.action]||audit.action),
          make('span','meta',`${stamp(audit.created_at)} · ${audit.actor_label||shortId(audit.actor_id)} · ${audit.target_type} ${shortId(audit.target_id)}`));
        item.append(info);list.append(item);
      }
      auditHost.append(list);
    }

    void load();
  };
})();
