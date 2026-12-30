-- Disposable integration fixture. Never install in the tournament database.
create schema result_fixture;
create table result_fixture.matches(code text primary key,one_team text,two_team text,winner text,loser text,status text not null,replay_of text);
create table result_fixture.edges(source text,outcome text,target text,target_slot integer);
create table result_fixture.tickets(id integer primary key,match text,selection text,stake bigint,earned bigint,paid bigint,owner_id integer,pending boolean default false);
create table result_fixture.wallets(id integer primary key,balance bigint);
create table result_fixture.postings(doc uuid,version integer,ticket integer,delta bigint,primary key(doc,version,ticket));
create table result_fixture.decisions(doc uuid,version integer,primary key(doc,version));
create table result_fixture.notices(doc uuid,version integer,team text,primary key(doc,version,team));
create table result_fixture.history(doc uuid,version integer,code text,snapshot jsonb,primary key(doc,version,code));

create function pkc_result_private.apply_wallet_delta(doc uuid,ver integer,ticket text,amount bigint)
returns void language plpgsql as $$
begin
  insert into result_fixture.postings values(doc,ver,ticket::integer,amount);
  update result_fixture.wallets w set balance=balance+amount from result_fixture.tickets t
  where w.id=t.owner_id and t.id=ticket::integer;
  if not found then raise exception 'Missing wallet'; end if;
end
$$;

create function public.official_execute_tournament_decision(p_document uuid,p_version integer,p_kind text,p_match text,p_body jsonb)
returns void language plpgsql as $$
declare
  m result_fixture.matches%rowtype;
  child result_fixture.matches%rowtype;
  t result_fixture.tickets%rowtype;
  route record;
  selected text;
  defeated text;
  routes jsonb;
  replay text;
  amount bigint;
  replaced boolean;
  changed text[] := '{}';
begin
  perform pg_advisory_xact_lock(989971);
  insert into result_fixture.decisions values(p_document,p_version) on conflict do nothing;
  if not found then return; end if;
  select * into strict m from result_fixture.matches where code=p_match for update;
  selected := p_body->>'winner';
  case p_kind
    when 'double_forfeit' then selected:=null; defeated:=null;
    when 'bye' then
      if num_nonnulls(m.one_team,m.two_team)<>1 then raise exception 'Invalid bye'; end if;
      selected:=coalesce(m.one_team,m.two_team); defeated:=null;
    when 'correction','forfeit' then
      if selected is null or m.one_team is null or m.two_team is null or selected not in(m.one_team,m.two_team) then raise exception 'Invalid winner'; end if;
      defeated:=case when selected=m.one_team then m.two_team else m.one_team end;
      if p_kind='forfeit' then defeated:=null; end if;
    else raise exception 'Unsupported decision';
  end case;
  if m.winner is distinct from selected then changed:=array_append(changed,'winner'); end if;
  if m.loser is distinct from defeated then changed:=array_append(changed,'loser'); end if;
  insert into result_fixture.history values(p_document,p_version,m.code,to_jsonb(m));
  update result_fixture.matches set winner=selected,loser=defeated,status='finished' where code=p_match;
  select jsonb_agg(to_jsonb(e)) into routes from result_fixture.edges e;
  for route in select match_code,depth,array_agg(slot) slots from public.official_affected_slots(p_match,changed,routes) group by match_code,depth order by depth,match_code loop
    select * into strict child from result_fixture.matches where code=route.match_code for update;
    insert into result_fixture.history values(p_document,p_version,child.code,to_jsonb(child)) on conflict do nothing;
    replay:=child.code;
    if child.status<>'scheduled' then
      replay:=child.code||'-R-'||p_document||'-'||p_version;
      insert into result_fixture.matches values(replay,child.one_team,child.two_team,null,null,'scheduled',child.code) on conflict do nothing;
    end if;
    update result_fixture.matches a set
      one_team=case when 1=any(route.slots) then (select case when e.source=p_match then case e.outcome when 'winner' then selected else defeated end end from result_fixture.edges e where e.target=child.code and e.target_slot=1) else a.one_team end,
      two_team=case when 2=any(route.slots) then (select case when e.source=p_match then case e.outcome when 'winner' then selected else defeated end end from result_fixture.edges e where e.target=child.code and e.target_slot=2) else a.two_team end
    where a.code=replay;
    for t in select * from result_fixture.tickets where match=child.code for update loop
      select (t.selection=child.one_team and a.one_team is not null and t.selection<>a.one_team) or
             (t.selection=child.two_team and a.two_team is not null and t.selection<>a.two_team)
      into replaced from result_fixture.matches a where a.code=replay;
      amount:=pkc_result_private.adjust_ticket(p_document,p_version,t.id::text,t.stake,null,t.paid,coalesce(replaced,false));
      update result_fixture.tickets set pending=amount is null,paid=paid+coalesce(amount,0) where id=t.id;

    end loop;
  end loop;
  for t in select * from result_fixture.tickets where match=p_match for update loop
    amount:=pkc_result_private.adjust_ticket(p_document,p_version,t.id::text,t.stake,t.earned,t.paid,false);
    if amount is null then raise exception 'Missing recomputed entitlement'; end if;
    update result_fixture.tickets set paid=paid+amount,pending=false where id=t.id;

  end loop;
  insert into result_fixture.notices
    select distinct p_document,p_version,x.team from result_fixture.history h
    cross join lateral (values(h.snapshot->>'one_team'),(h.snapshot->>'two_team')) x(team)
    where h.doc=p_document and h.version=p_version and x.team is not null;
