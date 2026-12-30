-- PKC persistent cross-season points shop.
-- CANDIDATE MIGRATION ONLY. Do not run against production without separate approval.
--
-- This migration deliberately does not create a wallet or balance table. Before
-- installing it, the database owner must verify and install the permanent wallet and
-- install these three owner-controlled adapters in this same database:
--
--   pkc_points_shop.historical_balance(uuid) returns bigint
--   pkc_points_shop.historical_ledger(uuid)
--     returns table(entry_id text, occurred_at timestamptz, source text,
--                   delta bigint, balance_after bigint)
--   pkc_points_shop.historical_post(uuid, bigint, text, uuid, uuid) returns bigint
--
-- historical_post inputs are (account_id, signed_delta, kind, order_id,
-- request_id). It must update the existing authoritative wallet and its ledger
-- atomically, reject a negative resulting balance, and be idempotent for the
-- same (order_id, kind). The migration fails and rolls back if any adapter is
-- missing. The adapters must be revoked from PUBLIC, anon and authenticated.

begin;

create extension if not exists pgcrypto;
set local search_path=pg_catalog,public,extensions;

create schema if not exists pkc_points_shop;

do $$
declare role_name text;
begin
  foreach role_name in array array['public','anon','authenticated','service_role'] loop
    if role_name = 'public' or exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on schema pkc_points_shop from %I',role_name);
    end if;
  end loop;
end
$$;

create table if not exists pkc_points_shop.settings (
  singleton boolean primary key default true check(singleton),
  store_enabled boolean not null default false,
  redemption_opens_at timestamptz,
  redemption_closes_at timestamptz,
  version integer not null default 1 check(version>0),
  updated_by text,
  updated_at timestamptz not null default clock_timestamp(),
  check(redemption_opens_at is null or redemption_closes_at is null
        or redemption_opens_at<redemption_closes_at)
);
insert into pkc_points_shop.settings(singleton,store_enabled,version)
values(true,false,1) on conflict(singleton) do nothing;

-- Private per-install voucher key. It is generated inside the database and is
-- never placed in source, API responses, audit details or browser storage.
create table if not exists pkc_points_shop.runtime (
  singleton boolean primary key default true check(singleton),
  voucher_key bytea not null check(octet_length(voucher_key)=32),
  created_at timestamptz not null default clock_timestamp()
);
insert into pkc_points_shop.runtime(singleton,voucher_key)
values(true,gen_random_bytes(32))
on conflict(singleton) do nothing;

create table if not exists pkc_points_shop.products (
  id uuid primary key default gen_random_uuid(),
  name_zh text not null check(char_length(btrim(name_zh)) between 1 and 80),
  name_en text not null check(char_length(btrim(name_en)) between 1 and 80),
  description_zh text not null default '' check(char_length(description_zh)<=1000),
  description_en text not null default '' check(char_length(description_en)<=1000),
  image_url text check(image_url is null or (
    char_length(image_url)<=1000 and image_url ~ '^(https://[^[:space:]"''<>]+|/[A-Za-z0-9._~!$&''()*+,;=:@%/-]*)$'
  )),
  points_price integer check(points_price is null or points_price between 1 and 10000000),
  stock_total integer not null default 0 check(stock_total between 0 and 10000000),
  stock_remaining integer not null default 0 check(stock_remaining between 0 and stock_total),
  available_from timestamptz,
  available_until timestamptz,
  is_active boolean not null default false,
  version integer not null default 1 check(version>0),
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(available_from is null or available_until is null or available_from<available_until)
);
create index if not exists points_shop_products_order
  on pkc_points_shop.products(created_at,id);

create table if not exists pkc_points_shop.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  request_id uuid not null,
  product_id uuid not null references pkc_points_shop.products(id) on delete restrict,
  product_name_zh text not null,
  product_name_en text not null,
  product_description_zh text not null,
  product_description_en text not null,
  product_image_url text,
  points_price integer not null check(points_price>0),
  balance_after bigint not null check(balance_after>=0),
  status text not null default 'pending_pickup'
    check(status in ('pending_pickup','picked_up','cancelled')),
  voucher_nonce bytea not null check(octet_length(voucher_nonce)=16),
  voucher_hash bytea not null unique check(octet_length(voucher_hash)=32),
  redeemed_at timestamptz not null default clock_timestamp(),
  status_updated_at timestamptz not null default clock_timestamp(),
  picked_up_at timestamptz,
  picked_up_by text,
  picked_up_by_label text,
  cancelled_at timestamptz,
  cancelled_by text,
  cancelled_by_label text,
  cancel_reason text,
  refund_balance_after bigint check(refund_balance_after is null or refund_balance_after>=0),
  check(picked_up_at is null or status='picked_up'),
  check(cancelled_at is null or status='cancelled'),
  check(status<>'picked_up' or (picked_up_at is not null and picked_up_by is not null)),
  check(status<>'cancelled' or (cancelled_at is not null and cancelled_by is not null
                                and cancel_reason is not null and refund_balance_after is not null)),
  unique(user_id,request_id)
);
create index if not exists points_shop_orders_user_time
  on pkc_points_shop.orders(user_id,redeemed_at desc,id desc);
