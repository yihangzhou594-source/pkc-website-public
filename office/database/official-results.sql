-- Compute the signed adjustment for one immutable betting ticket. The caller
-- locks the ticket and obtains cumulative payouts from its own posting history.
-- NULL entitlement on a retained selection means the replay is still pending.
create or replace function public.official_ticket_delta(
  stake bigint, entitlement bigint, previously_paid bigint, selection_replaced boolean
) returns bigint language plpgsql immutable parallel safe
set search_path = pg_catalog
as $$
begin
  if stake is null or stake < 0 or previously_paid is null or previously_paid < 0
     or selection_replaced is null or entitlement < 0 then
    raise exception 'Invalid settlement inputs' using errcode='22023';
  end if;
  return (case when selection_replaced then stake else entitlement end) - previously_paid;
end
$$;

-- Edges are supplied from the verified tournament bracket by the execution
-- adapter. Each entry names the source, outgoing result, target and target slot.
-- The first hop follows only changed outcomes. Later hops include both paths
-- because a changed participant can alter either outcome of the next match.
create or replace function public.official_affected_slots(
  origin text, changed_outcomes text[], bracket jsonb
) returns table(match_code text, slot integer, depth integer)
language sql immutable strict parallel safe set search_path = pg_catalog
as $$
  with recursive edges as (
    select * from jsonb_to_recordset(bracket)
      as e(source text, outcome text, target text, target_slot integer)
  ), walk(target, target_slot, distance, visited) as (
    select e.target,e.target_slot,1,array[origin,e.target]
    from edges e where e.source=origin and e.outcome=any(changed_outcomes)
    union all
    select e.target,e.target_slot,w.distance+1,w.visited || e.target
    from walk w join edges e on e.source=w.target
    where not e.target=any(w.visited)
  )
  select target,target_slot,max(distance) from walk
  group by target,target_slot order by max(distance),target,target_slot
$$;

-- Only the document approval transaction can invoke this hook. The legacy
-- database adapter must be installed by the database owner after verifying the
-- actual trigger, ledger, wallet and bracket definitions in the target schema.
create or replace function public.official_apply_decision(
  p_document uuid,p_version integer,p_kind text,p_match text,p_body jsonb
) returns void language plpgsql security invoker set search_path = pg_catalog
as $$
begin
  if to_regprocedure('public.official_execute_tournament_decision(uuid,integer,text,text,jsonb)') is null then
    raise exception '操作失败，赛果未写入，本次未提交，请重试' using errcode='55000';
  end if;
  perform public.official_execute_tournament_decision(p_document,p_version,p_kind,p_match,p_body);
end
$$;
revoke all on function public.official_apply_decision(uuid,integer,text,text,jsonb) from public;

-- One row per correction and ticket. Only the tournament execution hook,
-- running under the document RPC owner, can post a correction.
create schema if not exists pkc_result_private;
revoke all on schema pkc_result_private from public;
create table if not exists pkc_result_private.ticket_adjustments(
  document_id uuid not null, version integer not null check(version>0),
  ticket_id text not null, original_stake bigint not null, prior_paid bigint not null,
  selection_replaced boolean not null, delta bigint not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(document_id,version,ticket_id)
);

-- Caller first locks the actual ticket and reads its cumulative settled credit.
-- Wallet integration accepts a signed delta, ticket reference and decision ID
-- in this same transaction; a rejected debit rolls back the audit insert too.
create or replace function pkc_result_private.adjust_ticket(
  doc uuid, ver integer, ticket text, stake bigint, earned bigint, paid bigint, replaced boolean
) returns bigint language plpgsql set search_path=pg_catalog as $$
declare amount bigint;
begin
  if ticket is null or btrim(ticket)='' then raise exception '缺少竞猜凭证编号'; end if;
  perform pg_advisory_xact_lock(hashtextextended(ticket,445139));
  if exists(select from pkc_result_private.ticket_adjustments a
    where a.document_id=doc and a.version=ver and a.ticket_id=ticket) then return 0; end if;
  amount:=public.official_ticket_delta(stake,earned,paid,replaced);
  if amount is null then return null; end if;
  insert into pkc_result_private.ticket_adjustments(document_id,version,ticket_id,original_stake,prior_paid,selection_replaced,delta)
  values(doc,ver,ticket,stake,paid,replaced,amount);
  if amount<>0 then
    if to_regprocedure('pkc_result_private.apply_wallet_delta(uuid,integer,text,bigint)') is null then
      raise exception '缺少逐票钱包流水适配器' using errcode='55000';
    end if;
    perform pkc_result_private.apply_wallet_delta(doc,ver,ticket,amount);
  end if;
  return amount;
