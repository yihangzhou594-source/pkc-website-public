-- Install only after official-documents. Empty bindings deny all operations.
begin;
set local search_path=pkc_documents_private,pg_catalog;
create table op_binding(
 mid uuid primary key, team_a uuid not null, team_b uuid not null, kickoff timestamptz not null,
 bo int not null check(bo in (3,5,7)), captain_a uuid not null, captain_b uuid not null, actors jsonb not null, conflicts text[] not null default '{}',
 panel text[] not null, enabled boolean default false, check(team_a<>team_b)
);
create table op_sheet(mid uuid primary key references op_binding, binding jsonb not null,
 rev int not null default 0, state jsonb not null default '{"game":0,"A":0,"B":0,"phase":"准备","ref":"裁判","signed":[],"lines":{},"arrived":{},"checked":{},"eligible":{},"consent":{},"games":[],"notices":[],"counts":{},"minutes":{}}');
create table op_log(mid uuid references op_sheet, rev int, actor uuid not null, tag text not null,
 action text not null, data jsonb not null, stamp timestamptz not null,primary key(mid,rev));
create table staff_file(id uuid primary key default gen_random_uuid(),mid uuid references op_binding,
 binding jsonb not null, subject text not null, panel text[] not null, rev int not null default 0,
 state jsonb not null default '{"stage":"报告","votes":[],"round":1}');
create table staff_log(id uuid references staff_file, rev int, actor uuid not null, tag text not null,
 action text not null, data jsonb not null, stamp timestamptz not null, primary key(id,rev));
create table op_summary(mid uuid,rev int,kind text,side text,at_time timestamptz,primary key(mid,rev));
revoke all on op_binding,op_sheet,op_log,staff_file,staff_log,op_summary from public,anon,authenticated;
create function op_delay(delta interval) returns text language sql immutable set search_path=pg_catalog as $$
 select case when delta>=interval '30 min' then '核查弃权条件' when delta>=interval '15 min' then '首局扣 5 Ban'
 when delta>=interval '5 min' then '超时，普通改期关闭' else '未达处罚档' end $$;
revoke all on function op_delay(interval) from public,anon,authenticated;
create function public.pkc_ops_public() returns jsonb language sql security definer stable
set search_path=pg_catalog,pkc_documents_private as $$
select coalesce(jsonb_agg(jsonb_build_object('match_code',m.match_code,'rev',s.rev,'kind',s.kind,'side',s.side,'at_time',s.at_time) order by s.at_time desc),'[]') from op_summary s join public.tournament_matches m on m.id=s.mid $$;
revoke all on function public.pkc_ops_public() from public;
grant execute on function public.pkc_ops_public() to anon,authenticated;

