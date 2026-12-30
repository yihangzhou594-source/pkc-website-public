import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {test} from 'node:test';

const require=createRequire(process.env.PKC_PGLITE_MODULE?join(process.env.PKC_PGLITE_MODULE,'package.json'):import.meta.url);
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002',C='10000000-0000-4000-8000-000000000003';
const actor='20000000-0000-4000-8000-000000000001';
const match='30000000-0000-4000-8000-000000000001';
const match2='30000000-0000-4000-8000-000000000002';
const migration=await readFile(new URL('../../database/points-wallet-continuity.sql',import.meta.url),'utf8');
const num=x=>Number(x);
async function fixture(){
 const db=new PGlite({extensions:{pgcrypto}});
 await db.exec(await readFile(new URL('./points-shop-fixture.sql',import.meta.url),'utf8'));
 await db.exec(`
   create table auth.users(id uuid primary key);
   insert into auth.users values ('${A}'),('${B}'),('${C}');
   create table public.r16_wallets(user_id uuid primary key,balance integer not null);
   create table public.r16_entries(status text not null);
   create table public.r16_ledger(user_id uuid,amount integer);
   insert into public.r16_wallets values ('${A}',100),('${B}',5);
   insert into public.r16_entries values ('won'),('lost'),('refunded'),('cancelled');
   insert into public.r16_ledger values ('${A}',150),('${A}',-50),('${B}',5);
   create function public.r16_place() returns void language sql as $$ select $$;
   grant execute on function public.r16_place() to authenticated;
 `);
 const as=async(role,user,sql,args=[])=>{
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims',$1,false)",[user?JSON.stringify({sub:user,role,is_anonymous:false}):'']);
  await db.exec('set role '+role);
  try{return (await db.query(sql,args)).rows[0]?.v;}finally{await db.exec('reset role');}
 };
 const credit=(id=match,awards=[{subject:A,points:3},{subject:C,points:1}],result=1,role='service_role',season='2027-spring')=>as(role,null,'select public.pkc_points_award_v1($1,$2,1,1,$3,$4::jsonb) v',[season,id,result,JSON.stringify(awards)]);
 const overview=user=>as('authenticated',user,'select public.pkc_points_shop_overview() v');
 const service=(sql,args)=>as('service_role',null,sql,args);
 return {db,as,credit,overview,service};
}
test('persistent wallet: safe cutover, freeze, credit replay, old/new points redemption and exact refund',async()=>{
 const f=await fixture();const {db,as,credit,overview,service}=f;
 try{
  await db.exec(migration);
  await db.exec(migration);
  assert.equal(num((await db.query('select total_balance v from pkc_points_wallet.cutover')).rows[0].v),105);
  assert.equal(num((await db.query('select count(*) v from pkc_points_wallet.entries')).rows[0].v),2);
  await assert.rejects(()=>db.exec("update public.r16_wallets set balance=0"),/不可修改/);
  await assert.rejects(()=>as('authenticated',A,'select public.r16_place() v'),/permission denied/);
  await assert.rejects(()=>as('authenticated',A,'select * from pkc_points_wallet.accounts'),/permission denied/);
  await assert.rejects(()=>credit(match,[{subject:A,points:3}],1,'authenticated'),/permission denied/);
  await assert.rejects(()=>credit(match,[{subject:A,points:3},{subject:A,points:3}]),/重复账号/);
  assert.equal(num((await db.query('select count(*) v from pkc_points_wallet.entries')).rows[0].v),2);
  assert.deepEqual(await credit(),{ok:true,count:2});
  assert.deepEqual(await credit(),{ok:true,count:2});
  await assert.rejects(()=>credit(match,[{subject:A,points:2}],1),/重复积分流水/);
  await assert.rejects(()=>credit(match,[{subject:A,points:3}],2),/重复积分流水/);
  await assert.rejects(()=>credit(match,[{subject:B,points:1}],2),/赛果版本不一致/);
  await assert.rejects(()=>credit(match2,[{subject:B,points:-3}]),/明细无效/);
  assert.equal(num((await db.query('select sum(balance) v from pkc_points_wallet.accounts')).rows[0].v),109);
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
  assert.equal((await overview(A)).balance,103);
  assert.equal((await overview(B)).balance,5);
  assert.equal((await overview(C)).balance,1);
  assert.deepEqual((await overview(A)).ledger.map(x=>x.source),['prediction_award','legacy_carry']);
  assert.deepEqual((await overview(C)).ledger.map(x=>x.source),['prediction_award']);
  await service('select public.pkc_points_shop_admin_update_settings($1::jsonb,$2,$3) v',[JSON.stringify({version:1,store_enabled:true}),actor,'Chair']);
  const prod=await service('select public.pkc_points_shop_admin_save_product($1::jsonb,$2,$3) v',[JSON.stringify({name_zh:'测试',name_en:'Test',points_price:102,stock_total:1,stock_remaining:1,is_active:true}),actor,'Chair']);
  const request=crypto.randomUUID();
  const holdId='a'.repeat(64);
  const hold=(action,id=holdId)=>service('select public.pkc_points_hold_v1($1,$2,$3,$4) v',['2027-spring',match,id,action]);
  assert.deepEqual(await hold('hold'),{ok:true,active:true});
  assert.deepEqual(await hold('hold','b'.repeat(64)),{ok:true,active:true});
  await assert.rejects(()=>as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,request]),/对账中/);
  await hold('release');
  await assert.rejects(()=>as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,request]),/对账中/);
  await hold('release','b'.repeat(64));
  const order=await as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,request]);
  assert.equal(order.balance_after,1);
  assert.equal((await overview(A)).balance,1);
  const repeat=await as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,request]);
  assert.equal(repeat.id,order.id);
  assert.equal((await overview(A)).balance,1);
  await service('select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',[order.id,'Synthetic cancellation',crypto.randomUUID(),actor,'Chair']);
  assert.equal((await overview(A)).balance,103);
  await db.exec(migration); // no new opening credits, even with shop orders.
  assert.equal((await overview(A)).balance,103);
  assert.equal(num((await db.query('select count(*) v from pkc_points_wallet.entries where source=\'legacy_carry\'')).rows[0].v),2);
  assert.equal(num((await db.query('select sum(balance) v from public.r16_wallets')).rows[0].v),105);
 }finally{await db.close();}
});

