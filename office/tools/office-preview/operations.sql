-- Synthetic setup only. The existing fixture has five A players and two B players.
insert into pkc_documents_private.op_binding
select id,team_one_id,team_two_id,scheduled_at,best_of,pkc_documents_private.captain_for(team_one_id::text),pkc_documents_private.captain_for(team_two_id::text),
(select jsonb_object_agg(id::text,case right(id::text,2)::int
 when 1 then '主席' when 2 then '复核' when 3 then 'A1' when 4 then 'B1'
 when 5 then 'A2' when 6 then 'A3' when 7 then 'A4' when 8 then 'A5' when 9 then 'B2'
 when 10 then 'A6' when 11 then 'B3' when 12 then 'B4' when 13 then 'B5' when 14 then 'B6'
 when 15 then '裁判' when 16 then '核验' when 17 then '替代' when 18 then '委员' when 19 then '回避' end)
 from preview_users where right(id::text,2)::int<=19),
 array['回避'],array['主席','复核','委员','回避'],true
from tournament_matches where match_code='R16-M1';
insert into pkc_documents_private.op_sheet(mid,binding) select mid,to_jsonb(o) from pkc_documents_private.op_binding o;
