-- Run after official-documents.sql and official-captains.sql. Populate the season
-- schedule and deadlines from the published stage notice before accepting withdrawals.
begin;
set local search_path=pkc_documents_private,pg_catalog;
create table if not exists withdrawal_seasons(
 season text primary key,rank_lock_at timestamptz not null,replacement_until timestamptz not null,
 knockout_start timestamptz not null,notice_reference text not null check(btrim(notice_reference)<>''));
create table if not exists withdrawal_schedule(season text references withdrawal_seasons,match_id uuid references public.tournament_matches,
 phase text not null check(phase in ('group','knockout')),primary key(season,match_id));
create table if not exists withdrawal_groups(season text references withdrawal_seasons,team_id uuid,group_code text not null,
 expected_group_games integer not null check(expected_group_games>0),primary key(season,team_id));
create table if not exists withdrawals(doc uuid primary key references documents,version integer not null,season text not null,
 team_id uuid not null,rank_locked boolean not null,group_completed boolean not null,replacement text not null,
 members jsonb not null,reviewer uuid not null,approved_at timestamptz not null,unique(season,team_id));
create table if not exists withdrawal_effects(doc uuid references withdrawals,match_id uuid,opponent uuid,
 disposition text not null,before_match jsonb not null,primary key(doc,match_id));
create table if not exists withdrawn_players(season text,person uuid,original_team uuid not null,doc uuid references withdrawals, primary key(season,person));

create or replace function guard_withdrawn_player() returns trigger language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
begin
 if exists(select from withdrawn_players p join season_config c using(season) where p.person=new.user_id and p.original_team<>new.team_id) then raise exception '退赛队员本届不得转入其他队'; end if;
 return new;
end $$;
do $$begin
 if (select count(*) from information_schema.columns where table_schema='public' and table_name='team_members' and column_name in ('team_id','user_id'))=2 then
  create or replace trigger official_withdrawn_transfer before insert or update of team_id,user_id on public.team_members for each row execute function guard_withdrawn_player();
 end if;
end $$;

create or replace function apply_withdrawal(paper documents,ver integer,processed_at timestamptz)
returns void language plpgsql set search_path=pg_catalog,pkc_documents_private as $$
declare season_name text; rules withdrawal_seasons; grouping withdrawal_groups; team uuid:=paper.team_id::uuid;
 players jsonb:=roster(paper.team_id); captain uuid:=captain_for(paper.team_id); required_count integer; signed_count integer;
 group_done boolean; n integer; treatment text; arrangement text; game record; opponent_captain uuid; plan jsonb;
begin
 select season into strict season_name from season_config;
 select * into strict rules from withdrawal_seasons where season=season_name for share;
 select * into strict grouping from withdrawal_groups where season=season_name and team_id=team for update;
 if exists(select from withdrawals where season=season_name and team_id=team) then raise exception '本队本季已经退赛'; end if;
 select count(*),count(*) filter(where exists(select from events e where e.doc=paper.id and e.version=ver and e.action='sign' and e.actor::text=m->>'user_id'))
 into required_count,signed_count from jsonb_array_elements(players) m where m->>'user_id'<>captain::text;
 if required_count not in (4,5) or signed_count<ceil(required_count*2.0/3) or not exists(select from events where doc=paper.id and version=ver and action='sign' and actor=captain) then raise exception '退赛须有现任队长及有效报名成员三分之二联署'; end if;
 -- Freeze all mapped games while deriving the decision and writing native results.
 perform m.id from public.tournament_matches m join withdrawal_schedule w on w.match_id=m.id where w.season=season_name
 and team in (m.team_one_id,m.team_two_id) order by m.id for update of m;
 select count(*),bool_and(m.team_one_score is not null and m.team_two_score is not null)
 into n,group_done from public.tournament_matches m join withdrawal_schedule w on w.match_id=m.id where w.season=season_name and w.phase='group' and team in (m.team_one_id,m.team_two_id);
 if n<>grouping.expected_group_games then raise exception '本组应赛场次数与正式赛程不符'; end if;
 arrangement:=case when processed_at>=rules.knockout_start then '淘汰赛签表轮空'
 when processed_at<=rules.replacement_until then '本组最终排名顺延' else '已过递补期限' end;
 insert into withdrawals values(paper.id,ver,season_name,team,processed_at>=rules.rank_lock_at,group_done,arrangement,players,auth.uid(),processed_at);
 insert into withdrawn_players select season_name,(m->>'user_id')::uuid,team,paper.id from jsonb_array_elements(players) m;
 for game in select m.*,w.phase from public.tournament_matches m join withdrawal_schedule w on w.match_id=m.id where w.season=season_name and team in(m.team_one_id,m.team_two_id) order by m.id loop
  treatment:=case when game.phase='group' and processed_at<rules.rank_lock_at and not group_done then '组内赛果作废'
    when game.team_one_score is not null and game.team_two_score is not null then '保留原赛果' else '后续应赛场次弃权' end;
  insert into withdrawal_effects values(paper.id,game.id,case when game.team_one_id=team then game.team_two_id else game.team_one_id end,treatment,to_jsonb(game));
 end loop;
 select jsonb_build_object('decision',to_jsonb(w),'games',(select jsonb_agg(to_jsonb(e) order by e.match_id) from withdrawal_effects e where e.doc=paper.id)) into plan from withdrawals w where doc=paper.id;
 if to_regprocedure('pkc_documents_private.apply_withdrawal_to_tournament(uuid,jsonb)') is null then raise exception '本届积分榜、晋级与弃权赛果接口尚未核对，退赛未生效'; end if;
 perform pkc_documents_private.apply_withdrawal_to_tournament(paper.id,plan);
 -- The ordinary approval receipt goes to the filing team; notify group rivals
 -- whose standings can change and already drawn knockout opponents as well.
 for game in select distinct t from (
  select team_id t from withdrawal_groups where season=season_name and group_code=grouping.group_code
  union select opponent from withdrawal_effects where doc=paper.id) affected where t is not null and t<>team loop
  opponent_captain:=captain_for(game.t::text);
  if opponent_captain is null then raise exception '受影响队伍缺少确定收件人'; end if;
  insert into events values(paper.id,ver,'send',auth.uid(),opponent_captain,processed_at) on conflict do nothing;
  insert into receipts(doc,version,recipient,phase,sent_by,sent_at) values(paper.id,ver,opponent_captain::text,'approval',auth.uid(),processed_at);
 end loop;
end $$;
commit;
