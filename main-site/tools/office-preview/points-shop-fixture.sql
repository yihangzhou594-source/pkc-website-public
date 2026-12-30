-- Disposable synthetic fixture for points-shop PGlite tests only.
-- Never install in the HKUL tournament database.

do $$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end
$$;

create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub','')::uuid
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.jwt() to authenticated;
grant execute on function auth.uid() to authenticated;

create table public.site_accounts(user_id uuid primary key,nickname text not null);
create table public.historical_wallets(
  user_id uuid primary key,balance bigint not null check(balance>=0),
  updated_at timestamptz not null default clock_timestamp()
);
create table public.historical_point_ledger(
  id text primary key,user_id uuid not null references public.historical_wallets(user_id),
  kind text not null,amount bigint not null,balance_after bigint not null check(balance_after>=0),
  created_at timestamptz not null default clock_timestamp()
);
create table public.historical_wallet_posts(
  order_id uuid not null,kind text not null check(kind in ('shop_redemption','shop_refund')),
  user_id uuid not null,delta bigint not null,balance_after bigint not null check(balance_after>=0),
  request_id uuid not null,created_at timestamptz not null default clock_timestamp(),
  primary key(order_id,kind)
);
create table public.spring2027_ranking_points(
  user_id uuid primary key,points integer not null check(points>=0)
);

create schema pkc_points_shop;
revoke all on schema pkc_points_shop from public,anon,authenticated,service_role;

create function pkc_points_shop.historical_balance(p_actor uuid)
returns bigint language sql stable security definer set search_path=pg_catalog,public as $$
  select balance from public.historical_wallets where user_id=p_actor
$$;
revoke all on function pkc_points_shop.historical_balance(uuid) from public,anon,authenticated,service_role;

create function pkc_points_shop.historical_ledger(p_actor uuid)
returns table(entry_id text,occurred_at timestamptz,source text,delta bigint,balance_after bigint)
language sql stable security definer set search_path=pg_catalog,public as $$
  select l.id,l.created_at,l.kind,l.amount,l.balance_after
  from public.historical_point_ledger l where l.user_id=p_actor
$$;
revoke all on function pkc_points_shop.historical_ledger(uuid) from public,anon,authenticated,service_role;

create function pkc_points_shop.historical_post(
  p_actor uuid,p_delta bigint,p_kind text,p_order_id uuid,p_request_id uuid
) returns bigint language plpgsql volatile security definer set search_path=pg_catalog,public as $$
declare
  wallet public.historical_wallets%rowtype;
  prior public.historical_wallet_posts%rowtype;
  new_balance bigint;
begin
  if p_actor is null or p_order_id is null or p_request_id is null
     or p_kind not in ('shop_redemption','shop_refund') or p_delta=0 then
    raise exception 'invalid synthetic wallet post';
  end if;
  if p_delta>0 and p_kind<>'shop_refund' then raise exception 'only refunds may credit shop points'; end if;
  if p_delta<0 and p_kind<>'shop_redemption' then raise exception 'only redemptions may debit shop points'; end if;
  select * into prior from public.historical_wallet_posts
  where order_id=p_order_id and kind=p_kind;
  if found then
    if prior.user_id<>p_actor or prior.delta<>p_delta then
      raise exception 'idempotent wallet post mismatch';
    end if;
    return prior.balance_after;
  end if;
  select * into wallet from public.historical_wallets where user_id=p_actor for update;
  if not found then raise exception 'historical wallet missing'; end if;
  new_balance:=wallet.balance+p_delta;
  if new_balance<0 then raise exception '历史积分余额不足' using errcode='55000'; end if;
  update public.historical_wallets
  set balance=new_balance,updated_at=clock_timestamp() where user_id=p_actor;
  insert into public.historical_wallet_posts(
    order_id,kind,user_id,delta,balance_after,request_id)
  values(p_order_id,p_kind,p_actor,p_delta,new_balance,p_request_id);
  insert into public.historical_point_ledger(
    id,user_id,kind,amount,balance_after,created_at)
  values(p_order_id::text||':'||p_kind,p_actor,p_kind,p_delta,new_balance,clock_timestamp());
  return new_balance;
end
$$;
revoke all on function pkc_points_shop.historical_post(uuid,bigint,text,uuid,uuid)
  from public,anon,authenticated,service_role;

insert into public.site_accounts values
  ('10000000-0000-4000-8000-000000000001','合成甲'),
  ('10000000-0000-4000-8000-000000000002','合成乙'),
  ('10000000-0000-4000-8000-000000000003','合成丙');
insert into public.historical_wallets(user_id,balance) values
  ('10000000-0000-4000-8000-000000000001',100),
  ('10000000-0000-4000-8000-000000000002',5),
  ('10000000-0000-4000-8000-000000000003',0);
insert into public.historical_point_ledger(id,user_id,kind,amount,balance_after,created_at) values
  ('legacy-a-1','10000000-0000-4000-8000-000000000001','opening_group_points',150,150,'2026-10-01T04:00:00Z'),
  ('legacy-a-2','10000000-0000-4000-8000-000000000001','stake',-50,100,'2026-10-02T04:00:00Z'),
  ('legacy-b-1','10000000-0000-4000-8000-000000000002','newcomer_grant',5,5,'2026-10-03T04:00:00Z');
insert into public.spring2027_ranking_points(user_id,points) values
  ('10000000-0000-4000-8000-000000000001',27),
  ('10000000-0000-4000-8000-000000000002',9);
