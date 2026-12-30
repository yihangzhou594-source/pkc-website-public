-- Additive safety hardening. Run only after points-shop.sql and the persistent
-- wallet adapter are verified; no real orders/balance/settings are rewritten.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pkc_points_shop.products p WHERE p.stock_total<p.stock_remaining+
   (SELECT count(*) FROM pkc_points_shop.orders o WHERE o.product_id=p.id AND o.status IN('pending_pickup','picked_up')))
 THEN RAISE EXCEPTION 'existing stock/order inconsistency; stop and reconcile'; END IF;
END $$;
create or replace function pkc_points_shop.redeem_product(
  p_product_id uuid,p_request_id uuid,p_expected_version integer,p_expected_price integer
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
  if found then
    if existing.product_id is distinct from p_product_id then
      raise exception '请求编号已用于另一商品' using errcode='22023';
    end if;
    return pkc_points_shop.order_json(existing,true);
  end if;
  select * into strict s from pkc_points_shop.settings where singleton for share;
  select * into p from pkc_points_shop.products where id=p_product_id for update;
  if not found then raise exception '商品不存在' using errcode='P0002'; end if;
  if p_expected_version is not null and
      (p.version is distinct from p_expected_version or p.points_price is distinct from p_expected_price) then
    raise exception '商品价格或库存已变更，请刷新后重新核对' using errcode='40001';
  end if;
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


-- Keep the existing customer RPC signature for older installed clients; new
-- clients must send exact displayed version and price through the quoted RPC.
CREATE OR REPLACE FUNCTION pkc_points_shop.redeem_product(p_product_id uuid,p_request_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT pkc_points_shop.redeem_product(p_product_id,p_request_id,NULL,NULL) $$;
REVOKE ALL ON FUNCTION pkc_points_shop.redeem_product(uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION pkc_points_shop.redeem_product(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.pkc_points_shop_redeem_quoted_v1(p_product_id uuid,p_request_id uuid,p_expected_version integer,p_expected_price integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_expected_version IS NULL OR p_expected_version<1 OR p_expected_price IS NULL OR p_expected_price NOT BETWEEN 1 AND 10000000
 THEN RAISE EXCEPTION 'invalid shop quote' USING ERRCODE='22023'; END IF;
 RETURN pkc_points_shop.redeem_product(p_product_id,p_request_id,p_expected_version,p_expected_price);
END $$;
REVOKE ALL ON FUNCTION public.pkc_points_shop_redeem_quoted_v1(uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pkc_points_shop_redeem_quoted_v1(uuid,uuid,integer,integer) TO authenticated;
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
    if v_total < v_remaining + (select count(*) from pkc_points_shop.orders o
       where o.product_id=existing.id and o.status in ('pending_pickup','picked_up')) then
      raise exception '库存总数不足以覆盖待领取及已领取订单' using errcode='22023';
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


NOTIFY pgrst,'reload schema';
COMMIT;
