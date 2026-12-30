-- Candidate migration. Install only after separately approved legacy-wallet freeze,
-- backup and balance reconciliation. Run BEFORE points-shop.sql. No production command.
begin;
create schema if not exists pkc_points_wallet;
create schema if not exists pkc_points_shop;
revoke all on schema pkc_points_wallet,pkc_points_shop from public,anon,authenticated,service_role;

create table if not exists pkc_points_wallet.accounts (
 user_id uuid primary key, balance bigint not null check(balance>=0),
 updated_at timestamptz not null default clock_timestamp()
);
create table if not exists pkc_points_wallet.entries (
 id bigint generated always as identity primary key,
 event_key text not null unique, user_id uuid not null references pkc_points_wallet.accounts(user_id),
 source text not null check(source in('legacy_carry','prediction_award','shop_redemption','shop_refund')),
 delta bigint not null, balance_after bigint not null check(balance_after>=0),
 details jsonb not null default '{}'::jsonb, occurred_at timestamptz not null default clock_timestamp(),
 check((source='legacy_carry' and delta>=0) or (source in('prediction_award','shop_refund') and delta>0) or (source='shop_redemption' and delta<0))
);
create index if not exists pkc_points_wallet_entries_user on pkc_points_wallet.entries(user_id,id desc);
create table if not exists pkc_points_wallet.cutover (
 singleton boolean primary key check(singleton), wallets bigint not null, total_balance bigint not null,
 executed_at timestamptz not null default clock_timestamp()
);
create table if not exists pkc_points_wallet.match_releases (
 season text not null,match_id uuid not null,match_version integer not null,release_revision integer not null,result_revision integer not null,
 primary key(season,match_id)
);
create table if not exists pkc_points_wallet.reconciliation_holds (
 correction_id text primary key check(correction_id ~ '^[a-f0-9]{64}$'),
 season text not null, match_id uuid not null,
 created_at timestamptz not null default clock_timestamp(), released_at timestamptz
);
alter table pkc_points_wallet.match_releases enable row level security;
alter table pkc_points_wallet.reconciliation_holds enable row level security;
alter table pkc_points_wallet.accounts enable row level security;
alter table pkc_points_wallet.entries enable row level security;
alter table pkc_points_wallet.cutover enable row level security;

create or replace function pkc_points_wallet.immutable()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception '积分历史流水不可修改或删除' using errcode='55000'; end $$;
drop trigger if exists pkc_wallet_entries_immutable on pkc_points_wallet.entries;
create trigger pkc_wallet_entries_immutable before update or delete on pkc_points_wallet.entries
for each row execute function pkc_points_wallet.immutable();
drop trigger if exists pkc_wallet_match_releases_immutable on pkc_points_wallet.match_releases;
create trigger pkc_wallet_match_releases_immutable before update or delete on pkc_points_wallet.match_releases
for each row execute function pkc_points_wallet.immutable();

-- A single cutover marker makes repeating the migration safe, including after
-- spendable awards or shop redemptions. Never copy historical ledger deltas.
do $$
declare n bigint; total bigint; order_count bigint;
begin
  perform pg_advisory_xact_lock(20261019,90); -- existing R16 writer lock
  if exists(select 1 from pkc_points_wallet.cutover where singleton) then return; end if;
  lock table public.r16_wallets,public.r16_entries,public.r16_ledger in share row exclusive mode;
  if exists(select 1 from public.r16_entries where status is null or status not in('lost','won','refunded','cancelled'))
     or exists(select 1 from public.r16_wallets w where w.balance is null or w.balance<0
       or not exists(select 1 from auth.users u where u.id=w.user_id)) then
    raise exception '旧积分或竞猜尚待核对，迁移已中止' using errcode='55000';
  end if;
  if exists(select 1 from pkc_points_wallet.accounts) or exists(select 1 from pkc_points_wallet.entries) then
    raise exception '积分钱包已有记录，需先对账' using errcode='55000';
  end if;
  -- Do not overwrite an unknown deployed order adapter. The audited HKUL has
  -- no points-shop schema/orders; if this changes, reconcile prior debits first.
  if to_regclass('pkc_points_shop.orders') is not null then
    execute 'select count(*) from pkc_points_shop.orders' into order_count;
    if order_count<>0 then raise exception '已有兑换订单，需先核对旧钱包扣减和退款' using errcode='55000'; end if;
  end if;
  select count(*),coalesce(sum(balance),0) into n,total from public.r16_wallets;
  insert into pkc_points_wallet.accounts(user_id,balance)
    select user_id,balance from public.r16_wallets;
  insert into pkc_points_wallet.entries(event_key,user_id,source,delta,balance_after,details)
    select 'legacy_carry:2026-autumn:'||user_id,user_id,'legacy_carry',balance,balance,
      jsonb_build_object('season','2026-autumn') from public.r16_wallets order by user_id;
  if (select count(*) from pkc_points_wallet.accounts)<>n
     or (select coalesce(sum(balance),0) from pkc_points_wallet.accounts)<>total then
    raise exception '积分结转对账失败' using errcode='55000';
  end if;
  insert into pkc_points_wallet.cutover(singleton,wallets,total_balance) values(true,n,total);
