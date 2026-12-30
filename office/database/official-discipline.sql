-- Filing and review signatures bind to the current document version. The final
-- sign-off runs in the same transaction as approval and delivery.
begin;
create table if not exists pkc_documents_private.discipline_signatures(
 doc uuid not null, version integer not null, stage text not null check(stage in ('handle','review','authorize')),
 signer uuid not null, notation text not null, signed_at timestamptz not null default clock_timestamp(),
 primary key(doc,version,stage),foreign key(doc,version) references pkc_documents_private.versions
);
create or replace function public.pkc_discipline(p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare d documents; info jsonb; ver integer:=(p_payload->>'version')::integer; note text:=trim(p_payload->>'notation'); u uuid:=auth.uid(); next_step text;
begin
 select * into strict d from documents where id=(p_payload->>'id')::uuid for update;
 info:=public.pkc_documents('detail',p_payload);
 if d.kind not in ('violation','decision') then raise exception '该文书不适用纪律签认'; end if;
 if (info->'permissions'->>'admin')::boolean is not true then raise exception '无权查看内部纪律签认';end if;
 select stage into next_step from unnest(array['handle','review','authorize']) with ordinality as s(stage,n)
 where not exists(select from discipline_signatures ds where ds.doc=d.id and ds.version=ver and ds.stage=s.stage)
 order by n limit 1;
 if p_action='view' then
  return jsonb_build_object('next',next_step,'can_sign',coalesce((info->'permissions'->>'admin')::boolean,false) and d.state='submitted' and ver=d.version and (next_step<>'authorize' or pkc_documents_private.is_chair(u)) and not exists(select from discipline_signatures ds where ds.doc=d.id and ds.version=ver and ds.signer=u),
   'records',coalesce((select jsonb_agg(to_jsonb(ds) order by signed_at) from discipline_signatures ds where doc=d.id and version=ver),'[]'::jsonb));
 end if;
 if ver is distinct from d.version then raise exception '文书已更新，请刷新'; end if;
 if p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人签认';end if;
 if (info->'permissions'->>'admin')::boolean is not true or d.state<>'submitted' then raise exception '当前人员或文书状态不能签认'; end if;
 if p_action='authorize' and not pkc_documents_private.is_chair(u) then raise exception '须由主席批准';end if;
 if p_action is distinct from next_step or next_step is null then raise exception '签名顺序已更新，请刷新'; end if;
 if coalesce(length(note),0)>120 then raise exception '处理意见最多120字'; end if;
 note:=coalesce(nullif(note,''),'本人已阅读并确认');
 if exists(select from discipline_signatures ds where ds.doc=d.id and ds.version=ver and ds.signer=u) then
  raise exception '须由不同人员分别签认';
 end if;
 insert into discipline_signatures(doc,version,stage,signer,notation) values(d.id,ver,next_step,u,note);
 if next_step='authorize' then perform public.pkc_documents('approve',p_payload); end if;
 return jsonb_build_object('id',d.id,'version',ver);
end $$;
revoke all on function public.pkc_discipline(text,jsonb) from public,anon;
grant execute on function public.pkc_discipline(text,jsonb) to authenticated;

create or replace function pkc_result_private.apply_written_ruling(doc uuid,ver integer,match_key text,body jsonb)
returns void language plpgsql set search_path=pg_catalog as $$
begin
 if (select count(*) from pkc_documents_private.discipline_signatures ds where ds.doc=apply_written_ruling.doc and ds.version=ver)<>3 then
  raise exception '请依次完成经办、纪律复核及负责人签名';
 end if;
 if body->>'执行方式' is distinct from '仅书面决定' then
   if to_regprocedure('pkc_result_private.apply_competitive_ruling(uuid,integer,text,jsonb)') is null then
    raise exception '竞技处置未写入，本次批准未提交' using errcode='55000';
   end if;
   perform pkc_result_private.apply_competitive_ruling(doc,ver,match_key,body);
 end if;
end $$;
create or replace function pkc_result_private.apply_ruling(uuid,integer,text,jsonb) returns void
language sql set search_path=pg_catalog as $$select pkc_result_private.apply_written_ruling($1,$2,$3,$4)$$;
create or replace function pkc_result_private.apply_sanction(uuid,integer,text,jsonb) returns void
language sql set search_path=pg_catalog as $$select pkc_result_private.apply_written_ruling($1,$2,$3,$4)$$;
commit;