create index if not exists points_shop_orders_status_time
  on pkc_points_shop.orders(status,redeemed_at desc,id desc);

create table if not exists pkc_points_shop.order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references pkc_points_shop.orders(id) on delete restrict,
  event_type text not null check(event_type in ('redeemed','picked_up','cancelled')),
  actor_type text not null check(actor_type in ('customer','admin')),
  actor_ref text not null,
  actor_label text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists points_shop_events_order
  on pkc_points_shop.order_events(order_id,created_at,id);

create table if not exists pkc_points_shop.audit (
  id bigint generated always as identity primary key,
  action text not null,
  actor_id text not null,
  actor_label text,
  target_type text not null,
  target_id text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists points_shop_audit_time
  on pkc_points_shop.audit(created_at desc,id desc);

-- Only failed attempts are retained, briefly, and only keyed by OA actor id.
create table if not exists pkc_points_shop.voucher_failures (
  id bigint generated always as identity primary key,
  actor_id text not null,
  attempted_at timestamptz not null default clock_timestamp()
);
create index if not exists points_shop_voucher_failures_actor
  on pkc_points_shop.voucher_failures(actor_id,attempted_at desc);

alter table pkc_points_shop.settings enable row level security;
alter table pkc_points_shop.runtime enable row level security;
alter table pkc_points_shop.products enable row level security;
alter table pkc_points_shop.orders enable row level security;
alter table pkc_points_shop.order_events enable row level security;
alter table pkc_points_shop.audit enable row level security;
alter table pkc_points_shop.voucher_failures enable row level security;

create or replace function pkc_points_shop.refuse_mutation()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  raise exception '积分商城审计和订单事件不可修改或删除' using errcode='55000';
end
$$;

drop trigger if exists points_shop_audit_immutable on pkc_points_shop.audit;
create trigger points_shop_audit_immutable
before update or delete on pkc_points_shop.audit
for each row execute function pkc_points_shop.refuse_mutation();

drop trigger if exists points_shop_events_immutable on pkc_points_shop.order_events;
create trigger points_shop_events_immutable
before update or delete on pkc_points_shop.order_events
for each row execute function pkc_points_shop.refuse_mutation();

drop trigger if exists points_shop_orders_no_delete on pkc_points_shop.orders;
create trigger points_shop_orders_no_delete
before delete on pkc_points_shop.orders
for each row execute function pkc_points_shop.refuse_mutation();

create or replace function pkc_points_shop.require_customer()
returns uuid language plpgsql stable security definer
set search_path=pg_catalog,public,auth
as $$
declare actor uuid;
begin
  actor:=auth.uid();
  if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then
    raise exception '请先登录非匿名主站账号' using errcode='28000';
  end if;
  return actor;
end
$$;

create or replace function pkc_points_shop.require_admin_actor(p_actor_id text,p_actor_label text)
returns text language plpgsql immutable set search_path=pg_catalog as $$
declare clean_id text:=btrim(coalesce(p_actor_id,''));
declare clean_label text:=btrim(coalesce(p_actor_label,''));
begin
  if clean_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '管理员身份无效' using errcode='28000';
  end if;
  if char_length(clean_label) not between 1 and 40 or clean_label ~ '[[:cntrl:]<>]' then
    raise exception '管理员显示名称无效' using errcode='22023';
  end if;
  return clean_label;
end
$$;

create or replace function pkc_points_shop.clean_text(
  p_value text,p_max integer,p_required boolean
) returns text language plpgsql immutable set search_path=pg_catalog as $$
declare value text:=btrim(coalesce(p_value,''));
begin
  if (p_required and value='') or char_length(value)>p_max or value ~ '[[:cntrl:]]' then
    raise exception '商品文字缺失、过长或包含非法字符' using errcode='22023';
  end if;
  return value;
end
$$;

create or replace function pkc_points_shop.settings_json(
  s pkc_points_shop.settings,at timestamptz default clock_timestamp()
) returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'store_enabled',s.store_enabled,
    'state',case
      when not s.store_enabled then 'closed'
      when s.redemption_opens_at is not null and at<s.redemption_opens_at then 'scheduled'
      when s.redemption_closes_at is not null and at>=s.redemption_closes_at then 'ended'
      else 'open' end,
    'redemption_opens_at',s.redemption_opens_at,
    'redemption_closes_at',s.redemption_closes_at,
    'version',s.version,
    'updated_at',s.updated_at)
$$;

create or replace function pkc_points_shop.product_state(
  p pkc_points_shop.products,s pkc_points_shop.settings,at timestamptz
) returns text language sql immutable set search_path=pg_catalog as $$
  select case
    when not p.is_active then 'offline'
    when p.points_price is null then 'unpriced'
    when p.stock_remaining<=0 then 'sold_out'
    when not s.store_enabled then 'closed'
    when s.redemption_opens_at is not null and at<s.redemption_opens_at then 'scheduled'
    when s.redemption_closes_at is not null and at>=s.redemption_closes_at then 'ended'
    when p.available_from is not null and at<p.available_from then 'scheduled'
    when p.available_until is not null and at>=p.available_until then 'ended'
    else 'available' end
