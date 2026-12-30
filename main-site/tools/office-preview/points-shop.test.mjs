import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {join} from 'node:path';
const require=createRequire(process.env.PKC_PGLITE_MODULE?join(process.env.PKC_PGLITE_MODULE,'package.json'):import.meta.url);
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');

const A='10000000-0000-4000-8000-000000000001';
const B='10000000-0000-4000-8000-000000000002';
const C='10000000-0000-4000-8000-000000000003';
const CHAIR='20000000-0000-4000-8000-000000000001';
const ADMIN='20000000-0000-4000-8000-000000000002';
const LIMITED='20000000-0000-4000-8000-000000000003';

async function setup(){
  const db=new PGlite({extensions:{pgcrypto}});
  await db.exec(await readFile(new URL('./points-shop-fixture.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
  const reset=async()=>{
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims','',false)");
  };
  const asRole=async(role,claims=null)=>{
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claims',$1,false)",[claims?JSON.stringify(claims):'']);
    await db.exec('set role '+role);
  };
  const customer=async(actor,sql,params=[])=>{
    await asRole('authenticated',{sub:actor,role:'authenticated',is_anonymous:false});
    try{return (await db.query(sql,params)).rows[0].v;}
    finally{await reset();}
  };
  const service=async(sql,params=[])=>{
    await asRole('service_role');
    try{return (await db.query(sql,params)).rows[0].v;}
    finally{await reset();}
  };
  const admin=async(fn,payload,actor=CHAIR,label='合成主席')=>service(
    `select public.${fn}($1::jsonb,$2,$3) v`,[JSON.stringify(payload),actor,label]);
  const dashboard=status=>service(
    'select public.pkc_points_shop_admin_dashboard($1) v',[status??null]);
  const overview=actor=>customer(actor,'select public.pkc_points_shop_overview() v');
  const order=(actor,id)=>customer(actor,'select public.pkc_points_shop_order($1) v',[id]);
  const redeem=(actor,product,request)=>customer(
    actor,'select public.pkc_points_shop_redeem($1,$2) v',[product,request]);
  const settings=async(patch,actor=CHAIR,label='合成主席')=>{
    const current=(await dashboard()).settings;
    return admin('pkc_points_shop_admin_update_settings',{...current,...patch},actor,label);
  };
  const product=async(current,payload,actor=CHAIR,label='合成主席')=>admin(
    'pkc_points_shop_admin_save_product',current?{...current,...payload}:payload,actor,label);
  return {db,reset,asRole,customer,service,admin,dashboard,overview,order,redeem,settings,product};
}

const productPayload=(patch={})=>({
  name_zh:'合成纪念徽章',name_en:'Synthetic badge',
  description_zh:'仅用于本地测试，不是正式商品。',
  description_en:'Local synthetic test item, not a real product.',
  image_url:'https://example.invalid/synthetic.png',
  points_price:10,stock_total:2,stock_remaining:2,
  available_from:null,available_until:null,is_active:true,...patch
});
const uuid=()=>crypto.randomUUID();

test('default closed, historical wallet adapter, pricing/stock gates and idempotent atomic redemption',async()=>{
  const t=await setup();
  try{
    const initial=await t.overview(A);
    assert.equal(initial.settings.store_enabled,false);
    assert.equal(initial.settings.state,'closed');
    assert.equal(initial.balance,100);
    assert.deepEqual(initial.products,[]);
    assert.equal(initial.orders.length,0);
    assert.equal(initial.ledger.length,2);
    assert.equal(initial.ledger[0].balance_after,100);
    assert.equal(initial.season,'all-seasons');
    assert.equal((await t.dashboard()).products.length,0);
    assert.equal((await t.dashboard()).settings.version,1);

    const draft=await t.product(null,productPayload({
      points_price:null,stock_total:0,stock_remaining:0,is_active:true
    }));
    assert.equal(draft.state,'unpriced');
    await assert.rejects(()=>t.redeem(A,draft.id,uuid()),/未开放/);
    let state=await t.settings({store_enabled:true},CHAIR,'合成主席');
    assert.equal(state.state,'open');
    await assert.rejects(()=>t.redeem(A,draft.id,uuid()),/尚未定价/);

    const priced=await t.product(draft,{points_price:10,stock_total:1,stock_remaining:1});
    assert.equal(priced.state,'available');
    await assert.rejects(()=>t.redeem(B,priced.id,uuid()),/余额不足/);
    assert.equal((await t.overview(B)).balance,5);
    assert.equal((await t.dashboard()).orders.length,0);
    assert.equal((await t.dashboard()).products[0].stock_remaining,1);

    const request=uuid();
    const first=await t.redeem(A,priced.id,request);
    assert.equal(first.status,'pending_pickup');
    assert.equal(first.points_price,10);
    assert.equal(first.balance_after,90);
    assert.match(first.voucher,/^PKC1[A-F0-9]{64}$/);
    const retry=await t.redeem(A,priced.id,request);
    assert.equal(retry.id,first.id);
    assert.equal(retry.voucher,first.voucher);
    assert.equal((await t.overview(A)).balance,90);
    assert.equal((await t.dashboard()).orders.length,1);
    assert.equal((await t.dashboard()).products[0].stock_remaining,0);
    await assert.rejects(()=>t.redeem(B,priced.id,uuid()),/库存不足/);

    const stored=await t.db.query('select * from pkc_points_shop.orders');
    const serialized=JSON.stringify(stored.rows);
    assert(!serialized.includes(first.voucher),'raw voucher must not be stored in orders');
    const audits=JSON.stringify((await t.dashboard()).audits);
    assert(!audits.includes(first.voucher),'raw voucher must not be stored in audit details');
    assert(!JSON.stringify(await t.overview(A)).includes(first.voucher),'overview must not disclose voucher');
    assert.equal((await t.order(A,first.id)).voucher,first.voucher);

    const changed=await t.product((await t.dashboard()).products[0],{
      points_price:30,is_active:false,stock_total:4,stock_remaining:3
    });
    assert.equal(changed.state,'offline');
    const oldOrder=await t.order(A,first.id);
    assert.equal(oldOrder.points_price,10);
    assert.equal(oldOrder.voucher,first.voucher);
    assert.equal(oldOrder.status,'pending_pickup');
    await assert.rejects(()=>t.redeem(B,first.product_id,uuid()),/已下架/);

    const ranking=await t.db.query('select user_id,points from public.spring2027_ranking_points order by user_id');
    assert.deepEqual(ranking.rows.map(row=>[row.user_id,row.points]),[[A,27],[B,9]]);
    const balanceColumns=await t.db.query(`select count(*)::int n from information_schema.columns
      where table_schema='pkc_points_shop' and column_name in ('balance','available_points','point_balance')`);
    assert.equal(balanceColumns.rows[0].n,0);
  }finally{await t.db.close();}
});

test('one-time voucher preview and pickup, invalid/used/cancelled handling and rate limit',async()=>{
  const t=await setup();
  try{
    await t.settings({store_enabled:true});
    const item=await t.product(null,productPayload({points_price:12,stock_total:3,stock_remaining:3}));
    const first=await t.redeem(A,item.id,uuid());
    const grouped=first.voucher.slice(0,4)+'-'+first.voucher.slice(4,12)+'-'+first.voucher.slice(12).toLowerCase();
    const preview=await t.service(
      'select public.pkc_points_shop_admin_preview_voucher($1,$2,$3) v',[grouped,ADMIN,'合成管理员']);
    assert.equal(preview.ok,true);
    assert.equal(preview.order.id,first.id);
    assert.equal(preview.order.product_name_zh,item.name_zh);
    assert.equal(preview.order.voucher,null);
    assert.equal(await t.db.query("select count(*)::int n from pkc_points_shop.voucher_failures").then(r=>r.rows[0].n),0);
    const pickedResult=await t.service(
      'select public.pkc_points_shop_admin_pickup_order($1,$2,$3) v',[first.voucher,ADMIN,'合成管理员']);
    assert.equal(pickedResult.ok,true);
    const picked=pickedResult.order;
    assert.equal(picked.status,'picked_up');
    assert.equal(picked.picked_up_by_label,'合成管理员');
    assert(picked.picked_up_at);
    assert.equal((await t.service(
      'select public.pkc_points_shop_admin_pickup_order($1,$2,$3) v',[first.voucher,ADMIN,'合成管理员'])).code,'already_used');
    assert.equal((await t.service(
      'select public.pkc_points_shop_admin_preview_voucher($1,$2,$3) v',[first.voucher,ADMIN,'合成管理员'])).code,'already_used');
    assert.equal((await t.order(A,first.id)).voucher,null);
    await assert.rejects(()=>t.service(
      'select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',
      [first.id,'已领取不可退',uuid(),ADMIN,'合成管理员']),/不能取消/);

    const second=await t.redeem(A,item.id,uuid());
    const cancelled=await t.service(
      'select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',
      [second.id,'本地合成取消',uuid(),ADMIN,'合成管理员']);
    assert.equal(cancelled.status,'cancelled');
    assert.equal((await t.service(
      'select public.pkc_points_shop_admin_preview_voucher($1,$2,$3) v',[second.voucher,ADMIN,'合成管理员'])).code,'cancelled');

    for(let i=0;i<10;i++){
      assert.equal((await t.service(
        'select public.pkc_points_shop_admin_preview_voucher($1,$2,$3) v',['PKC1'+'0'.repeat(64),LIMITED,'限速合成管理员'])).code,'invalid_voucher');
    }
    assert.equal((await t.service(
      'select public.pkc_points_shop_admin_preview_voucher($1,$2,$3) v',['PKC1'+'0'.repeat(64),LIMITED,'限速合成管理员'])).code,'rate_limited');
  }finally{await t.db.close();}
});

test('last-item contention, cancellation compensation, idempotent refund and closed-store order viewing',async()=>{
  const t=await setup();
  try{
    await t.settings({store_enabled:true});
    const last=await t.product(null,productPayload({points_price:10,stock_total:1,stock_remaining:1}));
    const winner=await t.redeem(A,last.id,uuid());
    await assert.rejects(()=>t.redeem(B,last.id,uuid()),/库存不足/);
    assert.equal((await t.overview(A)).balance,90);
    assert.equal((await t.overview(B)).balance,5);
    assert.equal((await t.dashboard()).orders.length,1);

    const cancelRequest=uuid();
    const cancelled=await t.service(
      'select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',
      [winner.id,'合成取消退款',cancelRequest,ADMIN,'合成管理员']);
    assert.equal(cancelled.status,'cancelled');
    assert.equal(cancelled.refund_balance_after,100);
    const repeat=await t.service(
      'select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',
      [winner.id,'重复请求不应再退款',uuid(),ADMIN,'合成管理员']);
    assert.equal(repeat.status,'cancelled');
    const after=await t.overview(A);
    assert.equal(after.balance,100);
    assert.equal((await t.dashboard()).products[0].stock_remaining,1);
    assert.equal((await t.db.query(
      "select count(*)::int n from public.historical_point_ledger where user_id=$1 and kind='shop_refund'",[A])).rows[0].n,1);
    assert.equal((await t.db.query(
      "select count(*)::int n from pkc_points_shop.order_events where order_id=$1 and event_type='cancelled'",[winner.id])).rows[0].n,1);

    const disabled=await t.settings({store_enabled:false});
    assert.equal(disabled.state,'closed');
    const closedView=await t.overview(A);
    assert.equal(closedView.settings.state,'closed');
    assert.equal(closedView.balance,100);
    assert.equal(closedView.orders[0].status,'cancelled');
    assert.equal((await t.order(A,winner.id)).cancel_reason,'合成取消退款');
    assert.equal((await t.order(A,winner.id)).voucher,null);
    await assert.rejects(()=>t.redeem(A,last.id,uuid()),/未开放/);

    const second=await t.product(null,productPayload({points_price:7,stock_total:2,stock_remaining:2}));
    await t.settings({store_enabled:true});
    await t.product(second,{is_active:false});
    await assert.rejects(()=>t.redeem(A,second.id,uuid()),/已下架/);
    await t.product({...second,is_active:false,version:2},{is_active:true,points_price:8});
    const changedOrder=await t.redeem(A,second.id,uuid());
    assert.equal(changedOrder.points_price,8);
    assert.equal((await t.overview(A)).balance,92);
  }finally{await t.db.close();}
});

test('server-side role boundaries, invalid admin identity and immutable audit/events',async()=>{
  const t=await setup();
  try{
    await t.asRole('anon');
    const publicCatalog=await t.db.query('select public.pkc_points_shop_catalog() v').then(r=>r.rows[0].v);
    assert.equal(publicCatalog.season,'all-seasons');
    assert.deepEqual(publicCatalog.products,[]);
    assert.equal(publicCatalog.balance,undefined);
    await assert.rejects(()=>t.db.query('select public.pkc_points_shop_overview()'),/permission denied|请先登录/i);
    await t.reset();
    await t.asRole('authenticated',{sub:A,role:'authenticated',is_anonymous:true});
    await assert.rejects(()=>t.db.query('select public.pkc_points_shop_overview()'),/非匿名/);
    await t.reset();
    await t.asRole('authenticated',{sub:A,role:'authenticated',is_anonymous:false});
    await assert.rejects(()=>t.db.query("select public.pkc_points_shop_admin_dashboard(null)"),/permission denied/);
    await assert.rejects(()=>t.db.query('select * from pkc_points_shop.orders'),/permission denied/);
    await assert.rejects(()=>t.db.query('select * from pkc_points_shop.runtime'),/permission denied/);
    await t.reset();
    await assert.rejects(()=>t.service(
      'select public.pkc_points_shop_admin_update_settings($1::jsonb,$2,$3) v',
      [JSON.stringify({version:1,store_enabled:true,redemption_opens_at:null,redemption_closes_at:null}),'not-a-uuid','伪造']),/管理员身份无效/);
    await assert.rejects(()=>t.admin('pkc_points_shop_admin_update_settings',
      {version:1,store_enabled:true,redemption_opens_at:null,redemption_closes_at:null},CHAIR,'<script>'),/显示名称/);

    await t.settings({store_enabled:true});
    const item=await t.product(null,productPayload());
    const purchased=await t.redeem(A,item.id,uuid());
    await assert.rejects(()=>t.db.query('delete from pkc_points_shop.orders where id=$1',[purchased.id]),/不可修改或删除/);
    await assert.rejects(()=>t.db.query(
      "update pkc_points_shop.order_events set details='{}' where order_id=$1",[purchased.id]),/不可修改或删除/);
    await assert.rejects(()=>t.db.query("delete from pkc_points_shop.audit where action='customer_redeem'"),/不可修改或删除/);
  }finally{await t.db.close();}
});

test('emergency disable closes redemption idempotently without deleting orders or blocking customer reads',async()=>{
  const t=await setup();
  try{
    await t.settings({store_enabled:true});
    const item=await t.product(null,productPayload({points_price:8,stock_total:2,stock_remaining:2}));
    const order=await t.redeem(A,item.id,uuid());
    const at=await t.db.query(`select id from pkc_points_shop.audit
      where action='settings.emergency_disabled'`);
    assert.equal(at.rows.length,0);
    const disable=await readFile(new URL('../../database/points-shop-disable.sql',import.meta.url),'utf8');
    await t.db.exec(disable);
    assert.equal((await t.dashboard()).settings.store_enabled,false);
    const audits=await t.db.query(`select id from pkc_points_shop.audit
      where action='settings.emergency_disabled'`);
    assert.equal(audits.rows.length,1);
    await t.db.exec(disable);
    assert.equal((await t.db.query(`select count(*)::int n from pkc_points_shop.audit
      where action='settings.emergency_disabled'`)).rows[0].n,1);
    assert.equal((await t.order(A,order.id)).voucher,order.voucher);
    assert.equal((await t.overview(A)).orders.length,1);
    await assert.rejects(()=>t.redeem(A,item.id,uuid()),/未开放/);
  }finally{await t.db.close();}
});
