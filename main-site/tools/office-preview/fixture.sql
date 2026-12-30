-- Synthetic local accounts and schedule; production migrations never install this file.
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as
$$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as
$$select jsonb_build_object('sub',auth.uid(),'is_anonymous',false)$$;
create table preview_users(id uuid primary key, name text, team_id uuid, admin boolean, captain boolean);
create function public.is_current_user_admin() returns boolean language sql stable as
$$ select coalesce((select admin from public.preview_users where id=auth.uid()),false) $$;
create table public.teams(id uuid primary key, captain_id uuid);
create function public.get_my_team_dashboard() returns jsonb language sql stable as $$
  select jsonb_build_object('id',u.team_id,'team_id',u.team_id,'captain_id',
    (select captain_id from public.teams where id=u.team_id),
    'members',(select jsonb_agg(jsonb_build_object('user_id',id,'name',name)) from public.preview_users where team_id=u.team_id))
  from public.preview_users u where u.id=auth.uid()
$$;
create table tournament_matches(id uuid primary key, match_code text unique, team_one_id uuid,team_two_id uuid,
 best_of integer default 5, status text default 'scheduled', stage text default 'round_of_16',
 round_no integer default 1, match_no integer default 1, scheduled_at timestamptz default now()+interval '2 days',
 team_one_score integer, team_two_score integer, winner_team_id uuid);

create function public.get_public_teams() returns setof jsonb language sql stable as $$
  select jsonb_build_object('id',t.id,'name',c.name,
    'members',(select jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.name,'is_captain',p.id=t.captain_id))
               from public.preview_users p where p.team_id=t.id))
  from public.teams t join public.preview_users c on c.id=t.captain_id
$$;
create function public.reschedule_knockout_match(p_code text,p_start timestamptz,p_expected_start timestamptz)
returns void language sql as $$
  update public.tournament_matches set scheduled_at=p_start
  where match_code=p_code and scheduled_at is not distinct from p_expected_start
$$;