test('Public copy preserves cross-season spending and bilingual leaderboard status',async()=>{ const page=await readFile(new URL('../../site/season2027/predictions.html',import.meta.url),'utf8'); assert.match(page,/未使用的账户积分跨赛季继承/);assert.match(page,/Unspent account points carry forward/);assert.match(page,/data-en="Loading the prediction leaderboard[.]"/);assert.doesNotMatch(page,/不会转入新赛季|do not apply to Spring 2027/); });

// Dedicated service key carries no Supabase service_role capability.
test('dedicated award and hold bridge refuses missing/wrong/disabled/wrong-season key and preserves replay safety',async()=>{
 const f=await fixture();const {db,as,overview}=f;
 const season='2027-spring',secret='9'.repeat(64),wrong='8'.repeat(64),id=crypto.randomUUID();
 const request=async(role,key,sql,args)=>{await db.query("select set_config('request.headers',$1,false)",[JSON.stringify(key?{'x-pkc-points-award':key}:{})]);return as(role,null,sql,args);};
 const award=(role='anon',key=secret,s=season,points=3)=>request(role,key,'select public.pkc_points_award_bridge_v1($1,$2,1,1,1,$3::jsonb) v',[s,id,JSON.stringify([{subject:A,points}])]);
 try{await db.exec(migration);
  await db.exec(await readFile(new URL('../../database/points-award-bridge-credential.sql',import.meta.url),'utf8'));
  await assert.rejects(()=>award(),/denied/);
  await db.query("insert into pkc_points_wallet.award_bridge_auth(season,key_hash,enabled) values($1,encode(sha256(convert_to($2,'UTF8')),'hex'),false)",[season,secret]);
  await assert.rejects(()=>award(),/denied/);
  await db.exec('update pkc_points_wallet.award_bridge_auth set enabled=true');
  await assert.rejects(()=>award('anon',null),/denied/);
  await assert.rejects(()=>award('anon',wrong),/denied/);
  await assert.rejects(()=>award('anon',secret,'2026-autumn'),/denied/);
  await assert.rejects(()=>award('authenticated'),/permission denied/);
  await assert.rejects(()=>award('service_role'),/permission denied/);
  await assert.rejects(()=>award('anon',secret,season,9),/points policy/);
  await assert.rejects(()=>request('anon',secret,'select public.pkc_points_award_v1($1,$2,1,1,1,$3::jsonb) v',[season,id,JSON.stringify([{subject:A,points:3}])]),/permission denied/);
  assert.deepEqual(await award(),{ok:true,count:1});assert.deepEqual(await award(),{ok:true,count:1});
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));assert.equal((await overview(A)).balance,103);
  const hold=(action,key=secret)=>request('anon',key,'select public.pkc_points_hold_bridge_v1($1,$2,$3,$4) v',[season,id,'a'.repeat(64),action]);
  await assert.rejects(()=>hold('hold',wrong),/denied/);assert.deepEqual(await hold('hold'),{ok:true,active:true});assert.deepEqual(await hold('release'),{ok:true,active:false});
  await assert.rejects(()=>as('anon',null,'select * from pkc_points_wallet.award_bridge_auth'),/permission denied/);
 }finally{await db.close();}
});