create function public.pkc_operations(p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pkc_documents_private as $$
declare
 u uuid:=auth.uid(); a text:=p_action; d jsonb:=coalesce(p_payload->'data','{}');
 m uuid:=(p_payload->>'match')::uuid; b op_binding; q op_sheet; f staff_file;
 who text; side text; cap boolean:=false; ref boolean; staff boolean; player boolean;
 now_at timestamptz; s jsonb; v int:=(p_payload->>'version')::int;
 t text:=d->>'side'; p text:=d->>'player'; k text:=d->>'kind'; j jsonb;
 val text:=d->>'value'; x text; n int; z jsonb; panelist boolean; members text[];
begin
 if u is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false then raise exception '请登录';end if;
 if a='list' then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',o.mid,'code',g.match_code)),'[]')
 from op_binding o join public.tournament_matches g on g.id=o.mid
 where o.enabled and o.actors ? u::text and not (o.actors->>u::text=any(o.conflicts)) and not pkc_documents_private.is_recused_for(null,o.mid::text,u));end if;
 select * into strict b from op_binding where mid=m and enabled for update;
 who:=b.actors->>u::text;
 if who is null or who=any(b.conflicts) or pkc_documents_private.is_recused_for(null,m::text,u) then raise exception '未授权或已回避';end if;
 perform 1 from public.tournament_matches where id=m and team_one_id=b.team_a and team_two_id=b.team_b
 and scheduled_at=b.kickoff and best_of=b.bo and status='scheduled' for share;
 if not found then raise exception '场次已变更';end if;
 select * into strict q from op_sheet where mid=m for update;
 if (select count(distinct e.value) from jsonb_each_text(b.actors) e)<>(select count(*) from jsonb_each_text(b.actors))
 or exists(select from unnest(b.panel) r where r not in ('主席','复核','委员','回避') or not exists(select from jsonb_each_text(b.actors) e where e.value=r))
 then raise exception '须先核实唯一角色及委员范围';end if;
 if q.binding<>to_jsonb(b) then raise exception '授权变更，需重新复核';end if;
 if a='rebuildBinding' then
  if who<>'主席' or not pkc_documents_private.is_chair(u) or v is distinct from q.rev or coalesce((q.state->>'game')::int,0)<>0 or q.state->>'phase' not in ('准备','局间') or coalesce(length(trim(val)),0) not between 1 and 220 then raise exception '仅主席可于赛前填写依据重建当前签认';end if;
  if not (b.actors ? captain_for(b.team_a::text)::text and b.actors ? captain_for(b.team_b::text)::text) or b.actors->>captain_for(b.team_a::text)::text !~ '^A[0-9]+$' or b.actors->>captain_for(b.team_b::text)::text !~ '^B[0-9]+$' then raise exception '新任队长须属于现有授权名单';end if;
  j:=to_jsonb(b);update op_binding set captain_a=captain_for(team_a::text),captain_b=captain_for(team_b::text) where mid=m returning * into b;
  insert into binding_rebuilds(mid,actor,previous_binding,new_binding,reason) values(m,u,j,to_jsonb(b),val);
  update staff_file set binding=to_jsonb(b) where mid=m and binding=j;
  update op_sheet set binding=to_jsonb(b),state=(state-'checkin'-'brief')||'{"phase":"准备","signed":[]}'::jsonb,rev=rev+1 where mid=m;
  insert into op_log values(m,q.rev+1,u,who,a,jsonb_build_object('value',val),clock_timestamp());return jsonb_build_object('version',q.rev+1);
 end if;
 -- A changed captain cannot inherit the previous captain's lineup approval.
 perform 1 from public.teams where id in (b.team_a,b.team_b) order by id for share;
 if captain_for(b.team_a::text) is distinct from b.captain_a or captain_for(b.team_b::text) is distinct from b.captain_b
 or b.captain_a=b.captain_b or b.actors->>b.captain_a::text !~ '^A[0-9]+$' or b.actors->>b.captain_b::text !~ '^B[0-9]+$'
 or not (b.actors?&array[b.captain_a::text,b.captain_b::text]) then raise exception '队长变更，须重建签认';end if;
 if exists(select from jsonb_each_text(b.actors) slot where slot.value ~ '^[AB][0-9]+$'
  and not exists(select from public.get_public_teams() team_row cross join lateral jsonb_array_elements(
    case jsonb_typeof(to_jsonb(team_row)) when 'array' then to_jsonb(team_row) else jsonb_build_array(to_jsonb(team_row)) end) team
   cross join lateral jsonb_array_elements(team->'members') member
   where coalesce(team->>'id',team->>'team_id')=case left(slot.value,1) when 'A' then b.team_a::text else b.team_b::text end
    and member->>'user_id'=slot.key)) then raise exception '参赛名单变更，须重建签认';end if;
 now_at:=clock_timestamp();s:=q.state;
 player:=who ~ '^[AB][0-9]+$';side:=left(who,1);
 staff:=who in ('主席','复核','裁判','替代','核验','委员');
 ref:=who=s->>'ref';
 if player then
  if public.get_my_team_dashboard()->>'team_id' is distinct from
   (case side when 'A' then b.team_a else b.team_b end)::text then raise exception '队伍变更'; end if;
  cap:=exists(select from public.teams where id=case side when 'A' then b.team_a else b.team_b end and captain_id=u);
 elsif not staff or public.get_my_team_dashboard()->>'team_id' in (b.team_a::text,b.team_b::text) then
  raise exception '须回避';end if;
 if jsonb_typeof(d)<>'object' or length(d::text)>1200 or
 (p_payload-array['match','version','data','case','confirmed'])<>'{}' then raise exception '不支持的字段';end if;

 if a in ('sign','checkin','penalty','review','approve','recheck','staffVote','ack') and p_payload->'confirmed' is distinct from 'true'::jsonb then raise exception '请勾选本人确认';end if;
 if a='staffList' then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'rev',h.rev,
 'state',case when who=any(h.panel) or who=h.state->>'handler' then h.state
 else jsonb_strip_nulls(jsonb_build_object('facts',h.state->'facts','basis',h.state->'basis','notified',h.state->'notified',
 'statement',h.state->'statement','notice',h.state->'notice','appeal',h.state->'appeal','final',h.state->'final')) end,
 'subject',h.subject,'panel',case when who=any(h.panel) then to_jsonb(h.panel) end,
 'history',case when who=any(h.panel) then (select jsonb_agg(jsonb_build_array(l.rev,l.stamp,l.tag,l.action,l.data) order by l.rev) from staff_log l where l.id=h.id) end)),'[]')
 from staff_file h where h.mid=m and h.binding=q.binding and
 (who=any(h.panel) or who=h.state->>'handler' or (who=h.subject and h.state?'notified')));end if;
 if a like 'staff%' then
 if d-array['subject','facts','basis','kind','value']<>'{}' or exists(select from jsonb_each(d) e where jsonb_typeof(e.value)<>'string') or exists(select from jsonb_each_text(d) e where e.value is null or length(trim(e.value)) not between 1 and 220
 or e.value ~ '(https?:|[0-9]{7}|@|学生证|微信|UID)') then raise exception '仅填脱敏事实和条款';end if;
 if a='staffReport' then
  if not (staff or cap) or p_payload?'case' or v is distinct from q.rev or d-array['subject','facts']<>'{}' or not d?&array['subject','facts']
  or d->>'subject' not in ('裁判','替代','复核','核验','委员') or who=d->>'subject' or d->>'subject'=any(b.conflicts)
  or not exists(select from jsonb_each_text(b.actors) e where e.value=d->>'subject')
  then raise exception '无效报告或须线下回避'; end if;
  members:=array(select distinct r from unnest(b.panel) r where r<>d->>'subject' and r<>who and r<>all(b.conflicts) order by r);
  if cardinality(members)<2 or not '主席'=any(members) or exists(select from staff_file h where h.mid=m and h.subject=d->>'subject' and h.state->>'report'=d->>'facts')
  then raise exception '重复、主席回避或人数不足';end if;
  insert into staff_file(mid,binding,subject,panel) values(m,q.binding,d->>'subject',members) returning * into f;
  j:=f.state||jsonb_build_object('report',d->>'facts','received',now_at);
 else
  select * into strict f from staff_file where id=(p_payload->>'case')::uuid and mid=m and binding=q.binding for update;
  if f.rev is distinct from v then raise exception '案件版本已失效';end if;
  panelist:=who=any(f.panel);j:=f.state;x:=j->>'stage';
  if a='staffAssign' and who='主席' and panelist and x='报告' and val=any(f.panel) and val<>'主席' then
    j:=j||jsonb_build_object('handler',val,'stage','调查');
  elsif a='staffNotify' and who=j->>'handler' and x='调查' and d?&array['facts','basis'] then
    j:=j||jsonb_build_object('facts',d->>'facts','basis',d->>'basis','notified',now_at,'stage','陈述');
  elsif a='staffStatement' and who=f.subject and x='陈述' and not j?'statement' and val is not null
   and now_at<=(j->>'notified')::timestamptz+interval '24h' then j:=j||jsonb_build_object('statement',val);
  elsif a='staffPropose' and who=j->>'handler' and ((x='陈述' and (j?'statement' or now_at>(j->>'notified')::timestamptz+interval '24h')) or x='复议')
    and k in ('口头提醒','书面警告','暂停职务','移出组委会','不予处理') and val is not null then
    j:=j||jsonb_build_object('stage','表决','proposal',k,'reason',val,'votes','[]'::jsonb);
  elsif a='staffVote' and panelist and x='表决' and not (j->'votes'?who) and val in ('同意','退回') then
    if val='退回' then j:=j||jsonb_build_object('stage',case when j->>'round'='1' then '陈述' else '复议' end,'votes','[]'::jsonb);
    else
     j:=jsonb_set(j,'{votes}',(j->'votes')||to_jsonb(who));
     if j->'votes'?&f.panel then j:=j||jsonb_build_object('stage','待告知','decided',now_at);end if;
    end if;
  elsif a='staffDeliver' and panelist and who='主席' and x='待告知' then
    j:=j||jsonb_build_object(case when j->>'round'='1' then 'notice' else 'final' end,
    jsonb_build_object('kind',j->'proposal','reason',j->'reason','at',now_at,'late',now_at>(j->>'decided')::timestamptz+interval '24h'),
    'stage',case when j->>'round'='1' then '已告知' else '终局' end);
  elsif a='staffAppeal' and x='已告知' and who=f.subject and val is not null and not j?'appeal'
   and now_at<=(j#>>'{notice,at}')::timestamptz+interval '24h' then
    j:=j||jsonb_build_object('appeal',val,'round',2,'stage','复议','votes','[]'::jsonb);
  elsif a='staffArchive' and who='主席' and panelist and (x='终局' or
   (x='已告知' and now_at>(j#>>'{notice,at}')::timestamptz+interval '24h')) then j:=j||'{"stage":"归档"}'::jsonb;
  else raise exception '无权办理、已处理或期限不符';end if;
 end if;
 insert into staff_log values(f.id,f.rev+1,u,who,a,d,now_at);
 update staff_file set rev=f.rev+1,state=j where id=f.id;
 return jsonb_build_object('id',f.id,'version',f.rev+1);end if;

 if a='view' then
  z:=jsonb_build_object('match',m,'version',q.rev,'who',who,'captain',cap,'now',now_at,'kickoff',b.kickoff,'bo',b.bo,
   'phase',s->'phase','game',s->'game','A',s->'A','B',s->'B','ref',s->'ref',
   'roster',(select jsonb_agg(e.value order by e.value) from jsonb_each_text(b.actors) e where e.value ~ '^[AB][0-9]+$' and (staff or left(e.value,1)=side)),
   'notices',(select coalesce(jsonb_agg(item-'handler'-'reviewer'-'approver'),'[]') from jsonb_array_elements(s->'notices') item where item?'delivered'),
   'history',(select coalesce(jsonb_agg(jsonb_build_array(l.rev,l.stamp,l.tag,l.action,l.data) order by l.rev),'[]') from op_log l where l.mid=m and
    (l.actor=u or staff
    or (player and l.action in ('arrive','line','sign','ack') and l.data->>'side'=side))));
  if player and not cap then z:=z-'notices'||'{"notices":[]}'::jsonb; end if;
  if player then return (z-'history')||jsonb_build_object('line',s->'lines'->side,'confirmed',s->'signed'?side,'consent',s->'consent'->who,
   'eligible',s->'eligible'->who,'arrived',s->'arrived'->side,'checked',s->'checked'->who);end if;
  if staff then z:=z||jsonb_build_object('consent',s->'consent','deletion',s->'deletion');end if;
  if staff then z:=z||jsonb_build_object('eligible',s->'eligible','checked',s->'checked');end if;
  return z||(s-array['consent','eligible','checked','deletion']);end if;
 if v is distinct from q.rev or p_payload?'case' then raise exception '场次版本已失效，请刷新';end if;
 if s->>'phase'='归档' and a not in ('delete','recheck','ack','publish') then raise exception '已归档';end if;
 if d?'side' and coalesce(t,'') not in ('A','B') then raise exception '队伍无效';end if;
 if d?'player' and (p is null or p !~ '^[AB][0-9]+$' or not exists(select from jsonb_each_text(b.actors) e where e.value=p)) then raise exception '非本场成员';end if;
 if d-(case a
 when 'consent' then array['kind','value'] when 'eligibility' then array['kind','player'] when 'verify' then array['kind','player','value']
 when 'correctEligibility' then array['kind','player','reason','confirmed'] when 'correctVerification' then array['kind','player','reason','confirmed']
 when 'delete' then array['value'] when 'recheck' then array['value'] when 'assign' then array['value']
 when 'arrive' then array['side'] when 'line' then array['side','line','value'] when 'sign' then array['side']
 when 'brief' then array['kind','value','room','basis'] when 'pause' then array['kind','side']
 when 'finish' then array['side'] when 'record' then array['side','kind','value']
 when 'penalty' then array['side','kind','value','event','basis'] when 'returnPenalty' then array['event','value'] when 'voidPenalty' then array['event','value'] when 'publish' then array['event']
 when 'ack' then array['event','side'] else array[]::text[] end)<>'{}'
 or exists(select from jsonb_each(d) e where e.key<>'line' and jsonb_typeof(e.value)<>'string')
 or exists(select from jsonb_each_text(d) e where e.value is null or e.value !~ '^[A-Za-z0-9.、，。；！？（）“”‘’ 㐀-鿿:：,"\[\]_-]{1,90}$' or (e.value ~ '[0-9]{7}|https?:|微信|UID|学生证' and not (a='brief' and e.key='value' and val='12345678')))
 then raise exception '仅填代号和标准选项';end if;
 x:=s->>'phase';
 if a='consent' and player and k in ('报名','证件','组队') and val='同意' and not coalesce(s->'consent'->who? k,false) then
   s:=jsonb_set(s,array['consent',who],coalesce(s->'consent'->who,'{}')||jsonb_build_object(k,now_at));
 elsif a='eligibility' and staff and p is not null and k in ('通过','拒绝','补件')
 and s->'consent'->p?&array['报名','证件'] and coalesce(s->'eligible'->>p,'') not in ('通过',k) then
   s:=jsonb_set(s,array['eligible',p],to_jsonb(k));
 elsif a='correctEligibility' and who='主席' and pkc_documents_private.is_chair(u) and x in ('准备','局间')
  and s->'eligible'->>p='通过' and k in ('拒绝','补件') and d->>'confirmed'='确认更正' and coalesce(length(trim(d->>'reason')),0)>0 then
    d:=d||jsonb_build_object('previous','通过','checkedBefore',coalesce(s->'checked'->>p,'未核验'));
    s:=jsonb_set(s,array['eligible',p],to_jsonb(k));
    s:=jsonb_set(s,'{checked}',(s->'checked')-p);
    s:=jsonb_set(s,'{lines}',(s->'lines')-left(p,1))||'{"signed":[]}'::jsonb;
    if (s->>'game')::int=0 then s:=(s-'brief'-'checkin')||'{"phase":"准备"}'::jsonb;end if;
 elsif a='correctVerification' and ref and x in ('准备','局间') and k in ('私密Zoom','线下正本')
  and s->'checked'->>p='本人及赛宝一致' and d->>'confirmed'='确认更正' and coalesce(length(trim(d->>'reason')),0)>0 then
    d:=d||jsonb_build_object('previous','本人及赛宝一致','value','未通过');
    s:=jsonb_set(s,array['checked',p],to_jsonb('未通过'::text));
    s:=jsonb_set(s,'{lines}',(s->'lines')-left(p,1))||'{"signed":[]}'::jsonb;
    if (s->>'game')::int=0 then s:=(s-'brief'-'checkin')||'{"phase":"准备"}'::jsonb;end if;
 elsif a='delete' and staff and x='归档' and (not s?'deletion' or s#>>'{deletion,review}'='待整改') and val='存储链接副本备份缓存已检查' then
   s:=s||jsonb_build_object('deletion',jsonb_build_object('registered',now_at,'by',who));
 elsif a='recheck' and staff and who is distinct from s#>>'{deletion,by}' and s?'deletion' and not s->'deletion'?'review' and val in ('通过','待整改') then
   s:=jsonb_set(s,'{deletion,review}',to_jsonb(val));
 elsif a='assign' and who='主席' and x in ('准备','局间') and val in ('替代','裁判','核验','复核','委员') and val<>s->>'ref'
 and val<>all(b.conflicts) and exists(select from jsonb_each_text(b.actors) e where e.value=val) then
   s:=s||jsonb_build_object('ref',val,'signed','[]'::jsonb);
   if x='准备' then s:=s-'brief';end if;
 elsif a='arrive' and ref and x='准备' and t is not null and not (s->'arrived'?t) then
   s:=jsonb_set(s,array['arrived',t],to_jsonb(now_at));
   d:=d||jsonb_build_object('tier',op_delay(now_at-b.kickoff),'seconds',greatest(0,floor(extract(epoch from now_at-b.kickoff))));
 elsif a='verify' and ref and x in ('准备','局间') and s->'eligible'->>p='通过' and s->'arrived'?left(p,1)
 and k in ('私密Zoom','线下正本') and val in ('本人及赛宝一致','未通过')
 and coalesce(s->'checked'->>p,'') not in ('本人及赛宝一致',val) then
   s:=jsonb_set(s,array['checked',p],to_jsonb(val));
 elsif a='line' and ref and x in ('准备','局间') and t is not null and jsonb_array_length(d->'line')=5
 and s->'lines'->t is distinct from d->'line' and (x='准备' or val='已通知换人') then
   select count(distinct r) into n from jsonb_array_elements_text(d->'line') r
    where left(r,1)=t and s->'checked'->>r='本人及赛宝一致';
   if n<>5 then raise exception '须为本队五名已核验成员';end if;
   s:=jsonb_set(s,array['lines',t],d->'line')||'{"signed":[]}'::jsonb;
   if x='准备' then s:=s-'brief';end if;
 elsif a='sign' and cap and t=side and x in ('准备','局间') and s->'lines'?&array['A','B'] and not (s->'signed'?side) then
   s:=jsonb_set(s,'{signed}',(s->'signed')||to_jsonb(side));
 elsif a='brief' and ref and x='准备' and s->'signed'?&array['A','B'] and val='12345678'
 and k in ('无巅峰','末局巅峰') and d->>'room' in ('线上房间已核对','线下场地已核对') and d?'basis' and not s?'brief' then
   s:=s||jsonb_build_object('brief',d);
 elsif a='checkin' and ref and x='准备' and s?'brief' and s->'signed'?&array['A','B'] then
   s:=s||jsonb_build_object('phase','局间','checkin',now_at);
 elsif a='start' and ref and x='局间' and s->'signed'?&array['A','B'] then
   s:=s||jsonb_build_object('phase','进行中','game',(s->>'game')::int+1,'counts','{}'::jsonb,'minutes','{}'::jsonb,'start',now_at);
 elsif a='pause' and ref and x='进行中' and not s?'pause' and t is not null and k in ('设备','网络','身体','多Ban重置') then
   n:=coalesce((s->'counts'->>t)::int,0);
   if k<>'多Ban重置' then
    if n>=2 then raise exception '暂停次数已满';end if;
    s:=jsonb_set(s,array['counts',t],to_jsonb(n+1));end if;
   s:=s||jsonb_build_object('pause',jsonb_build_object('at',now_at,'side',t,'kind',k));
 elsif a='resume' and ref and x='进行中' and s?'pause' then
   t:=s#>>'{pause,side}';
   n:=ceil(extract(epoch from now_at-(s#>>'{pause,at}')::timestamptz));
   if s#>>'{pause,kind}'<>'多Ban重置' then
    s:=jsonb_set(s,array['minutes',t],to_jsonb(coalesce((s->'minutes'->>t)::int,0)+n));
   end if;
   d:=jsonb_build_object('side',t,'seconds',n,'over',n>300 and s#>>'{pause,kind}'<>'多Ban重置');s:=s-'pause';
 elsif a='record' and ref and k in ('掉线','重赛','BP重置','提醒','值班','迟到处理','现场时间卡')
 and val is not null and (x='进行中' or k in ('值班','迟到处理','现场时间卡','提醒')) then
   if exists(select from op_log l where l.mid=m and l.action=a and l.data=d||jsonb_build_object('game',s->'game')) then raise exception '重复记录';end if;
   d:=d||jsonb_build_object('game',s->'game');
 elsif a='finish' and ref and x='进行中' and not s?'pause' and t is not null then
   n:=(s->>t)::int+1;
   s:=s||jsonb_build_object(t,n,'phase',case when n>b.bo/2 then '待归档' else '局间' end,
   'games',(s->'games')||jsonb_build_object('game',s->'game','lines',s->'lines','start',s->'start','end',now_at,'win',t,'seconds',s->'minutes'));
 elsif a='archive' and ref and x='待归档' and s?'checkin' and not s?'pending' and not s?'pause' then
   s:=s||'{"phase":"归档"}'::jsonb;
 elsif a='penalty' and ref and not s?'pending' and k in ('黄牌','红牌','禁赛') and t is not null
 and d?&array['basis','event','value'] and d->>'basis' ~ '^[0-9]+([.][0-9]+)+$'
 and not exists(select from jsonb_array_elements(s->'notices') r where r->>'event'=d->>'event') then
   s:=s||jsonb_build_object('pending',jsonb_build_object('kind',k,'side',t,'basis',d->>'basis','event',d->>'event','scope',val,'handler',who));
 elsif a in ('returnPenalty','voidPenalty') and s?'pending' and d->>'event'=s->'pending'->>'event' and coalesce(length(trim(val)),0)>0 and ((a='returnPenalty' and staff and (who='主席' or who<>s->'pending'->>'handler') and not s->'pending'?'approver') or (a='voidPenalty' and who='主席' and not s->'pending'?'approver')) then
   s:=(s-'pending')||jsonb_build_object('returned_penalties',coalesce(s->'returned_penalties','[]'::jsonb)||((s->'pending')||jsonb_build_object('disposition',a,'reason',val,'by',who,'at',now_at)));
 elsif a='review' and staff and who<>'主席' and s?'pending' and who is distinct from s->'pending'->>'handler' and not s->'pending'?'reviewer' then
   s:=jsonb_set(s,'{pending,reviewer}',to_jsonb(who));
 elsif a='approve' and who='主席' and s->'pending'?'reviewer' and not s->'pending'?'approver' then
   s:=jsonb_set(s,'{pending,approver}',to_jsonb(who));
 elsif a='deliver' and who='主席' and s->'pending'?'approver' then
   if (select count(distinct captain_id) from public.teams where id in (b.team_a,b.team_b)
   and left(b.actors->>captain_id::text,1)=case id when b.team_a then 'A' else 'B' end)<>2 then raise exception '双方收件人未确定';end if;
   s:=jsonb_set(s-'pending','{notices}',(s->'notices')||((s->'pending')||jsonb_build_object('delivered',now_at,'ack','[]'::jsonb,'number',v+1)));
 elsif a in ('publish','ack') and d->>'event' ~ '^[0-9]+$' then
   n:=(d->>'event')::int; j:=s->'notices'->n;
   if j is null then raise exception '文书不存在';end if;
   if a='publish' and who='主席' and j?'approver' and not j?'published' then
     insert into op_summary values(m,(j->>'number')::int,j->>'kind',j->>'side',now_at);
     j:=j||jsonb_build_object('published',now_at);
   elsif a='ack' and cap and side=t and not j->'ack'?side then
     j:=jsonb_set(j,'{ack}',(j->'ack')||to_jsonb(side));
   else raise exception '重复或未授权';end if;
   s:=jsonb_set(s,array['notices',n::text],j);
 else raise exception '无权办理、重复或前置条件未满足';end if;
 insert into op_log values(m,v+1,u,who,a,d,now_at);
 update op_sheet set state=s,rev=v+1 where mid=m;
 return jsonb_build_object('version',v+1,'at',now_at);
end $$;
revoke all on function public.pkc_operations(text,jsonb) from public,anon;
grant execute on function public.pkc_operations(text,jsonb) to authenticated;
commit;
