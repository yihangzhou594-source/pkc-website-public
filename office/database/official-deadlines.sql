-- Install after official-documents.sql. The application clock is Hong Kong time;
-- all deadlines are stored as timestamptz and evaluated on the server.
begin;
create table if not exists pkc_documents_private.case_steps(
  doc uuid not null references pkc_documents_private.documents,
  version integer not null, step text not null, actor uuid not null,
  at_time timestamptz not null, reason text not null, deadline timestamptz,
  primary key(doc,version,step),
  foreign key(doc,version) references pkc_documents_private.versions
);
create table if not exists pkc_documents_private.case_messages(
  doc uuid not null, version integer not null, step text not null,
  recipient text not null, primary key(doc,version,step,recipient),
  foreign key(doc,version,step) references pkc_documents_private.case_steps
);
create table if not exists pkc_documents_private.case_intake(
 doc uuid not null, version integer not null, category text not null, base_time timestamptz not null,
 due timestamptz not null, received timestamptz not null, basis text not null,
 primary key(doc,version), foreign key(doc,version) references pkc_documents_private.versions
);
create or replace function pkc_documents_private.record_intake() returns trigger
language plpgsql set search_path=pg_catalog,pkc_documents_private as $$
declare d documents; b jsonb; category text; base_time timestamptz; span interval;
 linked uuid; basis text; publication timestamptz; last_delivery timestamptz;
begin
 if new.recipient<>'committee' or new.phase<>'submit' then return null; end if;
 select * into strict d from documents where id=new.doc;
 if d.kind<>'appeal' then return null; end if;
 select body into strict b from versions where doc=new.doc and version=new.version;
 category:=b->>'争议类别'; basis:='事发时间';
 base_time:=(b->>'事发时间')::timestamp at time zone 'Asia/Hong_Kong';
 span:=interval '24 hours';
 if category='首次嘲讽' then
   basis:='小局结束时间'; base_time:=(b->>'小局结束时间')::timestamp at time zone 'Asia/Hong_Kong'; span:=interval '30 minutes';
   if coalesce(jsonb_array_length(b->'attachments'),0)+coalesce(jsonb_array_length(b->'restricted_attachments'),0)=0 then
     raise exception '首次嘲讽申诉须在期限内随正文提交关键证据'; end if;
 elsif category in ('判罚异议','正式改期','弃权','赛果异议') then
   linked:=nullif(trim(b->>'所涉正式文书编号'),'')::uuid;
   if linked is null then raise exception '请指定所涉正式文书编号以核对送达或公布时间'; end if;
   if not exists(select from documents x where x.id=linked and x.match_id is not distinct from d.match_id
     and ((category='赛果异议' and x.kind='result_notice') or (category='正式改期' and x.kind='reschedule')
     or (category='弃权' and x.kind in ('forfeit','forfeit_ruling')) or (category='判罚异议' and x.kind in ('decision','violation')))) then
     raise exception '所涉文书类型或关联场次不符'; end if;
   select min(r.sent_at) into base_time from receipts r join documents x on x.id=r.doc and x.version=r.version
     where r.doc=linked and r.recipient=captain_for(d.team_id)::text and r.phase='approval';
   if category='赛果异议' then
     select v.published_at into publication from versions v join documents x on (x.id,x.version)=(v.doc,v.version) where x.id=linked;
     if publication is null then raise exception '赛果尚未正式公布'; end if;
     select max(r.sent_at) into last_delivery from receipts r join documents x on (x.id,x.version)=(r.doc,r.version)
       where x.id=linked and r.phase='approval';
     if exists(select from versions v join documents x on (x.id,x.version)=(v.doc,v.version)
       where x.id=linked and nullif(trim(v.body->>'原比分'),'') is not null) then
       if last_delivery is null or not exists(
        select from public.tournament_matches tm where tm.id::text=d.match_id
        and tm.team_one_id<>tm.team_two_id and
        (select count(distinct r.recipient) from receipts r join documents x on (x.id,x.version)=(r.doc,r.version)
        where r.doc=linked and r.phase='approval' and r.recipient in
        (captain_for(tm.team_one_id::text)::text,captain_for(tm.team_two_id::text)::text))=2)
       then raise exception '更正尚未通知双方队长'; end if;
       base_time:=greatest(publication,last_delivery); basis:='更正公开并通知双方';
     else base_time:=publication; basis:='首次公布赛果'; end if;
   else span:=interval '12 hours'; basis:='正式决定送达队长'; end if;
 end if;
 if base_time is null or base_time>new.sent_at then raise exception '请核对程序起算时间'; end if;
 insert into case_intake values(d.id,new.version,category,base_time,base_time+span,new.sent_at,basis);
 return null;