test('shop admin bridge requires distinct explicit credential and is confined to shop operations',async()=>{
 const f=await fixture();const {db,as,overview}=f;
 const secret='7'.repeat(64),bad='6'.repeat(64);
 const send=async(key,action,payload={},role='anon')=>{
  await db.query("select set_config('request.headers',$1,false)",[JSON.stringify(key?{'x-pkc-points-shop-admin':key}:{})]);
  return as(role,null,'select public.pkc_points_shop_manage_bridge_v1($1,$2::jsonb,$3,$4) v',[action,JSON.stringify(payload),actor,'Chair']);
 };
 try{
  await db.exec(migration);
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-admin-bridge-credential.sql',import.meta.url),'utf8'));
  await assert.rejects(()=>send(null,'dashboard'),/denied/);
  await db.query("insert into pkc_points_shop.admin_bridge_auth(singleton,key_hash) values(true,encode(sha256(convert_to($1,'UTF8')),'hex'))",[secret]);
  await assert.rejects(()=>send(secret,'dashboard'),/denied/);
  await db.exec('update pkc_points_shop.admin_bridge_auth set enabled=true');
  await assert.rejects(()=>send(bad,'dashboard'),/denied/);
  await assert.rejects(()=>send(secret,'dashboard',{},'authenticated'),/permission denied/);
  await assert.rejects(()=>send(secret,'award',{}),/invalid shop action/);
  await assert.rejects(()=>as('anon',null,'select * from pkc_points_shop.admin_bridge_auth'),/permission denied/);
  const dashboard=await send(secret,'dashboard',{});assert.equal(dashboard.settings.store_enabled,false);
  const settings=await send(secret,'settings',{version:dashboard.settings.version,store_enabled:true});
  assert.equal(settings.store_enabled,true);
  const product=await send(secret,'product',{name_zh:'合成商品',name_en:'Synthetic item',points_price:101,stock_total:2,stock_remaining:2,is_active:true});
  await f.credit(match,[{subject:A,points:3}]);
  const request=crypto.randomUUID();
  const order=await as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[product.id,request]);
  assert.equal((await overview(A)).balance,2,'legacy 100 + current 3 spent together');
  const preview=await send(secret,'verify',{token:order.voucher});
  assert.equal(preview.order.id,order.id);
  const refund=await send(secret,'cancel',{order_id:order.id,reason:'Synthetic refund',request_id:crypto.randomUUID()});
  assert.equal(refund.status,'cancelled');assert.equal((await overview(A)).balance,103);
  assert.equal((await send(secret,'pickup',{token:order.voucher})).code,'cancelled');
  const second=await as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[product.id,crypto.randomUUID()]);
  assert.equal((await send(secret,'pickup',{token:second.voucher})).order.status,'picked_up');
  assert.equal((await send(secret,'pickup',{token:second.voucher})).code,'already_used');
  assert.equal((await overview(A)).balance,2);
  assert.equal((await send(secret,'dashboard')).products[0].stock_remaining,1);
  await db.exec(await readFile(new URL('../../database/points-shop-admin-bridge-credential.sql',import.meta.url),'utf8'));
  assert.equal((await send(secret,'dashboard')).settings.store_enabled,true,'migration rerun never resets shop settings');
 }finally{await db.close();}
});

