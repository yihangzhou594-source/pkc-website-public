begin;
-- Called by the protected document approval transaction. Record the actual
-- schedule before and after locking it, including first-time agreements.
create table pkc_result_private.approved_schedules(
  document_id uuid not null, version integer not null,
  match_id uuid not null, previous_start timestamptz, locked_start timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(document_id,version)
);

-- All records here are accessible only through the authorized document details.
create table if not exists pkc_result_private.match_effects(
 document_id uuid, version integer, match_id uuid not null, team_id uuid not null,
 rule text not null, effect text not null, ban_game_one integer not null default 0,
 side_choice_games integer not null default 0, details jsonb not null default '{}',
 primary key(document_id,version,team_id,rule)
);
create or replace function pkc_result_private.document_effects(doc uuid,ver integer)
returns jsonb language sql stable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(e) order by e.rule,e.team_id),'[]') from pkc_result_private.match_effects e
 where e.document_id=doc and e.version=ver
$$;

-- Rule 4.8.2: keep each source sanction but the effective first-game Ban removal is MAX, never SUM.
create or replace function pkc_result_private.effective_first_game_bans(mid uuid,tid uuid)
returns integer language sql stable set search_path=pg_catalog as $$
 select coalesce(max(e.ban_game_one),0)::integer from pkc_result_private.match_effects e
 where e.match_id=mid and e.team_id=tid
$$;
revoke all on function pkc_result_private.effective_first_game_bans(uuid,uuid) from public,anon,authenticated;

-- Import the actual season mapping and reconcile both teams' prior uses
-- before first activating mutual rescheduling for an existing season.
create table if not exists pkc_result_private.match_seasons(match_id uuid primary key,season text not null);
create table if not exists pkc_result_private.mutual_uses(season text,team_id uuid,used integer not null check(used>=0),primary key(season,team_id));

-- Ordinary unilateral schedule changes use the first formally delivered application
-- timestamp, and the original locked time even after another reschedule.
create or replace function pkc_result_private.schedule_effects(doc uuid,ver integer,match_key uuid,locked timestamptz,applicant uuid,other uuid)
returns void language plpgsql set search_path=pg_catalog as $$
declare
 notice timestamptz; original timestamptz; prior integer; minutes integer; tier integer;
 reduction boolean; bans integer; sides integer; form jsonb; season_key text; quota record; seen integer:=0;
begin
 select v.body into strict form from pkc_documents_private.versions v where v.doc=$1 and v.version=ver;
 if form->>'改期类别'='合意改期' then
   if not exists(select from pkc_documents_private.events e join pkc_documents_private.documents d on d.id=e.doc
     where e.doc=$1 and e.version=ver and e.action='sign' and e.actor=pkc_documents_private.captain_for(other::text)) then
     raise exception '合意改期须对方现任队长在同一版本确认';
   end if;
   select season into season_key from pkc_result_private.match_seasons where match_id=match_key;
   for quota in select * from pkc_result_private.mutual_uses q where q.season=season_key and q.team_id in(applicant,other) order by q.team_id for update loop
     seen:=seen+1;
     insert into pkc_result_private.match_effects values(doc,ver,match_key,quota.team_id,'4.5.3','合意改期额度',
       case when quota.used>=2 then 3 else 0 end,0,jsonb_build_object('本赛季此前已用',quota.used,'批准后剩余',greatest(0,1-quota.used)));
     update pkc_result_private.mutual_uses set used=quota.used+1 where season=season_key and team_id=quota.team_id;
   end loop;
   if seen<>2 then raise exception '尚未核对两队本赛季改期额度'; end if;
   return;
 elsif coalesce(form->>'改期类别','单方改期')<>'单方改期' then
   raise exception '请核对改期类别';
 end if;
 select min(b.completed) into notice from (
   select max(r.sent_at) completed from pkc_documents_private.receipts r
   where r.doc=$1 and r.phase='submit' group by r.version
   having bool_or(r.recipient='committee') and bool_or(r.recipient<>'committee')
 ) b;
 if notice is null then raise exception '缺少同时送达组委会和对方队长的正式记录'; end if;
 select coalesce((select s.previous_start from pkc_result_private.approved_schedules s
   join pkc_documents_private.documents d on d.id=s.document_id where s.match_id=match_key and d.kind='reschedule'
   order by s.recorded_at,s.document_id limit 1),locked) into original;
 select count(distinct d.id) into prior from pkc_documents_private.documents d where d.match_id=match_key::text
 and d.kind='reschedule' and d.team_id=applicant::text and d.id<>$1
 and exists(select from pkc_documents_private.receipts r where r.doc=d.id and r.phase='submit' and r.sent_at<notice)
 and exists(select from pkc_documents_private.versions v where v.doc=d.id and v.version=d.version and coalesce(v.body->>'改期类别','单方改期')='单方改期');
 minutes:=floor(extract(epoch from original-notice)/60);
 tier:=case when minutes>=1440 then 0 when minutes>=720 then 1 when minutes>=360 then 2 when minutes>=180 then 3 else 4 end;
 if prior>=1 then tier:=least(4,tier+1); end if;
 reduction:=exists(select from pkc_documents_private.decisions d where d.doc=$1 and d.version=ver and d.action='waive');
 bans:=case tier when 0 then 0 when 1 then 3 else 5 end;
 sides:=case when tier<2 then 0 when tier=2 then 1 else 2 end;
 if reduction and tier<4 then bans:=case bans when 5 then 3 else 0 end; end if;
 insert into pkc_result_private.match_effects values
 (doc,ver,match_key,applicant,'4.4.1','改期首局扣减 Ban 位',bans,0,jsonb_build_object('通知分钟',minutes,'时间档',tier,'此前申请',prior,'不可抗力减罚',reduction)),
 (doc,ver,match_key,other,'4.4.1','守时方打破轮替选边',0,sides,'{}');
