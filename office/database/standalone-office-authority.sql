-- Run only after official modules in the fresh standalone project.
begin;
create or replace function pkc_documents_private.auth_role_for(person uuid)
returns text language sql stable security definer set search_path=pg_catalog,office_private as $$
 select coalesce((select role_name from people where user_id=person and enabled and role_name in('chair','admin')),'none')
$$;
revoke all on function pkc_documents_private.auth_role_for(uuid) from public,anon,authenticated;
-- Keep existing production functions privately callable only through a per-request active-account gate.
-- Default release flags remain false until the owner completes the end-to-end gate; no synthetic bindings.
do $$
declare name text; enabled_column text;
begin
 foreach name in array array['pkc_documents','pkc_case_clock','pkc_discipline','pkc_operations'] loop
  if to_regprocedure(format('public.%I(text,jsonb)',name)) is null then raise exception 'Missing module %',name; end if;
  enabled_column:=case when name='pkc_operations' then 'operations_enabled' else 'documents_enabled' end;
  execute format('alter function public.%I(text,jsonb) rename to %I',name,name||'_implementation');
  execute format('revoke all on function public.%I(text,jsonb) from public,anon,authenticated',name||'_implementation');
  execute format('create function public.%I(p_action text,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,office_private as $gate$ begin perform office_private.require_person(); if not coalesce((select %I from release_control where singleton),false) then raise exception ''正式办理尚未开放'' using errcode=''55000''; end if; return public.%I(p_action,p_payload); end $gate$',name,enabled_column,name||'_implementation');
  execute format('revoke all on function public.%I(text,jsonb) from public,anon',name);
  execute format('grant execute on function public.%I(text,jsonb) to authenticated',name);
 end loop;
end $$;
-- Public operational summaries are intentionally not exposed until separately approved.
revoke all on function public.pkc_ops_public() from public,anon,authenticated;
commit;
