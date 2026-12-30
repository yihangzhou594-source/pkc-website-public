-- Install after official-documents.sql. Season configuration is owned by the tournament office.
begin;
set local search_path=pkc_documents_private,pg_catalog;
create table if not exists season_config(singleton boolean primary key default true check(singleton), season text not null);
insert into season_config values(true,'2026 秋季') on conflict do nothing;
create table if not exists captain_changes(
 doc uuid primary key references documents, version integer not null,season text not null,team_id uuid not null,
 previous_id uuid not null,candidate_id uuid not null,next_match uuid not null references public.tournament_matches,
 reviewer uuid not null,forced_reason text,approved_at timestamptz not null default clock_timestamp(),
 effective_at timestamptz,saibao_confirmed_at timestamptz,saibao_confirmed_by uuid);
create unique index if not exists captain_season_quota on captain_changes(season,team_id) where forced_reason is null;
create unique index if not exists captain_pending_change on captain_changes(team_id) where effective_at is null;
create table if not exists contacts(
 id bigint generated always as identity primary key,team_id text not null,person uuid not null,for_captain uuid not null,
 filed_by uuid not null,reason text not null,recorded_at timestamptz not null default clock_timestamp(),
 ended_at timestamptz,ended_by uuid,end_reason text);
create unique index if not exists active_team_contact on contacts(team_id) where ended_at is null;

create or replace function roster(team_key text) returns jsonb language sql stable set search_path=pg_catalog as $$
 select j->'members' from public.get_public_teams() t cross join lateral jsonb_array_elements(
  case jsonb_typeof(to_jsonb(t)) when 'array' then to_jsonb(t) else jsonb_build_array(to_jsonb(t)) end) j where coalesce(j->>'team_id',j->>'id')=team_key
$$;
create or replace function active_contact(team_key text) returns uuid language sql stable set search_path=pg_catalog,pkc_documents_private as $$
 select c.person from contacts c where team_id=team_key and ended_at is null and for_captain=captain_for(team_key)
 and exists(select from jsonb_array_elements(roster(team_key)) m where m->>'user_id'=c.person::text)
$$;
create or replace function save_contact(team_key text,person_id uuid,acting uuid,why text,restore boolean)
returns void language plpgsql set search_path=pg_catalog,pkc_documents_private as $$
declare current_captain uuid:=captain_for(team_key);
begin
 if current_captain is null or nullif(trim(why),'') is null then raise exception '请核验本队队长并填写备案依据'; end if;
 perform pg_advisory_xact_lock(hashtextextended(team_key,0));
 if restore then
  update contacts set ended_at=clock_timestamp(),ended_by=acting,end_reason=why where team_id=team_key and ended_at is null;
 else
  if person_id=current_captain or not exists(select from jsonb_array_elements(roster(team_key)) m where m->>'user_id'=person_id::text) then raise exception '联络人须为本队其他报名成员'; end if;
  if active_contact(team_key)=person_id then return; end if;
  update contacts set ended_at=clock_timestamp(),ended_by=acting,end_reason='更新备案' where team_id=team_key and ended_at is null;
  insert into contacts(team_id,person,for_captain,filed_by,reason) values(team_key,person_id,current_captain,acting,why);
 end if;