end
$$;
revoke all on function pkc_result_private.adjust_ticket(uuid,integer,text,bigint,bigint,bigint,boolean) from public;

-- Derive the maximum losing margin from the actual best-of series.
create or replace function public.official_forfeit_score(
  best_of integer, one_forfeits boolean, two_forfeits boolean
) returns table(one_score integer,two_score integer,winner_slot integer)
language plpgsql immutable parallel safe set search_path=pg_catalog as $$
begin
  if best_of is null or best_of<1 or best_of%2=0 or one_forfeits is null or two_forfeits is null or not(one_forfeits or two_forfeits) then
    raise exception '弃权方或赛制无效';
  end if;
  if one_forfeits and two_forfeits then raise exception '双方弃权须按赛段处理'; end if;
  return query select case when one_forfeits then 0 else best_of/2+1 end,
    case when two_forfeits then 0 else best_of/2+1 end,
    case when one_forfeits and two_forfeits then null when one_forfeits then 2 else 1 end;
end
$$;

-- The execution adapter calls this inside the approval transaction alongside
-- penalties, notices and duty records. Both input timestamps are Hong Kong time.
create or replace function pkc_result_private.reschedule_match(match_id uuid, body jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  original_time timestamptz;
  proposed_time timestamptz;
  code text;
  locked_time timestamptz;
begin
  if not coalesce((body->>'原开赛时间') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$',false)
    or not coalesce((body->>'拟开赛时间') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$',false) then
    raise exception '改期申请须列明原开赛时间和拟开赛时间';
  end if;
  original_time:=(body->>'原开赛时间')::timestamp at time zone 'Asia/Hong_Kong';
  proposed_time:=(body->>'拟开赛时间')::timestamp at time zone 'Asia/Hong_Kong';
  if abs(extract(epoch from proposed_time-original_time))>604800
    or proposed_time=original_time or extract(minute from (proposed_time at time zone 'Asia/Hong_Kong')) not in(0,30) then
    raise exception '拟开赛时间须在原时间七日内，并取整点或半点';
  end if;
  select m.match_code,m.scheduled_at into strict code,locked_time
  from public.tournament_matches m where m.id=match_id for update;
  if locked_time is distinct from original_time then raise exception '已锁定时间已变更，请重新核对'; end if;
  perform public.reschedule_knockout_match(p_code=>code,p_start=>proposed_time,p_expected_start=>original_time);
  if not exists(select from public.tournament_matches m where m.id=match_id and m.scheduled_at=proposed_time) then
    raise exception '场次未按文书重新锁定';
  end if;
end
$$;
revoke all on function pkc_result_private.reschedule_match(uuid,jsonb) from public;

-- Supabase installations may grant EXECUTE to individual API roles via
-- ALTER DEFAULT PRIVILEGES. Keep the approval hook owner-only there too.
do $$
declare api_role text;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if exists(select from pg_roles where rolname=api_role) then
      execute format('revoke all on function public.official_apply_decision(uuid,integer,text,text,jsonb) from %I',api_role);
      execute format('revoke all on schema pkc_result_private from %I',api_role);
    end if;
  end loop;
end
$$;


-- Rule 4.5.6. Knockout vacancies are propagated separately along the bracket.
create or replace function public.official_double_forfeit(stage text)
returns table(one_score integer,two_score integer,eliminate_both boolean)
language plpgsql immutable parallel safe set search_path=pg_catalog as $$
begin
 case stage
   when 'group' then return query select 0,0,false;
   when 'swiss' then return query select 0,0,false;
   when 'single_elimination' then return query select 0,0,true;
   when 'double_elimination' then return query select 0,0,true;
   else raise exception '双方弃权未配置赛段 %',stage;
 end case;
end
$$;
