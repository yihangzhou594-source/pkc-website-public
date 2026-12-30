begin;
create schema if not exists pkc_rallly;
revoke all on schema pkc_rallly from public,anon,authenticated;
create table if not exists pkc_rallly.bindings(
 match_id uuid primary key references public.tournament_matches(id) on delete cascade,
 invite_id text unique not null check(invite_id ~ '^[A-Za-z0-9_-]{4,100}$'),
 bound_by text not null default session_user,
 bound_at timestamptz not null default clock_timestamp()
);
alter table pkc_rallly.bindings enable row level security;
revoke all on pkc_rallly.bindings from public,anon,authenticated;
create or replace function pkc_rallly.invalidate_binding() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 delete from pkc_rallly.bindings where match_id=new.id;
 return new;
end $$;
revoke all on function pkc_rallly.invalidate_binding() from public,anon,authenticated;
create or replace trigger invalidate_rallly_binding after update of team_one_id,team_two_id on public.tournament_matches
for each row when ((old.team_one_id,old.team_two_id) is distinct from (new.team_one_id,new.team_two_id))
execute function pkc_rallly.invalidate_binding();
create or replace function public.pkc_rallly_matches() returns jsonb language sql stable
security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('code',m.match_code,'invite',b.invite_id) order by m.match_code),'[]')
 from public.tournament_matches m
 join public.teams x on x.id=m.team_one_id join public.teams y on y.id=m.team_two_id
 left join pkc_rallly.bindings b on b.match_id=m.id
 where x.captain_id<>y.captain_id and auth.uid() in(x.captain_id,y.captain_id)
 and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false)
 and m.status='scheduled' and (m.scheduled_at is null or m.scheduled_at>now());
$$;
revoke all on function public.pkc_rallly_matches() from public,anon;
grant execute on function public.pkc_rallly_matches() to authenticated;
do $$begin
 if to_regprocedure('public.pkc_match_time(text,jsonb)') is not null then
  revoke execute on function public.pkc_match_time(text,jsonb) from public,anon,authenticated;
 end if;
end $$;
commit;