$$;

create or replace function pkc_points_shop.product_json(
  p pkc_points_shop.products,s pkc_points_shop.settings,at timestamptz
) returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'id',p.id,'name_zh',p.name_zh,'name_en',p.name_en,
    'description_zh',p.description_zh,'description_en',p.description_en,
    'image_url',p.image_url,'points_price',p.points_price,
    'stock_total',p.stock_total,'stock_remaining',p.stock_remaining,
    'available_from',p.available_from,'available_until',p.available_until,
    'is_active',p.is_active,'version',p.version,'updated_at',p.updated_at,
    'state',pkc_points_shop.product_state(p,s,at))
$$;

create or replace function pkc_points_shop.voucher_token(
  p_order_id uuid,p_nonce bytea
) returns text language plpgsql stable security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare voucher_key bytea;
begin
  select r.voucher_key into strict voucher_key
  from pkc_points_shop.runtime r where r.singleton;
  return 'PKC1'||upper(encode(
    hmac(convert_to('pkc-points-shop-voucher-v1|'||p_order_id::text||'|'||encode(p_nonce,'hex'),'UTF8'),
         voucher_key,'sha256'),
    'hex'));
end
$$;

create or replace function pkc_points_shop.normalize_voucher(raw text)
returns text language plpgsql immutable set search_path=pg_catalog as $$
declare value text;
begin
  if raw is null or char_length(raw)>200 then return null; end if;
  value:=upper(regexp_replace(raw,'[[:space:]-]','','g'));
  if value !~ '^PKC1[A-F0-9]{64}$' then return null; end if;
  return value;
end
$$;

create or replace function pkc_points_shop.order_json(
  o pkc_points_shop.orders,p_include_voucher boolean
) returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare voucher text:=null;
begin
  if p_include_voucher and o.status='pending_pickup' then
    voucher:=pkc_points_shop.voucher_token(o.id,o.voucher_nonce);
  end if;
  return jsonb_build_object(
    'id',o.id,'request_id',o.request_id,'product_id',o.product_id,
    'product_name_zh',o.product_name_zh,'product_name_en',o.product_name_en,
    'product_description_zh',o.product_description_zh,
    'product_description_en',o.product_description_en,
    'product_image_url',o.product_image_url,'points_price',o.points_price,
    'balance_after',o.balance_after,'status',o.status,
    'redeemed_at',o.redeemed_at,'status_updated_at',o.status_updated_at,
    'picked_up_at',o.picked_up_at,'picked_up_by_label',o.picked_up_by_label,
    'cancelled_at',o.cancelled_at,'cancel_reason',o.cancel_reason,
    'refund_balance_after',o.refund_balance_after,
    'voucher',voucher);
end
$$;

create or replace function pkc_points_shop.customer_overview()
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  actor uuid:=pkc_points_shop.require_customer();
  at timestamptz:=clock_timestamp();
  s pkc_points_shop.settings%rowtype;
  account_balance bigint;
  products_json jsonb;
  ledger_json jsonb;
  orders_json jsonb;
begin
  select * into strict s from pkc_points_shop.settings where singleton;
  account_balance:=pkc_points_shop.historical_balance(actor);
  select coalesce(jsonb_agg(pkc_points_shop.product_json(p,s,at) order by p.created_at,p.id),'[]'::jsonb)
    into products_json from pkc_points_shop.products p;
  select coalesce(jsonb_agg(jsonb_build_object(
      'entry_id',l.entry_id,'occurred_at',l.occurred_at,'source',l.source,
      'delta',l.delta,'balance_after',l.balance_after) order by l.occurred_at desc,l.entry_id desc),'[]'::jsonb)
    into ledger_json
    from (select * from pkc_points_shop.historical_ledger(actor) order by occurred_at desc,entry_id desc limit 500) l;
  select coalesce(jsonb_agg(pkc_points_shop.order_json(o,false) order by o.redeemed_at desc,o.id desc),'[]'::jsonb)
    into orders_json from pkc_points_shop.orders o where o.user_id=actor;
  return jsonb_build_object(
    'season','all-seasons','server_time',at,'balance',account_balance,
    'settings',pkc_points_shop.settings_json(s,at),
    'products',products_json,'ledger',ledger_json,'orders',orders_json);
end
$$;

create or replace function pkc_points_shop.public_catalog()
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,pkc_points_shop
as $$
declare
  at timestamptz:=clock_timestamp();
  s pkc_points_shop.settings%rowtype;
  products_json jsonb;
begin
  select * into strict s from pkc_points_shop.settings where singleton;
  select coalesce(jsonb_agg(pkc_points_shop.product_json(p,s,at) order by p.created_at,p.id),'[]'::jsonb)
    into products_json from pkc_points_shop.products p;
  return jsonb_build_object('season','all-seasons','server_time',at,
    'settings',pkc_points_shop.settings_json(s,at),'products',products_json);
end
$$;

create or replace function pkc_points_shop.customer_order(p_order_id uuid)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  actor uuid:=pkc_points_shop.require_customer();
  o pkc_points_shop.orders%rowtype;