end $$;
create or replace function plan_captain_change(documents_row documents,ver integer,body jsonb,review jsonb)
returns void language plpgsql set search_path=pg_catalog,pkc_documents_private as $$
declare team_key text:=documents_row.team_id; incumbent uuid; nominee uuid:=(body->>'候选人')::uuid;
 next_game uuid; registered jsonb; team_size integer; signatures integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(team_key,0));
 incumbent:=captain_for(team_key);
 registered:=roster(team_key);
 if incumbent is distinct from (body->>'原队长')::uuid or incumbent=nominee or
  not exists(select from jsonb_array_elements(registered) m where m->>'user_id'=nominee::text) then raise exception '队长或候选人资格已变更'; end if;
 if review->'eligibility_checked' is distinct from 'true'::jsonb then raise exception '须具名核验材料属实且候选人未被禁赛或取消资格'; end if;
 select count(*),count(*) filter(where exists(select from events where doc=documents_row.id and version=ver and action='sign' and actor::text=m->>'user_id'))
 into team_size,signatures from jsonb_array_elements(registered) m where m->>'user_id'<>incumbent::text;
 if team_size not in (4,5) or signatures<ceil(team_size*2.0/3) or (body->>'办理通道'='交接' and not exists(
  select from events where doc=documents_row.id and version=ver and action='sign' and actor=incumbent)) then raise exception '当前报名成员有效联署不足'; end if;
 select id into next_game from public.tournament_matches where team_key in (team_one_id::text,team_two_id::text)
  and status='scheduled' and scheduled_at>clock_timestamp() order by scheduled_at,id limit 1 for share;
 if next_game is null or next_game is distinct from (body->>'拟生效场次')::uuid then raise exception '请核对批准后的下一场正式比赛'; end if;
 insert into captain_changes(doc,version,season,team_id,previous_id,candidate_id,next_match,reviewer,forced_reason)
 select documents_row.id,ver,season,team_key::uuid,incumbent,nominee,next_game,auth.uid(),nullif(trim(review->>'forced_reason'),'') from season_config;
exception when unique_violation then raise exception '本季变更额度已用或已有待生效交接';
end $$;

create or replace function apply_due_captains() returns void language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare change captain_changes;
begin
 for change in select c.* from captain_changes c join public.tournament_matches m on m.id=c.next_match
 where c.effective_at is null and c.team_id in (m.team_one_id,m.team_two_id)
 and ((m.status='scheduled' and m.scheduled_at<=clock_timestamp()) or m.status in ('live','in_progress','completed'))
 order by m.scheduled_at,c.doc for update of c skip locked loop
  if not exists(select from jsonb_array_elements(roster(change.team_id::text)) m where m->>'user_id'=change.candidate_id::text) then continue; end if;
  update public.teams set captain_id=change.candidate_id where id=change.team_id and captain_id=change.previous_id;
  if found then
   insert into captains values(change.team_id::text,change.previous_id),(change.team_id::text,change.candidate_id) on conflict do nothing;
   update contacts set ended_at=clock_timestamp(),end_reason='新队长生效' where team_id=change.team_id::text and ended_at is null;
   update captain_changes set effective_at=clock_timestamp() where doc=change.doc;
  end if;
 end loop;
end $$;
create or replace function run_captain_changes() returns trigger language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
begin perform apply_due_captains(); return null; end $$;
create or replace trigger official_match_captains after update of status,scheduled_at on public.tournament_matches for each statement execute function run_captain_changes();
do $$begin
 if to_regprocedure('cron.schedule(text,text,text)') is not null then
  perform cron.schedule('pkc-official-captain-changes','* * * * *','select pkc_documents_private.apply_due_captains()');
 end if;
end $$;
-- Delivery to an acting contact shares the original receipt's timestamp and version.
create or replace function route_contact_receipt() returns trigger language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare key text; substitute uuid; paper documents; m public.tournament_matches;
begin
 if new.recipient='committee' or new.phase like '%_contact' then return null; end if;
 select * into strict paper from documents where id=new.doc;
 if paper.match_id is not null then select * into m from public.tournament_matches where id::text=paper.match_id; end if;
 for key in select distinct t from unnest(array[paper.team_id,m.team_one_id::text,m.team_two_id::text]) t where t is not null loop
  if captain_for(key)::text=new.recipient then
   substitute:=active_contact(key);
   if substitute is not null then
    insert into events values(new.doc,new.version,'send',new.sent_by,substitute,new.sent_at) on conflict do nothing;
    insert into receipts(doc,version,recipient,phase,sent_by,sent_at,due_at)
     values(new.doc,new.version,substitute::text,new.phase||'_contact',new.sent_by,new.sent_at,new.due_at) on conflict do nothing;
   end if;
  end if;
 end loop;
 return null;
end $$;
create or replace trigger official_contact_receipt after insert on receipts for each row execute function route_contact_receipt();
commit;
