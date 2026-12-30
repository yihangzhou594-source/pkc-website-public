-- Synthetic tournament tables used only by the local withdrawal regression.
create table public.preview_qualification(team_id uuid primary key,eligible boolean,policy text);
create or replace function pkc_documents_private.apply_withdrawal_to_tournament(doc uuid,plan jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare change jsonb; original jsonb; actor_team uuid:=(plan->'decision'->>'team_id')::uuid; one_loses boolean; wins integer;
begin
 insert into public.preview_qualification values(actor_team,false,plan->'decision'->>'replacement');
 for change in select value from jsonb_array_elements(plan->'games') loop
  original:=change->'before_match';
  if change->>'disposition'='组内赛果作废' then
   update public.tournament_matches set status='void',team_one_score=null,team_two_score=null,winner_team_id=null where id=(change->>'match_id')::uuid;
  elsif change->>'disposition'='后续应赛场次弃权' then
   one_loses:=actor_team=(original->>'team_one_id')::uuid;
   wins:=(original->>'best_of')::integer/2+1;
   update public.tournament_matches set status='completed',team_one_score=case when one_loses then 0 else wins end,
    team_two_score=case when one_loses then wins else 0 end,winner_team_id=(change->>'opponent')::uuid where id=(change->>'match_id')::uuid;
  end if;
 end loop;
end $$;