end
$$;

insert into result_fixture.matches values
 ('A','T1','T2','T1','T2','finished',null),('B','T1','T3','T1','T3','finished',null),('C','T2','T4',null,null,'scheduled',null);
insert into result_fixture.edges values ('A','winner','B',1),('A','loser','C',1);
insert into result_fixture.tickets values(1,'A','T2',10,30,18,1,false),(2,'B','T1',10,null,25,1,false),(3,'C','T4',10,null,8,1,false);
do $$
declare d uuid:=gen_random_uuid();
begin
  begin
    perform public.official_apply_decision(d,1,'correction','A','{"winner":"T2"}');
    raise exception 'Expected wallet failure';
  exception when raise_exception then
    if sqlerrm<>'Missing wallet' then raise; end if;
  end;
  if exists(select from result_fixture.history) or exists(select from result_fixture.decisions) then raise exception 'Partial decision'; end if;
  insert into result_fixture.wallets values(1,50);
  perform public.official_apply_decision(d,1,'correction','A','{"winner":"T2"}');
  perform public.official_apply_decision(d,1,'correction','A','{"winner":"T2"}');
  if (select balance from result_fixture.wallets where id=1)<>47
    or (select count(*) from result_fixture.matches where replay_of='B' and one_team='T2')<>1
    or (select one_team from result_fixture.matches where code='C')<>'T1'
    or (select count(*) from result_fixture.postings)<>2
    or not (select pending from result_fixture.tickets where id=3)
    or (select count(*) from result_fixture.notices)<>4 then raise exception 'Correction effects differ'; end if;
end
$$;

do $$
begin
  insert into result_fixture.matches values('bye','T4',null,null,null,'scheduled',null),
    ('double','T1','T2',null,null,'scheduled',null);
  perform public.official_apply_decision(gen_random_uuid(),1,'bye','bye','{}');
  perform public.official_apply_decision(gen_random_uuid(),1,'double_forfeit','double','{}');
  if not exists(select from result_fixture.matches where code='bye' and winner='T4' and loser is null)
    or not exists(select from result_fixture.matches where code='double' and winner is null and loser is null and status='finished') then
    raise exception 'Unexpected bye or double forfeit result';
  end if;
end
$$;


-- Verify adapter-facing reschedule uses the bound match, HK timestamps and
-- optimistic lock. Install this minimal schedule stand-in only in the fixture.
create table public.tournament_matches(id uuid primary key,match_code text,scheduled_at timestamptz);
create function public.reschedule_knockout_match(p_code text,p_start timestamptz,p_expected_start timestamptz)
returns void language sql as $$
  update public.tournament_matches set scheduled_at=p_start where match_code=p_code and scheduled_at=p_expected_start;
$$;
do $$
declare fixture_id uuid:=gen_random_uuid(); body jsonb:='{"原开赛时间":"2026-12-12T20:30","拟开赛时间":"2026-12-13T21:00"}';
begin
 insert into public.tournament_matches values(fixture_id,'K','2026-12-12 20:30+08');
 perform pkc_result_private.reschedule_match(fixture_id,body);
 if not exists(select from public.tournament_matches where id=fixture_id and scheduled_at='2026-12-13 21:00+08') then raise exception 'Schedule unchanged'; end if;
 begin
   perform pkc_result_private.reschedule_match(fixture_id,body);
   raise exception 'Expected stale schedule';
 exception when raise_exception then
   if sqlerrm<>'已锁定时间已变更，请重新核对' then raise; end if;
 end;
end
$$;
