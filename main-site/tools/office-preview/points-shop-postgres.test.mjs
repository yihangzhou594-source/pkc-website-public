import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

// Optional disposable PostgreSQL concurrency suite. The normal PGlite suite is
// self-contained; this adds two genuinely independent database connections when
// a trusted local embedded-postgres installation is supplied.
const root=process.env.PKC_EMBEDDED_PG_ROOT;
const A='10000000-0000-4000-8000-000000000001';
const CHAIR='20000000-0000-4000-8000-000000000001';
const ADMIN='20000000-0000-4000-8000-000000000002';

async function freePort(){
  const probe=createServer();
  await new Promise((resolve,reject)=>probe.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  return port;
}

test('real PostgreSQL parallel transactions: last item, same-user duplicate, pickup and refund',{skip:!root},async()=>{
  const tempRequire=createRequire(path.join(root,'package.json'));
  const {default:EmbeddedPostgres}=await import(pathToFileURL(path.join(root,'node_modules/embedded-postgres/dist/index.js')).href);
  const {Client}=tempRequire('pg');
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'pkc-points-shop-pg-'));
  const port=await freePort(),errors=[];
  const server=new EmbeddedPostgres({
    databaseDir:dataDir,user:'postgres',password:'synthetic-only-password',
    port,host:'127.0.0.1',persistent:false,autoRehydrateSymlinks:true,
    onLog:()=>{},onError:error=>errors.push(error)
  });
  const clients=[];let started=false;
  const connect=async(role,actor)=>{
    const client=new Client({host:'127.0.0.1',port,user:'postgres',password:'synthetic-only-password',database:'postgres'});
    await client.connect();clients.push(client);
    await client.query('set role '+role);
    if(actor)await client.query("select set_config('request.jwt.claims',$1,false)",
      [JSON.stringify({sub:actor,role:'authenticated',is_anonymous:false})]);
    return client;
  };
  try{
    await server.initialise();
    await server.start();
    started=true;
    const admin=new Client({host:'127.0.0.1',port,user:'postgres',password:'synthetic-only-password',database:'postgres'});
    await admin.connect();clients.push(admin);
    await admin.query(await readFile(new URL('./points-shop-fixture.sql',import.meta.url),'utf8'));
    await admin.query(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
    await admin.query(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
    await admin.query(await readFile(new URL('../../database/points-shop-admin-bridge-credential.sql',import.meta.url),'utf8'));
    const parsed=value=>typeof value==='string'?JSON.parse(value):value;
    const json=async (client,fn,payload,actor=CHAIR)=>parsed((await client.query(
      `select public.${fn}($1::jsonb,$2,$3) v`,[JSON.stringify(payload),actor,'合成并发管理员'])).rows[0].v);
    let settings=parsed((await admin.query('select public.pkc_points_shop_admin_dashboard(null) v')).rows[0].v).settings;
    settings=await json(admin,'pkc_points_shop_admin_update_settings',{...settings,store_enabled:true});
    assert.equal(settings.state,'open');

    // Two independent authenticated sessions race for the only remaining item.
    const last=await json(admin,'pkc_points_shop_admin_save_product',{
      name_zh:'并发最后一件',name_en:'Concurrent last item',description_zh:'',description_en:'',image_url:null,
      points_price:2,stock_total:1,stock_remaining:1,available_from:null,available_until:null,is_active:true
    });
    const userA=await connect('authenticated',A),userB=await connect('authenticated','10000000-0000-4000-8000-000000000002');
    const race=await Promise.allSettled([
      userA.query('select public.pkc_points_shop_redeem($1,$2) v',[last.id,crypto.randomUUID()]),
      userB.query('select public.pkc_points_shop_redeem($1,$2) v',[last.id,crypto.randomUUID()])
    ]);
    assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
    assert.equal(race.filter(result=>result.status==='rejected').length,1);
    const afterLast=await admin.query(`select
      (select stock_remaining from pkc_points_shop.products where id=$1)::int stock,
      (select count(*) from pkc_points_shop.orders where product_id=$1)::int orders,
      (select balance from public.historical_wallets where user_id=$2)::int balance_a,
      (select balance from public.historical_wallets where user_id=$3)::int balance_b`,[last.id,A,'10000000-0000-4000-8000-000000000002']);
    assert.equal(afterLast.rows[0].stock,0);assert.equal(afterLast.rows[0].orders,1);
    assert.equal(afterLast.rows[0].balance_a+afterLast.rows[0].balance_b,103);
    assert((afterLast.rows[0].balance_a===98&&afterLast.rows[0].balance_b===5)
      ||(afterLast.rows[0].balance_a===100&&afterLast.rows[0].balance_b===3));
    const aAfterLast=afterLast.rows[0].balance_a;

    // Same user and request id on independent connections produce one order.
    const duplicateItem=await json(admin,'pkc_points_shop_admin_save_product',{
      name_zh:'并发重复请求',name_en:'Concurrent duplicate',description_zh:'',description_en:'',image_url:null,
      points_price:2,stock_total:2,stock_remaining:2,available_from:null,available_until:null,is_active:true
    });
    const request=crypto.randomUUID();
    const duplicateClients=[await connect('authenticated',A),await connect('authenticated',A)];
    const duplicate=await Promise.all(duplicateClients.map(client=>client.query(
      'select public.pkc_points_shop_redeem($1,$2) as value',[duplicateItem.id,request])));
    const first=parsed(duplicate[0].rows[0].value),second=parsed(duplicate[1].rows[0].value);
    assert.equal(first.id,second.id);assert.equal(first.voucher,second.voucher);
    assert.equal((await admin.query('select balance::int from public.historical_wallets where user_id=$1',[A])).rows[0].balance,aAfterLast-2);
    assert.equal((await admin.query('select count(*)::int n from pkc_points_shop.orders where request_id=$1',[request])).rows[0].n,1);

    // Two OA workers race to consume the same one-time voucher.
    const pickupClients=[await connect('service_role'),await connect('service_role')];
    const pickups=await Promise.all(pickupClients.map((client,index)=>client.query(
      'select public.pkc_points_shop_admin_pickup_order($1,$2,$3) v',
      [first.voucher,index?ADMIN:CHAIR,index?'合成管理员二':'合成管理员一'])));
    const pickupResults=pickups.map(result=>parsed(result.rows[0].v));
    assert.equal(pickupResults.filter(result=>result.ok===true).length,1);
    assert.equal(pickupResults.filter(result=>result.code==='already_used').length,1);
    assert.equal((await admin.query("select count(*)::int n from pkc_points_shop.order_events where order_id=$1 and event_type='picked_up'",[first.id])).rows[0].n,1);

    // Two cancellation/refund requests race; only one wallet credit and one stock restoration post.
    const refundItem=await json(admin,'pkc_points_shop_admin_save_product',{
      name_zh:'并发退款测试',name_en:'Concurrent refund',description_zh:'',description_en:'',image_url:null,
      points_price:3,stock_total:2,stock_remaining:2,available_from:null,available_until:null,is_active:true
    });
    const refundOrder=parsed((await userA.query(
      'select public.pkc_points_shop_redeem($1,$2) v',[refundItem.id,crypto.randomUUID()])).rows[0].v);
    const cancelClients=[await connect('service_role'),await connect('service_role')];
    const cancels=await Promise.all(cancelClients.map((client,index)=>client.query(
      'select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',
      [refundOrder.id,'并发合成取消 '+(index+1),crypto.randomUUID(),index?ADMIN:CHAIR,index?'合成管理员二':'合成管理员一'])));
    assert(cancels.every(result=>parsed(result.rows[0].v).status==='cancelled'));
    assert.equal((await admin.query('select balance::int from public.historical_wallets where user_id=$1',[A])).rows[0].balance,aAfterLast-2);
    assert.equal((await admin.query(
      "select count(*)::int n from public.historical_point_ledger where user_id=$1 and kind='shop_refund'",[A])).rows[0].n,1);
    assert.equal((await admin.query('select stock_remaining::int from pkc_points_shop.products where id=$1',[refundItem.id])).rows[0].stock_remaining,2);
    // A pickup and refund can race against the same order: never both.
    const contested=await json(admin,'pkc_points_shop_admin_save_product',{
      name_zh:'并发交付与退款',name_en:'Pickup vs refund',description_zh:'',description_en:'',image_url:null,
      points_price:1,stock_total:1,stock_remaining:1,is_active:true
    });
    const startBalance=(await admin.query('select balance::int from public.historical_wallets where user_id=$1',[A])).rows[0].balance;
    const contestedOrder=parsed((await userA.query('select public.pkc_points_shop_redeem($1,$2) v',[contested.id,crypto.randomUUID()])).rows[0].v);
    await Promise.allSettled([
      pickupClients[0].query('select public.pkc_points_shop_admin_pickup_order($1,$2,$3) v',[contestedOrder.voucher,CHAIR,'Synthetic chair']),
      cancelClients[0].query('select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',[contestedOrder.id,'Synthetic refund',crypto.randomUUID(),ADMIN,'Synthetic admin'])
    ]);
    const afterContest=(await admin.query(`select o.status,p.stock_remaining::int stock,
      (select balance from public.historical_wallets where user_id=$2)::int balance,
      (select count(*) from pkc_points_shop.order_events where order_id=o.id and event_type in ('picked_up','cancelled'))::int events
      from pkc_points_shop.orders o join pkc_points_shop.products p on p.id=o.product_id where o.id=$1`,[contestedOrder.id,A])).rows[0];
    assert.equal(afterContest.events,1);
    assert(['picked_up','cancelled'].includes(afterContest.status));
    assert.equal(afterContest.stock,afterContest.status==='cancelled'?1:0);
    assert.equal(afterContest.balance,afterContest.status==='cancelled'?startBalance:startBalance-1);
    // Quote optimistic concurrency forbids charging a stale price even if
    // enough stock remains. A fresh quote can be used on the second attempt.
    const priceRace=await json(admin,'pkc_points_shop_admin_save_product',{
      name_zh:'并发报价',name_en:'Concurrent quote',points_price:1,stock_total:2,stock_remaining:2,is_active:true
    });
    const quoted=await Promise.allSettled([
      userA.query('select public.pkc_points_shop_redeem_quoted_v1($1,$2,$3,$4) v',[priceRace.id,crypto.randomUUID(),priceRace.version,1]),
      userB.query('select public.pkc_points_shop_redeem_quoted_v1($1,$2,$3,$4) v',[priceRace.id,crypto.randomUUID(),priceRace.version,1])
    ]);
    assert.equal(quoted.filter(x=>x.status==='fulfilled').length,1);
    assert.match(quoted.find(x=>x.status==='rejected').reason.message,/商品价格或库存已变更/);
    assert.equal((await admin.query('select stock_remaining::int v from pkc_points_shop.products where id=$1',[priceRace.id])).rows[0].v,1);
    console.log('PASS real PostgreSQL: independent connections for last-item race, same-user duplicate, voucher pickup race, refund race, pickup vs refund and stale quote.');
  }catch(error){
    if(errors.length)console.error('embedded-postgres diagnostics:',errors.slice(0,5));
    throw error;
  }finally{
    await Promise.allSettled(clients.map(client=>client.end().catch(()=>{})));
    if(started)await Promise.race([server.stop().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,5000))]);
    await rm(dataDir,{recursive:true,force:true}).catch(()=>{});
  }
});
