begin;
create schema if not exists pkc_poll_private;
revoke all on schema pkc_poll_private from public,anon,authenticated;
create table if not exists pkc_poll_private.polls (
 match_id uuid primary key references public.tournament_matches(id) on delete cascade,
 revision uuid not null default gen_random_uuid(), options timestamptz[] not null,
 votes jsonb not null default '{}', chosen integer, confirmed_by uuid, confirmed_at timestamptz
);
alter table pkc_poll_private.polls enable row level security;
revoke all on pkc_poll_private.polls from public,anon,authenticated;

create or replace function pkc_poll_private.invalidate() returns trigger language plpgsql
security definer set search_path=pg_catalog as $$
begin
 if TG_TABLE_NAME='teams' then
  update pkc_poll_private.polls p set votes=votes-new.id::text
  where chosen is null and votes ? new.id::text;
 else
  delete from pkc_poll_private.polls where match_id=new.id;
 end if;
 return new;
end $$;
create or replace trigger poll_pair_changed after update of team_one_id,team_two_id on public.tournament_matches
 for each row when ((old.team_one_id,old.team_two_id) is distinct from (new.team_one_id,new.team_two_id))
 execute function pkc_poll_private.invalidate();
create or replace trigger poll_captain_changed after update of captain_id on public.teams
 for each row when (old.captain_id is distinct from new.captain_id) execute function pkc_poll_private.invalidate();

create or replace function public.pkc_match_time(p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
 actor uuid:=auth.uid(); m public.tournament_matches%rowtype; p pkc_poll_private.polls%rowtype;
 a uuid; b uuid; team uuid; slots timestamptz[]; picks integer[]; i integer; result jsonb;
begin
 if actor is null or coalesce((auth.jwt()->>'is_anonymous')::boolean,false) then raise exception '请先登录'; end if;
 if p_action='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'code',g.match_code) order by g.match_code),'[]') into result
  from public.tournament_matches g join public.teams x on x.id=g.team_one_id join public.teams y on y.id=g.team_two_id
  where x.captain_id<>y.captain_id and actor in(x.captain_id,y.captain_id) and g.status='scheduled'
  and (g.scheduled_at is null or g.scheduled_at>clock_timestamp());
  return result;
 end if;
 select * into m from public.tournament_matches where id=(p_payload->>'match')::uuid for update;
 perform id from public.teams where id in (m.team_one_id,m.team_two_id) order by id for share;
 select captain_id into a from public.teams where id=m.team_one_id;
 select captain_id into b from public.teams where id=m.team_two_id;
 if a is null or b is null or a=b or actor not in(a,b) or m.status is distinct from 'scheduled'
 or m.scheduled_at<=clock_timestamp() then raise exception '当前账号或比赛状态不允许约时'; end if;
 team:=case when actor=a then m.team_one_id else m.team_two_id end;
 select * into p from pkc_poll_private.polls where match_id=m.id;
 if p_action='create' then
  if p.match_id is not null then raise exception '本场已有约时，请刷新'; end if;
  if jsonb_typeof(p_payload->'slots') is distinct from 'array' or jsonb_array_length(p_payload->'slots') not between 2 and 8 then raise exception '请选择 2–8 个时间'; end if;
  if exists(select from jsonb_array_elements_text(p_payload->'slots') t(v) where v is null or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$') then raise exception '请输入香港日期及时间'; end if;
  select array_agg(distinct v::timestamp at time zone 'Asia/Hong_Kong' order by v::timestamp at time zone 'Asia/Hong_Kong') into slots from jsonb_array_elements_text(p_payload->'slots') t(v);
  if cardinality(slots)<>jsonb_array_length(p_payload->'slots') or slots[1]<=clock_timestamp() then raise exception '请选择不同的未来时段'; end if;
  insert into pkc_poll_private.polls(match_id,options) values(m.id,slots);
 elsif p_action in ('vote','lock') then
  if p.match_id is null or p.revision is distinct from (p_payload->>'revision')::uuid then raise exception '约时已变更，请刷新'; end if;
  if p_action='vote' then
   if p.chosen is not null or jsonb_typeof(p_payload->'picks') is distinct from 'array' then raise exception '无法保存投票'; end if;
   select coalesce(array_agg(distinct v::integer),'{}') into picks from jsonb_array_elements_text(p_payload->'picks') t(v);
   if exists(select from unnest(picks) t(n) where n is null or n not between 1 and cardinality(p.options) or p.options[n]<=clock_timestamp()) then raise exception '时段已过或无效'; end if;
   update pkc_poll_private.polls set votes=votes||jsonb_build_object(team::text,jsonb_build_object('actor',actor,'picks',picks)) where match_id=m.id;
  else
   i:=(p_payload->>'index')::integer;
   if i is null or i not between 1 and cardinality(p.options) or (p.chosen is not null and p.chosen<>i) then raise exception '无法确认此时段'; end if;
   if p.chosen is null then
    if p.options[i]<=clock_timestamp() or not coalesce((p.votes->m.team_one_id::text->>'actor')::uuid=a and (p.votes->m.team_two_id::text->>'actor')::uuid=b
    and (p.votes->m.team_one_id::text->'picks') @> to_jsonb(i) and (p.votes->m.team_two_id::text->'picks') @> to_jsonb(i),false) then raise exception '请选择双方均可的未来时段'; end if;
    update pkc_poll_private.polls set chosen=i,confirmed_by=actor,confirmed_at=clock_timestamp() where match_id=m.id;
   end if;
  end if;
 elsif p_action is distinct from 'get' then raise exception '未知操作'; end if;
 select * into p from pkc_poll_private.polls where match_id=m.id;
 return jsonb_build_object('options',p.options,'revision',p.revision,'chosen',p.chosen,'mine',p.votes->team::text->'picks',
 'other',p.votes->(case when actor=a then m.team_two_id else m.team_one_id end)::text->'picks');
end $$;
revoke all on function pkc_poll_private.invalidate() from public,anon,authenticated;
revoke all on function public.pkc_match_time(text,jsonb) from public,anon;
grant execute on function public.pkc_match_time(text,jsonb) to authenticated;
commit;