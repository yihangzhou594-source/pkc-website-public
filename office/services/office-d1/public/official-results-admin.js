(() => {
 'use strict';
 const en=()=>window.pkcLanguage?.get?.()==='en';
 const L=(zh,english)=>en()?english:zh;
 const node=(parent,tag,text='',cls='')=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.append(e);return e};
 const bindLabel=(el,render)=>{if(window.pkcLanguage?.bindText)return window.pkcLanguage.bindText(el,render);el.textContent=render();return el;};
 const field=(parent,label,type='text',value='')=>{const l=node(parent,'label','', 'field');node(l,'span',label);const e=node(l,type==='select'?'select':'input');if(type!=='select')e.type=type;if(type==='checkbox')e.checked=!!value;else e.value=value;return e};
 const options=(select,items,current='')=>{select.replaceChildren();for(const [v,t] of items){const o=node(select,'option',t);o.value=v;}select.value=String(current);return select};
 const submit=(parent,label)=>{const b=node(parent,'button',label,'primary');b.type='submit';return b};
 const panel=(root,label,help='')=>{const p=node(root,'section','','panel');node(p,'h2',label);if(help)node(p,'p',help,'help');return p};
 const table=(p,header,rows)=>{const wrap=node(p,'div','','table-wrap');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',L('排名表','Standings table'));const t=node(wrap,'table');const head=node(node(t,'thead'),'tr');header.forEach(h=>{const th=node(head,'th',h);th.scope='col'});const b=node(t,'tbody');rows.forEach(r=>{const tr=node(b,'tr');r.forEach(v=>node(tr,'td',String(v??'—')))});return t};
 const outcome=o=>({a_win:L('A 获胜','A wins'),b_win:L('B 获胜','B wins'),double_forfeit:L('双弃权','Double forfeit'),void:L('取消','Void')})[o]||'—';
 const forfeitLabel=m=>m.standings_effect==='single_forfeit'&&['a_win','b_win'].includes(m.outcome)?L(' · 单方弃权（裁决比分）',' · Single forfeit (official score)'):'';
 const blocker=k=>({fixtures_incomplete:L('对阵不全或轮次冲突','Fixtures incomplete or rounds conflict'),results_pending:L('赛果尚未全部确认或来源待复核','Results awaiting verification'),swiss_rematch_review:L('瑞士轮重复对手需复核','Swiss rematch requires review'),ruling_format_conflict:L('裁决和赛制不符','Ruling conflicts with format'),stage_assignment_changed:L('存在不属于已设分组的场次','Fixture outside configured group'),roster_changed:L('正式名册已变更','Official roster changed'),source_qualification_changed:L('前置晋级失效','Previous advancement stale'),void_review:L('取消场次需单独复核','Cancelled match requires review'),knockout_no_winner:L('最终淘汰赛双弃权需正式复核','Final knockout double-forfeit requires formal review')})[k]||L('需主席复核','Chair review needed');
 window.pkcOfficialResultsLabel=()=>L('正式赛果与晋级','Official Results');
 window.pkcOfficialResultsAdmin=async ({view,api,notify,showError,reload,openMatchDraft})=>{
  let busy=false;view.classList.add('official-results');
  function intact(){return view.isConnected;}
  function bind(form,fn){
   form.addEventListener('submit',async e=>{e.preventDefault();if(!intact()||busy)return;busy=true;const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
    try{await api('/api/official-results',fn());if(intact()){notify(L('已记录正式批准。','Official approval recorded.'));reload();}}catch(e){if(intact())showError(e);}finally{if(intact())buttons.forEach(b=>b.disabled=false);busy=false;}
   });
  }
  const header=node(view,'header','','intro');node(header,'h1',window.pkcOfficialResultsLabel());node(header,'p',L('比赛官方赛果、排名与晋级，独立于竞猜积分。只有经核对的 Live 赛果或生效正式裁决可批准。','Official tournament outcomes, standings and advancement are separate from prediction points. Only verified Live results or effective formal rulings can be approved.'));
  const finish=window.pkcInitialLoading?.(view,'正在读取正式赛果…','Loading official results…')||(()=>{});
  let data;try{data=await api('/api/official-results');if(!intact())return;if(!Array.isArray(data?.matches)||!Array.isArray(data?.teams)||!Array.isArray(data?.stages))throw new Error(L('正式赛果响应异常。','Invalid official results response.'));}catch(e){if(intact())showError(e);return;}finally{finish();}
  const teams=data.teams,teamNames=new Map(teams.map(t=>[t.id,t.name]));
  const matches=panel(view,L('正式赛果审核','Official result review'),L('确认后追加不可变版本。Live 更正待决时不能批准；不会修改竞猜钱包或正式赛程。','Confirmation appends an immutable revision. Pending Live corrections block approval. Wallet and published fixtures are not changed.'));
  if(!data.matches.length)node(matches,'p',L('暂无本届比赛。','No current-season matches.'),'empty');
  const actionable=data.matches.filter(m=>m.candidate&&!m.fresh);
  const blocked=data.matches.filter(m=>!m.candidate&&m.review_pending);
  const routine=data.matches.filter(m=>(!m.candidate||m.fresh)&&!blocked.includes(m));
  if(data.matches.length)bindLabel(node(matches,'p','','meta'),()=>L('待批准 '+actionable.length+' 场 · 待复核 '+blocked.length+' 场 · 其他 '+routine.length+' 场','Awaiting approval: '+actionable.length+' · Under review: '+blocked.length+' · Other: '+routine.length));
  // Routine records remain available but no longer bury decisions and stage work.
  const history=node(matches,'details');bindLabel(node(history,'summary'),()=>L('其他场次与已确认赛果（'+routine.length+'）','Other fixtures and confirmed results ('+routine.length+')'));history.hidden=!routine.length;
  for(const m of [...actionable,...blocked,...routine]){
   const entry=node((m.candidate&&!m.fresh)||blocked.includes(m)?matches:history,'article','','panel');node(entry,'h3',[m.code,m.stage,m.team_a_name+' — '+m.team_b_name].join(' · '));node(entry,'p',m.official?L('已确认：','Confirmed: ')+[m.official.score_a,m.official.score_b].join(' : ')+' · '+outcome(m.official.outcome)+forfeitLabel(m.official)+(m.fresh?'':L(' · 来源待复核',' · Source under review')):L('未确认赛果','No official result yet'),'meta');
   if(!m.candidate){node(entry,'p',m.review_pending?L('赛果或裁决尚待处理。','Pending result or ruling review.'):L('等待可验证赛果。','Awaiting verified result.'),'help');continue;}
   if(m.fresh){node(entry,'p',L('此版本已批准。','Current source approved.'),'meta');continue;}
   const c=m.candidate;node(entry,'p',L('候选：','Candidate: ')+c.score_a+' : '+c.score_b+' · '+outcome(c.outcome)+forfeitLabel(c)+' · '+(c.source_kind==='live'?'Live':L('正式裁决','Formal ruling')));
   const f=node(entry,'form');const reason=field(f,L('审批核对依据/更正理由','Review reference or correction reason'));reason.required=true;reason.maxLength=200;
   const ack=field(f,L('已核对比赛、双方及候选版本','I checked the fixture, sides and candidate revision'),'checkbox');ack.required=true;
   submit(f,L(m.official?'确认更正赛果':'确认正式赛果',m.official?'Confirm correction':'Approve official result'));
   bind(f,()=>({action:'approve',match_id:m.id,match_version:m.match_version,release_revision:m.release_revision,official_revision:m.official_revision,source_kind:c.source_kind,source_revision:c.source_revision,source_ref:c.source_ref,reason:reason.value,confirmed:ack.checked}));
  }
  matches.append(history);
  const settings=node(view,'details');settings.open=!data.stages.length;bindLabel(node(settings,'summary'),()=>L('设置阶段规则与分组','Configure stage rules and groups'));
  const configPanel=panel(settings,L('阶段规则与分组','Stage rules and groups'),L('明确赛制及排名规则后才能确认晋级。瑞士/淘汰阶段不自动补轮空、补赛或指定对手。','Set format and ranking rules before advancement. Swiss or knockout stages never infer byes, replay or opponents.'));
  const formatNames=[['groups',L('小组单循环','Group round robin')],['swiss','Swiss'],['knockout',L('淘汰赛（单轮）','Knockout (single round)')]];
  const forms=[['',L('新增规则','New rules')],...data.stages.map(a=>[a.config.stage,a.config.stage])];
  const existing=options(field(configPanel,L('选择阶段','Select stage'),'select'),forms);
  const holder=node(configPanel,'div');
  function renderConfig(){
   holder.replaceChildren();const saved=data.stages.find(a=>a.config.stage===existing.value),cfg=saved?.config;
   const f=node(holder,'form');const stage=field(f,L('阶段名称（与排期完全一致）','Stage name (same as schedule)'),'text',cfg?.stage||'');stage.required=true;stage.maxLength=40;if(saved)stage.readOnly=true;
   const format=options(field(f,L('赛制','Format'),'select'),formatNames,cfg?.format||'groups');
   const terminal=field(f,L('最终阶段：只确认排名、不生成下一轮','Final stage: confirm rankings only'),'checkbox',cfg?.terminal||false);
   const rounds=field(f,L('预期轮次数（瑞士/淘汰赛）','Expected round count (Swiss/knockout)'),'number',cfg?.rounds||1);rounds.min=1;rounds.max=20;rounds.required=true;
   const win=field(f,L('获胜比赛积分','Win standings points'),'number',cfg?.win_points??'');win.min=0;win.max=30;win.required=true;
   const loss=field(f,L('负场比赛积分','Loss standings points'),'number',cfg?.loss_points??'');loss.min=-30;loss.max=30;loss.required=true;
   const orderValues=[['points',L('积分（其他同分人工选择）','Points (manual ties)')],['points,wins',L('积分 → 胜场','Points → wins')],['points,game_diff,game_wins',L('积分 → 净胜小局 → 小局获胜','Points → game difference → games won')],['points,wins,game_diff,game_wins',L('积分 → 胜场 → 净胜小局 → 小局获胜','Points → wins → difference → games won')]];
   const savedOrder=cfg?.criteria?.join(',')||'';if(savedOrder&&!orderValues.some(o=>o[0]===savedOrder))orderValues.push([savedOrder,savedOrder]);
   const criteria=options(field(f,L('排名规则（请明确选择）','Ranking rules (choose explicitly)'),'select'),[['',L('请选择','Select…')],...orderValues],savedOrder);criteria.required=true;
   node(f,'h3',L('参赛队伍与小组','Teams and groups'));node(f,'p',L('全部本届队伍默认未分配。已确认晋级阶段可只纳入唯一有效的前置晋级队伍。非小组赛请选第 1 组。','Teams start unassigned. A later stage may include only one valid previous qualifier set. Non-group stages use group 1.'),'help');
   const teamInputs=teams.map(t=>{const group=(cfg?.pools||[]).findIndex(p=>p.teams.includes(t.id))+1;return [t.id,options(field(f,t.name,'select'),[['0',L('不纳入','Not included')],...Array.from({length:10},(_,i)=>[i+1,L('第 '+(i+1)+' 组','Group '+(i+1))])],group)]});
   const quotas=Array.from({length:10},(_,i)=>{const matching=cfg?.pools?.[i];const input=field(f,L('第 '+(i+1)+' 组晋级名额','Group '+(i+1)+' qualifiers'),'number',matching?.qualify??'');input.min=0;input.max=20;return input});
   const byeBox=node(f,'section','','panel');node(byeBox,'h3',L('显式轮空规则（如适用）','Explicit bye policy (if applicable)'));
   node(byeBox,'p',L('仅瑞士/淘汰赛奇数队伍使用。轮空队伍由主席明确选择，不生成虚构场次；轮空积分及胜场处理必须明确。','Only for odd Swiss/knockout rosters. The chair chooses a bye explicitly; no fictitious fixture. State bye points and win treatment.'),'help');
   const byePts=field(byeBox,L('轮空积分','Bye points'),'number',cfg?.bye_points??'');byePts.min=0;byePts.max=30;
   const byeWin=options(field(byeBox,L('轮空是否计胜场','Does the bye count as a win?'),'select'),[['',L('请选择','Select')],['yes',L('是','Yes')],['no',L('否','No')]],cfg?.byes?.length?(cfg.bye_counts_win?'yes':'no'):'');
   const byeList=node(byeBox,'div'),byeRows=[];
   function addBye(value={}){const r=node(byeList,'div','','row');const round=field(r,L('实际轮次','Round number'),'number',value.round||'');round.min=1;round.max=50;round.required=true;const team=options(field(r,L('轮空队伍','Bye team'),'select'),[['',L('请选择','Select')],...teams.map(t=>[t.id,t.name])],value.team_id||'');team.required=true;const item={round,team};byeRows.push(item);const remove=node(r,'button',L('删除轮空记录','Remove bye'));remove.type='button';remove.addEventListener('click',()=>{byeRows.splice(byeRows.indexOf(item),1);r.remove()});}
   for(const bye of cfg?.byes||[])addBye(bye);const plus=node(byeBox,'button',L('新增轮空记录','Add bye'));plus.type='button';plus.addEventListener('click',()=>{if(byeRows.length<20)addBye()});
   const ack=field(f,L('确认分组、比赛积分与晋级名额','Confirm groups, standings points and qualification count'),'checkbox');ack.required=true;
   submit(f,L('保存规则版本','Save rules revision'));
   bind(f,()=>{const groups=new Map();for(const [id,g] of teamInputs){const i=Number(g.value);if(i){if(!groups.has(i))groups.set(i,[]);groups.get(i).push(id);}}
    if([...groups.keys()].sort((a,b)=>a-b).some((n,i)=>n!==i+1))throw new Error(L('请选择连续的小组编号。','Choose consecutive group numbers.'));
    if(byeRows.length&&(!byePts.value||!byeWin.value))throw new Error(L('请明确轮空积分和胜场处理。','Specify bye points and win treatment.'));
    return {action:'stage',revision:saved?.revision||0,confirmed:ack.checked,config:{stage:stage.value,format:format.value,pools:[...groups].sort((a,b)=>a[0]-b[0]).map(([i,ids])=>({name:'G'+i,teams:ids,qualify:terminal.checked?0:Number(quotas[i-1].value)})),rounds:Number(rounds.value),criteria:criteria.value.split(','),win_points:Number(win.value),loss_points:Number(loss.value),terminal:terminal.checked,byes:byeRows.map(b=>({round:Number(b.round.value),team_id:b.team.value})),bye_points:Number(byePts.value),bye_counts_win:byeWin.value==='yes'}};
   });
  }
  existing.addEventListener('change',renderConfig);renderConfig();
  for(const stage of data.stages){
   const p=panel(view,stage.config.stage,L('阶段排名与正式晋级，规则版本 ','Stage rankings and advancement · rules revision ')+stage.revision);
   if(stage.calculation.blockers.length)node(p,'p',stage.calculation.blockers.map(blocker).join(' · '),'help');
   const sealed=stage.approved_snapshot?.standings,current=stage.calculation.pools;
   const rankingKey=pools=>JSON.stringify(pools.map(pool=>[pool.name,pool.confirmed,pool.fixtures,pool.standings.map(r=>[r.team_id,r.rank,r.tied,r.team_name,r.wins,r.losses,r.game_diff,r.points])]));
   // Keep the official snapshot primary if a current preview differs (including
   // historical count corrections or an explicitly approved tie order).
   const comparison=Array.isArray(sealed)&&!stage.qualification_pending&&rankingKey(sealed)!==rankingKey(current);
   const ranking=(root,pools)=>{for(const pool of pools){
    node(root,'h3',pool.name+' · '+pool.confirmed+'/'+pool.fixtures);
    table(root,[L('名次','Rank'),L('队伍','Team'),L('胜负','W–L'),L('小局净胜','Game diff'),L('积分','Points')],pool.standings.map(r=>[r.rank+(r.tied?'=':''),r.team_name,r.wins+'–'+r.losses,r.game_diff,r.points]));
   }};
   if(comparison){node(p,'p',L('已批准排名（封存记录）','Approved standings (sealed record)'),'meta');ranking(p,sealed);const detail=node(p,'details');node(detail,'summary',L('当前计算（尚未重新批准）','Current calculation (not re-approved)'));ranking(detail,current);}
   else ranking(p,stage.qualification_pending&&stage.approved_snapshot?sealed:current);
   if(stage.approved_snapshot){
    node(p,'p',L('已批准版本 ','Approved revision ')+stage.advancement_revision,'meta');if(!stage.qualification_pending&&stage.approved_snapshot.next_bye)node(p,'p',L('下一轮明确轮空：','Explicit next-round bye: ')+teamNames.get(stage.approved_snapshot.next_bye),'meta');
    if(stage.qualification_pending)node(p,'p',L('历史批准排名保留。当前晋级待复核，不自动补位，暂不开放排期草案。','Historical approved ranking retained. Current qualification requires review; no automatic replacement or scheduling drafts.'),'help');
    for(const draft of (stage.qualification_pending?[]:stage.pairs)){const line=node(p,'div','','row');node(line,'span',teamNames.get(draft.team_a)+' — '+teamNames.get(draft.team_b)+' · '+draft.stage+' · BO'+draft.best_of);const b=node(line,'button',L('打开排期草案','Open scheduling draft'));b.type='button';
     b.addEventListener('click',async()=>{if(busy||!intact())return;try{const fresh=await api('/api/official-results'),latest=fresh?.stages?.find(s=>s.config.stage===stage.config.stage);if(!latest?.approved_snapshot||latest.qualification_pending||latest.advancement_revision!==stage.advancement_revision||!latest.pairs.some(x=>JSON.stringify(x)===JSON.stringify(draft)))throw new Error(L('晋级草案已更新，请刷新。','Advancement draft changed; refresh.'));if(intact())openMatchDraft(draft);}catch(e){if(intact())showError(e);}});
    }
   }
   if(stage.calculation.blockers.length||stage.qualification_pending)continue;
   const f=node(p,'form'),tieInputs=[];
   if(comparison)node(f,'p',L('下方确认表单采用当前计算；仅正式重新批准才会改变封存排名。','The form below uses the current calculation; only an explicit new approval changes the sealed ranking.'),'help');
   for(const pool of stage.calculation.pools){
    const groups=new Map();for(const r of pool.standings){if(!groups.has(r.rank))groups.set(r.rank,[]);groups.get(r.rank).push(r);}
    for(const group of groups.values()){
     if(group.length<2||stage.config.format==='knockout')continue;
     const previous=group[0].rank-1;if(!stage.config.terminal&&(previous>=pool.qualify||previous+group.length<=pool.qualify))continue;
     node(f,'h3',L('晋级边界同分：','Qualification tie: ')+pool.name);
     const ranks=group.map(r=>[r.team_id,options(field(f,r.team_name,'select'),[['',L('请选择顺序','Select order')],...group.map((_,i)=>[i+1,String(i+1)])])]);ranks.forEach(x=>x[1].required=true);
     const reason=field(f,L('同分处理依据','Tie resolution basis'));reason.required=true;reason.maxLength=200;tieInputs.push({pool:pool.name,ranks,reason});
    }
   }
   const totalQualifiers=stage.config.terminal?0:stage.config.pools.reduce((sum,p)=>sum+p.qualify,0),pairInputs=[];
   let ns=null,nr=null,bo=null,nextBye=null;
   if(!stage.config.terminal){

    ns=field(f,L('下一阶段名称','Next stage name'));ns.required=true;ns.maxLength=40;
    nr=field(f,L('下一轮次','Next round'),'number',Math.max(1,...data.matches.filter(m=>m.stage===stage.config.stage).map(m=>m.round+1)));nr.required=true;nr.min=1;nr.max=50;
    bo=options(field(f,L('下一轮比赛形式','Next best of'),'select'),[['3','BO3'],['5','BO5'],['7','BO7']],'3');
    node(f,'p',L('请按排名或已确认的同分处理选择所有晋级队伍的配对。服务器会核对每支队伍，不允许遗漏或重复。','Choose pairings for all qualifiers after rankings or explicit tie resolution. The server checks every team and rejects omissions or duplicates.'),'help');
    const choices=[['',L('请选择队伍','Select team')],...stage.config.pools.flatMap(g=>g.teams.map(id=>[id,teamNames.get(id)]))];
    if(totalQualifiers%2){nextBye=options(field(f,L('明确下一轮轮空队伍','Choose next-round bye team'),'select'),choices);nextBye.required=true;}
    for(let i=0;i<Math.floor(totalQualifiers/2);i++){const a=options(field(f,L('对阵 '+(i+1)+' A','Pair '+(i+1)+' A'),'select'),choices),b=options(field(f,L('对阵 '+(i+1)+' B','Pair '+(i+1)+' B'),'select'),choices);a.required=true;b.required=true;pairInputs.push([a,b]);}
   }
   const ack=field(f,L('确认排名、同分处理及晋级，本操作不会发布赛程','Confirm rankings, tie resolutions and advancement; no fixtures are published'),'checkbox');ack.required=true;
   submit(f,stage.config.terminal?L('封存最终排名','Seal final standings'):L('确认晋级和下一轮草案','Confirm advancement and next-round draft'));
   bind(f,()=>({action:'advance',stage:stage.config.stage,stage_revision:stage.revision,advancement_revision:stage.advancement_revision,evidence_hash:stage.evidence_hash,ties:tieInputs.map(t=>{const ranks=t.ranks.map(([id,s])=>[id,Number(s.value)]);if(new Set(ranks.map(r=>r[1])).size!==ranks.length)throw new Error(L('同分顺序不能重复。','Tie order cannot repeat.'));return {pool:t.pool,teams:ranks.sort((a,b)=>a[1]-b[1]).map(r=>r[0]),reason:t.reason.value}}),pairs:pairInputs.map(([a,b])=>[a.value,b.value]),next_stage:ns?.value??null,next_round:nr?Number(nr.value):null,best_of:bo?Number(bo.value):null,...(nextBye?{next_bye:nextBye.value}:{}),confirmed:ack.checked}));
  }
 };
})();