begin
  if p_order_id is null then raise exception '订单编号无效' using errcode='22023'; end if;
  select * into o from pkc_points_shop.orders
  where id=p_order_id and user_id=actor;
  if not found then raise exception '订单不存在或无权查看' using errcode='P0002'; end if;
  return pkc_points_shop.order_json(o,true);
end
$$;

create or replace function pkc_points_shop.redeem_product(
  p_product_id uuid,p_request_id uuid
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  actor uuid:=pkc_points_shop.require_customer();
  at timestamptz:=clock_timestamp();
  s pkc_points_shop.settings%rowtype;
  p pkc_points_shop.products%rowtype;
  existing pkc_points_shop.orders%rowtype;
  created pkc_points_shop.orders%rowtype;
  new_order uuid:=gen_random_uuid();
  nonce bytea:=gen_random_bytes(16);
  token text;
  new_balance bigint;
begin
  if p_product_id is null or p_request_id is null then
    raise exception '商品或请求编号无效' using errcode='22023';
  end if;
  -- Serialize one account's retries and different-product redemptions first.
  perform pg_advisory_xact_lock(hashtextextended(actor::text,20261228));
  select * into existing from pkc_points_shop.orders
  where user_id=actor and request_id=p_request_id;
  if found then return pkc_points_shop.order_json(existing,true); end if;
  select * into strict s from pkc_points_shop.settings where singleton for share;
  select * into p from pkc_points_shop.products where id=p_product_id for update;
  if not found then raise exception '商品不存在' using errcode='P0002'; end if;
  if not s.store_enabled then raise exception '积分商城当前未开放' using errcode='55000'; end if;
  if s.redemption_opens_at is not null and at<s.redemption_opens_at
     or s.redemption_closes_at is not null and at>=s.redemption_closes_at then
    raise exception '积分商城不在兑换开放时间' using errcode='55000';
  end if;
  if not p.is_active then raise exception '商品已下架' using errcode='55000'; end if;
  if p.points_price is null then raise exception '商品尚未定价' using errcode='55000'; end if;
  if p.available_from is not null and at<p.available_from
     or p.available_until is not null and at>=p.available_until then
    raise exception '商品当前不可兑换' using errcode='55000';
  end if;
  if p.stock_remaining<=0 then raise exception '库存不足' using errcode='55000'; end if;

  token:=pkc_points_shop.voucher_token(new_order,nonce);
  new_balance:=pkc_points_shop.historical_post(
    actor,-p.points_price::bigint,'shop_redemption',new_order,p_request_id);
  if new_balance is null or new_balance<0 then
    raise exception '积分余额不足或钱包扣减失败' using errcode='55000';
  end if;

  update pkc_points_shop.products
  set stock_remaining=stock_remaining-1,version=version+1,updated_at=at
  where id=p.id;
  insert into pkc_points_shop.orders(
    id,user_id,request_id,product_id,product_name_zh,product_name_en,
    product_description_zh,product_description_en,product_image_url,
    points_price,balance_after,status,voucher_nonce,voucher_hash,
    redeemed_at,status_updated_at)
  values(
    new_order,actor,p_request_id,p.id,p.name_zh,p.name_en,
    p.description_zh,p.description_en,p.image_url,
    p.points_price,new_balance,'pending_pickup',nonce,sha256(convert_to(token,'UTF8')),
    at,at)
  returning * into created;
  insert into pkc_points_shop.order_events(order_id,event_type,actor_type,actor_ref,details,created_at)
  values(created.id,'redeemed','customer',actor::text,
    jsonb_build_object('points_price',created.points_price,'balance_after',new_balance),at);
  insert into pkc_points_shop.audit(action,actor_id,target_type,target_id,details,created_at)
  values('customer_redeem',actor::text,'order',created.id::text,
    jsonb_build_object('product_id',created.product_id,'points_price',created.points_price),at);
  return pkc_points_shop.order_json(created,true);
end
$$;

create or replace function pkc_points_shop.admin_dashboard(p_status text default null)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,pkc_points_shop
as $$
declare
  filter_status text:=nullif(btrim(coalesce(p_status,'')),'');
  at timestamptz:=clock_timestamp();
  s pkc_points_shop.settings%rowtype;
  products_json jsonb;
  orders_json jsonb;
  audits_json jsonb;
begin
  if filter_status is not null and filter_status not in ('pending_pickup','picked_up','cancelled') then
    raise exception '订单状态筛选无效' using errcode='22023';
  end if;
  select * into strict s from pkc_points_shop.settings where singleton;
  select coalesce(jsonb_agg(pkc_points_shop.product_json(p,s,at) order by p.created_at,p.id),'[]'::jsonb)
    into products_json from pkc_points_shop.products p;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',o.id,'user_id',o.user_id,'request_id',o.request_id,'product_id',o.product_id,
      'product_name_zh',o.product_name_zh,'product_name_en',o.product_name_en,
      'points_price',o.points_price,'balance_after',o.balance_after,'status',o.status,
      'redeemed_at',o.redeemed_at,'status_updated_at',o.status_updated_at,
      'picked_up_at',o.picked_up_at,'picked_up_by_label',o.picked_up_by_label,
      'cancelled_at',o.cancelled_at,'cancel_reason',o.cancel_reason,
      'refund_balance_after',o.refund_balance_after)
      order by o.redeemed_at desc,o.id desc),'[]'::jsonb)
    into orders_json from (
      select * from pkc_points_shop.orders o
      where filter_status is null or o.status=filter_status
      order by redeemed_at desc,id desc limit 250
    ) o;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',a.id,'action',a.action,'actor_id',a.actor_id,'actor_label',a.actor_label,
      'target_type',a.target_type,'target_id',a.target_id,'details',a.details,
      'created_at',a.created_at) order by a.created_at desc,a.id desc),'[]'::jsonb)
    into audits_json from (
      select * from pkc_points_shop.audit order by created_at desc,id desc limit 60
    ) a;
  return jsonb_build_object('server_time',at,'settings',pkc_points_shop.settings_json(s,at),
    'products',products_json,'orders',orders_json,'audits',audits_json);