test('shop idempotency keys cannot cross products; stock edits preserve fulfilled and outstanding orders',async()=>{
 const f=await fixture();const {db,as,overview,service}=f;
 const admin=(fn,payload)=>service('select public.'+fn+'($1::jsonb,$2,$3) v',[JSON.stringify(payload),actor,'Chair']);
 try{
  await db.exec(migration);
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
  await admin('pkc_points_shop_admin_update_settings',{version:1,store_enabled:true});
  const create=label=>admin('pkc_points_shop_admin_save_product',{name_zh:label,name_en:label,points_price:10,stock_total:2,stock_remaining:2,is_active:true});
  const p=await create('Item A'),q=await create('Item B'),request=crypto.randomUUID();
  const redeem=(product,req)=>as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[product,req]);
  await assert.rejects(()=>as('authenticated',A,'select public.pkc_points_shop_redeem_quoted_v1($1,$2,$3,$4) v',[p.id,request,p.version,9]),/商品价格或库存已变更/);
  assert.equal((await overview(A)).balance,100);
  const o=await as('authenticated',A,'select public.pkc_points_shop_redeem_quoted_v1($1,$2,$3,$4) v',[p.id,request,p.version,10]);
  assert.equal((await overview(A)).balance,90);
  // Retries of the exact transaction remain safe after version/stock changed.
  assert.equal((await as('authenticated',A,'select public.pkc_points_shop_redeem_quoted_v1($1,$2,$3,$4) v',[p.id,request,p.version,10])).id,o.id);
  await assert.rejects(()=>redeem(q.id,request),/请求编号已用于另一商品/);
  assert.equal((await overview(A)).balance,90);
  const dashboard=await service('select public.pkc_points_shop_admin_dashboard(null) v');
  const current=dashboard.products.find(x=>x.id===p.id);
  await assert.rejects(()=>admin('pkc_points_shop_admin_save_product',{...current,stock_total:1,stock_remaining:1}),/库存总数不足以覆盖/);
  await service('select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',[o.id,'Synthetic return',crypto.randomUUID(),actor,'Chair']);
  assert.equal((await overview(A)).balance,100);
  const result=await service('select public.pkc_points_shop_admin_dashboard(null) v');
  assert.equal(result.products.find(x=>x.id===p.id).stock_remaining,2);
 }finally{await db.close();}
});