end
$$;

-- Installation requires a competition-specific, independently verified mapping.
-- The database owner seeds these tables after reconciling the existing season's
-- forfeit history and reviewing the result RPC, settlement and bracket triggers.
create table if not exists pkc_result_private.verified_forfeit_matches(
 match_id uuid primary key, season text not null, result_rpc_md5 text not null,
 review_reference text not null check(length(trim(review_reference))>0)
);
create table if not exists pkc_result_private.forfeit_totals(
 season text, team_id uuid, confirmed integer not null check(confirmed>=0), primary key(season,team_id)
);
create table if not exists pkc_result_private.forfeit_records(
 match_id uuid primary key, document_id uuid unique not null, team_id uuid not null,
 season text not null, count_after integer not null, verified_rpc_md5 text not null
);
create table if not exists pkc_result_private.verified_next_match(
  origin_match uuid,team_id uuid,next_match uuid not null,primary key(origin_match,team_id)
);
create or replace function pkc_result_private.apply_forfeit(doc uuid,ver integer,match_key text,body jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
declare
 m public.tournament_matches%rowtype; verified pkc_result_private.verified_forfeit_matches%rowtype;
 actor_team uuid; winner uuid; total integer; scores record; proc regprocedure; next_id uuid;
begin
 select * into strict m from public.tournament_matches where id=match_key::uuid for update;
 if m.status is distinct from 'scheduled' or m.team_one_score is not null or m.team_two_score is not null or m.winner_team_id is not null then raise exception '原场次已有比赛或赛果记录'; end if;
 select d.team_id::uuid into strict actor_team from pkc_documents_private.documents d where d.id=$1;
 if (actor_team in(m.team_one_id,m.team_two_id)) is not true or m.team_one_id is null or m.team_two_id is null then raise exception '弃权方或对手与场次不符'; end if;
 if not exists(select from pkc_documents_private.receipts r where r.doc=$1 and r.version=ver and r.recipient='committee'
 and r.phase='submit' and r.sent_at<m.scheduled_at) then raise exception '未在开赛前正式提交弃权申请'; end if;
 -- A submitted forfeit is irrevocable, but the opposing team may also submit before kickoff.
 -- Do not finalize a single forfeit early or send double forfeits to the ordinary winner RPC.
 if clock_timestamp()<m.scheduled_at then
   raise exception '主动弃权已备案；须待官方开赛时间届满再核对双方弃权' using errcode='55000';
 end if;
 if exists(select from pkc_documents_private.documents o
   join pkc_documents_private.receipts q on q.doc=o.id and q.version=o.version
   where o.match_id=m.id::text and o.kind='forfeit' and o.state in ('submitted','approved')
     and o.team_id=case when actor_team=m.team_one_id then m.team_two_id::text else m.team_one_id::text end
     and q.recipient='committee' and q.phase='submit' and q.sent_at<m.scheduled_at) then
   raise exception '双方均于开赛前提交主动弃权：须按0:0双方判负流程处理；普通单方赛果接口未获授权' using errcode='55000';
 end if;
 select * into verified from pkc_result_private.verified_forfeit_matches where match_id=m.id for share;
 proc:=to_regprocedure('public.set_tournament_match_result(uuid,uuid,integer,integer)');
 if verified.match_id is null or proc is null or md5(pg_get_functiondef(proc)) is distinct from verified.result_rpc_md5 then
   raise exception '未核对本场赛果接口、晋级及竞猜联动，本次未提交' using errcode='55000';
 end if;
 select confirmed into total from pkc_result_private.forfeit_totals where season=verified.season and team_id=actor_team for update;
 if total is null then raise exception '未核对本赛季既有弃权次数'; end if;
 if total=1 then
   select n.next_match into next_id from pkc_result_private.verified_next_match n join public.tournament_matches upcoming on upcoming.id=n.next_match
   where n.origin_match=m.id and n.team_id=actor_team and upcoming.id<>m.id and upcoming.status='scheduled'
     and actor_team in(upcoming.team_one_id,upcoming.team_two_id) for update of upcoming;
   if next_id is null then raise exception '第二次弃权的下一正式场次尚未核对，本次未提交'; end if;
 elsif total>=2 then raise exception '第三次弃权须联动取消资格及退赛处理，本次未提交'; end if;
 winner:=case when actor_team=m.team_one_id then m.team_two_id else m.team_one_id end;
 select * into scores from public.official_forfeit_score(m.best_of,actor_team=m.team_one_id,actor_team=m.team_two_id);
 perform public.set_tournament_match_result(p_match_id=>m.id,p_winner_team_id=>winner,p_team_one_score=>scores.one_score,p_team_two_score=>scores.two_score);
 if not exists(select from public.tournament_matches x where x.id=m.id and x.winner_team_id=winner and x.team_one_score=scores.one_score and x.team_two_score=scores.two_score) then raise exception '赛果写入未经确认'; end if;
 update pkc_result_private.forfeit_totals set confirmed=total+1 where season=verified.season and team_id=actor_team;
 insert into pkc_result_private.forfeit_records values(m.id,doc,actor_team,verified.season,total+1,verified.result_rpc_md5);
 if total=0 then
   insert into pkc_result_private.match_effects values(doc,ver,m.id,actor_team,'6.5.1','首次弃权，全队警告',0,0,jsonb_build_object('累计',total+1));
 else
   insert into pkc_result_private.match_effects values(doc,ver,next_id,actor_team,'6.5.2','第二次弃权，下一场首局扣减五个 Ban 位',5,0,jsonb_build_object('累计',total+1));
 end if;
end
$$;

create function public.official_execute_tournament_decision(p_document uuid,p_version integer,p_kind text,p_match text,p_body jsonb)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
declare
  bound public.tournament_matches%rowtype;
  proposed timestamptz;
  extension text; applicant uuid; other uuid;
begin
  if p_kind in ('availability','appeal','case_notice','briefing','checkin','duty') then
    return;
  end if;
  if p_kind in ('report','reschedule') then
    select * into strict bound from public.tournament_matches where id=p_match::uuid for update;
    if bound.status is distinct from 'scheduled' then raise exception '该场次已不接受排期'; end if;
    if p_kind='reschedule' then
      if to_regprocedure('public.reschedule_knockout_match(text,timestamp with time zone,timestamp with time zone)') is null then
        raise exception '未接入赛事改期接口，本次审批未提交' using errcode='55000';
      end if;
      select d.team_id::uuid into strict applicant from pkc_documents_private.documents d where d.id=p_document;
      if applicant is null or (applicant in(bound.team_one_id,bound.team_two_id)) is not true then raise exception '改期申请队伍与正式场次不符'; end if;
      other:=case when applicant=bound.team_one_id then bound.team_two_id else bound.team_one_id end;
      perform pkc_result_private.schedule_effects(p_document,p_version,bound.id,bound.scheduled_at,applicant,other);
      perform pkc_result_private.reschedule_match(bound.id,p_body);
    else
      if not coalesce((p_body->>'约定开赛时间') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$',false) then
        raise exception '报备卡缺少有效的香港约定开赛时间';
      end if;
      proposed:=(p_body->>'约定开赛时间')::timestamp at time zone 'Asia/Hong_Kong';
      if proposed<=clock_timestamp() then raise exception '约定开赛时间已过'; end if;
      if bound.scheduled_at is not null and bound.scheduled_at<>proposed then
        raise exception '该场次已锁定其他时间，请办理改期';
      end if;
      update public.tournament_matches set scheduled_at=proposed where id=bound.id;
    end if;
    insert into pkc_result_private.approved_schedules(document_id,version,match_id,previous_start,locked_start)
      select p_document,p_version,m.id,bound.scheduled_at,m.scheduled_at from public.tournament_matches m where m.id=bound.id;
    return;
  end if;
  extension:=case p_kind
    when 'forfeit' then 'apply_forfeit'
    when 'forfeit_ruling' then 'apply_forfeit_ruling'
    when 'withdrawal' then 'apply_withdrawal'
    when 'captain_change' then 'apply_captain_change'
    when 'decision' then 'apply_ruling'
    when 'result_notice' then 'apply_result_notice'
    when 'violation' then 'apply_sanction'
    else null end;
  if extension is null then raise exception '未配置文书类型 % 的批准流程',p_kind; end if;
  if to_regprocedure(format('pkc_result_private.%I(uuid,integer,text,jsonb)',extension)) is null then
    raise exception '操作失败，赛果未写入，本次未提交，请重试' using errcode='55000',detail=format('缺少 %s 的赛事执行器 %s',p_kind,extension);
  end if;
  execute format('select pkc_result_private.%I($1,$2,$3,$4)',extension) using p_document,p_version,p_match,p_body;
end
$$;
revoke all on function public.official_execute_tournament_decision(uuid,integer,text,text,jsonb) from public;
do $$
declare api_role text;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if exists(select from pg_roles where rolname=api_role) then
      execute format('revoke all on function public.official_execute_tournament_decision(uuid,integer,text,text,jsonb) from %I',api_role);
    end if;
  end loop;
end
$$;
commit;