end $$;
create or replace trigger official_appeal_intake after insert on pkc_documents_private.receipts
for each row execute function pkc_documents_private.record_intake();
create or replace function public.pkc_case_clock(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,pkc_documents_private as $$
declare
  actor_id uuid:=auth.uid();
  d documents; current_version integer; info jsonb; admin_ok boolean;
  sent timestamptz; accepted timestamptz; supplement timestamptz;
  supplement_due timestamptz; decision_due timestamptz; recorded timestamptz;
  reason text:=trim(coalesce(p_payload->>'reason','')); result jsonb; last_due timestamptz;
  recipient_team jsonb; team_actor uuid;
begin
  if actor_id is null then raise exception '请先登录'; end if;
  select * into strict d from documents where id=(p_payload->>'id')::uuid for update;
  current_version:=(p_payload->>'version')::integer;
  -- Reuse document version visibility, including registered players reading published versions.
  info:=public.pkc_documents('detail', jsonb_build_object('id',d.id,'version',current_version));
  if d.kind<>'appeal' then raise exception '仅申诉表可办理案件期限'; end if;
  select min(sent_at) into sent from receipts where doc=d.id and version=current_version and phase='submit';
  select max(at_time) filter(where step='accept'),max(at_time) filter(where step='supplement_notice')
    into accepted,supplement from case_steps where doc=d.id and version=current_version;
  supplement_due:=supplement+interval '12 hours';
  decision_due:=accepted+interval '24 hours';
  if supplement_due>decision_due then decision_due:=supplement_due+interval '12 hours'; end if;
  recipient_team:=to_jsonb(public.get_my_team_dashboard());
  admin_ok:=pkc_documents_private.is_authorized_admin(actor_id)
    and not pkc_documents_private.is_recused_for(coalesce(d.event_id,d.id),d.match_id,actor_id)
    and not exists(select from public.tournament_matches m where m.id::text=d.match_id and
      coalesce(recipient_team->>'id',recipient_team->>'team_id') in (m.team_one_id::text,m.team_two_id::text))
    and (d.team_id is null or coalesce(recipient_team->>'id',recipient_team->>'team_id','')<>d.team_id);
  if p_action='view' then
    select coalesce(jsonb_agg(jsonb_build_object('step',s.step,'time',s.at_time,
      'reason',case when admin_ok or d.creator=actor_id or coalesce(recipient_team->>'id',recipient_team->>'team_id')=d.team_id then s.reason else null end,'due',s.deadline) order by s.at_time),'[]') into result
      from case_steps s where s.doc=d.id and s.version=current_version and
        (admin_ok or s.actor=actor_id or exists(select from case_messages cm where
          (cm.doc,cm.version,cm.step)=(s.doc,s.version,s.step) and cm.recipient=actor_id::text));
    return jsonb_build_object('intake',(select to_jsonb(i) from case_intake i where i.doc=d.id and i.version=current_version),'received',sent,'accept_due',sent+interval '12 hours',
      'accepted',accepted,'notice_due',accepted+interval '12 hours','supplement_due',supplement_due,
      'decision_due',decision_due,'steps',result,'admin',admin_ok,'applicant',d.creator=actor_id);
  end if;
  if current_version is distinct from d.version then raise exception '文书已更新，请刷新'; end if;
  if (p_action in ('reject','decision') or (p_action='accept' and coalesce(p_payload->>'late_exception','')='true')) and not pkc_documents_private.is_chair(actor_id) then raise exception '须由主席办理正式决定、驳回或期限例外';end if;
  if sent is null or d.state not in ('submitted','approved') then raise exception '请先正式发送本案文书'; end if;
  if p_action='supplement' then
    if d.creator<>actor_id and not exists(select from captains where team_id=d.team_id and actor=actor_id and
      recipient_team->>'captain_id'=actor_id::text) then raise exception '仅申诉方可提交补正'; end if;
  elsif not admin_ok then raise exception '没有该事件的处理权限'; end if;
  if reason='' or length(reason)>8000 then raise exception '请填写1至8000字的处理说明'; end if;
  if exists(select from case_steps where doc=d.id and version=current_version and step=p_action) then
    raise exception '本项操作已经办理，请刷新查看记录'; end if;
  if exists(select from case_steps where doc=d.id and version=current_version and step in ('reject','decision')) then
    raise exception '本版本已办结'; end if;
  recorded:=clock_timestamp();
  case p_action
    when 'accept','reject' then
      if accepted is not null then raise exception '已受理'; end if;
      if p_action='accept' and exists(select from case_intake i where i.doc=d.id and i.version=current_version and i.received>i.due)
        and coalesce(p_payload->>'late_exception','')<>'true' then raise exception '材料已逾期。适用8.1.4时请确认例外并填写核验理由'; end if;
      if p_action='accept' then last_due:=recorded+interval '24 hours'; end if;
    when 'supplement_notice' then
      if accepted is null then raise exception '请先受理'; end if;
      last_due:=recorded+interval '12 hours';
    when 'supplement' then
      if supplement_due is null or recorded>supplement_due then raise exception '未开放补正或补正期已满'; end if;
    when 'decision' then
      if accepted is null then raise exception '请先受理'; end if;
      if supplement_due>recorded and not exists(select from case_steps where doc=d.id and version=current_version and step='supplement') then
        raise exception '请等待补正或补正期限届满'; end if;
      if not exists(select from documents x join versions v on (v.doc,v.version)=(x.id,x.version)
        where x.kind='decision' and x.state='approved' and x.match_id is not distinct from d.match_id and x.team_id is not distinct from d.team_id and v.body->>'关联原案编号'=d.id::text) then
        raise exception '请先批准关联本案的正式裁决书'; end if;
    else raise exception '未知案件操作';
  end case;
  insert into case_steps values(d.id,current_version,p_action,actor_id,recorded,reason,last_due);
  insert into case_messages select d.id,current_version,p_action,recipient from receipts
    where doc=d.id and version=current_version on conflict do nothing;
  insert into case_messages values(d.id,current_version,p_action,d.creator::text) on conflict do nothing;
  team_actor:=captain_for(d.team_id);
  if team_actor is not null then insert into case_messages values(d.id,current_version,p_action,team_actor::text) on conflict do nothing; end if;
  insert into receipts(doc,version,recipient,phase,sent_by,sent_at,due_at)
    select d.id,current_version,cm.recipient,'case_'||p_action,actor_id,recorded,last_due
    from case_messages cm where (cm.doc,cm.version,cm.step)=(d.id,current_version,p_action);
  return jsonb_build_object('time',recorded);
end $$;
revoke all on function public.pkc_case_clock(text,jsonb) from public,anon;
grant execute on function public.pkc_case_clock(text,jsonb) to authenticated;
commit;
