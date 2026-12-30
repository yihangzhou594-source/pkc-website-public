begin;
create schema if not exists pkc_documents_private;
revoke all on schema pkc_documents_private from public,anon,authenticated;
set local search_path=pkc_documents_private,pg_catalog;
create table if not exists documents (
 id uuid primary key default gen_random_uuid(), kind text not null, team_id text, match_id text,
 creator uuid not null, event_id uuid references documents(id), version integer not null default 1, state text not null default 'draft'
);
create table if not exists versions (
 doc uuid references documents, version integer, title text not null, body jsonb not null,
 author uuid not null, created_at timestamptz not null default clock_timestamp(), published_at timestamptz,
 primary key(doc,version)
);
-- Report identities are derived only at sign time. Never backfill a historical role from today's login.
create table if not exists report_signers (
 doc uuid, version integer, actor uuid not null, role_name text not null, team_id text,
 primary key(doc,version,actor), foreign key(doc,version) references versions
);
revoke all on report_signers from public,anon,authenticated;
create table if not exists events (
 doc uuid, version integer, action text not null, actor uuid not null, target uuid not null,
 created_at timestamptz not null default clock_timestamp(), primary key(doc,version,action,actor,target),
 foreign key(doc,version) references versions
);
create table if not exists receipts(doc uuid, version integer, recipient text, phase text not null default 'submit', sent_by uuid not null, sent_at timestamptz not null default clock_timestamp(), due_at timestamptz,
 primary key(doc,version,recipient,phase), foreign key(doc,version) references versions);
create table if not exists delivered_teams(doc uuid,version integer,team_id text,
 primary key(doc,version,team_id),foreign key(doc,version) references versions);
create table if not exists delegates(doc uuid references documents, actor uuid, scope text not null, primary key(doc,actor,scope));
create table if not exists recusals(doc uuid references documents, actor uuid, primary key(doc,actor));
create table if not exists known_admins(actor uuid primary key, checked_at timestamptz not null);
create table if not exists captains(team_id text, actor uuid, started_at timestamptz not null default clock_timestamp(), ended_at timestamptz, primary key(team_id,actor));
alter table captains add column if not exists started_at timestamptz not null default clock_timestamp();
alter table captains add column if not exists ended_at timestamptz;
create table if not exists decisions(doc uuid, version integer, action text, actor uuid not null, reason text not null,
 recorded_at timestamptz not null default clock_timestamp(), primary key(doc,version,action), foreign key(doc,version) references versions);
create table if not exists delegation_log(id bigint generated always as identity primary key, doc uuid references documents, actor uuid not null, member_id uuid not null,
 scope text not null, changed_at timestamptz not null default clock_timestamp());
create or replace function require_material(kind text, body jsonb) returns void language plpgsql immutable set search_path=pg_catalog as $$
declare field text;
begin
 foreach field in array (case kind
 when 'availability' then array['双周收集期','截止时间','本队可赛时段']
 when 'report' then array['约定开赛时间','比赛形式','比赛房间']
 when 'reschedule' then array['原开赛时间','拟开赛时间','改期理由']
 when 'forfeit' then array['锁定开赛时间','弃权理由','预计判负比分与赛季累计']
 when 'forfeit_ruling' then array['等待开始时间','等待结束时间','裁决请求','签到与联络记录']
 when 'appeal' then array['争议类别','事发时间','适用条款','事实与诉求']
 when 'withdrawal' then array['退赛原因','当前赛段及排名锁定情况','受影响场次']
 when 'captain_change' then array['办理通道','交接或联署事由','原队长','候选人','拟生效场次']
 when 'schedule_notice' then array['轮次与形式','开赛时间','场地及房间']
 when 'case_notice' then array['关联原案编号','通知类别','请求与依据','后续期限']
 when 'decision' then array['关联原案编号','事实与依据','处理结果']
 when 'result_notice' then array['公布比分','赛宝或 BP 记录依据']
 when 'rules_notice' then array['规程版本','批准人','修订内容或裁定理由','生效时间']
 when 'briefing' then array['宣读人','宣读时间','指定房间','稿件版本','宣读内容及适用判罚']
 when 'checkin' then array['指定房间','双方实际到场时间','身份核验结果','双方上场名单']
 when 'violation' then array['事件及事实','适用条款','累计档位','处置对象及执行起止']
 when 'duty' then array['日期','值班人员与班次','事件、条款及处理结果','逐局双方五人名单与替补']
 else array[]::text[] end) loop
  if jsonb_typeof(body->field) not in ('number','string') or nullif(btrim(body->>field),'') is null then raise exception '请完整填写：%',field; end if;
 end loop;
 if kind='case_notice' and body->>'通知类别' like '%补正%' and nullif(btrim(body->>'须补正材料'),'') is null then raise exception '请列明须补正材料'; end if;
end $$;
-- Capture outgoing captains even if they never opened the document centre.
create or replace function record_captain_change() returns trigger language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
begin
 if tg_op<>'INSERT' and old.captain_id is not null and (tg_op='DELETE' or old.captain_id is distinct from new.captain_id) then
  update captains set ended_at=clock_timestamp() where team_id=old.id::text and actor=old.captain_id and ended_at is null;
  if not found then insert into captains(team_id,actor,started_at,ended_at) values(old.id::text,old.captain_id,clock_timestamp(),clock_timestamp()) on conflict (team_id,actor) do update set ended_at=coalesce(captains.ended_at,clock_timestamp()); end if;
 end if;
 if tg_op<>'DELETE' and new.captain_id is not null then
  insert into captains(team_id,actor,started_at,ended_at) values(new.id::text,new.captain_id,clock_timestamp(),null)
  on conflict (team_id,actor) do update set ended_at=null;
 end if;
 return null;
end $$;
do $$begin
 if exists(select from information_schema.columns where table_schema='public' and table_name='teams' and column_name='captain_id') then
  insert into captains select id::text,captain_id from public.teams where captain_id is not null on conflict do nothing;
  create or replace trigger official_captain_history after insert or update of captain_id or delete on public.teams for each row execute function pkc_documents_private.record_captain_change();
 end if;