end $$;

-- Past-season history remains readable; no legacy balance can change after
-- cutover, including via a still-authenticated old RPC or background writer.
drop trigger if exists pkc_legacy_wallet_frozen on public.r16_wallets;
create trigger pkc_legacy_wallet_frozen before insert or update or delete on public.r16_wallets
for each row execute function pkc_points_wallet.immutable();
drop trigger if exists pkc_legacy_ledger_frozen on public.r16_ledger;
create trigger pkc_legacy_ledger_frozen before insert or update or delete on public.r16_ledger
for each row execute function pkc_points_wallet.immutable();

do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in('r16_place','r16_submit_match','r16_cancel','r16_claim_wildcard','r16_admin','r16_admin_grant','r16_allocate_carry','r16_ensure_wallet')
 loop execute format('revoke execute on function %s from public,anon,authenticated,service_role',f); end loop;
end $$;

-- Owner-only shared posting primitive. Serialize low-volume wallet writes so
-- identical retry keys cannot race across mismatched users or sources.
create or replace function pkc_points_wallet.post(
 p_user uuid,p_source text,p_delta bigint,p_key text,p_details jsonb
) returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare old pkc_points_wallet.entries%rowtype; new_balance bigint;
begin
 if p_user is null or p_key is null or length(p_key)>250 or p_details is null
   or p_source not in('prediction_award','shop_redemption','shop_refund')
   or p_delta is null or abs(p_delta)>10000000
   or (p_source='shop_redemption' and p_delta>=0)
   or (p_source in('prediction_award','shop_refund') and p_delta<=0) then
  raise exception '积分流水参数无效' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(20271229,91);
 select * into old from pkc_points_wallet.entries where event_key=p_key;
 if found then
  if old.user_id is distinct from p_user or old.source is distinct from p_source
    or old.delta is distinct from p_delta or old.details is distinct from p_details then
   raise exception '重复积分流水内容不一致' using errcode='55000';
  end if;
  return old.balance_after;
 end if;
 if p_source='shop_redemption' and exists(select 1 from pkc_points_wallet.reconciliation_holds where released_at is null) then
  raise exception '积分对账中，暂时不能兑换' using errcode='55000';
 end if;
 if not exists(select 1 from auth.users where id=p_user) then
  raise exception '积分账户不存在' using errcode='28000';
 end if;
 insert into pkc_points_wallet.accounts(user_id,balance) values(p_user,0) on conflict do nothing;
 select balance+p_delta into strict new_balance from pkc_points_wallet.accounts where user_id=p_user for update;
 if new_balance<0 then raise exception '积分余额不足' using errcode='55000'; end if;
 update pkc_points_wallet.accounts set balance=new_balance,updated_at=clock_timestamp() where user_id=p_user;
 insert into pkc_points_wallet.entries(event_key,user_id,source,delta,balance_after,details)
 values(p_key,p_user,p_source,p_delta,new_balance,p_details);
 return new_balance;
end $$;

-- Keep shop's stable internal adapter names so existing catalog/order/voucher
-- code works unchanged. These now refer to the permanent wallet, not 2026 only.
create or replace function pkc_points_shop.historical_balance(p_actor uuid)
returns bigint language sql stable security definer set search_path=pg_catalog as $$
 select coalesce((select balance from pkc_points_wallet.accounts where user_id=p_actor),0)
$$;
create or replace function pkc_points_shop.historical_ledger(p_actor uuid)
returns table(entry_id text,occurred_at timestamptz,source text,delta bigint,balance_after bigint)
language sql stable security definer set search_path=pg_catalog as $$
 select e.event_key,e.occurred_at,e.source,e.delta,e.balance_after
 from pkc_points_wallet.entries e where user_id=p_actor order by e.id desc
$$;
create or replace function pkc_points_shop.historical_post(
 p_actor uuid,p_delta bigint,p_kind text,p_order_id uuid,p_request_id uuid
) returns bigint language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_order_id is null or p_request_id is null or (p_kind is null or p_kind not in('shop_redemption','shop_refund')) then
  raise exception '兑换流水参数无效' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(20271229,91);
 if p_kind='shop_refund' and not exists(select 1 from pkc_points_wallet.entries
   where event_key='shop_redemption:'||p_order_id and user_id=p_actor and delta=-p_delta) then
  raise exception '退款与原扣减记录不符' using errcode='55000';
 end if;
 return pkc_points_wallet.post(p_actor,p_kind,p_delta,p_kind||':'||p_order_id,jsonb_build_object('order_id',p_order_id));
end $$;

