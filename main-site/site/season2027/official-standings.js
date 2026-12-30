import {requestTimeout} from '../request-timeout.js';
import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';
(() => {
 'use strict';
 const section=document.querySelector('[data-official-standings]');if(!section)return;
 const output=section.querySelector('.official-standings-content'),status=section.querySelector('[role=status]'),refresh=section.querySelector('[data-standings-refresh]');
 const en=()=>window.pkcSeasonLanguage?.get?.()==='en'||window.pkcLanguage?.get?.()==='en';
 const L=(zh,english)=>en()?english:zh;
 const make=(parent,tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=String(text??'');if(cls)e.className=cls;parent.append(e);return e};
 const score=m=>m.outcome==='double_forfeit'?L('0:0 · 双弃权','0:0 · Double forfeit'):m.outcome==='void'?L('取消','Void'):m.score_a+' : '+m.score_b+(m.standings_effect==='single_forfeit'&&['a_win','b_win'].includes(m.outcome)?L(' · 单方弃权（裁决比分）',' · Single forfeit (official score)'):'');
 function table(parent,headers,rows){
  const wrap=make(parent,'div','','table-scroll');wrap.setAttribute('tabindex','0');wrap.setAttribute('role','region');wrap.setAttribute('aria-label',L('赛事数据表','Match data table'));
  const t=make(wrap,'table');const head=make(make(t,'thead'),'tr');for(const h of headers){const e=make(head,'th',h);e.scope='col';}
  const body=make(t,'tbody');for(const row of rows){const tr=make(body,'tr');for(const cell of row)make(tr,'td',cell);}
 }
 // Reject malformed inner records before rendering any official table. Do not
 // confuse an unverified/malformed response with a legitimately empty season.
 const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 const text=v=>typeof v==='string';
 const count=v=>Number.isSafeInteger(v)&&v>=0;
 const resultRow=m=>record(m)&&[m.code,m.team_a_name,m.team_b_name].every(text)&&typeof m.review_pending==='boolean'&&(
  m.outcome==='void'?m.score_a===null&&m.score_b===null:
  m.outcome==='double_forfeit'?m.score_a===0&&m.score_b===0:
  count(m.score_a)&&count(m.score_b)&&(m.outcome==='a_win'?m.score_a>m.score_b:m.outcome==='b_win'&&m.score_b>m.score_a));
 const standingRow=t=>record(t)&&Number.isSafeInteger(t.rank)&&t.rank>0&&typeof t.tied==='boolean'&&text(t.team_name)&&count(t.wins)&&count(t.losses)&&Number.isSafeInteger(t.game_diff)&&Number.isSafeInteger(t.points);
 const stageRow=s=>record(s)&&text(s.stage)&&typeof s.confirmed==='boolean'&&(s.qualification_pending===undefined||typeof s.qualification_pending==='boolean')&&Array.isArray(s.qualified)&&s.qualified.every(text)&&Array.isArray(s.standings)&&s.standings.every(p=>record(p)&&text(p.name)&&Array.isArray(p.standings)&&p.standings.every(standingRow));
 let data=null,failed=false,loading=false,resultsExpanded;
 function render(){
  output.replaceChildren();
  if(!data){status.textContent=failed?L('正式赛果暂不可查询，请刷新重试。','Official results temporarily unavailable. Refresh to try again.'):L('正在查询正式赛果。','Loading official results.');return;}
  if(!data.results.length&&!data.stages.length){status.textContent=L('尚未公布正式赛果及排名。','No official results or standings published.');return;}
  status.textContent=L('仅显示组委会核对批准的正式赛果；与竞猜积分榜不同。','Only committee-approved official results are shown, separate from the prediction leaderboard.');
  if(data.stages.length){
   make(output,'h3',L('正式阶段排名','Official stage standings'));
   for(const stage of data.stages){
    make(output,'h4',stage.stage);make(output,'p',stage.qualification_pending?L('历史已确认排名 · 当前晋级待复核','Historical confirmed ranking · current qualification under review'):stage.confirmed?L('已确认阶段排名','Confirmed stage ranking'):L('进行中 · 非最终排名或晋级','In progress · provisional standings, not final advancement'),'meta');
    for(const pool of stage.standings){
     make(output,'p',pool.name,'meta');
     table(output,[L('名次','Rank'),L('队伍','Team'),L('胜负','W–L'),L('净胜小局','Game diff'),L('积分','Points')],pool.standings.map(t=>[String(t.rank)+(t.tied?'=':''),t.team_name,t.wins+'–'+t.losses,t.game_diff,t.points]));
    }
    if(stage.qualification_pending)make(output,'p',L('原排名保留，当前晋级需重新核对。不自动补位。','Original ranking retained. Current qualification requires review. No automatic replacement.'),'meta');else if(stage.qualified.length)make(output,'p',L('已经确认晋级：','Confirmed qualifiers: ')+stage.qualified.join(' · '));
   }
  }
  if(data.results.length){
   let resultHost=output;
   if(data.results.length>12){
    // Reuse the existing touch-friendly disclosure. A long result-only view
    // stays open by default, while rankings remain first when available.
    const pending=data.results.filter(m=>m.review_pending).length;
    resultHost=make(output,'details','','chart-detail');resultHost.open=resultsExpanded??!data.stages.length;
    const summary=make(resultHost,'summary',L('正式赛果（'+data.results.length+' 场'+(pending?' · '+pending+' 场待复核':'')+'）','Official results ('+data.results.length+' matches'+(pending?' · '+pending+' under review':'')+')'));
    summary.addEventListener('click',()=>{resultsExpanded=!resultHost.open;});
   }else make(output,'h3',L('正式赛果','Official results'));
   table(resultHost,[L('场次','Match'),L('双方队伍','Teams'),L('赛果','Result'),L('状态','Status')],data.results.map(m=>[m.code,m.team_a_name+' — '+m.team_b_name,score(m),m.review_pending?L('来源待复核','Source under review'):L('正式确认','Officially confirmed')]));
  }
 }
 document.addEventListener('pkc:language',render);
 async function load(){
  if(loading)return;
  loading=true;data=null;failed=false;render();
  if(refresh){refresh.disabled=true;refresh.setAttribute('aria-busy','true');}
  try{
   const r=await fetch('https://oa.pkc.example.invalid/api/official-results/public',{credentials:'omit',redirect:'error',cache:'no-store',signal:requestTimeout(7000)});
   if(r.status===404){section.hidden=true;return;}section.hidden=false;
   if(!r.ok)throw Error('Official result service unavailable');
   const value=await r.json();
   if(!matchesSeasonScope(value,LEGACY_SCOPE,'season')||!Array.isArray(value.results)||!Array.isArray(value.stages)||value.results.length>1200||value.stages.length>12||!value.results.every(resultRow)||!value.stages.every(stageRow))throw Error('Invalid standings');
   data=value;render();
  }catch{data=null;section.hidden=false;failed=true;render();}
  finally{loading=false;if(refresh){refresh.disabled=false;refresh.removeAttribute('aria-busy');}}
 }
 refresh?.addEventListener('click',load);
 window.addEventListener('pageshow',e=>{if(e.persisted)load();});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&data)load();});
 load();
})();
