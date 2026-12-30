-- Local-only adjudication adapters for the interactive demonstration.
create function public.set_tournament_match_result(p_match_id uuid,p_winner_team_id uuid,p_team_one_score integer,p_team_two_score integer)
returns void language sql as $$
 update public.tournament_matches set winner_team_id=p_winner_team_id,team_one_score=p_team_one_score,
 team_two_score=p_team_two_score,status='completed' where id=p_match_id
$$;
insert into pkc_result_private.verified_forfeit_matches
select id,'2026 秋季',md5(pg_get_functiondef('public.set_tournament_match_result(uuid,uuid,integer,integer)'::regprocedure)),'仅本地预览'
from public.tournament_matches where match_code='R16-M1';
insert into pkc_result_private.forfeit_totals select '2026 秋季',id,0 from public.teams;
insert into pkc_result_private.match_seasons select id,'2026 秋季' from public.tournament_matches;
insert into public.tournament_matches(id,match_code,team_one_id,team_two_id,stage,status,best_of,team_one_score,team_two_score,winner_team_id)
values ('30000000-0000-4000-8000-000000000020','G-DEMO-1','20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','group','completed',3,2,0,'20000000-0000-4000-8000-000000000001');
insert into pkc_documents_private.withdrawal_seasons select season,now()-interval '2 days',now()-interval '3 days',now()-interval '1 day','本地淘汰赛演练' from pkc_documents_private.season_config;
insert into pkc_documents_private.withdrawal_schedule select '2026 秋季',id,case when stage='group' then 'group' else 'knockout' end from tournament_matches;
insert into pkc_documents_private.withdrawal_groups select '2026 秋季',id,'A',1 from teams where id in ('20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002');