test('two-season authority never reinitializes wallet or shop, rejects future draft and retired keys, and isolates match receipts',async()=>{
 const f=await fixture();const {db,as,overview,service}=f;
 const spring='2027-spring',autumn='2027-autumn',key1='a'.repeat(64),key2='b'.repeat(64);
 const first=crypto.randomUUID(),second=crypto.randomUUID(),holdOnly=crypto.randomUUID();
 const request=async(key,sql,args)=>{await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-pkc-points-award':key})]);return as('anon',null,sql,args);};
 const award=(season,key,id=first,points=3)=>request(key,'select public.pkc_points_award_bridge_v1($1,$2,1,1,1,$3::jsonb) v',[season,id,JSON.stringify([{subject:A,points}])]);
 const hold=(season,key,id,action='hold')=>request(key,'select public.pkc_points_hold_bridge_v1($1,$2,$3,$4) v',[season,id,'c'.repeat(64),action]);
 try{
  await db.exec(migration);
  await db.exec(await readFile(new URL('../../database/points-award-bridge-credential.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../database/points-shop-hardening.sql',import.meta.url),'utf8'));
  // The independently managed lifecycle schema owns activation. This fixture is deliberately synthetic.
  await db.exec(`create schema pkc_oa_enrollment;create table pkc_oa_enrollment.season(id text primary key,archived boolean not null default false);
   insert into pkc_oa_enrollment.season values('${spring}',false),('${autumn}',false);
   create table pkc_oa_enrollment.season_active_context(singleton boolean primary key check(singleton),season text not null references pkc_oa_enrollment.season(id),revision integer not null);
   insert into pkc_oa_enrollment.season_active_context values(true,'${spring}',1);
   create function pkc_oa_enrollment.active_season_id() returns text language sql stable set search_path=pg_catalog as $$ select season from pkc_oa_enrollment.season_active_context where singleton $$;`);
  await db.query("insert into pkc_points_wallet.award_bridge_auth values($1,encode(sha256(convert_to($2,'UTF8')),'hex'),true),($3,encode(sha256(convert_to($4,'UTF8')),'hex'),true)",[spring,key1,autumn,key2]);
  const candidate=await readFile(new URL('../../database/points-season-authority.sql',import.meta.url),'utf8');
  await db.exec(candidate);
  // Actual PostgreSQL lock mode is stronger than an unlocked EXISTS predicate.
  // The row-share relation lock is observable during the same transaction; row
  // conflicts themselves require two concurrent PostgreSQL connections.
  await db.exec('BEGIN');
  try{
   await db.query('SELECT pkc_points_wallet.require_active_award_season($1,$2)',[spring,first]);
   const locks=(await db.query("SELECT mode FROM pg_locks WHERE pid=pg_backend_pid() AND relation='pkc_oa_enrollment.season'::regclass AND granted")).rows.map(x=>x.mode);
   assert(locks.includes('RowShareLock'),'award authorization must lock active season row against concurrent archiving');
  }finally{await db.exec('ROLLBACK');}
  await assert.rejects(()=>award(autumn,key2,second),/inactive season/);
  await assert.rejects(()=>hold(autumn,key2,second),/inactive season/);
  await assert.rejects(()=>service('select public.pkc_points_hold_v1($1,$2,$3,$4) v',[autumn,second,'d'.repeat(64),'hold']),/inactive season/);
  await assert.rejects(()=>f.credit(second,[{subject:A,points:3}],1,'service_role',autumn),/inactive season/);
  assert.deepEqual(await award(spring,key1),{ok:true,count:1});
  assert.deepEqual(await award(spring,key1),{ok:true,count:1});
  assert.deepEqual(await hold(spring,key1,holdOnly),{ok:true,active:true});
  assert.deepEqual(await hold(spring,key1,holdOnly,'release'),{ok:true,active:false});
  await service('select public.pkc_points_shop_admin_update_settings($1::jsonb,$2,$3) v',[JSON.stringify({version:1,store_enabled:true}),actor,'Chair']);
  const prod=await service('select public.pkc_points_shop_admin_save_product($1::jsonb,$2,$3) v',[JSON.stringify({name_zh:'测试',name_en:'Test',points_price:10,stock_total:2,stock_remaining:2,is_active:true}),actor,'Chair']);
  const order=await as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,crypto.randomUUID()]);
  await service('select public.pkc_points_shop_admin_update_settings($1::jsonb,$2,$3) v',[JSON.stringify({version:2,store_enabled:false}),actor,'Chair']);
  const preserve=async()=>JSON.stringify((await db.query(`select (select jsonb_agg(a order by user_id) from pkc_points_wallet.accounts a) accounts,(select jsonb_agg(e order by id) from pkc_points_wallet.entries e) entries,(select jsonb_agg(c) from pkc_points_wallet.cutover c) cutover,(select jsonb_agg(o order by id) from pkc_points_shop.orders o) orders,(select jsonb_agg(p order by id) from pkc_points_shop.products p) products,(select jsonb_agg(s) from pkc_points_shop.settings s) settings`)).rows[0]);
  const before=await preserve();
  await db.exec(candidate);assert.equal(await preserve(),before,'migration repeat does not alter wallet/shop');
  // Owner-only synthetic activation: never a browser or points API operation.
  await db.exec(`update pkc_oa_enrollment.season set archived=true where id='${spring}';update pkc_oa_enrollment.season_active_context set season='${autumn}',revision=2 where singleton`);
  assert.equal(await preserve(),before,'season context change never touches wallet, shop or orders');
  await assert.rejects(()=>award(spring,key1),/inactive season/);
  await assert.rejects(()=>award(autumn,key1,second),/denied/);
  await assert.rejects(()=>award(autumn,key2,first),/match identity/);
  await assert.rejects(()=>award(autumn,key2,holdOnly),/match identity/);
  await assert.rejects(()=>request(key2,'select public.pkc_points_hold_bridge_v1($1,$2,$3,$4) v',[autumn,holdOnly,'e'.repeat(64),'hold']),/match identity/);
  await assert.rejects(()=>award(autumn,key2,second,9),/points policy/);
  assert.deepEqual(await award(autumn,key2,second,1),{ok:true,count:1});
  assert.deepEqual(await award(autumn,key2,second,1),{ok:true,count:1});
  assert.equal((await overview(A)).balance,94);
  const {rows}=await db.query('select season,match_id from pkc_points_wallet.match_releases order by season');
  assert.deepEqual(rows,[{season:autumn,match_id:second},{season:spring,match_id:first}]);
  assert.equal(num((await db.query("select count(*) v from pkc_points_wallet.entries where source='legacy_carry'")).rows[0].v),2);
  await assert.rejects(()=>as('authenticated',A,'select public.pkc_points_shop_redeem($1,$2) v',[prod.id,crypto.randomUUID()]),/关闭|未开放/);
  assert.equal((await overview(A)).orders[0].id,order.id);
  await service('select public.pkc_points_shop_admin_cancel_order($1,$2,$3,$4,$5) v',[order.id,'Synthetic carry-over cancellation',crypto.randomUUID(),actor,'Chair']);
  assert.equal((await overview(A)).balance,104);
 }finally{await db.close();}
});
