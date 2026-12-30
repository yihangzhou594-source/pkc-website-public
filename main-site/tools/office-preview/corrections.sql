-- Only the disposable office preview loads this adapter.
create schema office_correction_demo;
create table office_correction_demo.edges(source uuid,outcome text,target uuid,target_slot integer,primary key(target,target_slot));
create table office_correction_demo.allowed(id uuid primary key);
create table office_correction_demo.wallets(owner_id uuid primary key,balance bigint);
create table office_correction_demo.tickets(
 id text primary key,original_match uuid,active_match uuid,team_id uuid,kind text,one_score integer,two_score integer,
 stake bigint,gross_prize bigint,paid bigint,owner_id uuid,pending boolean default false,voided boolean default false
);
create table office_correction_demo.wallet_entries(doc uuid,version integer,ticket text,amount bigint,primary key(doc,version,ticket));

create function pkc_result_private.correction_graph(match_id uuid) returns jsonb language plpgsql as $$
begin
 if not exists(select from office_correction_demo.allowed where id=match_id) then raise exception '该预览场次未接入更正'; end if;
 return coalesce((select jsonb_agg(to_jsonb(e)) from office_correction_demo.edges e),'[]');
end
$$;
create function pkc_result_private.correct_source(match_id uuid,one_points integer,two_points integer,winner uuid)
returns void language sql as $$
 update public.tournament_matches set team_one_score=one_points,team_two_score=two_points,winner_team_id=winner where id=match_id;
$$;
create function pkc_result_private.correct_downstream(match_id uuid,one_team uuid,two_team uuid,doc uuid,ver integer)
returns uuid language plpgsql as $$
declare m public.tournament_matches%rowtype; next_id uuid;
begin
 select * into strict m from public.tournament_matches where id=match_id for update;
 if m.status='scheduled' then
  update public.tournament_matches set team_one_id=one_team,team_two_id=two_team where id=m.id;
  return m.id;
 end if;
 next_id:=gen_random_uuid();
 insert into public.tournament_matches(id,match_code,team_one_id,team_two_id,best_of,status,stage,round_no,match_no,scheduled_at)
 values(next_id,m.match_code||'-R-'||doc||'-'||ver,one_team,two_team,m.best_of,'scheduled',m.stage,m.round_no,m.match_no,null);
 update office_correction_demo.edges set source=next_id where source=m.id;
 update office_correction_demo.edges set target=next_id where target=m.id;
 insert into office_correction_demo.allowed values(next_id);
 return next_id;
end
$$;
create function pkc_result_private.apply_wallet_delta(doc uuid,ver integer,ticket text,amount bigint)
returns void language plpgsql as $$
begin
 insert into office_correction_demo.wallet_entries values(doc,ver,ticket,amount);
 update office_correction_demo.wallets w set balance=balance+amount from office_correction_demo.tickets t where w.owner_id=t.owner_id and t.id=ticket;
 if not found then raise exception '缺少预览钱包'; end if;
end
$$;
create function pkc_result_private.correct_tickets(doc uuid,ver integer,source_id uuid,target_id uuid,new_one uuid,new_two uuid,downstream boolean)
returns jsonb language plpgsql as $$
declare r office_correction_demo.tickets%rowtype; m public.tournament_matches%rowtype; changed boolean; earned bigint;
 delta bigint; refunded integer:=0; pending_count integer:=0; change_amount bigint:=0;
begin
 select * into strict m from public.tournament_matches where id=target_id;
 for r in select * from office_correction_demo.tickets where active_match=source_id and not voided order by id for update loop
  changed:=downstream and new_one is not null and new_two is not null and r.team_id not in(new_one,new_two);
  earned:=case when downstream then null when r.team_id=m.winner_team_id and (r.kind='winner' or (r.one_score,r.two_score)=(m.team_one_score,m.team_two_score)) then r.gross_prize else 0 end;
  delta:=pkc_result_private.adjust_ticket(doc,ver,r.id,r.stake,earned,r.paid,changed);
  if changed then refunded:=refunded+1; end if;
  if delta is null then pending_count:=pending_count+1; end if;
  change_amount:=change_amount+coalesce(delta,0);
  update office_correction_demo.tickets set paid=paid+coalesce(delta,0),active_match=target_id,pending=delta is null,voided=changed where id=r.id;
 end loop;
 return jsonb_build_object('作废退本金笔数',refunded,'待重新结算笔数',pending_count,'净调整积分',change_amount);
end
$$;
do $$
declare a uuid:='20000000-0000-4000-8000-000000000001'; b uuid:='20000000-0000-4000-8000-000000000002';
 c uuid:='20000000-0000-4000-8000-000000000003'; d uuid:='20000000-0000-4000-8000-000000000004';
 root_match uuid:='30000000-0000-4000-8000-000000000010'; upper_match uuid:='30000000-0000-4000-8000-000000000011';
 lower_match uuid:='30000000-0000-4000-8000-000000000012'; owner_a uuid:='10000000-0000-4000-8000-000000000005';
 owner_b uuid:='10000000-0000-4000-8000-000000000009';
begin
 insert into public.preview_users values('10000000-0000-4000-8000-000000000030','丙队队长',c,false,true),('10000000-0000-4000-8000-000000000040','丁队队长',d,false,true);
 insert into public.teams values(c,'10000000-0000-4000-8000-000000000030'),(d,'10000000-0000-4000-8000-000000000040');
 insert into public.tournament_matches(id,match_code,team_one_id,team_two_id,status,stage,team_one_score,team_two_score,winner_team_id,scheduled_at) values
 (root_match,'QF-DEMO-M1',a,b,'finished','double_elimination',3,1,a,now()-interval '3 days'),
 (upper_match,'QF-DEMO-U1',a,c,'finished','double_elimination',3,0,a,now()-interval '1 day'),
 (lower_match,'QF-DEMO-L1',b,d,'scheduled','double_elimination',null,null,null,now()+interval '3 days');
 insert into office_correction_demo.allowed values(root_match),(upper_match),(lower_match);
 insert into office_correction_demo.edges values(root_match,'winner',upper_match,1),(root_match,'loser',lower_match,1);
 insert into office_correction_demo.wallets values(owner_a,50),(owner_b,50);
 insert into office_correction_demo.tickets values
 ('DEMO-1',upper_match,upper_match,a,'winner',null,null,10,25,25,owner_a,false,false),
 ('DEMO-2',upper_match,upper_match,c,'winner',null,null,8,20,0,owner_b,false,false),
 ('DEMO-3',root_match,root_match,b,'score',1,3,10,30,0,owner_b,false,false);
end
$$;
