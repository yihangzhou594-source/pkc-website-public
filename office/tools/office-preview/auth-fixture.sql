-- SYNTHETIC LOCAL FIXTURE ONLY.
-- NEVER install this file in production or staging databases.
-- Binds the disposable loopback preview accounts to pkc_documents_private.auth_role_for(uuid).
-- In production, pkc_documents_private.auth_role_for(uuid) remains default-closed ('none')
-- until a reviewed real authority table adapter is installed.
create schema if not exists pkc_preview_auth;
revoke all on schema pkc_preview_auth from public, anon, authenticated;

create table if not exists pkc_preview_auth.roles (
  actor uuid primary key,
  role_name text not null check (role_name in ('chair', 'admin', 'none')),
  note text not null default ''
);
revoke all on pkc_preview_auth.roles from public, anon, authenticated;

-- Default disposable fixture mapping:
--   10000000-0000-4000-8000-000000000001 -> chair (管理员/主席)
--   10000000-0000-4000-8000-000000000002 -> admin (另一位管理员/复核员)
-- Any other preview_users row with admin=true gets 'admin' (NOT 'chair') in the base fixture
-- unless explicitly registered as 'chair' in pkc_preview_auth.roles.
insert into pkc_preview_auth.roles(actor, role_name, note) values
  ('10000000-0000-4000-8000-000000000001', 'chair', 'synthetic fixture chair'),
  ('10000000-0000-4000-8000-000000000002', 'admin', 'synthetic fixture admin/reviewer')
on conflict (actor) do nothing;

create or replace function pkc_documents_private.auth_role_for(person uuid)
returns text language sql stable security definer set search_path = pg_catalog, pkc_documents_private, pkc_preview_auth as $$
  select case
    when person is null then 'none'
    when exists (
      select 1 from public.preview_users u
      where u.id = person and u.team_id is not null
    ) then 'none'
    when exists (
      select 1 from pkc_preview_auth.roles r
      where r.actor = person
    ) then (
      select r.role_name from pkc_preview_auth.roles r where r.actor = person
    )
    when exists (
      select 1 from public.preview_users u
      where u.id = person and u.admin and u.team_id is null
    ) then 'admin'
    else 'none'
  end
$$;
revoke all on function pkc_documents_private.auth_role_for(uuid) from public, anon, authenticated;
