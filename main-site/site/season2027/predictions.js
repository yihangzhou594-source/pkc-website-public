import {requestTimeout} from '../request-timeout.js';
import {LEGACY_SCOPE,matchesSeasonScope} from '../season-context.js';
const service = 'https://oa.pkc.example.invalid/api/predictions';
import {SESSION_KEY as sessionKey,sessionSnapshot} from './main-session.js';
let renderEpoch=0,renderLocale=null;
const drafts=new Map(), submissions=new Map();
let activeAccountId=null, cutoffTimer=0, updateTimeline=()=>{}, translateCharts=()=>{};
const matchKey=(account,match)=>JSON.stringify([account,match.match_id,match.match_version,match.release_revision]);
const en = () => (window.pkcSeasonLanguage?.get?.()||window.pkcLanguage?.get?.()||(/^en/i.test(document.documentElement.lang)?'en':'zh'))==='en';
const L = (zh, enText) => en() ? enText : zh;
const hk = () => new Intl.DateTimeFormat(en() ? 'en-GB' : 'zh-HK', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Hong_Kong'});
const states = () => ({open:L('竞猜开放','Predictions open'), closed:L('竞猜已截止','Predictions closed'), waiting:L('等待赛果','Awaiting result'), settled:L('已结算','Settled'), cancelled:L('竞猜已取消','Cancelled')});
const predictions = document.querySelector('[data-spring-predictions]');
const charts = document.querySelector('[data-spring-charts]');
const leaderboard = document.querySelector('[data-spring-leaderboard]');
const view = predictions || charts;
const notice = view.querySelector('[role="status"]');
const list = view.querySelector('ol');
const login = document.querySelector('[data-prediction-login]');
const summary = document.querySelector('[data-prediction-summary]');

function append(parent, tag, value = '') {
 const element = document.createElement(tag);
 element.textContent = value;
 parent.append(element);
 return element;
}

function setPlaceholder(region,pending,rows){
 const placeholder=region?.querySelector('[data-prediction-loading]');
 if(!placeholder)return;
 const visible=pending&&rows.childElementCount===0;
 placeholder.setAttribute('aria-busy',String(visible));
 placeholder.hidden=!visible;
}

function feedback(node,message,state='info'){
 // Dynamic status owns its translations after the first runtime update.
 node.removeAttribute('data-en');node.removeAttribute('data-zh-original');
 node.classList.add('prediction-feedback');
 node.dataset.feedback=state;
 node.setAttribute('role',state==='error'?'alert':'status');
 node.setAttribute('aria-live',state==='error'?'assertive':'polite');
 node.setAttribute('aria-atomic','true');
 node.textContent=message;
}
function show(message,state='info') {
 list.replaceChildren();
 feedback(notice,message,state);
}

async function request(path, payload, token) {
 const options = {credentials:'omit', cache:'no-store', redirect:'error', signal:requestTimeout(7000)};
 if (payload !== undefined) {
  options.method = 'POST';
  options.headers = {'Content-Type':'application/json', Authorization:'Bearer ' + token};
  options.body = JSON.stringify(payload);
 }
 const response = await fetch(service + path, options);
 if (!response.ok) throw Object.assign(new Error('Request failed'), {status:response.status});
 return response.json();
}

function dateMs(value) {
 return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  ? Date.parse(value) : NaN;
}

function matchesIn(state) {
 if (!matchesSeasonScope(state,LEGACY_SCOPE) || typeof state.schedule_public !== 'boolean'
  || typeof state.archived !== 'boolean' || !Array.isArray(state.matches)) throw new Error('Unexpected schedule');
 if (state.archived || !state.schedule_public) return [];
 const ids = new Set();
 return state.matches.map(match => {
  if (!match || ![match.code, match.team_a_name, match.team_b_name, match.match_id].every(
   value => typeof value === 'string' && value.trim() && value.length <= 80)
   || !Number.isSafeInteger(match.match_version) || match.match_version < 1
   || !Number.isSafeInteger(match.release_revision) || match.release_revision < 1
   || ![3, 5, 7].includes(match.best_of) || !Object.hasOwn(states(), match.status)
   || !Number.isFinite(dateMs(match.scheduled_at)) || ids.has(match.match_id)) throw new Error('Invalid match');
  ids.add(match.match_id);
  return {...match, start:dateMs(match.scheduled_at)};
 }).sort((a, b) => a.start - b.start || a.code.localeCompare(b.code));
}

function chartUrl(match,entry) {
 try {
  const url = new URL(entry.url, service),keys=[...url.searchParams.keys()];
  const legacy=keys.length===1&&keys[0]==='match_id';
  const exact=keys.length===3&&new Set(keys).size===3&&keys.every(k=>['match_id','game_id','revision'].includes(k))&&typeof entry.game_id==='string'&&Number.isSafeInteger(entry.revision)&&entry.revision>0&&url.searchParams.get('game_id')===entry.game_id&&url.searchParams.get('revision')===String(entry.revision);
  if (url.origin === 'https://oa.pkc.example.invalid' && !url.username && !url.password && !url.hash
   && url.pathname === '/api/predictions/chart' && (legacy||exact)
   && url.searchParams.get('match_id') === match.match_id) return url.href;
 } catch { /* drop invalid images */ }
 return null;
}
function chartEntries(match){
 const source=Array.isArray(match.charts)?match.charts:match.chart?[match.chart]:[];
 const seen=new Set();
 return source.slice(0,7).flatMap(entry=>{const url=chartUrl(match,entry);if(!url||seen.has(url))return [];seen.add(url);return [{url,entry}];});
}

function matchHeading(listNode, match, next) {
 const item = append(listNode, 'li');
 const name = match.team_a_name + ' vs ' + match.team_b_name;
 const title = append(item, 'h3', name);
 if (match === next) {
  item.className = 'is-next';
  const flag = document.createElement('strong');
  flag.className = 'next-match';
  flag.textContent = L('下一场', 'Next match');
  title.before(flag);
 }
 const time = append(item, 'time', hk().format(match.start) + L('（香港时间）', ' (Hong Kong time)'));
 time.dateTime = match.scheduled_at;
 return {item, name, title, time};
}

// A chart is an explicitly opened public resource. Changing a local display
// preference must not close it, replace an in-flight image, or re-query authority.
function chartFeedback(zh,english,state='info'){
 translateCharts=()=>feedback(notice,L(zh,english),state);
 translateCharts();
}

function renderCharts(matches) {
 const posted = matches.map(match => ({match, entries:chartEntries(match)})).filter(({entries}) => entries.length);
 if (!posted.length) {
  chartFeedback('暂未收到本届已发布的比赛统计图。', 'No published match charts have been received for this season yet.');
  return;
 }
 const total=posted.reduce((sum,m)=>sum+m.entries.length,0);
 chartFeedback('已发布 ' + posted.length + ' 场比赛、'+total+' 张统计图。点击查看具体图表。', 'Charts published for ' + posted.length + ' match(es), '+total+' game chart(s). Choose a chart to view.');
 const translateNotice=translateCharts, translations=[];
 translateCharts=()=>{translateNotice();for(const translate of translations)translate();};
 for (const {match, entries} of posted) {
  const {item, name, time} = matchHeading(list, match);
  translations.push(()=>{time.textContent=hk().format(match.start)+L('（香港时间）',' (Hong Kong time)');});
  entries.forEach(({url},index)=>{
   const details=append(item,'details');details.className='chart-detail';
   const label=()=>entries.length===1?L('查看统计图','View chart'):L('查看统计图 '+(index+1),'View chart '+(index+1));
   const heading=append(details,'summary',label());
   let image=null,status=null,linkLabel=null,statusLabel=null,statusWords=null,retry=null;
   translations.push(()=>{
    heading.textContent=label();
    if(linkLabel)linkLabel.textContent=L('打开原图','Open full image');
    if(image)image.alt=name+L('比赛统计图',' match chart');
    if(statusLabel)statusLabel.textContent=L(...statusWords);
    if(retry)retry.textContent=L('重试','Retry');
   });
   const imageFeedback=(words,state)=>{
    statusWords=words;feedback(status,'',state);statusLabel=append(status,'span',L(...words));
   };
   const clearStatus=()=>{status?.remove();status=null;statusLabel=null;statusWords=null;retry=null;};
   const load=()=>{
    if(!details.open||image)return;
    clearStatus();
    const link=append(details,'a');link.href=url;
    linkLabel=append(link,'span',L('打开原图','Open full image'));
    image=document.createElement('img');image.alt=name+L('比赛统计图',' match chart');image.referrerPolicy='no-referrer';image.crossOrigin='anonymous';image.loading='lazy';
    status=append(details,'p');imageFeedback(['正在加载…','Loading…'],'pending');
    image.addEventListener('load',clearStatus,{once:true});
    image.addEventListener('error',()=>{
     imageFeedback(['加载失败。','Could not load.'],'error');image.remove();image=null;link.remove();linkLabel=null;
     retry=append(status,'button',L('重试','Retry'));retry.type='button';retry.onclick=load;
    },{once:true});
    link.append(image);image.src=url;
   };
   details.addEventListener('toggle',load);
  });
 }
}

function sameRelease(a, b) {
 return a?.match_id === b.match_id && a.match_version === b.match_version && a.release_revision === b.release_revision;
}

function choice(form, name, values) {
 const label = append(form, 'label', name);
 const control = append(label, 'select');
 for (const [value, title] of values) {
  const option = append(control, 'option', title);
  option.value = value;
 }
 return {label, control};
}

function receipt(row, match) {
 if (!sameRelease(row, match) || !['a', 'b'].includes(row.winner)) return '';
 const winner = row.winner === 'a' ? match.team_a_name : match.team_b_name;
 const hasScore = Number.isInteger(row.score_a) && Number.isInteger(row.score_b);
 if (en()) return 'My prediction: ' + winner + ' to win' + (hasScore ? ', score ' + row.score_a + ' : ' + row.score_b : '') + '.';
 return '我的竞猜：' + winner + '获胜' + (hasScore ? '，比分 ' + row.score_a + ' : ' + row.score_b : '') + '。';
}

function voteForm(item, match, accountId, previous, cutoff, epoch) {
 const key=matchKey(accountId,match);
 const pending=submissions.get(key)||{busy:false,requestKey:null,lastPayload:null};
 submissions.set(key,pending);
 const form = append(item, 'form');
 form.className = 'prediction-form';form.dataset.predictionPrivate='';
 const heading=item.querySelector('h3');
 heading.id='prediction-match-'+encodeURIComponent(match.match_id);
 form.setAttribute('aria-labelledby',heading.id);
 const current=()=>epoch===renderEpoch&&form.isConnected&&activeAccountId===accountId;
 const mode = choice(form, L('竞猜方式', 'Prediction type'), [['winner', L('猜胜负', 'Winner')], ['score', L('猜比分', 'Exact score')]]).control;
 const winningSide = choice(form, L('获胜队伍', 'Winning team'), [['', L('请选择', 'Select')], ['a', match.team_a_name], ['b', match.team_b_name]]).control;
 winningSide.required = true;
 const score = choice(form, L('预测比分（先列左队）', 'Predicted score (left team first)'), []);
 const needed = (match.best_of + 1) / 2;
 function updateScore() {
  const exact = mode.value === 'score';
  score.label.hidden = !exact;
  score.control.required = exact;
  score.control.replaceChildren();
  const hint = append(score.control, 'option', L('请选择', 'Select'));
  hint.value = '';
  if (winningSide.value) {
   for (let lost = 0; lost < needed; lost++) {
    const [a, b] = winningSide.value === 'a' ? [needed, lost] : [lost, needed];
    const option = append(score.control, 'option', a + ' : ' + b);
    option.value = a + ':' + b;
   }
  }
 }
 const remember=()=>drafts.set(key,{mode:mode.value,winner:winningSide.value,score:score.control.value});
 mode.addEventListener('change',()=>{updateScore();remember();});
 winningSide.addEventListener('change',()=>{updateScore();remember();});
 score.control.addEventListener('change',remember);
 if (receipt(previous, match)) {
  winningSide.value = previous.winner;
  if (Number.isInteger(previous.score_a) && Number.isInteger(previous.score_b)) mode.value = 'score';
 }
 const draft=drafts.get(key);
 if(draft){mode.value=draft.mode;winningSide.value=draft.winner;}
 updateScore();
 if(mode.value==='score')score.control.value=draft?.score??(previous.score_a+':'+previous.score_b);
 const submit = append(form, 'button', previous ? L('更新竞猜', 'Update prediction') : L('提交竞猜', 'Submit prediction'));
 submit.type = 'submit';
 submit.className = 'btn';
 const result = append(item, 'p');result.dataset.predictionPrivate='';
 feedback(result,receipt(previous, match),previous?'success':'info');
 let blocked=false;
 submit.disabled=pending.busy;
 const close=()=>{blocked=true;submit.disabled=true;for(const control of form.querySelectorAll('select'))control.disabled=true;drafts.delete(key);};
 form.addEventListener('submit', async event => {
  event.preventDefault();
  if(blocked||pending.busy||!current())return;
  pending.busy=true;submit.disabled=true;
  feedback(result,L('正在核对登录状态…','Checking sign-in…'),'pending');
  try {
  const snapshot=await sessionSnapshot();
  if(!current())return;
  const token=snapshot.session?.access_token;
  if(!token||snapshot.session.user.id!==accountId){
   feedback(result,L('登录状态已变更，请刷新页面后再试。','Your sign-in changed. Refresh the page and try again.'),'error');return;
  }
  if (performance.now() >= cutoff) {
   feedback(result,L('该场竞猜已截止。', 'Predictions for this match are closed.'),'warning');
   close();
   return;
  }
  const [a, b] = mode.value === 'score' ? score.control.value.split(':').map(Number) : [null, null];
  if (!winningSide.value || (mode.value === 'score' && (!Number.isInteger(a) || !Number.isInteger(b)))) {feedback(result,L('请选择完整竞猜内容。','Complete your prediction first.'),'error');return;}
  const payload = {match_id:match.match_id, match_version:match.match_version, release_revision:match.release_revision,
   winner:winningSide.value, score_a:a, score_b:b};
  const encoded = JSON.stringify(payload);
  if(pending.lastPayload!==encoded){pending.requestKey=crypto.randomUUID();pending.lastPayload=encoded;}
  if(!current())return;
  if(blocked||performance.now()>=cutoff){feedback(result,L('该场竞猜已截止。','Predictions for this match are closed.'),'warning');close();return;}
  feedback(result,L('正在提交…','Submitting…'),'pending');
   const response=await request('/vote',{...payload,request_id:pending.requestKey},token);
   const stored = receipt(response.prediction, match);
   if (!stored) throw new Error('Missing receipt');
   pending.lastPayload=null;
   const d=drafts.get(key);
   if(d?.winner===payload.winner&&d.mode===(payload.score_a===null?'winner':'score')&&(d.mode==='winner'||d.score===payload.score_a+':'+payload.score_b))drafts.delete(key);
   if(!current())return;
   feedback(result,stored + L('已保存。', ' Saved.'),'success');
   submit.textContent = L('更新竞猜', 'Update prediction');

  } catch (error) {
   if(!current())return;
   if (error.status === 401 || error.status === 403) {
    feedback(result,L('无法验证登录状态。请重新登录后再试。', 'Could not verify your sign-in. Sign in again and retry.'),'error');
    login.hidden = false;
   } else if (error.status === 409 || error.status === 410) {
    feedback(result,L('比赛时间或竞猜版本已变更。请刷新页面查看当前状态。', 'The match time or prediction version changed. Refresh to see the current state.'),'error');
    blocked = true;
   } else {
    feedback(result,L('未收到提交回执，可以重试。', 'No receipt received. You can retry.'),'error');
   }
  } finally {
   pending.busy=false;
   if(current())submit.disabled=blocked;
   else if(activeAccountId===accountId)render();
  }
 });
 return close;
}

async function renderLeaderboard(epoch) {
 if(!leaderboard||epoch!==renderEpoch)return;
 const status = leaderboard.querySelector('[role="status"],[role="alert"]');
 const entries = leaderboard.querySelector('ol');
 setPlaceholder(leaderboard,true,entries);
 feedback(status,L('正在读取竞猜积分榜。','Loading the prediction leaderboard.'),'pending');
 try {
  const board = await request('/leaderboard');
  if(epoch!==renderEpoch)return;
  if (!Array.isArray(board.entries)) throw new Error('Unexpected leaderboard');
  entries.replaceChildren();status.classList.remove('prediction-feedback');delete status.dataset.feedback;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  if (!board.entries.length) {
   status.textContent = L('尚无已结算的竞猜积分。', 'No settled prediction points yet.');
   return;
  }
  status.textContent = L('榜单显示本届匿名代号、赛季积分和准确比分/胜负命中数，不计入历届余额或兑换扣减。', 'Seasonal rankings show anonymous codes, seasonal points and exact/winner hit counts; carried balances and redemptions are not included.');
  for (const row of board.entries) {
   const item = append(entries, 'li');
   item.value = row.rank;
   const name = append(item, 'strong', L('玩家 ', 'Player ') + row.code);
   append(item, 'span', ' ' + L('积分 ' + row.points + ' · 准确比分 ' + row.exact + ' · 猜中胜负 ' + row.correct, row.points + ' pts · exact ' + row.exact + ' · winner ' + row.correct));
   void name;
  }
 } catch {
  if(epoch!==renderEpoch)return;
  entries.replaceChildren();
  feedback(status,L('暂时无法读取竞猜积分榜。', 'The prediction leaderboard is temporarily unavailable.'),'error');
 }finally{if(epoch===renderEpoch)setPlaceholder(leaderboard,false,entries);}
}

function renderSummary(own) {
 if (!summary) return;
 if (!own) {
  summary.hidden = true; summary.textContent = '';
  return;
 }
 summary.hidden = false;
 summary.textContent = own.summary
  ? L('我的本届竞猜积分：' + own.summary.points + ' · 排名：第 ' + own.summary.rank + ' 位（账户可用积分以商城余额为准）', 'My season points: ' + own.summary.points + ' · Rank: ' + own.summary.rank + ' (see the Points Shop for available balance)')
  : L('你尚未有已结算的竞猜积分（账户可用积分以商城余额为准）。', 'You have no settled prediction points yet (see the Points Shop for available balance).');
}

function markPublicReady(){list.inert=false;list.removeAttribute('aria-busy');}
function showPersonalLoading(zh,english){
 if(summary){summary.hidden=false;summary.textContent=L(zh,english);}
}
function adoptAccount(accountId) {
 if(activeAccountId!==accountId){drafts.clear();submissions.clear();}
 activeAccountId=accountId;
}
function privateReceipt(item,text) {
 const node=append(item,'p',text);node.dataset.predictionPrivate='';
}

async function render() {
 const epoch=++renderEpoch;renderLocale=en();
 // The leaderboard and published schedule are independent public reads. A
 // refresh first detaches private actions/receipts; it does not hide readable
 // public cards while the account or personal prediction service is pending.
 if(predictions){
  predictions.dataset.personalState='pending';
  void renderLeaderboard(epoch);
  for(const node of list.querySelectorAll('[data-prediction-private]'))node.remove();
  renderSummary(null);if(login)login.hidden=true;
 }
 if(charts)chartFeedback('正在核对已发布的统计图…','Checking published match charts…','pending');
 else feedback(notice,L('正在核对已公布赛程…','Checking the published schedule…'),'pending');
 clearTimeout(cutoffTimer);updateTimeline=()=>{};list.inert=true;list.setAttribute('aria-busy','true');
 setPlaceholder(view,true,list);
 try {
  const started=performance.now();
  const snapshotPending=predictions?sessionSnapshot():Promise.resolve(null);
  const state=await request('/public');
  if(epoch!==renderEpoch)return;

  const matches = matchesIn(state);
  setPlaceholder(view,false,list);
  if (charts) {
   list.replaceChildren();
   if (state.archived || !state.schedule_public) renderCharts([]);
   else renderCharts(matches);
   return;
  }
  if(state.archived||!state.schedule_public){
   show(state.archived?L('本届赛程已归档。','This season is archived.'):L('赛程待公布。','The schedule has not been published yet.'));
   markPublicReady();
   showPersonalLoading('正在核对登录状态…','Checking sign-in…');
   const snapshot=await snapshotPending;if(epoch!==renderEpoch)return;
   adoptAccount(snapshot.session?.user?.id||null);
   if(login)login.hidden=snapshot.state!=='signed-out';
   renderSummary(null);
   return;
  }
  if (!matches.length) show(L('目前没有已公布的比赛。','No published matches yet.'));
  const serverTime = dateMs(state.server_time);
  const clockValid=Number.isFinite(serverTime);
  const cutoffFor=match=>started+match.start-serverTime;
  if(matches.length)feedback(notice,L('已公布 ' + matches.length + ' 场。竞猜于各场开赛时自动关闭；免费参加，不需投注。', 'Published matches: ' + matches.length + '. Predictions close automatically at kickoff; free participation, no stakes.'));
  list.replaceChildren();const rows=[];
  if(!clockValid&&matches.length)feedback(notice,L('暂时无法确认截止时间，竞猜暂停。','Cannot confirm cutoff time. Predictions are paused.'),'warning');
  for(const match of matches){
   const {item,title}=matchHeading(list,match);
   const cutoff=cutoffFor(match);
   const active=match.status==='open'&&clockValid&&performance.now()<cutoff;
   const label=match.status==='open'&&!active?(clockValid?states().closed:L('竞猜暂不可用','Predictions temporarily unavailable')):states()[match.status];
   const status=append(item,'p',(match.participation_frozen===true?L('赛程待核对，竞猜暂缓','Schedule under review; predictions on hold'):label)+' · '+match.code);
   const scoring=match.scoring||{exact:3,winner:1};
   if(Number.isInteger(scoring.exact)&&Number.isInteger(scoring.winner)&&scoring.exact>=scoring.winner&&scoring.winner>=1)append(item,'p',L('本场评分：准确比分 '+scoring.exact+' 分 · 仅胜负 '+scoring.winner+' 分','Match scoring: exact '+scoring.exact+' pts · winner only '+scoring.winner+' pts'));
   rows.push({item,title,status,match,cutoff,close:null});
   const outcome=match.result;
   if(match.status==='settled'&&Number.isInteger(outcome?.a)&&Number.isInteger(outcome?.b)){
    append(item,'p',L('正式比分：','Official score: ')+outcome.a+' : '+outcome.b);
    if(match.correction_pending===true)append(item,'p',L('组委会正在复核比分。','The Committee is reviewing the score.'));
   }
  }
  updateTimeline=()=>{
   if(epoch!==renderEpoch||!clockValid)return;
   clearTimeout(cutoffTimer);const now=performance.now();
   const next=rows.find(row=>row.cutoff>now&&row.match.status!=='cancelled');
   for(const row of rows){
    const isNext=row===next;
    row.item.classList.toggle('is-next',isNext);
    let flag=row.item.querySelector('.next-match');
    if(isNext&&!flag){flag=document.createElement('strong');flag.className='next-match';flag.textContent=L('下一场','Next match');row.title.before(flag);}
    else if(!isNext&&flag)flag.remove();
    if(row.match.status==='open'&&row.cutoff<=now){row.status.textContent=states().closed+' · '+row.match.code;row.close?.();}
   }
   const future=rows.filter(row=>row.cutoff>now&&row.match.status!=='cancelled').map(row=>row.cutoff);
   if(future.length)cutoffTimer=setTimeout(updateTimeline,Math.min(2147483647,Math.max(1,Math.ceil(Math.min(...future)-now))));
  };
  updateTimeline();
  // Only public nodes exist at this point. They are readable even if the SDK
  // or the independently authorized /mine request is slow.
  markPublicReady();
  showPersonalLoading('正在核对登录状态…','Checking sign-in…');
  const snapshot=await snapshotPending;if(epoch!==renderEpoch)return;
  const accountId=snapshot.session?.user?.id||null;
  adoptAccount(accountId);
  let token=snapshot.session?.access_token||null,mine=[];
  let personalUnavailable=snapshot.state==='unavailable';
  if(login)login.hidden=snapshot.state!=='signed-out';
  if(!token)renderSummary(null);
  if(token){
   showPersonalLoading('正在读取个人竞猜…','Loading your predictions…');
   try{
    const own=await request('/mine',{},token);if(epoch!==renderEpoch)return;
    if(!Array.isArray(own.predictions))throw Error('Unexpected receipts');
    // Ownership must still match after the network receipt. Storage events also
    // invalidate the epoch, but the writing tab may not emit one on sign-out.
    const latest=await sessionSnapshot();if(epoch!==renderEpoch)return;
    if(latest.state==='authenticated'&&latest.session.user.id!==accountId){void render();return;}
    if(latest.state!=='authenticated'){
     token=null;personalUnavailable=latest.state==='unavailable';
     if(latest.state==='signed-out')adoptAccount(null);
     if(login)login.hidden=personalUnavailable;
     renderSummary(null);
    }else{
     mine=own.predictions;
     if(login)login.hidden=true;
     renderSummary(own);
    }
   }catch(error){
    if(epoch!==renderEpoch)return;
    let rejected=error.status===401;
    if(rejected){
     const latest=await sessionSnapshot();if(epoch!==renderEpoch)return;
     if(latest.state==='authenticated'&&latest.session.user.id!==accountId){void render();return;}
     if(latest.state==='signed-out')adoptAccount(null);
     // A rejected credential must not make a freshly authenticated owner or
     // rotated credential look signed out. Do not retry indefinitely.
     rejected=latest.state==='signed-out'||(latest.state==='authenticated'&&latest.session.access_token===token);
    }
    token=null;personalUnavailable=!rejected;
    if(login)login.hidden=personalUnavailable;
    renderSummary(null);
   }
  }
  if(personalUnavailable)feedback(notice,L('暂时无法读取个人竞猜，请稍后重试。公开赛程仍可查看。','Your predictions are temporarily unavailable. You can still view the public schedule.'),'error');
  if(!clockValid&&matches.length)feedback(notice,L('暂时无法确认截止时间，竞猜暂停。','Cannot confirm cutoff time. Predictions are paused.'),'warning');
  for(const row of rows){
   const {item,match,cutoff}=row;
   const active=match.status==='open'&&clockValid&&performance.now()<cutoff;
   const previous=mine.find(receiptRow=>sameRelease(receiptRow,match));
   const outcome=match.result;
   if(active&&token)row.close=voteForm(item,match,accountId,previous,cutoff,epoch);
   else if(previous){
    privateReceipt(item,receipt(previous,match));
    if(match.status==='settled'&&Number.isInteger(outcome?.a)&&Number.isInteger(outcome?.b)&&outcome.a!==outcome.b){
     const exact=Number.isInteger(previous.score_a)&&Number.isInteger(previous.score_b);
     const hitExact=exact&&previous.score_a===outcome.a&&previous.score_b===outcome.b;
     const hitWinner=previous.winner===(outcome.a>outcome.b?'a':'b');
     privateReceipt(item,hitExact?L('我的竞猜：准确比分','My prediction: exact score'):hitWinner?L('我的竞猜：猜中胜负','My prediction: correct winner'):L('我的竞猜：未猜中','My prediction: missed'));
    }
   }
  }
  updateTimeline();
 } catch {
  if(epoch!==renderEpoch)return;
  renderSummary(null);if(login)login.hidden=true;
  if(charts){list.replaceChildren();chartFeedback('暂时无法读取赛事数据，请稍后再试。', 'Match data is temporarily unavailable. Please try again later.','error');}
  else show(L('暂时无法读取正式赛程，请稍后再试。', 'The official schedule is temporarily unavailable. Please try again later.'),'error');
 } finally {
  if(epoch===renderEpoch){setPlaceholder(view,false,list);markPublicReady();if(predictions)predictions.dataset.personalState='done';}
 }
}

document.addEventListener('pkc-language-change', () => { if(charts)translateCharts();else if(renderLocale!==en())render(); });
if(predictions){
 window.addEventListener('storage',event=>{if(event.key===sessionKey||event.key===null){if(login)login.hidden=true;list.replaceChildren();renderSummary(null);render();}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateTimeline();});
}
render();
