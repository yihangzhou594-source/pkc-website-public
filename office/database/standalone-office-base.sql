-- Fresh standalone Supabase project only. No legacy records, passwords or fixtures.
-- Run before official-* migrations. Never install inside the current live or main database.
begin;
create schema office_private;
revoke all on schema office_private from public,anon,authenticated;
create table office_private.people (
 user_id uuid primary key references auth.users(id) on delete restrict,
 alias text not null check (length(trim(alias)) between 1 and 40),
 role_name text not null default 'member' check(role_name in ('chair','admin','member')),
 enabled boolean not null default false,
 granted_at timestamptz not null default clock_timestamp()
);
create unique index only_one_active_office_chair on office_private.people ((role_name)) where role_name='chair' and enabled;
create table office_private.release_control (
 singleton boolean primary key default true check(singleton),
 documents_enabled boolean not null default false,
 operations_enabled boolean not null default false
);
insert into office_private.release_control(singleton) values(true);
create table public.teams (
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) between 1 and 60),
 captain_id uuid references office_private.people(user_id), unique(name)
);
create table office_private.members (
 team_id uuid not null references public.teams(id), user_id uuid not null unique references office_private.people(user_id),
 primary key(team_id,user_id)
);
create table public.tournament_matches (
 id uuid primary key default gen_random_uuid(), match_code text not null unique,
 team_one_id uuid references public.teams(id), team_two_id uuid references public.teams(id),
 best_of integer not null check(best_of in(3,5,7)), status text not null default 'scheduled',
 stage text not null, round_no integer not null check(round_no>0), match_no integer not null check(match_no>0),
 scheduled_at timestamptz, team_one_score integer, team_two_score integer,
 winner_team_id uuid references public.teams(id), published boolean not null default false,
 check(team_one_id is distinct from team_two_id or team_one_id is null),
 check(winner_team_id is null or winner_team_id in(team_one_id,team_two_id))
);
alter table office_private.people enable row level security;
alter table office_private.members enable row level security;
alter table office_private.release_control enable row level security;
alter table public.teams enable row level security;
alter table public.tournament_matches enable row level security;
revoke all on office_private.people,office_private.members,office_private.release_control,public.teams,public.tournament_matches from public,anon,authenticated;

create function office_private.active_person(actor uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,office_private as $$
 select coalesce((select enabled from people where user_id=actor),false)
$$;
revoke all on function office_private.active_person(uuid) from public,anon,authenticated;
create function office_private.require_person() returns uuid
language plpgsql stable security definer set search_path=pg_catalog,office_private as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false
  or not office_private.active_person(actor) then raise exception '此账号未获赛事工作台授权' using errcode='42501';end if;
 return actor;
end $$;
revoke all on function office_private.require_person() from public,anon,authenticated;
-- These legacy interface names are internal dependencies only. A normal caller does not see the roster directory.
create function public.get_public_teams() returns setof jsonb
language sql stable security definer set search_path=pg_catalog,office_private as $$
 select jsonb_build_object('id',t.id,'name',t.name,'captain_id',t.captain_id,
   'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',p.user_id,'name',p.alias,'is_captain',p.user_id=t.captain_id) order by p.alias)
    from office_private.members m join office_private.people p on p.user_id=m.user_id
    where m.team_id=t.id and p.enabled),'[]'::jsonb))
 from public.teams t
$$;
revoke all on function public.get_public_teams() from public,anon,authenticated;
create function public.get_my_team_dashboard() returns jsonb
language sql stable security definer set search_path=pg_catalog,office_private as $$
 select j from public.get_public_teams() j join office_private.members m on m.team_id=(j->>'id')::uuid
 where m.user_id=auth.uid() and office_private.active_person(auth.uid())
$$;
revoke all on function public.get_my_team_dashboard() from public,anon,authenticated;
create function public.is_current_user_admin() returns boolean
language sql stable security definer set search_path=pg_catalog,office_private as $$
 select exists(select 1 from office_private.people p where p.user_id=auth.uid() and p.enabled and p.role_name in('chair','admin'))
$$;
revoke all on function public.is_current_user_admin() from public,anon,authenticated;
-- Only active authenticated accounts see their own identity; no emails, UIDs, auth directory or membership exports.
create function public.pkc_office_identity() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,office_private as $$
declare actor uuid:=office_private.require_person(); p people; flags release_control; team uuid; captain boolean;
begin
 select * into strict p from people where user_id=actor;
 select * into strict flags from release_control where singleton;
 select m.team_id,t.captain_id=actor into team,captain from members m join public.teams t on t.id=m.team_id where m.user_id=actor;
 return jsonb_build_object('alias',p.alias,'role',case p.role_name when 'chair' then '主席' when 'admin' then '管理员' else case when captain then '队长' else '队员' end end,
 'documents_enabled',flags.documents_enabled,'operations_enabled',flags.operations_enabled,'team_id',team);
end $$;
revoke all on function public.pkc_office_identity() from public,anon;
grant execute on function public.pkc_office_identity() to authenticated;
create function public.get_tournament_schedule() returns jsonb
language sql stable security definer set search_path=pg_catalog,office_private as $$
 select jsonb_build_object('groups','[]'::jsonb,'matches',coalesce(jsonb_agg(
 jsonb_build_object('id',m.id,'match_code',m.match_code,'best_of',m.best_of,'stage',m.stage,'round_no',m.round_no,'match_no',m.match_no,'status',m.status,'scheduled_at',m.scheduled_at,
 'team_one_score',m.team_one_score,'team_two_score',m.team_two_score,'winner_team_id',m.winner_team_id,
 'team_one',jsonb_build_object('id',m.team_one_id,'name',a.name),'team_two',jsonb_build_object('id',m.team_two_id,'name',b.name)) order by m.round_no,m.match_no),'[]'::jsonb))
 from public.tournament_matches m left join public.teams a on a.id=m.team_one_id left join public.teams b on b.id=m.team_two_id
 where m.published or ((auth.jwt()->>'is_anonymous')::boolean is not distinct from false
   and office_private.active_person(auth.uid())
   and (exists(select 1 from office_private.people p where p.user_id=auth.uid() and p.enabled and p.role_name in('chair','admin'))
     or exists(select 1 from office_private.members mem where mem.user_id=auth.uid() and mem.team_id in(m.team_one_id,m.team_two_id))))
$$;
revoke all on function public.get_tournament_schedule() from public,anon,authenticated;
grant execute on function public.get_tournament_schedule() to authenticated;
commit;