end $$;
create or replace function captain_for(team_key text) returns uuid language sql stable set search_path=pg_catalog as $$
 select coalesce((j->>'captain_id')::uuid,(select (m->>'user_id')::uuid from jsonb_array_elements(j->'members') m where (m->>'is_captain')::boolean))
 from public.get_public_teams() t cross join lateral jsonb_array_elements(
  case jsonb_typeof(to_jsonb(t)) when 'array' then to_jsonb(t) else jsonb_build_array(to_jsonb(t)) end) j
 where coalesce(j->>'id',j->>'team_id')=team_key
$$;
create or replace function remember_delivered_team() returns trigger language plpgsql set search_path=pg_catalog,pkc_documents_private as $$
begin
 if new.recipient='committee' then return null; end if;
 insert into delivered_teams(doc,version,team_id)
 select new.doc,new.version,coalesce(j->>'id',j->>'team_id') from public.get_public_teams() t
 cross join lateral jsonb_array_elements(case jsonb_typeof(to_jsonb(t)) when 'array' then to_jsonb(t) else jsonb_build_array(to_jsonb(t)) end) j
 where coalesce(j->>'captain_id',(select m->>'user_id' from jsonb_array_elements(j->'members') m where (m->>'is_captain')::boolean))=new.recipient
 on conflict do nothing;
 return null;
end $$;
create or replace trigger official_recipient_team after insert on receipts for each row execute function remember_delivered_team();
create or replace function captain_history_access(document_id uuid,document_version integer,origin text,is_team_form boolean,person uuid)
returns boolean language sql stable set search_path=pg_catalog,pkc_documents_private as $$
 select exists(
  select 1 from captains c
  join versions v on v.doc=document_id and v.version=document_version
  where c.actor=person and (
   (c.ended_at is null and (
    (is_team_form and c.team_id=origin)
    or exists(select 1 from delivered_teams dt where dt.doc=document_id and dt.version=document_version and dt.team_id=c.team_id)
   ))
   or (c.ended_at is not null and (
    (is_team_form and c.team_id=origin and v.created_at<=c.ended_at and v.created_at>=c.started_at-interval '1 second')
    or exists(
     select 1 from delivered_teams dt
     join receipts r on r.doc=dt.doc and r.version=dt.version
     where dt.doc=document_id and dt.version=document_version and dt.team_id=c.team_id
      and r.sent_at<=c.ended_at and r.sent_at>=c.started_at-interval '1 second'
    )
   ))
  )
 )
$$;
-- Staff-issued notices and cross-team copies have an explicit data boundary.
create or replace function pkc_documents_private.recipient_document_title(kind text) returns text
language sql immutable set search_path=pg_catalog as $$
 select case kind when 'report' then '赛程报备卡' when 'reschedule' then '改期申请' when 'forfeit' then '弃权申请'
 when 'forfeit_ruling' then '弃权裁决' when 'appeal' then '申诉表' when 'withdrawal' then '退赛通知'
 when 'captain_change' then '队长更替通知' when 'schedule_notice' then '赛程公告' when 'case_notice' then '案件程序通知'
 when 'decision' then '正式裁决书' when 'result_notice' then '赛果通知' when 'rules_notice' then '规程公告'
 when 'briefing' then '赛前宣读' when 'checkin' then '赛前签到确认' when 'violation' then '违规告知单'
 when 'duty' then '值班记录' when 'availability' then '可赛时间收集' else '赛事文书' end