-- Service-only credit endpoint. The OA server derives these rows from frozen
-- match votes; the browser never supplies an award. Repeated batches after an
-- uncertain network response have no additional effect. A different payload
-- for the same account/match (including a replacement result) is rejected.
create or replace function pkc_points_wallet.credit_match(
 p_season text,p_match_id uuid,p_match_version integer,p_release_revision integer,
 p_result_revision integer,p_awards jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item jsonb; who uuid; value integer; processed integer:=0; seen uuid[]:=array[]::uuid[]; release_row pkc_points_wallet.match_releases%rowtype;
begin
 if p_season is null or p_season !~ '^20[0-9]{2}-(spring|autumn)$' or p_match_id is null
   or coalesce(p_match_version,0)<1 or coalesce(p_release_revision,0)<1 or coalesce(p_result_revision,0)<1
   or p_awards is null or jsonb_typeof(p_awards)<>'array' then
  raise exception '竞猜积分发布参数无效' using errcode='22023';
 end if;
 if jsonb_array_length(p_awards) not between 1 and 100 then
  raise exception '竞猜积分批次无效' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(20271229,91);
 insert into pkc_points_wallet.match_releases values(p_season,p_match_id,p_match_version,p_release_revision,p_result_revision) on conflict do nothing;
 select * into strict release_row from pkc_points_wallet.match_releases where season=p_season and match_id=p_match_id;
 if release_row.match_version<>p_match_version or release_row.release_revision<>p_release_revision or release_row.result_revision<>p_result_revision then
   raise exception '重复积分流水赛果版本不一致' using errcode='55000';
 end if;
 for item in select x from jsonb_array_elements(p_awards) x order by x->>'subject' loop
  if jsonb_typeof(item)<>'object' or not (item ? 'subject' and item ? 'points')
    or (select count(*) from jsonb_object_keys(item))<>2
    or coalesce(item->>'subject','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or jsonb_typeof(item->'points')<>'number' or coalesce(item->>'points','') !~ '^[1-9][0-9]{0,1}$' then
   raise exception '竞猜积分明细无效' using errcode='22023';
  end if;
  who:=(item->>'subject')::uuid; value:=(item->>'points')::integer;
  if who=any(seen) then raise exception '批次含重复账号' using errcode='22023'; end if;
  seen:=array_append(seen,who);
  perform pkc_points_wallet.post(who,'prediction_award',value,
   'prediction:'||p_season||':'||p_match_id||':'||who,
   jsonb_build_object('season',p_season,'match_id',p_match_id,'match_version',p_match_version,
    'release_revision',p_release_revision,'result_revision',p_result_revision));
  processed:=processed+1;
 end loop;
 return jsonb_build_object('ok',true,'count',processed);
end $$;
create or replace function public.pkc_points_award_v1(
 p_season text,p_match_id uuid,p_match_version integer,p_release_revision integer,
 p_result_revision integer,p_awards jsonb
) returns jsonb language sql security definer set search_path=pg_catalog as $$
 select pkc_points_wallet.credit_match(p_season,p_match_id,p_match_version,p_release_revision,p_result_revision,p_awards)
$$;
-- A conflicting post-credit result blocks NEW redemptions globally before OA records the correction.
-- Releasing a false correction affects only its immutable report ID; a late newer report cannot be unblocked.
create or replace function public.pkc_points_hold_v1(p_season text,p_match_id uuid,p_correction_id text,p_action text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare h pkc_points_wallet.reconciliation_holds%rowtype;
begin
 if p_season is null or p_season !~ '^20[0-9]{2}-(spring|autumn)$' or p_match_id is null
   or p_correction_id is null or p_correction_id !~ '^[a-f0-9]{64}$'
   or p_action is null or p_action not in('hold','release') then
  raise exception '积分对账参数无效' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(20271229,91);
 if p_action='hold' then
  insert into pkc_points_wallet.reconciliation_holds(correction_id,season,match_id)
  values(p_correction_id,p_season,p_match_id) on conflict do nothing;
 end if;
 select * into strict h from pkc_points_wallet.reconciliation_holds where correction_id=p_correction_id;
 if h.season<>p_season or h.match_id<>p_match_id or (p_action='hold' and h.released_at is not null) then
  raise exception '积分对账凭证不符' using errcode='55000';
 end if;
 if p_action='release' then
  update pkc_points_wallet.reconciliation_holds set released_at=clock_timestamp() where correction_id=p_correction_id and released_at is null;
 end if;
 return jsonb_build_object('ok',true,'active',p_action='hold');
end $$;
revoke all on all tables in schema pkc_points_wallet from public,anon,authenticated,service_role;
revoke all on all sequences in schema pkc_points_wallet from public,anon,authenticated,service_role;
revoke all on all functions in schema pkc_points_wallet from public,anon,authenticated,service_role;
revoke all on function pkc_points_shop.historical_balance(uuid) from public,anon,authenticated,service_role;
revoke all on function pkc_points_shop.historical_ledger(uuid) from public,anon,authenticated,service_role;
revoke all on function pkc_points_shop.historical_post(uuid,bigint,text,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.pkc_points_award_v1(text,uuid,integer,integer,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.pkc_points_award_v1(text,uuid,integer,integer,integer,jsonb) to service_role;
revoke all on function public.pkc_points_hold_v1(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.pkc_points_hold_v1(text,uuid,text,text) to service_role;
commit;
