-- Production default-closed authorization contract.
-- Install after official-documents.sql.
-- IMPORTANT: Without a verified production role adapter overriding
-- pkc_documents_private.auth_role_for(uuid), ALL chair/admin privileges
-- default strictly to DENY ('none'). Never install tools/office-preview/auth-fixture.sql
-- in production.
begin;
set local search_path = pkc_documents_private, pg_catalog;

create table if not exists match_recusals (
  match_id text not null,
  actor uuid not null,
  reason text not null default '',
  recused_by uuid,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (match_id, actor)
);
revoke all on match_recusals from public, anon, authenticated;

create table if not exists attachment_access (
  doc uuid not null references documents(id),
  actor uuid not null,
  reason text not null check (length(trim(reason)) between 1 and 500),
  granted_by uuid not null,
  granted_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text,
  primary key (doc, actor)
);
revoke all on attachment_access from public, anon, authenticated;

create table if not exists binding_rebuilds (
  id bigint generated always as identity primary key,
  mid uuid not null,
  actor uuid not null,
  previous_binding jsonb not null,
  new_binding jsonb not null,
  reason text not null,
  recorded_at timestamptz not null default clock_timestamp()
);
revoke all on binding_rebuilds from public, anon, authenticated;

-- Default-closed role lookup contract.
-- Returns one of: 'chair' | 'admin' | 'none'.
-- Production MUST replace this function with a reviewed, audited adapter
-- backed by the real role authority table (NOT public.is_current_user_admin()).
create or replace function pkc_documents_private.auth_role_for(person uuid)
returns text language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select 'none'::text
$$;
revoke all on function pkc_documents_private.auth_role_for(uuid) from public, anon, authenticated;

create or replace function pkc_documents_private.is_chair(person uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select person is not null and pkc_documents_private.auth_role_for(person) = 'chair'
$$;
revoke all on function pkc_documents_private.is_chair(uuid) from public, anon, authenticated;

create or replace function pkc_documents_private.is_authorized_admin(person uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select person is not null and pkc_documents_private.auth_role_for(person) in ('chair', 'admin')
$$;
revoke all on function pkc_documents_private.is_authorized_admin(uuid) from public, anon, authenticated;

-- Check event-level AND cross-document match-level recusal.
create or replace function pkc_documents_private.is_recused_for(event_key uuid, match_key text, person uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select person is not null and (
    (event_key is not null and exists (
      select 1 from pkc_documents_private.recusals r where r.doc = event_key and r.actor = person
    ))
    or (nullif(btrim(match_key), '') is not null and exists (
      select 1 from pkc_documents_private.match_recusals mr where mr.match_id = match_key and mr.actor = person
    ))
  )
$$;
revoke all on function pkc_documents_private.is_recused_for(uuid, text, uuid) from public, anon, authenticated;

-- Check whether a user's team conflicts with a document's team or match.
create or replace function pkc_documents_private.has_team_conflict(match_key text, team_key text, user_team text)
returns boolean language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select nullif(btrim(user_team), '') is not null and (
    user_team = nullif(btrim(team_key), '')
    or (nullif(btrim(match_key), '') is not null and exists (
      select 1 from public.tournament_matches tm
      where tm.id::text = match_key
        and user_team in (tm.team_one_id::text, tm.team_two_id::text)
    ))
  )
$$;
revoke all on function pkc_documents_private.has_team_conflict(text, text, text) from public, anon, authenticated;

-- Restricted attachment access is strictly need-to-know:
-- creator, unconflicted active Chair, or explicitly granted handler/reviewer.
-- Ordinary admins WITHOUT explicit grant cannot read restricted_attachments.
create or replace function pkc_documents_private.can_read_restricted(d documents, person uuid, user_team text)
returns boolean language sql stable security definer set search_path = pg_catalog, pkc_documents_private as $$
  select person is not null
    and not pkc_documents_private.is_recused_for(coalesce(d.event_id, d.id), d.match_id, person)
    and (
      d.creator = person
      or (
        pkc_documents_private.is_chair(person)
        and not pkc_documents_private.has_team_conflict(d.match_id, d.team_id, user_team)
      )
      or (
        pkc_documents_private.is_authorized_admin(person)
        and not pkc_documents_private.has_team_conflict(d.match_id, d.team_id, user_team)
        and exists (
          select 1 from pkc_documents_private.attachment_access aa
          where aa.doc = d.id and aa.actor = person and aa.revoked_at is null
        )
      )
    )
$$;
revoke all on function pkc_documents_private.can_read_restricted(documents, uuid, text) from public, anon, authenticated;

-- Server-side attachment validation: PII filename guard first, then allowlist,
-- traversal guard, count, decoded size, and base64 format checks.
create or replace function pkc_documents_private.validate_attachments(body jsonb)
returns void language plpgsql immutable set search_path = pg_catalog as $$
declare
  bucket text;
  items jsonb;
  item jsonb;
  fname text;
  ext text;
  b64 text;
  approx_bytes bigint;
  total_bytes bigint := 0;
  allowed_exts constant text[] := array['png','jpg','jpeg','webp','pdf','txt','csv','log'];
begin
  if jsonb_typeof(body) is distinct from 'object' then return; end if;
  foreach bucket in array array['attachments','restricted_attachments'] loop
    if not (body ? bucket) then continue; end if;
    items := body -> bucket;
    if jsonb_typeof(items) is distinct from 'array' then
      raise exception '附件列表格式无效';
    end if;
    if jsonb_array_length(items) > 5 then
      raise exception '每类附件最多上传 5 个文件';
    end if;
    for item in select value from jsonb_array_elements(items) loop
      if jsonb_typeof(item) is distinct from 'object' then
        raise exception '附件项格式无效';
      end if;
      fname := coalesce(item->>'name', '');
      if fname ~* '学生证|student[ _-]?(card|id)|身份证|名册|证件' then
        raise exception '身份材料不得上传至文书';
      end if;
      if btrim(fname) = '' or length(fname) > 120 or fname ~ '[/\\]' or fname ~ '\.\.' or fname ~ '[\x00-\x1f]' then
        raise exception '附件文件名无效';
      end if;
      ext := lower(substring(fname from '\.([A-Za-z0-9]+)$'));
      if ext is null or not (ext = any(allowed_exts)) then
        raise exception '不支持的附件类型：仅允许 png/jpg/jpeg/webp/pdf/txt/csv/log';
      end if;
      if jsonb_typeof(item->'data') is distinct from 'string' then
        raise exception '附件内容格式无效';
      end if;
      b64 := item->>'data';
      if b64 = '' or length(b64) % 4 <> 0 or b64 !~ '^[A-Za-z0-9+/]*={0,2}$' then
        raise exception '附件编码无效';
      end if;
      approx_bytes := (length(b64)::bigint * 3) / 4
        - case when right(b64, 2) = '==' then 2 when right(b64, 1) = '=' then 1 else 0 end;
      if approx_bytes <= 0 or approx_bytes > 2097152 then
        raise exception '单个附件大小超过限制（最大 2 MB）';
      end if;
      total_bytes := total_bytes + approx_bytes;
      if total_bytes > 8388608 then
        raise exception '文书附件总大小超过限制（最大 8 MB）';
      end if;
    end loop;
  end loop;
end
$$;
revoke all on function pkc_documents_private.validate_attachments(jsonb) from public, anon, authenticated;

commit;
