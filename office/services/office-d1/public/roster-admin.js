'use strict';
(() => {
 const language=()=>window.pkcLanguage?.get()==='en'?'en':'zh';
 const tr=(zh,en)=>language()==='en'?en:zh;
 function bind(node,render){if(window.pkcLanguage?.bindText)window.pkcLanguage.bindText(node,render);else node.textContent=render();return node;}
 window.pkcRosterLabel=()=>tr('赛事名册','Tournament roster');
 window.pkcRosterAdmin=({view,make,showError})=>{
  const root=make('div');root.className='roster-admin';view.append(root);
  const active=()=>root.isConnected&&!controller.signal.aborted;
  const controller=new AbortController();
  const local=(tag,cls,zh,en)=>bind(make(tag,cls),()=>tr(zh,en));
  const heading=(zh,en)=>{const p=make('section','panel');p.append(local('h2','',zh,en));root.append(p);return p;};
  const action=(zh,en,handler,cls='')=>{const b=local('button',cls,zh,en);b.type='button';b.addEventListener('click',()=>{if(active()&&!working)void handler();});return b;};
  const userText=(tag,cls,value)=>{const el=make(tag,cls,value);el.setAttribute('data-user-content','');return el;};
  const intro=make('header','intro');intro.append(local('h1','','赛事名册','Tournament roster'),local('p','','从主站读取已正式报名成功的本届队伍及选手，供赛务核对；不会自动创建 OA 登录账号或修改权限。','Read accepted teams and players for this season from the main website for event administration. This does not automatically create OA login accounts or change permissions.'));root.append(intro);
  const syncPanel=heading('正式报名同步','Accepted registration sync');
  const syncState=make('p','help');syncState.setAttribute('role','status');syncState.setAttribute('aria-live','polite');syncPanel.append(syncState);
  const updated=make('p','help');syncPanel.append(updated);
  const metrics=make('div','grid');syncPanel.append(metrics);
  const metric=(zh,en,key)=>{const el=make('div','metric');const number=make('strong','','—');el.append(number,local('span','',zh,en));metrics.append(el);return {number,key};};
  const counters=[metric('成功报名队伍','Accepted teams','team_count'),metric('成功报名选手','Accepted players','member_count')];
  const conflict=make('p','help');conflict.hidden=true;syncPanel.append(conflict);
  const syncButtons=make('div','row start');syncPanel.append(syncButtons);
  const syncButton=action('同步正式名单','Sync accepted roster',async()=>{if(!confirm(tr('确认从主站同步本届成功报名名单？不修改历史赛事、赛果或登录权限。','Sync the accepted roster for this season? Historical events, results and login permissions will not be modified.')))return;await load(true);},'primary');
  const refreshButton=action('刷新同步状态','Refresh sync status',()=>load(false));syncButtons.append(syncButton,refreshButton);
  const rosterPanel=heading('已同步队伍','Synchronized teams');
  rosterPanel.append(local('p','help','这里只展示队名、比赛昵称和赛事角色；真实姓名、学号与证件资料不会显示。','Only team names, in-game aliases and tournament roles are displayed here. Legal names, student numbers and identity documents are not displayed.'));
  const teams=make('div');rosterPanel.append(teams);
  const exportPanel=heading('导出与直播导入','Export and Live import');
  const warning=make('div','banner');warning.append(local('strong','','保密名册（参考2026秋季赛 CCSO 格式，2027提交前核对）','Confidential roster (2026 Autumn CCSO reference; verify before submitting for 2027)'),local('p','','含受保护的港大学号及经核对的英文姓名。仅供主席按需下载保管；本格式非已确认的 2027 官方模板，不会自动发送给 CCSO。','Contains protected HKU student numbers and verified English legal names. Download and store only as necessary. This format is not a confirmed official 2027 template; nothing is sent automatically to CCSO.'));exportPanel.append(warning);
  const csvButton=action('下载保密 CCSO 名册草稿 CSV','Download confidential CCSO draft CSV',async()=>{if(!confirm(tr('此文件包含受保护学号及英文姓名。确认按赛事目的下载、妥善保存并在提交前核对格式？','This file contains protected student numbers and English names. Confirm download for event administration, secure storage and format verification before submission?')))return;await download('csv');});exportPanel.append(csvButton);
  const liveBlock=make('div','row start');const liveHelp=local('p','help','直播名册 JSON 仅包含赛事必要资料，不含学号、证件、微信或真实姓名；下载后在直播端本届名册入口核对导入。','The Live roster JSON contains only tournament data, not student numbers, documents, WeChat or legal names. Review and import it in the Live workbench for this season.');exportPanel.append(liveHelp,liveBlock);
  const automatic=local('p','help','开启 OA 与 Live 自动联动后，正式名册及已发布赛程每五分钟核对；撤回与改期也在更新范围内。已开赛或存在历史数据冲突时需人工处理。','When automatic OA–Live linking is enabled, accepted rosters and released fixtures are checked every five minutes, including withdrawals and changes. Started matches or historical conflicts need manual review.');
  const link=local('a','','查看 Live 联动状态','Check Live sync status');link.href='https://live.pkc.example.invalid/roster-import';link.target='_blank';link.rel='noopener noreferrer';liveBlock.append(automatic,link);
  const liveButton=action('下载直播名册 JSON','Download Live roster JSON',()=>download('live'));liveBlock.append(liveButton);
  const exportState=make('p','help');exportState.setAttribute('role','status');exportState.setAttribute('aria-live','polite');exportPanel.append(exportState);
  let working=false,loaded=null,stale=true,liveUrls=new Set();
  function describeState(zh,en){bind(syncState,()=>tr(zh,en));}
  function describeExport(zh,en){bind(exportState,()=>tr(zh,en));}
  function controls(){syncButton.disabled=working;refreshButton.disabled=working;const allow=!working&&!stale&&loaded?.synced===true;csvButton.disabled=!allow;liveButton.disabled=!allow;}
  function render(result){
   if(result?.season!=='2027-spring'||typeof result.synced!=='boolean'||!Number.isSafeInteger(result.team_count)||result.team_count<0||!Number.isSafeInteger(result.member_count)||result.member_count<0||!Array.isArray(result.teams))throw Error('invalid snapshot');
   loaded=result;
   for(const c of counters)c.number.textContent=String(result[c.key]);
   bind(updated,()=>tr('最近同步（香港时间）：','Last sync (Hong Kong time): ')+(result.as_of&&window.pkcLanguage?.formatDate(result.as_of)||tr('尚无记录','No record')));
   describeState(result.synced?'已完成同步。':'尚未完成同步。',result.synced?'Synchronization complete.':'Synchronization has not been completed.');
   conflict.hidden=!Number.isSafeInteger(result.schedule_conflicts)||result.schedule_conflicts<=0;
   if(!conflict.hidden)bind(conflict,()=>tr('需人工核对的赛程关联：','Schedule links requiring review: ')+result.schedule_conflicts);
   teams.replaceChildren();
   if(!result.teams.length){teams.append(local('p','empty','暂无成功报名队伍。','No accepted teams yet.'));return;}
   const teamList=make('ul','list');teams.append(teamList);
   for(const team of result.teams){
    if(typeof team.name!=='string'||!Array.isArray(team.members))continue;
    const item=make('li');const block=make('div');block.append(userText('h3','',team.name));
    bind(block.appendChild(make('p','meta')),()=>tr('报名顺序：','Registration slot: ')+(Number.isSafeInteger(team.slot)?String(team.slot):'—'));
    const members=make('ul','list roster-player-list');block.append(members);
    for(const member of team.members){if(typeof member.alias!=='string'||!['captain','member'].includes(member.role))continue;const li=make('li');li.append(userText('span','',member.alias),member.role==='captain'?local('span','pill','队长','Captain'):local('span','pill','队员','Member'));members.append(li);}
    item.append(block);teamList.append(item);
   }
  }
  function makeFailure(status){const e=new Error('roster request failed');e.status=status;return e;}
  async function request(path,body,accept='application/json',signal=controller.signal){
   const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:accept,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal});
   if(!response.ok)throw makeFailure(response.status);return response;
  }
  async function load(sync){
   working=true;controls();describeExport('','');describeState(sync?'正在同步正式名单…':initialStatus?'':'正在读取同步状态…',sync?'Synchronizing accepted roster…':initialStatus?'':'Loading synchronization status…');const finish=initialStatus?(window.pkcInitialLoading?.(teams,'正在读取同步状态…','Loading synchronization status…')||(()=>{})):(()=>{}),deadline=sync?null:window.pkcReadDeadline?.(15000,controller.signal);
   try{
    const response=await request(sync?'/api/roster/sync':'/api/roster/status',sync?{confirmed:true}:undefined,'application/json',deadline?.signal||controller.signal);const payload=await response.json();if(!active())return;
    render(payload);if(sync||loaded?.synced===false||stale===true&&loaded?.synced===true&&!sync&&initialStatus)stale=!loaded.synced;
   }catch(error){if(!active())return;stale=true;if(error.status===401){showError(error);return;}describeState(sync?'同步失败，请重试。':'读取同步状态失败，请重试。',sync?'Synchronization failed. Please retry.':'Unable to load synchronization status. Please retry.');}
   finally{deadline?.done();finish();if(active()){initialStatus=false;working=false;controls();}}
  }
  let initialStatus=true;
  function releaseUrl(url){if(liveUrls.delete(url))URL.revokeObjectURL(url);}
  async function download(kind){
   if(stale||!loaded?.synced)return;
   working=true;controls();describeExport('正在核对并准备文件…','Verifying and preparing the file…');
   try{
    const isCsv=kind==='csv';const response=await request(isCsv?'/api/roster/export':'/api/roster/live-export',undefined,isCsv?'text/csv':'application/json');
    const type=(response.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase();if(type!==(isCsv?'text/csv':'application/json'))throw Error('unexpected download content type');
    const file=await response.blob();if(!active())return;
    const url=URL.createObjectURL(file);liveUrls.add(url);
    const a=document.createElement('a');a.href=url;a.download=isCsv?'2027-spring-ccso-confidential-draft.csv':'2027-spring-live-roster.json';a.hidden=true;root.append(a);a.click();a.remove();setTimeout(()=>releaseUrl(url),1000);
    describeExport('已准备下载文件。','File prepared for download.');
   }catch(error){if(!active())return;if(error.status===401){showError(error);return;}if(error.status===409){stale=true;describeExport('名册已变更，请重新同步后再导出。','Roster changed. Synchronize again before exporting.');}else{describeExport('导出失败，请重试。','Export failed. Please retry.');if(error.status===403||error.status===404)stale=true;}}
   finally{if(active()){working=false;controls();}}
  }
  controls();void load(false);
  return ()=>{controller.abort();for(const url of [...liveUrls])releaseUrl(url);loaded=null;teams.replaceChildren();};
 };
})();