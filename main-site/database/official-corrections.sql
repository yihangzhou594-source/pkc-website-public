begin;
create table if not exists pkc_result_private.result_changes(
 doc uuid,version integer,match_id uuid,previous jsonb not null,replacement uuid,reason text not null,
 primary key(doc,version,match_id)
);
-- The adapter supplies a complete graph of current physical match IDs, locks
-- tickets and wallets, and performs trigger-aware replacement or replay writes.
-- The orchestration owns the history, expected-score checks and delivery.
create or replace function pkc_result_private.apply_result_notice(doc uuid,ver integer,match_key text,body jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
 m public.tournament_matches%rowtype; child public.tournament_matches%rowtype;
 previous text; scores text[]; one_points integer; two_points integer; winner uuid; loser uuid;
 routes jsonb; route record; edge record; new_one uuid; new_two uuid; replacement uuid;
 totals jsonb; addr uuid; recipient_team uuid; observed timestamptz:=clock_timestamp();
 reason text:=nullif(trim(coalesce(body->>'更正理由',body->>'更正理由及受影响方陈述')),'');
begin
 perform pg_advisory_xact_lock(87581281);
 if exists(select from pkc_result_private.result_changes c where c.doc=$1 and c.version=ver and c.match_id=match_key::uuid) then return; end if;
 select * into strict m from public.tournament_matches where id=match_key::uuid for update;
 previous:=concat(m.team_one_score,':',m.team_two_score);
 if m.team_one_score is null or m.team_two_score is null or m.winner_team_id is null then raise exception '首发赛果请通过场次录入接口核验，本次未提交'; end if;
 if nullif(trim(body->>'原比分'),'') is null or replace(trim(body->>'原比分'),'：',':')<>previous then raise exception '原比分已变更，请核对当前场次'; end if;
 scores:=regexp_match(trim(body->>'公布比分'),'^([0-9]{1,2})[：:]([0-9]{1,2})$');
 if scores is null or reason is null then raise exception '请填写两队比分及更正理由'; end if;
 one_points:=scores[1]::integer; two_points:=scores[2]::integer;
 if one_points=two_points or greatest(one_points,two_points)<>m.best_of/2+1 or m.team_one_id is null or m.team_two_id is null then raise exception '比分与赛制不符'; end if;
 if (one_points,two_points)=(m.team_one_score,m.team_two_score) then raise exception '请核对更正项目，当前比分一致'; end if;
 winner:=case when one_points>two_points then m.team_one_id else m.team_two_id end;
 loser:=case when one_points<two_points then m.team_one_id else m.team_two_id end;
 if to_regprocedure('pkc_result_private.correction_graph(uuid)') is null then raise exception '未核对本场签表、钱包及重赛接口，本次未提交' using errcode='55000'; end if;
 routes:=pkc_result_private.correction_graph(m.id);
 if jsonb_typeof(routes) is distinct from 'array' then raise exception '签表数据不完整'; end if;
 insert into pkc_result_private.result_changes values(doc,ver,m.id,to_jsonb(m),null,reason);
 perform pkc_result_private.correct_source(m.id,one_points,two_points,winner);
 totals:=pkc_result_private.correct_tickets(doc,ver,m.id,m.id,null::uuid,null::uuid,false);
 insert into pkc_result_private.match_effects values(doc,ver,m.id,winner,'7.6.2','正式赛果更正',0,0,
 jsonb_build_object('原比分',previous,'公布比分',one_points||':'||two_points,'竞猜调整',totals));
 if winner<>m.winner_team_id then
 for route in select match_code,max(depth) distance from public.official_affected_slots(match_key,array['winner','loser'],routes) group by match_code order by max(depth),match_code loop
   select * into strict child from public.tournament_matches where id=route.match_code::uuid for update;
   new_one:=child.team_one_id; new_two:=child.team_two_id;
   for edge in select e.* from jsonb_to_recordset(routes) e(source text,outcome text,target text,target_slot integer)
    where e.target=route.match_code and (e.source=match_key or exists(select from pkc_result_private.result_changes c where c.doc=$1 and c.version=ver and c.match_id=e.source::uuid))
   loop
    if edge.target_slot=1 then new_one:=case when edge.source=match_key then case edge.outcome when 'winner' then winner when 'loser' then loser end end;
    elsif edge.target_slot=2 then new_two:=case when edge.source=match_key then case edge.outcome when 'winner' then winner when 'loser' then loser end end;
    else raise exception '无效签表位置'; end if;
   end loop;
   replacement:=pkc_result_private.correct_downstream(child.id,new_one,new_two,doc,ver);
   if replacement is null then raise exception '下游比赛安排未确认'; end if;
   insert into pkc_result_private.result_changes values(doc,ver,child.id,to_jsonb(child),replacement,reason);
   totals:=pkc_result_private.correct_tickets(doc,ver,child.id,replacement,new_one,new_two,true);
   insert into pkc_result_private.match_effects values(doc,ver,replacement,m.team_one_id,'7.6.2.'||child.id,
     case when child.id=replacement then '调整原场对阵' else '保留原赛果并安排重赛' end,0,0,
     jsonb_build_object('原场次',child.match_code,'新场次',replacement,'竞猜调整',totals));
 end loop;
 end if;
 for recipient_team in select distinct x.team from pkc_result_private.result_changes c cross join lateral
   (values((c.previous->>'team_one_id')::uuid),((c.previous->>'team_two_id')::uuid)) x(team)
   where c.doc=$1 and c.version=ver and x.team is not null
 loop
   addr:=pkc_documents_private.captain_for(recipient_team::text);
   if addr is null then raise exception '受影响队伍缺少正式收件人'; end if;
   insert into pkc_documents_private.events(doc,version,action,actor,target,created_at) values(doc,ver,'send',auth.uid(),addr,observed) on conflict do nothing;
   insert into pkc_documents_private.receipts(doc,version,recipient,phase,sent_by,sent_at) values(doc,ver,addr::text,'correction',auth.uid(),observed) on conflict do nothing;
 end loop;
end
$$;
create or replace function pkc_result_private.apply_competitive_ruling(doc uuid,ver integer,match_key text,body jsonb)
returns void language sql as $$ select pkc_result_private.apply_result_notice(doc,ver,match_key,body) $$;
commit;

