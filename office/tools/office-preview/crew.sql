-- Local fixture only. Never grant the broad document-approval flag.
create table pkc_documents_private.crew_rights(
 epoch int primary key, actor uuid not null, target uuid not null, enabled boolean not null,
 stamp timestamptz default clock_timestamp());
create table pkc_documents_private.crew_changes(
 mid uuid not null, version int not null, actor uuid not null, crew jsonb not null,
 stamp timestamptz default clock_timestamp(),primary key(mid,version));
create view pkc_documents_private.crew_directory as
 select u.id,b.actors->>u.id::text as slot,
 case b.actors->>u.id::text when '裁判' then '青松' when '替代' then '晴川' when '核验' then '石榴' when '委员' then '海星' when '复核' then '明月' end as alias,
 coalesce(r.enabled,false) as enabled,coalesce(r.epoch,0) as generation
 from public.preview_users u join pkc_documents_private.op_binding b on b.actors ? u.id::text
 left join lateral (select * from pkc_documents_private.crew_rights where target=u.id order by epoch desc limit 1) r on true
 where b.enabled and u.team_id is null and b.actors->>u.id::text in ('裁判','替代','核验','委员','复核')
 and not (b.actors->>u.id::text=any(b.conflicts));
alter function public.pkc_operations(text,jsonb) rename to preview_original_ops;
revoke all on function public.preview_original_ops(text,jsonb) from public,anon,authenticated;
create function public.pkc_operations(p_action text,p_payload jsonb) returns jsonb
 language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare m uuid:=(p_payload->>'match')::uuid; role_tag text; current_ref text; assigned jsonb; result jsonb; admin_enabled boolean;
begin
 if p_action='assign' then raise exception '请在赛程管理中改派';end if;
 if p_action='list' then return public.preview_original_ops(p_action,p_payload);end if;
 select actors->>auth.uid()::text into role_tag from op_binding where mid=m for update;
 admin_enabled:=exists(select from crew_directory c where c.id=auth.uid() and c.enabled);
 if role_tag in ('裁判','替代','核验','委员','复核') and not admin_enabled then
  if p_action='staffList' then return (select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements(public.preview_original_ops(p_action,p_payload)) x where x->>'subject'=role_tag and x->'state'?'notified'); end if;
  if p_action not in ('view','staffStatement','staffAppeal') then raise exception '管理员授权已撤销'; end if;
  if p_action='view' then return jsonb_build_object('who',role_tag,'ref','待改派','phase','权限未启用','bo',(select bo from op_binding where mid=m),'kickoff',(select kickoff from op_binding where mid=m),'captain',false,'version',0,'notices','[]'::jsonb,'history','[]'::jsonb,'roster','[]'::jsonb,'signed','[]'::jsonb,'now',now(),'accessLevel','未授权');end if;
 end if;
 select state->>'ref' into current_ref from op_sheet where mid=m;
 select crew into assigned from crew_changes where mid=m order by version desc limit 1;
 if role_tag=current_ref and not exists(select from crew_directory d where d.id=auth.uid() and d.enabled
   and d.id::text=assigned->>'ref' and d.generation=(assigned->>'generation')::int) then
   if p_action not in ('view','staffList','staffView','staffStatement','staffAppeal') then raise exception '裁判授权已失效';end if;
   if p_action='view' then
    return jsonb_build_object('accessLevel','管理员','who',role_tag,'ref','待改派','phase','暂停值班','bo',(select bo from op_binding where mid=m),'kickoff',(select kickoff from op_binding where mid=m),'captain',false,'version',0,
      'notices','[]'::jsonb,'history','[]'::jsonb,'roster','[]'::jsonb,'signed','[]'::jsonb,'now',now());
   end if;
 end if;
 result:=public.preview_original_ops(p_action,p_payload);
 if p_action='view' then result:=result||jsonb_build_object('accessLevel',case when role_tag='主席' then '主席' when admin_enabled then '管理员' when coalesce((result->>'captain')::boolean,false) then '队长' else '队员' end); end if;
 return result;
end $$;
revoke all on function public.pkc_operations(text,jsonb) from public,anon;
grant execute on function public.pkc_operations(text,jsonb) to authenticated;
-- In the schedule fixture the role adapter reads current grants; do not fall back to stale fixture booleans.
create or replace function pkc_documents_private.auth_role_for(person uuid) returns text language sql stable security definer set search_path=pg_catalog,pkc_documents_private as $$
 select case when exists(select from public.preview_users u join op_binding b on b.actors->>u.id::text='主席' where u.id=person and u.team_id is null and b.enabled and not ('主席'=any(b.conflicts))) then 'chair' when exists(select from crew_directory where id=person and enabled) then 'admin' else 'none' end $$;
-- Preview's ordinary administrator flag is derived from the chair's grant register.
create or replace function public.is_current_user_admin() returns boolean language sql stable security definer set search_path=pg_catalog,pkc_documents_private as $$
 select exists(select 1 from public.preview_users u join op_binding b on b.actors->>u.id::text='主席' where u.id=auth.uid() and b.enabled and not ('主席'=any(b.conflicts))) or exists(select 1 from crew_directory where id=auth.uid() and enabled) $$;
-- Keep formal discipline authorizer exclusive to chair, even with common admin rights.
alter function public.pkc_discipline(text,jsonb) rename to preview_original_discipline;
revoke all on function public.preview_original_discipline(text,jsonb) from public,anon,authenticated;
create function public.pkc_discipline(p_action text,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
begin
 if p_action='authorize' and not exists(select from op_binding b where b.enabled and b.actors->>auth.uid()::text='主席' and not ('主席'=any(b.conflicts))) then raise exception '须由主席批准'; end if;
 return public.preview_original_discipline(p_action,p_payload);
end $$;
revoke all on function public.pkc_discipline(text,jsonb) from public,anon;
grant execute on function public.pkc_discipline(text,jsonb) to authenticated;