$$;
create or replace function pkc_documents_private.recipient_document_body(kind text,body jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb) from jsonb_each(body) e
 where e.key=any(case kind
 when 'report' then array['约定开赛时间','比赛形式','比赛房间']
 when 'reschedule' then array['改期类别','原开赛时间','拟开赛时间']
 when 'forfeit' then array['锁定开赛时间','预计判负比分与赛季累计']
 when 'forfeit_ruling' then array['等待开始时间','等待结束时间','裁决请求']
 when 'appeal' then array['争议类别','事发时间','适用条款','小局结束时间']
 when 'withdrawal' then array['当前赛段及排名锁定情况']
 when 'captain_change' then array['办理通道','拟生效场次']
 when 'schedule_notice' then array['轮次与形式','开赛时间','场地及房间']
 when 'case_notice' then array['关联原案编号','通知类别','后续期限']
 when 'case_notice_applicant' then array['关联原案编号','通知类别','请求与依据','须补正材料','后续期限']
 when 'decision' then array['关联原案编号','事实与依据','处理结果','后续程序与期限']
 when 'result_notice' then array['原比分','公布比分','更正理由']
 when 'rules_notice' then array['规程版本','修订内容或裁定理由','生效时间']
 when 'briefing' then array['宣读时间','指定房间','稿件版本','宣读内容及适用判罚']
 when 'checkin' then array['指定房间','双方实际到场时间','双方上场名单']
 when 'violation' then array['事件及事实','适用条款','累计档位','处置对象及执行起止','执行方式']
 else array[]::text[] end)
 and jsonb_typeof(e.value) in ('string','number')
 and (e.key='关联原案编号' or e.value#>>'{}' !~* '([0-9]{7,}|https?://|@|UID[:：]|微信号[:：]|学生证号[:：])')
$$;
revoke all on function pkc_documents_private.recipient_document_title(text),pkc_documents_private.recipient_document_body(text,jsonb) from public,anon,authenticated;
create or replace function public.pkc_documents(p_action text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare
 u uuid:=auth.uid(); is_chair boolean:=false; admin boolean:=false;
 team jsonb; tid text; captain boolean; d documents; v versions; ver integer;
 target_user uuid; result jsonb; scope_values text[]; manage boolean; own_team boolean; match_row public.tournament_matches%rowtype; other_team text; other_captain uuid;
 captain_user uuid; member_count integer; sign_count integer; required_members integer; batch_at timestamptz; conflict_team boolean; is_recused boolean; can_sign boolean; can_send boolean; is_team_form boolean; can_revise boolean; contact_id uuid; player boolean; preserving boolean:=false; captain_info jsonb; withdrawal_info jsonb; effects jsonb:='[]'; parent_doc documents; linked_doc documents; event_key uuid; original_start timestamptz; proposed_start timestamptz; recuse_scope text; can_restricted boolean; own_copy boolean;
 team_forms constant text[]:=array['report','reschedule','forfeit_ruling','forfeit','availability','appeal','withdrawal','captain_change'];
 staff_forms constant text[]:=array['schedule_notice','case_notice','decision','result_notice','rules_notice','briefing','checkin','violation','duty'];
begin
 if u is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false then raise exception '请登录实名账户'; end if;
 is_chair:=pkc_documents_private.is_chair(u);
 admin:=pkc_documents_private.is_authorized_admin(u);
 perform apply_due_captains();
 select to_jsonb(public.get_my_team_dashboard()) into team;
 tid:=coalesce(team->>'id',team->>'team_id'); captain:=coalesce(team->>'captain_id'=u::text,false);
 player:=tid is not null;
 if not player and to_regprocedure('public.get_registration_directory()') is not null then
  select exists(select from public.get_registration_directory() t cross join lateral jsonb_array_elements(
   case jsonb_typeof(to_jsonb(t)) when 'array' then to_jsonb(t) else jsonb_build_array(to_jsonb(t)) end) j where j->>'user_id'=u::text) into player;
 end if;
 contact_id:=active_contact(tid);
 if admin then
  insert into known_admins values(u,clock_timestamp()) on conflict(actor) do update set checked_at=excluded.checked_at;
 else delete from known_admins where actor=u; end if;
 if captain and tid is not null then insert into captains(team_id,actor,started_at,ended_at) values(tid,u,clock_timestamp(),null) on conflict(team_id,actor) do nothing; end if;
 if p_action='context' then
  return jsonb_build_object('report_role',case when is_chair then '主席' when admin then '工作人员' when captain then '队长' else '队员' end,'admin',admin,'chair',is_chair,'user_id',u,'team_id',tid,'members',coalesce(team->'members','[]'),'captain_id',team->>'captain_id','captain',captain,'create_kinds',
   case when admin then team_forms||staff_forms when captain then team_forms when contact_id=u then array['appeal','captain_change'] when tid is not null then array['captain_change'] else array[]::text[] end);
 end if;
 if p_action in ('create','revise') then
  if jsonb_typeof(p_payload->'body') is distinct from 'object' then raise exception '请填写标题和正文'; end if;
  perform pkc_documents_private.validate_attachments(p_payload->'body');
 end if;
 if p_action in ('create','revise') and (p_payload->'body'?'实际确认人') then raise exception '确认人只能由系统记录'; end if;
 if p_action='create' then
  if (p_payload->>'kind'=any(team_forms||staff_forms)) is not true then raise exception '文书类型无效'; end if;
  if not admin and not (tid is not null and tid=p_payload->>'team_id' and (captain or p_payload->>'kind'='captain_change' or (contact_id=u and p_payload->>'kind'='appeal'))
   and p_payload->>'kind'=any(team_forms)) is true then raise exception '没有创建权限'; end if;
  if length(trim(coalesce(p_payload->>'title','')))=0 or jsonb_typeof(p_payload->'body') is distinct from 'object' then raise exception '请填写标题和正文'; end if;
  if p_payload->>'kind' in ('report','reschedule','forfeit_ruling','forfeit','checkin','briefing','result_notice') or nullif(p_payload->>'match_id','') is not null then
   select * into strict match_row from public.tournament_matches where id::text=p_payload->>'match_id';
   if nullif(p_payload->>'team_id','') is not null and (p_payload->>'team_id' in (match_row.team_one_id::text,match_row.team_two_id::text)) is not true then raise exception '队伍与正式场次不符'; end if;
  end if;
  if admin and pkc_documents_private.has_team_conflict(p_payload->>'match_id',p_payload->>'team_id',tid) then raise exception '本队涉事，须回避'; end if;
  if nullif(p_payload->>'match_id','') is not null and pkc_documents_private.is_recused_for(null,p_payload->>'match_id',u) then raise exception '已在本场回避，不可起草'; end if;
  if p_payload->>'kind' in ('case_notice','decision') then
   select * into strict parent_doc from documents where id=(p_payload->'body'->>'关联原案编号')::uuid for update;
   if parent_doc.kind<>'appeal' or pkc_documents_private.is_recused_for(coalesce(parent_doc.event_id,parent_doc.id),parent_doc.match_id,u) then raise exception '原案无效或已回避'; end if;
   if nullif(p_payload->>'team_id','') is distinct from parent_doc.team_id or nullif(p_payload->>'match_id','') is distinct from parent_doc.match_id then raise exception '关联队伍及场次须与原案一致'; end if;
   if p_payload->'body'?'关联版本' and nullif(trim(p_payload->'body'->>'关联版本'),'') is not null then
    if (p_payload->'body'->>'关联版本') !~ '^[0-9]+$' or (p_payload->'body'->>'关联版本')::integer is distinct from parent_doc.version then
     raise exception '关联原案版本已变更，请重新核对当前版本';
    end if;
   end if;
   event_key:=coalesce(parent_doc.event_id,parent_doc.id);
  end if;
  insert into documents(kind,team_id,match_id,creator,event_id) values(p_payload->>'kind',nullif(p_payload->>'team_id',''),nullif(p_payload->>'match_id',''),u,event_key) returning * into d;
  insert into versions(doc,version,title,body,author) values(d.id,1,p_payload->>'title',p_payload->'body',u);
  return jsonb_build_object('id',d.id,'version',1);
 end if;
 if p_action='audit' and admin then
  select coalesce(jsonb_agg(to_jsonb(rows) order by sent_at desc),'[]') into result from
   (select e.*,r.title,x.match_id from receipts e join versions r using(doc,version) join documents x on x.id=e.doc where not pkc_documents_private.is_recused_for(coalesce(x.event_id,x.id),x.match_id,u) and not (admin and pkc_documents_private.has_team_conflict(x.match_id,x.team_id,tid)) order by sent_at desc) rows;
  return result;
 end if;
 if p_action='list' then
  select coalesce(jsonb_agg(row_data order by row_data->>'created_at' desc),'[]') into result from (
   select distinct on(x.id) (case when admin then to_jsonb(x) else to_jsonb(x)-'creator'-'event_id' end)||jsonb_build_object('version',r.version,'title',case when admin or (x.kind=any(team_forms) and (tid=x.team_id or x.creator=u)) then r.title else pkc_documents_private.recipient_document_title(x.kind) end,'created_at',r.created_at) row_data
   from documents x join versions r on r.doc=x.id
   where not pkc_documents_private.is_recused_for(coalesce(x.event_id,x.id),x.match_id,u) and not (admin and pkc_documents_private.has_team_conflict(x.match_id,x.team_id,tid)) and (admin or (x.creator=u and x.kind=any(team_forms)) or captain_history_access(x.id,r.version,x.team_id,x.kind=any(team_forms),u)
    or (tid=x.team_id and (x.kind in ('withdrawal','captain_change') or exists(select from delegates g where g.doc=x.id and g.actor=u)))
    or (player and x.kind in ('schedule_notice','rules_notice','result_notice') and r.published_at is not null) or exists(select from events e where e.doc=x.id and e.version=r.version and e.action='send' and e.target=u))
   order by x.id,r.version desc
  ) visible;
  return result;
 end if;
 select * into strict d from documents where id=(p_payload->>'id')::uuid for update;
 select array_agg(scope) into scope_values from delegates where doc=d.id and actor=u;
 own_team:=coalesce(tid=d.team_id,false);
 if p_action='detail' and not p_payload?'version' then
  select max(r.version) into ver from versions r where r.doc=d.id and
   (admin or (d.creator=u and d.kind=any(team_forms)) or captain_history_access(d.id,r.version,d.team_id,d.kind=any(team_forms),u)
   or (own_team and (scope_values is not null or d.kind in ('withdrawal','captain_change')))
   or (player and d.kind in ('schedule_notice','rules_notice','result_notice') and r.published_at is not null)
   or exists(select from events where doc=d.id and version=r.version and action='send' and target=u));
 else
  if p_payload?'version' and coalesce(p_payload->>'version','') !~ '^[0-9]+$' then raise exception '版本号无效'; end if;
  ver:=coalesce((p_payload->>'version')::integer,d.version);
 end if;
 select * into strict v from versions where doc=d.id and version=ver;
 own_team:=coalesce(tid=d.team_id,false);
 select array_agg(scope) into scope_values from delegates where doc=d.id and actor=u;
 if (admin or (d.creator=u and d.kind=any(team_forms)) or captain_history_access(d.id,ver,d.team_id,d.kind=any(team_forms),u)
  or (own_team and (scope_values is not null or d.kind in ('withdrawal','captain_change')))
  or (player and d.kind in ('schedule_notice','rules_notice','result_notice') and v.published_at is not null) or exists(select from events where doc=d.id and version=ver and action='send' and target=u)) is not true then raise exception '无权查看'; end if;
 if d.match_id is not null then
  select * into strict match_row from public.tournament_matches where id::text=d.match_id;
 end if;
 conflict_team:=admin and pkc_documents_private.has_team_conflict(d.match_id,d.team_id,tid);
 event_key:=coalesce(d.event_id,d.id);
 if d.event_id is not null then perform 1 from documents where id=event_key for update; end if;
 is_recused:=conflict_team or pkc_documents_private.is_recused_for(event_key,d.match_id,u);
 is_team_form:=d.kind=any(team_forms);
 own_copy:=is_team_form and (own_team or d.creator=u);
 can_restricted:=pkc_documents_private.can_read_restricted(d,u,tid) and (admin or own_copy);
 manage:=admin or (is_team_form and own_team and captain);
 can_revise:=d.state in ('draft','preserved') and (manage or (own_team and d.creator=u and (d.kind='captain_change' or (d.kind='appeal' and contact_id=u))) or coalesce(own_team and 'edit'=any(scope_values) and is_team_form,false)) and not (d.kind='forfeit' and d.state<>'draft');
 can_sign:=manage or (own_team and d.kind in ('withdrawal','captain_change')) or
  (captain and d.kind in ('report','reschedule','checkin') and exists(select from events where doc=d.id and version=ver and action='send' and target=u));
 can_send:=manage or coalesce(own_team and contact_id=u and d.kind in ('appeal','captain_change'),false) or (own_team and ('submit'=any(scope_values) or d.kind='captain_change'));
 if is_recused and p_action in ('detail','read') then raise exception '已回避，不可查阅';end if;
 if p_action='detail' then
  -- A published notice does not grant access to its private case history or original files.
  if not admin and v.published_at is not null and d.kind in ('schedule_notice','rules_notice','result_notice')
   and d.creator<>u and not exists(select from events where doc=d.id and version=ver and action='send' and target=u) then
   return jsonb_build_object('id',d.id,'match_id',d.match_id,'version',ver,'kind',d.kind,'state','published',
    'title',v.title,'published_at',v.published_at,'permissions','{}'::jsonb,'versions',jsonb_build_array(ver),
    'body',(select jsonb_object_agg(e.key,e.value) from jsonb_each(v.body) e where e.key in
    ('轮次与形式','开赛时间','规程版本','修订内容或裁定理由','生效时间','公布比分','原比分','更正理由') and jsonb_typeof(e.value)='string'));
  end if;
  if d.kind='withdrawal' then select to_jsonb(w)-'members'||jsonb_build_object('games',(select jsonb_agg(to_jsonb(e)-'before_match') from withdrawal_effects e where doc=d.id)) into withdrawal_info from withdrawals w where w.doc=d.id and w.version=ver; end if;
  if d.kind='captain_change' then select to_jsonb(c) into captain_info from captain_changes c where doc=d.id and version=ver; end if;
  if to_regprocedure('pkc_result_private.document_effects(uuid,integer)') is not null then effects:=pkc_result_private.document_effects(d.id,ver); end if;
  if not admin then
   if withdrawal_info is not null then
    if own_copy then withdrawal_info:=withdrawal_info-'reviewer';
    else withdrawal_info:=(withdrawal_info-'reviewer')||jsonb_build_object('games',coalesce((select jsonb_agg(game) from jsonb_array_elements(case when jsonb_typeof(withdrawal_info->'games')='array' then withdrawal_info->'games' else '[]'::jsonb end) game where game->>'opponent'=tid),'[]'::jsonb));end if;
   end if;
   if captain_info is not null then captain_info:=captain_info-'reviewer'-'forced_reason'-'saibao_confirmed_by'-'previous_id'-'candidate_id';end if;
  end if;
  return (case when admin then to_jsonb(d) else to_jsonb(d)-'creator'-'event_id' end)||jsonb_build_object('version',ver,'title',case when admin or own_copy then v.title else pkc_documents_private.recipient_document_title(d.kind) end,
  'body',case when can_restricted then v.body when admin or own_copy then v.body-'restricted_attachments' else pkc_documents_private.recipient_document_body(case when d.kind='case_notice' and own_team then 'case_notice_applicant' else d.kind end,v.body) end,
  'recipient_copy',not admin and not own_copy,'published_at',v.published_at,'withdrawal',withdrawal_info,'captain_change',captain_info,'match_effects',case when admin then effects else '[]'::jsonb end,
   'permissions',jsonb_build_object(
   'chair',is_chair and not is_recused,
   'admin',admin and not is_recused,
   'can_read_restricted',can_restricted,
   'sign',not is_recused and can_sign and d.state in ('draft','submitted','preserved') and ver=d.version and not exists(select from events where doc=d.id and version=ver and action='return'),
   'revise',not is_recused and can_revise and ver=d.version,
   'send',not is_recused and coalesce(can_send,false) and ver=d.version and d.state in ('draft','preserved') and not exists(select from events where doc=d.id and version=ver and action='return'),
   'return_draft',(is_chair or (admin and d.creator<>u)) and not is_recused and ver=d.version and d.state='submitted',
   'void',is_chair and not is_recused and ver=d.version and d.state in ('draft','submitted','preserved'),
   'grant_attachment',is_chair and not is_recused and ver=d.version,
   'contact',is_chair and not is_recused and ver=d.version and d.team_id is not null,
   'confirm_saibao',is_chair and not is_recused and ver=d.version and captain_info->>'effective_at' is not null and captain_info->>'saibao_confirmed_at' is null,
   'approve',is_chair and not is_recused and ver=d.version and d.state='submitted',
   'reject',is_chair and not is_recused and ver=d.version and d.state='submitted',
   'waive',is_chair and not is_recused and ver=d.version and d.state='submitted' and d.kind='reschedule',
   'publish',is_chair and d.kind in ('schedule_notice','rules_notice','result_notice') and not is_recused and ver=d.version and d.state in ('approved','archived') and exists(select from events where doc=d.id and version=ver and action='approve'),
   'recuse',admin and not is_recused and ver=d.version,
   'recuse_others',is_chair and not is_recused and ver=d.version,
   'delegate',is_team_form and own_team and captain and not is_recused and ver=d.version,
   'archive',is_chair and not is_recused and ver=d.version and d.state in ('approved','rejected','voided')),
   'decisions',coalesce((select jsonb_agg(case when admin then to_jsonb(n) else jsonb_build_object('action',n.action,'recorded_at',n.recorded_at,'reason',case when own_copy and n.action in ('return','reject') then n.reason else null end) end) from decisions n where doc=d.id and version=ver and (admin or n.action in ('return','reject','void'))),'[]'),
   'reads',coalesce((select jsonb_agg(case when admin then to_jsonb(e) else to_jsonb(e)-'actor'-'target' end) from events e where doc=d.id and version=ver and action='read' and (admin or actor=u)),'[]'),
   'versions',(select jsonb_agg(r.version order by r.version desc) from versions r where r.doc=d.id and
    (admin or (d.creator=u and d.kind=any(team_forms)) or captain_history_access(d.id,r.version,d.team_id,d.kind=any(team_forms),u) or (player and d.kind in ('schedule_notice','rules_notice','result_notice') and r.published_at is not null) or r.version=ver)),
   'signatures',case when d.kind='report' then coalesce((
     select jsonb_agg(jsonb_build_object('role',coalesce(s.role_name,'历史身份未记录'),'created_at',e.created_at,'version',e.version) order by e.created_at)
     from events e left join report_signers s using(doc,version,actor)
     where e.doc=d.id and e.version=ver and e.action='sign'),'[]')
    else coalesce((select jsonb_agg(case when admin then to_jsonb(e) else jsonb_build_object('role',case when e.actor=u then '本人' else '已签认人员' end,'version',e.version,'created_at',e.created_at) end) from events e where doc=d.id and version=ver and action='sign' and (admin or is_team_form or e.actor=u)),'[]') end,
   'deliveries',coalesce((select jsonb_agg(case when admin then to_jsonb(e) else (to_jsonb(e)-'sent_by'-'recipient')||jsonb_build_object('recipient',case when e.recipient=u::text then u::text when e.recipient='committee' then '组委会' else '授权收件人' end) end) from receipts e where doc=d.id and version=ver and (admin or recipient=u::text or (own_copy and (sent_by=u or (own_team and captain and recipient='committee'))))),'[]'));
 end if;
 if p_action='read' then
  if ver<>d.version then raise exception '旧版不可回执';end if;
   if p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人知悉确认';end if;
  insert into events values(d.id,ver,'read',u,u) on conflict do nothing;
  return jsonb_build_object('id',d.id,'version',ver);
 end if;
 if d.match_id is not null and d.team_id is not null and (d.team_id in (match_row.team_one_id::text,match_row.team_two_id::text)) is not true then raise exception '对阵已变更';end if;
 if p_action='sign' and d.state in ('approved','rejected','archived','voided') then raise exception '已办结'; end if;
 if not (p_payload?'version') or coalesce(p_payload->>'version','') !~ '^[0-9]+$' or (p_payload->>'version')::integer is distinct from d.version then raise exception '文书已更新，页面将刷新。请核对新版后重新签署。'; end if;
 if is_recused then raise exception '已回避'; end if;
 is_team_form:=d.kind=any(team_forms);
 manage:=admin or (is_team_form and own_team and captain);
 if p_action='revise' then
  if d.state in ('approved','rejected','archived','voided') then raise exception '终局文书不得退回草稿或修订，正式更正须另建新文书'; end if;
  if not can_revise then raise exception '当前状态或权限不允许修订，已发送文书须先退回更正'; end if;
  if jsonb_typeof(p_payload->'body') is distinct from 'object' or length(trim(coalesce(p_payload->>'title','')))=0 then raise exception '请填写标题和正文'; end if;
  if d.event_id is not null and p_payload->'body'->>'关联原案编号' is distinct from v.body->>'关联原案编号' then raise exception '不可改绑原案'; end if;
  if not can_restricted then
   p_payload:=jsonb_set(p_payload,'{body}',((p_payload->'body')-'restricted_attachments') ||
    case when v.body?'restricted_attachments' then jsonb_build_object('restricted_attachments',v.body->'restricted_attachments') else '{}'::jsonb end);
  end if;
  update documents set version=version+1,state='draft' where id=d.id returning version into ver;
  insert into versions(doc,version,title,body,author) values(d.id,ver,p_payload->>'title',p_payload->'body',u);
 elsif p_action='return_draft' then
  if not (is_chair or (admin and d.creator<>u)) then raise exception '须由主席或独立经办人退回更正'; end if;
  if d.state<>'submitted' then raise exception '仅已发送且未终局的文书可退回更正'; end if;
  if nullif(trim(p_payload->>'reason'),'') is null then raise exception '请填写退回理由'; end if;
  insert into decisions values(d.id,ver,'return',u,trim(p_payload->>'reason'))
   on conflict (doc,version,action) do update set actor=excluded.actor,reason=excluded.reason,recorded_at=clock_timestamp();
  insert into events values(d.id,ver,'return',u,u) on conflict do nothing;
  update documents set state='draft' where id=d.id;
 elsif p_action='void' then
  if not is_chair then raise exception '须由主席作废文书'; end if;
  if d.state not in ('draft','submitted','preserved') then raise exception '终局文书不得直接作废，正式更正须另建新文书'; end if;
  if nullif(trim(p_payload->>'reason'),'') is null then raise exception '请填写作废理由'; end if;
  insert into decisions values(d.id,ver,'void',u,trim(p_payload->>'reason')) on conflict do nothing;
  insert into events values(d.id,ver,'void',u,u) on conflict do nothing;
  update documents set state='voided' where id=d.id;
 elsif p_action='grant_attachment' then
  if not is_chair then raise exception '须由主席授予受限附件查阅权'; end if;
  target_user:=(p_payload->>'user_id')::uuid;
  if target_user is null or nullif(trim(p_payload->>'reason'),'') is null then raise exception '请选择人员并填写必要经办理由'; end if;
  if not pkc_documents_private.is_authorized_admin(target_user) then raise exception '仅可向已授权管理员授予受限附件查阅权'; end if;
  insert into attachment_access(doc,actor,reason,granted_by,granted_at,revoked_at,revoked_by,revoke_reason)
   values(d.id,target_user,trim(p_payload->>'reason'),u,clock_timestamp(),null,null,null)
   on conflict(doc,actor) do update set reason=excluded.reason,granted_by=excluded.granted_by,granted_at=excluded.granted_at,revoked_at=null,revoked_by=null,revoke_reason=null;
  insert into events values(d.id,ver,'grant_attachment',u,target_user) on conflict do nothing;
 elsif p_action='revoke_attachment' then
  if not is_chair then raise exception '须由主席收回受限附件查阅权'; end if;
  target_user:=(p_payload->>'user_id')::uuid;
  update attachment_access set revoked_at=clock_timestamp(),revoked_by=u,revoke_reason=nullif(trim(p_payload->>'reason'),'')
   where doc=d.id and actor=target_user and revoked_at is null;
  insert into events values(d.id,ver,'revoke_attachment',u,target_user) on conflict do nothing;
 elsif p_action='sign' and can_sign and d.state in ('draft','submitted','preserved') then
    if exists(select from events where doc=d.id and version=ver and action='return') then raise exception '退回文书须修订为新版本并重新签认';end if;
  if exists(select from receipts r where r.doc=d.id and r.version=ver and r.recipient=u::text and r.phase='submit' and clock_timestamp()>r.due_at) then raise exception '签认期限已过';end if;
  if exists(select from events e where e.doc=d.id and e.version=ver and e.action='sign' and e.actor=u) then raise exception '已签署';end if;
  if p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人签署确认';end if;
  if d.kind='report' then
   if p_payload ?| array['actor','user_id','实际确认人','body','role'] then raise exception '确认人由系统记录';end if;
   if not admin and (captain and tid in (match_row.team_one_id::text,match_row.team_two_id::text) and captain_for(tid)=u) is not true then raise exception '须由现任队长确认';end if;
   insert into report_signers values(d.id,ver,u,case when admin then '工作人员' when own_team then '报备方队长' else '对方队长' end,case when not admin then tid end);
  end if;
  insert into events values(d.id,ver,'sign',u,u);
 elsif p_action='archive' then
  if not is_chair then raise exception '须由主席归档文书'; end if;
  if d.state not in ('approved','rejected','archived','voided') then raise exception '当前状态不可归档'; end if;
  update documents set state='archived' where id=d.id;
  insert into events values(d.id,ver,'archive',u,u) on conflict do nothing;
 elsif p_action='publish' then
  if not is_chair then raise exception '须由主席公开正式文书'; end if;
  if d.state not in ('approved','archived') or not exists(select from events where doc=d.id and version=ver and action='approve') then raise exception '仅已批准文书可公开'; end if;
  if (v.body::text||v.title) ~* '(学生证照片|微信号[:：]|UID[:：]|303[0-9]{7}|student-verifications|https?://[^ ]*token=)' then raise exception '请先脱敏';end if;
  if d.kind not in ('schedule_notice','rules_notice','result_notice') or coalesce(v.body->'attachments','[]')<>'[]' or coalesce(v.body->'restricted_attachments','[]')<>'[]' then
   raise exception '原件或附件不得公开，请另行审批脱敏摘要';
  end if;
  update versions set published_at=coalesce(published_at,clock_timestamp()) where doc=d.id and version=ver;
 elsif p_action='waive' then
  if not is_chair then raise exception '须由主席批准免签'; end if;
   if p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人批准确认';end if;
  if d.state<>'submitted' or d.kind<>'reschedule' then raise exception '当前状态或类型不可免签'; end if;
  if nullif(trim(p_payload->>'reason'),'') is null or nullif(trim(v.body->>'不可抗力及补证情况'),'') is null then raise exception '请核对不可抗力材料并填写书面免签依据'; end if;
  insert into decisions values(d.id,ver,p_action,u,p_payload->>'reason') on conflict do nothing;
 elsif p_action in ('approve','reject') then
  if not is_chair then raise exception '须由主席批准或驳回正式文书'; end if;
   if p_action='approve' and p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人批准确认';end if;
  if not (d.state='submitted' or (p_action='approve' and d.state='approved') or (p_action='reject' and d.state='rejected')) then raise exception '当前状态不允许此操作'; end if;
  batch_at:=clock_timestamp();
  if d.state='submitted' then
   if p_action='reject' then
    if nullif(trim(p_payload->>'reason'),'') is null then raise exception '请填写驳回理由'; end if;
    insert into decisions values(d.id,ver,p_action,u,p_payload->>'reason');
   else
   if d.kind='reschedule' and batch_at>=match_row.scheduled_at+interval '5 minutes'
     and not exists(select from decisions where doc=d.id and version=ver and action='waive') then
    raise exception '普通改期审批已于官方开赛时间后5分钟截止；特殊改期须核实不可抗力';
   end if;
   if d.kind='checkin' then
    foreach other_team in array array[match_row.team_one_id::text,match_row.team_two_id::text] loop
     if not exists(select from events where doc=d.id and version=ver and action='sign' and actor=captain_for(other_team)) then raise exception '缺少双方现任队长赛前签认'; end if;
    end loop;
   end if;
   if d.kind='report' and not exists(select from report_signers s where s.doc=d.id and s.version=ver and s.team_id=d.team_id and s.role_name='报备方队长' and s.actor=captain_for(d.team_id)) then raise exception '需报备方现任队长重新签认'; end if;
   if d.kind in ('report','reschedule') and not exists(select from decisions where doc=d.id and version=ver and action='waive') then
    other_team:=case when match_row.team_one_id::text=d.team_id then match_row.team_two_id::text else match_row.team_one_id::text end;
    other_captain:=captain_for(other_team);
    if d.kind='report' and not exists(select from report_signers s where s.doc=d.id and s.version=ver and s.team_id=other_team and s.role_name='对方队长' and s.actor=other_captain) then raise exception '须取得对方现任队长签认';end if;
    if not exists(select from events where doc=d.id and version=ver and action='sign' and actor=other_captain) then raise exception '须取得对方现任队长签认'; end if;
   end if;
   if d.kind='withdrawal' then perform apply_withdrawal(d,ver,batch_at); end if;
   if d.kind='captain_change' then perform plan_captain_change(d,ver,v.body,p_payload); end if;
   if d.kind in ('reschedule','report','forfeit','forfeit_ruling','decision','result_notice','violation') then
    perform public.official_apply_decision(d.id,ver,d.kind,d.match_id,v.body);
   end if;
   end if;
   update documents set state=case when p_action='approve' then 'approved' else 'rejected' end where id=d.id;
   insert into events values(d.id,ver,p_action,u,u);
   if d.kind not in ('duty','briefing') then
   for other_team in select distinct k from unnest(array[d.team_id,match_row.team_one_id::text,match_row.team_two_id::text]) k where k is not null loop
    other_captain:=captain_for(other_team);
    if other_captain is null then raise exception '找不到决定收件队长'; end if;
    insert into events values(d.id,ver,'send',u,other_captain,batch_at) on conflict do nothing;
    insert into receipts(doc,version,recipient,phase,sent_by,sent_at) values(d.id,ver,other_captain::text,case when p_action='approve' then 'approval' else 'rejection' end,u,batch_at);
   end loop;
   end if;
  end if;
 elsif p_action in ('contact','restore_contact') then
  if not is_chair then raise exception '须由主席办理临时联络人备案'; end if;
  if d.team_id is null then raise exception '请指定队伍文书'; end if;
  perform save_contact(d.team_id,(p_payload->>'user_id')::uuid,u,p_payload->>'reason',p_action='restore_contact');
 elsif p_action='confirm_saibao' then
  if not is_chair then raise exception '须由主席确认赛宝同步'; end if;
  if d.kind<>'captain_change' then raise exception '文书类型不符'; end if;
  update captain_changes set saibao_confirmed_at=coalesce(saibao_confirmed_at,clock_timestamp()),saibao_confirmed_by=coalesce(saibao_confirmed_by,u) where doc=d.id and version=ver and effective_at is not null;
  if not found then raise exception '队长变更尚未生效'; end if;
 elsif p_action='recuse' and admin then
  target_user:=(p_payload->>'user_id')::uuid;
  if not is_chair and target_user is distinct from u then raise exception '须由主席登记他人回避'; end if;
  if not exists(select from known_admins where actor=target_user) and not pkc_documents_private.is_authorized_admin(target_user) then raise exception '请选择已登录文书中心的管理员'; end if;
  recuse_scope:=coalesce(nullif(trim(p_payload->>'scope'),''),'event');
  if recuse_scope not in ('event','match') then raise exception '回避范围无效'; end if;
  insert into recusals values(event_key,target_user) on conflict do nothing;
  if recuse_scope='match' and d.match_id is not null then
   insert into match_recusals(match_id,actor,reason,recused_by) values(d.match_id,target_user,coalesce(trim(p_payload->>'reason'),''),u) on conflict do nothing;
  end if;
  insert into events values(d.id,ver,'recuse',u,target_user) on conflict do nothing;
 elsif p_action='delegate' and is_team_form and own_team and captain then
  target_user:=(p_payload->>'user_id')::uuid;
  if p_payload->>'scope'='revoke' then delete from delegates where doc=d.id and actor=target_user;
  elsif p_payload->>'scope' in ('edit','submit') and exists(select from jsonb_array_elements(team->'members') m where m->>'user_id'=target_user::text) then
   insert into delegates values(d.id,target_user,p_payload->>'scope') on conflict do nothing;
  else raise exception '请选择本队成员和授权范围'; end if;
  insert into delegation_log(doc,actor,member_id,scope) values(d.id,u,target_user,p_payload->>'scope');
 elsif p_action='send' and can_send then
  batch_at:=clock_timestamp();
  if d.state='submitted' then raise exception '本版本已经发送'; end if;
  if d.state not in ('draft','preserved') then raise exception '当前版本已办结'; end if;
  perform require_material(d.kind,v.body);
  if d.kind='report' and ((v.body->>'约定开赛时间')::timestamp at time zone 'Asia/Hong_Kong'<=batch_at or extract(second from (v.body->>'约定开赛时间')::timestamp)<>0) then raise exception '须选择未来开赛时间并精确至分钟';end if;
  if d.kind='availability' then
   if (v.body->>'截止时间')::timestamp at time zone 'Asia/Hong_Kong'<batch_at then raise exception '收集期已截止';end if;
   if exists(select from regexp_split_to_table(v.body->>'本队可赛时段',E'\n') slot
     where slot !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} (17:00–20:00|20:00–23:00)$'
       or left(slot,10)::date-(v.body->>'双周收集期')::date not between 0 and 13
       or (slot like '%17:00%' and extract(isodow from left(slot,10)::date)<6)) then raise exception '无效的双周可赛时段';end if;
  elsif d.kind='reschedule' and batch_at>=match_row.scheduled_at+interval '5 minutes' and nullif(trim(v.body->>'不可抗力及补证情况'),'') is null then
   raise exception '超过普通改期申请时间';
  elsif d.kind='forfeit_ruling' and (v.body->>'等待开始时间')::timestamp>(v.body->>'等待结束时间')::timestamp then
   raise exception '等待时间顺序错误';
  end if;
  if d.kind='reschedule' then
   original_start:=(v.body->>'原开赛时间')::timestamp at time zone 'Asia/Hong_Kong';
   proposed_start:=(v.body->>'拟开赛时间')::timestamp at time zone 'Asia/Hong_Kong';
   if original_start is distinct from match_row.scheduled_at or proposed_start=original_start or proposed_start<=batch_at
     or abs(extract(epoch from proposed_start-original_start))>604800 or mod(extract(epoch from proposed_start)::numeric,1800)<>0 then raise exception '原开赛时间或新时间不符，新时间须在七日内并精确到半小时'; end if;
  end if;
  if d.kind='appeal' and nullif(trim(v.body->>'所涉正式文书编号'),'') is not null then
   select * into strict linked_doc from documents where id=(v.body->>'所涉正式文书编号')::uuid;
   if v.body?'关联版本' and nullif(trim(v.body->>'关联版本'),'') is not null then
    if (v.body->>'关联版本') !~ '^[0-9]+$' or (v.body->>'关联版本')::integer is distinct from linked_doc.version then
     raise exception '所涉正式文书版本已变更，请重新核对当前版本';
    end if;
   end if;
  end if;
  if not is_team_form then
   if not admin or not exists(select from events where doc=d.id and version=ver and action='sign' and actor=u) then raise exception '须由经办人本人签署并发送'; end if;
   if d.kind in ('case_notice','decision','violation','checkin','result_notice') and d.team_id is null and d.match_id is null then raise exception '须指定正式场次或收件队伍'; end if;
   if d.kind not in ('violation','decision','result_notice','duty','briefing') then
   for other_team in select distinct k from unnest(array[d.team_id,match_row.team_one_id::text,match_row.team_two_id::text]) k where k is not null loop
    other_captain:=captain_for(other_team);
    if other_captain is null then raise exception '找不到规定收件队长'; end if;
    insert into events values(d.id,ver,'send',u,other_captain,batch_at) on conflict do nothing;
    insert into receipts(doc,version,recipient,sent_by,sent_at) values(d.id,ver,other_captain::text,u,batch_at);
   end loop;
   end if;
  else
  captain_user:=captain_for(d.team_id);
  if d.kind='report' and not exists(select from report_signers s where s.doc=d.id and s.version=ver and s.team_id=d.team_id and s.role_name='报备方队长' and s.actor=captain_user) then raise exception '须由本队现任队长本人签署';end if;
   if captain_user is null then raise exception '找不到现任队长'; end if;
  if d.kind='captain_change' and v.body->>'办理通道' not in ('交接','联署') then raise exception '请选择交接或联署通道'; end if;
  if (d.kind<>'captain_change' or v.body->>'办理通道'='交接') and not exists(select from events where doc=d.id and version=ver and action='sign' and actor=captain_user) then
   if d.kind='appeal' and contact_id=u and own_team then preserving:=true; else raise exception '须由本队现任队长本人签署'; end if;
  end if;
  if preserving and d.state='preserved' then return jsonb_build_object('id',d.id,'version',ver); end if;
  if d.kind='captain_change' and not captain and contact_id is distinct from u and not exists(select from events where doc=d.id and version=ver and action='sign' and actor=u) then raise exception '须由本人联署后递交'; end if;
  if d.kind in ('captain_change','withdrawal') then
   if not own_team then raise exception '须由本队递交'; end if;
   select count(*),count(*) filter(where exists(select from events where doc=d.id and version=ver and action='sign' and actor::text=m->>'user_id'))
    into member_count,sign_count from jsonb_array_elements(team->'members') m where m->>'user_id'<>captain_user::text;
   if d.kind='captain_change' and not exists(select from jsonb_array_elements(team->'members') m where (m->>'user_id'=v.body->>'候选人' or m->>'game_id'=v.body->>'候选人' or m->>'name'=v.body->>'候选人') and m->>'user_id'<>captain_user::text) then raise exception '候选人须为本队其他报名成员'; end if;
   required_members:=ceil(member_count*2.0/3)::int;
   if member_count not in (4,5) or sign_count<required_members then raise exception '有效报名成员联署不足'; end if;
  end if;
  if d.match_id is not null then
   select * into strict match_row from public.tournament_matches where id::text=d.match_id for share;
   if (d.team_id in (match_row.team_one_id::text,match_row.team_two_id::text)) is not true then raise exception '对阵已变更'; end if;
   if d.kind='forfeit' and (match_row.scheduled_at is null or clock_timestamp()>=match_row.scheduled_at) then raise exception '已过弃权申请时间'; end if;
   other_team:=case when match_row.team_one_id::text=d.team_id then match_row.team_two_id::text else match_row.team_one_id::text end;
   other_captain:=captain_for(other_team);
   if other_captain is null then raise exception '找不到现任队长'; end if;
   insert into events values(d.id,ver,'send',u,other_captain,batch_at) on conflict do nothing;
   insert into receipts(doc,version,recipient,phase,sent_by,sent_at,due_at) values(d.id,ver,other_captain::text,case when preserving then 'preservation' else 'submit' end,u,batch_at,case when d.kind='report' then batch_at+interval '12 hours' end);
  end if;
  end if;
  insert into receipts(doc,version,recipient,phase,sent_by,sent_at,due_at) values(d.id,ver,'committee',case when preserving then 'preservation' else 'submit' end,u,batch_at,case when d.kind='captain_change' then batch_at+interval '24 hours' end);
  update documents set state=case when preserving then 'preserved' else 'submitted' end where id=d.id;
 else raise exception '当前状态或权限不允许此操作'; end if;
 return jsonb_build_object('id',d.id,'version',ver);
end $$;
revoke all on function public.pkc_documents(text,jsonb) from public,anon;
grant execute on function public.pkc_documents(text,jsonb) to authenticated;
commit;