end
$$;

create or replace function pkc_points_shop.admin_update_settings(
  p_payload jsonb,p_actor_id text,p_actor_label text
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,pkc_points_shop
as $$
declare
  label text:=pkc_points_shop.require_admin_actor(p_actor_id,p_actor_label);
  s pkc_points_shop.settings%rowtype;
  previous jsonb;
  expected_version integer;
  enabled boolean;
  opens_at timestamptz;
  closes_at timestamptz;
  at timestamptz:=clock_timestamp();
begin
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception '设置内容无效' using errcode='22023';
  end if;
  expected_version:=(p_payload->>'version')::integer;
  if expected_version is null or expected_version<1
     or jsonb_typeof(p_payload->'store_enabled') is distinct from 'boolean' then
    raise exception '设置版本或开关无效' using errcode='22023';
  end if;
  enabled:=(p_payload->>'store_enabled')::boolean;
  opens_at:=nullif(p_payload->>'redemption_opens_at','')::timestamptz;
  closes_at:=nullif(p_payload->>'redemption_closes_at','')::timestamptz;
  if opens_at is not null and closes_at is not null and opens_at>=closes_at then
    raise exception '兑换结束时间必须晚于开始时间' using errcode='22023';
  end if;
  select * into strict s from pkc_points_shop.settings where singleton for update;
  if s.version<>expected_version then
    raise exception '设置已被修改，请刷新后重试' using errcode='40001';
  end if;
  previous:=pkc_points_shop.settings_json(s,at);
  update pkc_points_shop.settings
  set store_enabled=enabled,redemption_opens_at=opens_at,redemption_closes_at=closes_at,
      version=version+1,updated_by=p_actor_id,updated_at=at
  where singleton returning * into s;
  insert into pkc_points_shop.audit(action,actor_id,actor_label,target_type,target_id,details,created_at)
  values('settings.updated',p_actor_id,label,'settings','singleton',
    jsonb_build_object('before',previous,'after',pkc_points_shop.settings_json(s,at)),at);
  return pkc_points_shop.settings_json(s,at);
end
$$;

create or replace function pkc_points_shop.admin_save_product(
  p_payload jsonb,p_actor_id text,p_actor_label text
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,pkc_points_shop
as $$
declare
  label text:=pkc_points_shop.require_admin_actor(p_actor_id,p_actor_label);
  s pkc_points_shop.settings%rowtype;
  existing pkc_points_shop.products%rowtype;
  saved pkc_points_shop.products%rowtype;
  previous jsonb;
  product_id uuid;
  expected_version integer;
  v_name_zh text;
  v_name_en text;
  v_description_zh text;
  v_description_en text;
  v_image_url text;
  v_price integer;
  v_total integer;
  v_remaining integer;
  v_active boolean;
  v_from timestamptz;
  v_until timestamptz;
  at timestamptz:=clock_timestamp();
begin
  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception '商品内容无效' using errcode='22023';
  end if;
  v_name_zh:=pkc_points_shop.clean_text(p_payload->>'name_zh',80,true);
  v_name_en:=pkc_points_shop.clean_text(p_payload->>'name_en',80,true);
  v_description_zh:=pkc_points_shop.clean_text(p_payload->>'description_zh',1000,false);
  v_description_en:=pkc_points_shop.clean_text(p_payload->>'description_en',1000,false);
  v_image_url:=nullif(btrim(coalesce(p_payload->>'image_url','')),'');
  if v_image_url is not null and (
       char_length(v_image_url)>1000 or
       v_image_url !~ '^(https://[^[:space:]"''<>]+|/[A-Za-z0-9._~!$&''()*+,;=:@%/-]*)$'
     ) then
    raise exception '商品图片地址仅允许 HTTPS 或站内路径' using errcode='22023';
  end if;
  if nullif(p_payload->>'points_price','') is null then
    v_price:=null;
  else
    v_price:=(p_payload->>'points_price')::integer;
    if v_price not between 1 and 10000000 then raise exception '积分价格无效' using errcode='22023'; end if;
  end if;
  v_total:=(p_payload->>'stock_total')::integer;
  v_remaining:=(p_payload->>'stock_remaining')::integer;
  if v_total is null or v_remaining is null or v_total not between 0 and 10000000
     or v_remaining not between 0 and v_total then
    raise exception '库存总数与剩余库存无效' using errcode='22023';
  end if;
  if jsonb_typeof(p_payload->'is_active') is distinct from 'boolean' then
    raise exception '上下架状态无效' using errcode='22023';
  end if;
  v_active:=(p_payload->>'is_active')::boolean;
  v_from:=nullif(p_payload->>'available_from','')::timestamptz;
  v_until:=nullif(p_payload->>'available_until','')::timestamptz;
  if v_from is not null and v_until is not null and v_from>=v_until then
    raise exception '商品结束时间必须晚于开始时间' using errcode='22023';
  end if;
  select * into strict s from pkc_points_shop.settings where singleton;
  if nullif(p_payload->>'id','') is null then
    insert into pkc_points_shop.products(
      name_zh,name_en,description_zh,description_en,image_url,points_price,
      stock_total,stock_remaining,available_from,available_until,is_active,
      created_by,updated_by,created_at,updated_at)
    values(v_name_zh,v_name_en,v_description_zh,v_description_en,v_image_url,v_price,
      v_total,v_remaining,v_from,v_until,v_active,p_actor_id,p_actor_id,at,at)
    returning * into saved;
    previous:=null;
  else
    product_id:=(p_payload->>'id')::uuid;
    expected_version:=(p_payload->>'version')::integer;
    select * into existing from pkc_points_shop.products where id=product_id for update;
    if not found then raise exception '商品不存在' using errcode='P0002'; end if;
    if expected_version is null or existing.version<>expected_version then
      raise exception '商品已被修改，请刷新后重试' using errcode='40001';
    end if;
    previous:=pkc_points_shop.product_json(existing,s,at);
    update pkc_points_shop.products
    set name_zh=v_name_zh,name_en=v_name_en,
        description_zh=v_description_zh,description_en=v_description_en,
        image_url=v_image_url,points_price=v_price,
        stock_total=v_total,stock_remaining=v_remaining,
        available_from=v_from,available_until=v_until,is_active=v_active,
        version=version+1,updated_by=p_actor_id,updated_at=at
    where id=product_id returning * into saved;
  end if;
  insert into pkc_points_shop.audit(action,actor_id,actor_label,target_type,target_id,details,created_at)
  values(case when previous is null then 'product.created' else 'product.updated' end,
    p_actor_id,label,'product',saved.id::text,
    jsonb_build_object('before',previous,'after',pkc_points_shop.product_json(saved,s,at)),at);
  return pkc_points_shop.product_json(saved,s,at);
end
$$;

create or replace function pkc_points_shop.admin_preview_voucher(
  p_token text,p_actor_id text,p_actor_label text
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  label text:=pkc_points_shop.require_admin_actor(p_actor_id,p_actor_label);
  at timestamptz:=clock_timestamp();
  canonical text;
  o pkc_points_shop.orders%rowtype;
  failures integer;
begin
  delete from pkc_points_shop.voucher_failures where attempted_at<at-interval '1 day';
  select count(*) into failures from pkc_points_shop.voucher_failures
  where actor_id=p_actor_id and attempted_at>=at-interval '10 minutes';
  if failures>=10 then
    return jsonb_build_object('ok',false,'code','rate_limited','message','核销尝试过于频繁，请稍后再试');
  end if;
  canonical:=pkc_points_shop.normalize_voucher(p_token);
  if canonical is null then
    insert into pkc_points_shop.voucher_failures(actor_id,attempted_at) values(p_actor_id,at);
    return jsonb_build_object('ok',false,'code','invalid_voucher','message','核销凭证无效');
  end if;
  select * into o from pkc_points_shop.orders
  where voucher_hash=sha256(convert_to(canonical,'UTF8'));
  if not found then
    insert into pkc_points_shop.voucher_failures(actor_id,attempted_at) values(p_actor_id,at);
    return jsonb_build_object('ok',false,'code','invalid_voucher','message','核销凭证无效');
  end if;
  if o.status='picked_up' then
    return jsonb_build_object('ok',false,'code','already_used','message','凭证已核销，不能重复使用');
  end if;
  if o.status='cancelled' then
    return jsonb_build_object('ok',false,'code','cancelled','message','订单已取消，凭证失效');
  end if;
  insert into pkc_points_shop.audit(action,actor_id,actor_label,target_type,target_id,details,created_at)
  values('voucher.previewed',p_actor_id,label,'order',o.id::text,
    jsonb_build_object('status',o.status),at);
  return jsonb_build_object('ok',true,'order',pkc_points_shop.order_json(o,false));
end
$$;

create or replace function pkc_points_shop.admin_pickup_order(
  p_token text,p_actor_id text,p_actor_label text
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  label text:=pkc_points_shop.require_admin_actor(p_actor_id,p_actor_label);
  at timestamptz:=clock_timestamp();
  canonical text;
  o pkc_points_shop.orders%rowtype;
  failures integer;
begin
  delete from pkc_points_shop.voucher_failures where attempted_at<at-interval '1 day';
  select count(*) into failures from pkc_points_shop.voucher_failures
  where actor_id=p_actor_id and attempted_at>=at-interval '10 minutes';
  if failures>=10 then
    return jsonb_build_object('ok',false,'code','rate_limited','message','核销尝试过于频繁，请稍后再试');
  end if;
  canonical:=pkc_points_shop.normalize_voucher(p_token);
  if canonical is null then
    insert into pkc_points_shop.voucher_failures(actor_id,attempted_at) values(p_actor_id,at);
    return jsonb_build_object('ok',false,'code','invalid_voucher','message','核销凭证无效');
  end if;
  select * into o from pkc_points_shop.orders
  where voucher_hash=sha256(convert_to(canonical,'UTF8')) for update;
  if not found then
    insert into pkc_points_shop.voucher_failures(actor_id,attempted_at) values(p_actor_id,at);
    return jsonb_build_object('ok',false,'code','invalid_voucher','message','核销凭证无效');
  end if;
  if o.status='picked_up' then
    return jsonb_build_object('ok',false,'code','already_used','message','凭证已核销，不能重复使用');
  end if;
  if o.status='cancelled' then
    return jsonb_build_object('ok',false,'code','cancelled','message','订单已取消，凭证失效');
  end if;
  update pkc_points_shop.orders
  set status='picked_up',status_updated_at=at,picked_up_at=at,
      picked_up_by=p_actor_id,picked_up_by_label=label
  where id=o.id returning * into o;
  insert into pkc_points_shop.order_events(
    order_id,event_type,actor_type,actor_ref,actor_label,details,created_at)
  values(o.id,'picked_up','admin',p_actor_id,label,
    jsonb_build_object('points_price',o.points_price),at);
  insert into pkc_points_shop.audit(action,actor_id,actor_label,target_type,target_id,details,created_at)
  values('order.picked_up',p_actor_id,label,'order',o.id::text,
    jsonb_build_object('product_id',o.product_id),at);
  return jsonb_build_object('ok',true,'order',pkc_points_shop.order_json(o,false));
end
$$;

create or replace function pkc_points_shop.admin_cancel_order(
  p_order_id uuid,p_reason text,p_request_id uuid,p_actor_id text,p_actor_label text
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,extensions,pkc_points_shop
as $$
declare
  label text:=pkc_points_shop.require_admin_actor(p_actor_id,p_actor_label);
  at timestamptz:=clock_timestamp();
  reason text:=pkc_points_shop.clean_text(p_reason,300,true);
  o pkc_points_shop.orders%rowtype;
  p pkc_points_shop.products%rowtype;
  new_balance bigint;
begin
  if p_order_id is null or p_request_id is null then
    raise exception '订单或请求编号无效' using errcode='22023';
  end if;
  select * into o from pkc_points_shop.orders where id=p_order_id for update;
  if not found then raise exception '订单不存在' using errcode='P0002'; end if;
  if o.status='cancelled' then return pkc_points_shop.order_json(o,false); end if;
  if o.status='picked_up' then raise exception '订单已领取，不能取消或退款' using errcode='55000'; end if;
  select * into p from pkc_points_shop.products where id=o.product_id for update;
  if not found then raise exception '订单对应商品状态异常，本次未取消' using errcode='55000'; end if;
  new_balance:=pkc_points_shop.historical_post(
    o.user_id,o.points_price::bigint,'shop_refund',o.id,p_request_id);
  if new_balance is null or new_balance<0 then
    raise exception '积分返还失败，本次未取消' using errcode='55000';
  end if;
  update pkc_points_shop.products
  set stock_remaining=least(stock_total,stock_remaining+1),version=version+1,updated_at=at
  where id=p.id;
  update pkc_points_shop.orders
  set status='cancelled',status_updated_at=at,cancelled_at=at,
      cancelled_by=p_actor_id,cancelled_by_label=label,cancel_reason=reason,
      refund_balance_after=new_balance
  where id=o.id returning * into o;
  insert into pkc_points_shop.order_events(
    order_id,event_type,actor_type,actor_ref,actor_label,details,created_at)
  values(o.id,'cancelled','admin',p_actor_id,label,
    jsonb_build_object('reason',reason,'refund_points',o.points_price,
                       'refund_balance_after',new_balance),at);
  insert into pkc_points_shop.audit(action,actor_id,actor_label,target_type,target_id,details,created_at)
  values('order.cancelled',p_actor_id,label,'order',o.id::text,
    jsonb_build_object('reason',reason,'refund_points',o.points_price),at);
  return pkc_points_shop.order_json(o,false);
end
$$;

-- Public customer wrappers. They are the only shop functions available to
-- authenticated browser sessions.
create or replace function public.pkc_points_shop_overview()
returns jsonb language sql stable security definer set search_path=pg_catalog
as $$ select pkc_points_shop.customer_overview() $$;

create or replace function public.pkc_points_shop_catalog()
returns jsonb language sql stable security definer set search_path=pg_catalog
as $$ select pkc_points_shop.public_catalog() $$;

create or replace function public.pkc_points_shop_order(p_order_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog
as $$ select pkc_points_shop.customer_order(p_order_id) $$;

create or replace function public.pkc_points_shop_redeem(p_product_id uuid,p_request_id uuid)
returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.redeem_product(p_product_id,p_request_id) $$;

-- Public service-role-only wrappers used by the OA Worker.
create or replace function public.pkc_points_shop_admin_dashboard(p_status text default null)
returns jsonb language sql stable security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_dashboard(p_status) $$;

create or replace function public.pkc_points_shop_admin_update_settings(
  p_payload jsonb,p_actor_id text,p_actor_label text
) returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_update_settings(p_payload,p_actor_id,p_actor_label) $$;

create or replace function public.pkc_points_shop_admin_save_product(
  p_payload jsonb,p_actor_id text,p_actor_label text
) returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_save_product(p_payload,p_actor_id,p_actor_label) $$;

create or replace function public.pkc_points_shop_admin_preview_voucher(
  p_token text,p_actor_id text,p_actor_label text
) returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_preview_voucher(p_token,p_actor_id,p_actor_label) $$;

create or replace function public.pkc_points_shop_admin_pickup_order(
  p_token text,p_actor_id text,p_actor_label text
) returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_pickup_order(p_token,p_actor_id,p_actor_label) $$;

create or replace function public.pkc_points_shop_admin_cancel_order(
  p_order_id uuid,p_reason text,p_request_id uuid,p_actor_id text,p_actor_label text
) returns jsonb language sql volatile security definer set search_path=pg_catalog
as $$ select pkc_points_shop.admin_cancel_order(p_order_id,p_reason,p_request_id,p_actor_id,p_actor_label) $$;

-- Revoke all shop objects from API roles, then grant only the intended RPCs.
revoke all on all functions in schema pkc_points_shop from public;
do $$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if exists(select 1 from pg_roles where rolname=role_name) then
      execute format('revoke all on all tables in schema pkc_points_shop from %I',role_name);
      execute format('revoke all on all sequences in schema pkc_points_shop from %I',role_name);
      execute format('revoke all on all functions in schema pkc_points_shop from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_overview() from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_catalog() from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_order(uuid) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_redeem(uuid,uuid) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_dashboard(text) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_update_settings(jsonb,text,text) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_save_product(jsonb,text,text) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_preview_voucher(text,text,text) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_pickup_order(text,text,text) from %I',role_name);
      execute format('revoke all on function public.pkc_points_shop_admin_cancel_order(uuid,text,uuid,text,text) from %I',role_name);
    end if;
  end loop;
end
$$;
revoke all on function public.pkc_points_shop_overview() from public;
revoke all on function public.pkc_points_shop_catalog() from public;
revoke all on function public.pkc_points_shop_order(uuid) from public;
revoke all on function public.pkc_points_shop_redeem(uuid,uuid) from public;
revoke all on function public.pkc_points_shop_admin_dashboard(text) from public;
revoke all on function public.pkc_points_shop_admin_update_settings(jsonb,text,text) from public;
revoke all on function public.pkc_points_shop_admin_save_product(jsonb,text,text) from public;
revoke all on function public.pkc_points_shop_admin_preview_voucher(text,text,text) from public;
revoke all on function public.pkc_points_shop_admin_pickup_order(text,text,text) from public;
revoke all on function public.pkc_points_shop_admin_cancel_order(uuid,text,uuid,text,text) from public;

do $$
begin
  if exists(select 1 from pg_roles where rolname='anon') then
    grant execute on function public.pkc_points_shop_catalog() to anon;
  end if;
  if exists(select 1 from pg_roles where rolname='authenticated') then
    grant execute on function public.pkc_points_shop_catalog() to authenticated;
    grant execute on function public.pkc_points_shop_overview() to authenticated;
    grant execute on function public.pkc_points_shop_order(uuid) to authenticated;
    grant execute on function public.pkc_points_shop_redeem(uuid,uuid) to authenticated;
  end if;
  if exists(select 1 from pg_roles where rolname='service_role') then
    grant execute on function public.pkc_points_shop_admin_dashboard(text) to service_role;
    grant execute on function public.pkc_points_shop_admin_update_settings(jsonb,text,text) to service_role;
    grant execute on function public.pkc_points_shop_admin_save_product(jsonb,text,text) to service_role;
    grant execute on function public.pkc_points_shop_admin_preview_voucher(text,text,text) to service_role;
    grant execute on function public.pkc_points_shop_admin_pickup_order(text,text,text) to service_role;
    grant execute on function public.pkc_points_shop_admin_cancel_order(uuid,text,uuid,text,text) to service_role;
  end if;
end
$$;

-- Default-closed production gate: do not install without verified wallet adapters.
do $$
begin
  if to_regprocedure('pkc_points_shop.historical_balance(uuid)') is null
     or to_regprocedure('pkc_points_shop.historical_ledger(uuid)') is null
     or to_regprocedure('pkc_points_shop.historical_post(uuid,bigint,text,uuid,uuid)') is null then
    raise exception '缺少经核验的跨赛季积分钱包适配器；积分商城迁移已整体回滚';
  end if;
end
$$;

commit;
