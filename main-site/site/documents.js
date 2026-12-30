'use strict';
const briefingScript = ["1. 本场赛制　本场比赛是 BO＿＿（BO3／BO5／BO7）。□ 无巅峰对决　□ 末局为巅峰对决：没有禁用，双方盲选，须在赛宝规定的时限内提交，超时按赛宝的默认结果走。","2. 本场判罚　本场涉及下列判罚，请按此执行：□ 无　□ 罚 Ban：首局扣 ＿＿ 个 Ban 位（赛宝没有「扣减 Ban 位」的设置项，由受罚队伍在 BP 阶段自行少 Ban，双方共同监督；发现多 Ban 立即通知并叫暂停，等工作人员重置）　□ 罚选边：第 ＿＿ 局由 ＿＿＿＿ 队打破轮替、自主选边　□ 其他：＿＿＿＿＿＿","3. 红蓝方　正常情况轮流红蓝：第一小局由赛宝随机，第二小局起依次轮替。","4. 暂停时限　线上及线下每队每局最多2次，每次最多5分钟，单局累计最多10分钟。超限或期满无法恢复，该队本局判负。多Ban重置暂停不计次。","5. 暂停许可　暂停与恢复均须裁判许可。遇断网、设备故障或身体不适等情况，立即报告裁判及对方队长。按规程第7.3条及第7.4条处理。","6. 换人　换人要在群里通知。","7. 直播　不允许个人直播本场比赛。","纪律：禁止向对手发送全体文字，裁判故障处理要求除外；不鼓励表情互动，普通使用不自动违规，按内容与情境认定。嘲讽首次判负该小局，第二次禁赛一场，第三次或严重情节依第9.9.3条。普通群秩序处分依第8.5条：首次书面黄牌、再次独立违规可移群24小时、第三次禁赛下一场、其后再犯可取消个人资格。一般提醒不计次。"];
const templates = {
  availability: ['可赛时间收集表','双周收集期','截止时间|datetime-local','本队可赛时段'],
  schedule_notice: ['赛段公告及排期通知','轮次与形式','开赛时间|datetime-local','场地及房间','重锁或例外原因'],
  case_notice: ['收件、受理及补正通知','关联原案编号','通知类别','请求与依据','须补正材料','后续期限'],
  decision: ['裁决书及终局更正裁定','关联原案编号','事实与依据','处理结果','更正理由及受影响方陈述'],
  result_notice: ['赛果公布及更正通知','原比分','公布比分','赛宝或 BP 记录依据','更正理由'],
  rules_notice: ['规程修正公告与兜底裁定','规程版本','批准人','修订内容或裁定理由','生效时间|datetime-local'],
  report: ['赛程报备卡','约定开赛时间|datetime-local','比赛形式','比赛房间','实际确认人'],
  reschedule: ['改期申请','改期类别','原开赛时间|datetime-local','拟开赛时间|datetime-local','改期理由','不可抗力及补证情况'],
  forfeit_ruling: ['弃权裁决申请','等待开始时间|datetime-local','等待结束时间|datetime-local','裁决请求','签到与联络记录'],
  forfeit: ['队伍弃权申请','锁定开赛时间|datetime-local','弃权理由','预计判负比分与赛季累计'],
  appeal: ['申诉表','小局|number','争议类别','小局结束时间|datetime-local','所涉正式文书编号|text','事发时间|datetime-local','适用条款','事实与诉求'],
  captain_change: ['队长变更申请','办理通道','交接或联署事由','原队长|text','候选人|text','拟生效场次|text'],
  withdrawal: ['退赛申请','退赛原因','当前赛段及排名锁定情况','受影响场次'],
  briefing: ['赛前注意事项','宣读人','宣读时间|datetime-local','指定房间','稿件版本','赛制','巅峰对决','罚 Ban 数','罚选边及其他判罚','已宣读条款'],
  checkin: ['赛前签到表','指定房间','双方实际到场时间','身份核验结果','双方上场名单','异常及判罚依据','关联值班附页'],
  violation: ['违规告知单','事件及事实','适用条款','累计档位','处置对象及执行起止','回避及替代人员'],
  duty: ['赛事值班记录表及附页','日期|date','值班人员与班次','事件、条款及处理结果','逐局双方五人名单与替补','暂停、掉线及 BP 重置','关联文书编号']
};
for (const kind of ['decision','violation']) {
  templates[kind].push('执行方式','执行对象','适用档位','执行开始|datetime-local','执行结束|datetime-local');
}
const content = document.querySelector('#content');
const statusLine = document.querySelector('#status');
function el(tag, text, parent) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (parent) parent.append(node);
  return node;
}
function button(parent, label, action, cls) {
  const node = el('button', label, parent);
  node.type = 'button';
  if (cls) node.className = cls;
  node.onclick = () => run(action, node);
  return node;
}
async function run(action, node) {
  if (node) node.disabled = true;
  statusLine.classList.remove('failure');
  statusLine.textContent = '正在办理…';
  try { await action(); if (statusLine.textContent === '正在办理…') statusLine.textContent = ''; }
  catch (error) { statusLine.classList.add('failure'); statusLine.textContent = error.message || '操作失败，请重试。'; if (/登录|登入|login|sign in|session|JWT/i.test(statusLine.textContent)) { const link = el('a','前往登录',statusLine); link.href = '/login.html'; } }
  finally { if (node) node.disabled = false; }
}
let openId;
const states = {draft:'草稿',submitted:'已发送',approved:'已批准',published:'已公开',archived:'已归档',rejected:'已驳回',preserved:'已保全时限，待队长签署'};
const words = {effective_at:'生效时间',saibao_confirmed_at:'赛宝同步确认时间',phase:'送达环节',submission:'递交',approval:'批准',rejection:'驳回',reason:'理由',recorded_at:'记录时间',approve:'批准',reject:'驳回',waive:'不可抗力免签',recipient:'收件人',committee:'组委会',sent_by:'发送人',sent_at:'送达时间',due_at:'截止时间',actor:'操作人',target:'对象',created_at:'记录时间',version:'版本',action:'操作',doc:'文书编号',send:'发送',sign:'本人签署',read:'已读'};
async function api(action,payload = {}) {
  try { return await window.pkcDocuments(action,payload); }
  catch (error) {
    if (action !== 'detail' && openId && error.message?.includes('文书已更新')) await detail(openId);
    throw error;
  }
}
function field(parent, name, type = 'text', value = '') {
  const label = el('label',name,parent);
  const input = el(type === 'textarea' ? 'textarea' : type === 'select' ? 'select' : 'input',null,label);
  if (input.tagName === 'INPUT') input.type = type;
  input.value = value ?? '';
  return input;
}
function option(select, value, text) { select.append(new Option(text,value)); }
function titleFor(kind) { return templates[kind]?.[0] || kind; }
function fresh(title) {
  const active = title === '文书目录' ? 'inbox' : title === '送达记录' ? 'audit' : title === '起草文书' ? 'create' : '';
  document.querySelectorAll('nav button').forEach(node => {
    if (node.id === active) node.setAttribute('aria-current','page'); else node.removeAttribute('aria-current');
  });
  content.replaceChildren(); el('h2', title, content); }
async function inbox() {
  openId = null; fresh('文书目录');
  const search = field(content,'检索标题、编号、类型或状态','search');
  const list = el('div',null,content);
  const matchKey = new URLSearchParams(location.search).get('match');
  const [records,schedule] = await Promise.all([api('list'),matchKey ? window.pkcDocumentSchedule() : null]);
  const game = schedule?.matches?.find(m => m.match_code === matchKey || String(m.id) === matchKey);
  let matchFilter = matchKey ? String(game?.id || matchKey) : null;
  if (matchFilter) {
    const line = el('p', '本场文书　'+[game?.match_code || matchKey,game?.team_one?.name,game?.team_two?.name].filter(Boolean).join(' · '));
    content.insertBefore(line,search.parentElement);
    button(line,'查看全部场次',() => { matchFilter = null; line.remove(); filter(); });
  }
  function filter() {
    list.replaceChildren();
    const rows = records.filter(r => (!matchFilter || String(r.match_id) === matchFilter) && [r.title,r.id,titleFor(r.kind),r.state,r.match_id].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()));
    if (!rows.length) el('p',search.value ? '没有匹配的文书。' : '暂无可查阅的文书。',list);
    for (const row of rows) {
      const item = button(list,row.title,() => detail(row.id),'entry');
      el('small',[titleFor(row.kind),states[row.state] || row.state,'第 '+row.version+' 版',row.id].join(' · '),item);
    }
  }
  search.oninput = filter;
  filter();
}
async function editor(doc) {
  const context = await api('context');
  fresh(doc ? '修订文书' : '起草文书');
  const form = el('form',null,content);
  const kinds = field(form,'文书类型','select');
  const allowed = doc ? [doc.kind] : Object.keys(templates).filter(k => context.create_kinds?.includes(k));
  if (!allowed.length) { el('p','当前账号可从文书目录查阅和签署获授权的文书。',content); return; }
  allowed.forEach(k => option(kinds,k,titleFor(k)));
  kinds.value = allowed.includes('report') ? 'report' : allowed[0];
  const requestedKind = new URLSearchParams(location.search).get('kind');
  if (!doc && allowed.includes(requestedKind)) kinds.value = requestedKind;
  if (doc) { kinds.value = doc.kind; kinds.disabled = true; }
  const title = field(form,'标题','text',doc?.title || '');
  title.required = true;
  const team = field(form,'队伍编号','text',doc?.team_id || context.team_id);
  const match = field(form,'正式场次编号','text',doc?.match_id);
  let games = [];
  const scoreOrder = el('p',null,form);
  function showOrder() {
    const game = games.find(m => String(m.id) === match.value);
    const names = [game?.team_one?.name,game?.team_two?.name];
    scoreOrder.textContent = ['decision','result_notice'].includes(kinds.value) && names.every(Boolean) ? '比分顺序　'+names.join(' 对 ') : '';
    if (game?.team_one_score == null || game.team_two_score == null) return;
    const original = kinds.value === 'result_notice' ? Object.fromEntries(fields || [])['原比分'] : correctionFields?.['原比分'];
    if (original && !original.value) original.value = game.team_one_score+':'+game.team_two_score;
  }
  match.oninput = showOrder;
  if (!doc && window.pkcDocumentSchedule) {
    window.pkcDocumentSchedule().then(schedule => {
      const matches = games = schedule?.matches || [];
      const matchList = el('datalist',null,form); matchList.id = 'match-list'; match.setAttribute('list',matchList.id);
      const teamList = el('datalist',null,form); teamList.id = 'team-list'; team.setAttribute('list',teamList.id);
      const teams = new Map();
      const code = new URLSearchParams(location.search).get('match');
      for (const game of matches) {
        const names = [game.team_one,game.team_two].filter(Boolean);
        names.forEach(t => { if (t.team_id) teams.set(t.team_id,t.name); });
        option(matchList,game.id,[game.match_code,names.map(t => t.name).join(' 对 '),game.scheduled_at].filter(Boolean).join(' · '));
        if (code && (game.match_code === code || String(game.id) === code) && !match.value) match.value = game.id;
      }
      teams.forEach((name,id) => option(teamList,id,name)); showOrder();
    }).catch(() => {});
  }
  if (!context.admin && context.team_id) team.readOnly = true;
  if (doc) { team.readOnly = true; match.readOnly = true; }
  const body = el('div',null,form);
  let fields;
  let correctionFields = null;
  function change() {
    body.replaceChildren(); fields = []; correctionFields = null;
    for (const spec of [...templates[kinds.value].slice(1),'证据目录（仅填可随文书共享的信息）']) {
      const [name,type] = spec.split('|');
      if (name === '已宣读条款') {
        const group = el('fieldset',null,body); el('legend',name,group);
        const checks = briefingScript.map((line,index) => {
          const label = el('label',null,group); label.className = 'check';
          const checkbox = el('input',null,label); checkbox.type = 'checkbox';
          checkbox.checked = doc?.body?.[name]?.includes(line) || false;
          el('span',index === 7 ? '8. '+line : line,label);
          return checkbox;
        });
        fields.push([name,{get value(){return briefingScript.filter((_,i)=>checks[i].checked);}}]);
        continue;
      }
      if (['候选人','原队长'].includes(name) && context.members?.length) {
        const member = field(body,name,'select');
        option(member,'','请选择队员');
        for (const player of context.members) {
          if (name === '候选人' && player.user_id === context.captain_id) continue;
          option(member,player.user_id, player.name || player.game_id || player.user_id);
        }
        member.value = doc?.body?.[name] || (name === '原队长' ? context.captain_id : '');
        fields.push([name,member]); continue;
      }
      const choices = {
        '赛制':['BO3','BO5','BO7'],'巅峰对决':['无巅峰对决','末局巅峰对决'],
        '改期类别':['单方改期','合意改期'],
        '执行方式':['仅书面决定','变更赛果','竞技处罚'],
        '比赛形式':['线上','线下'],
        '争议类别':['首次嘲讽','正式改期','弃权','判罚异议','赛果异议','其他违规'],
        '办理通道':['交接','联署']
      }[name];
      const input = field(body,name,choices ? 'select' : type || 'textarea',doc?.body?.[name]);
      if (choices) {
        option(input,'','请选择');
        choices.forEach(value => option(input,value,value));
        if (doc?.body?.[name] && !choices.includes(doc.body[name])) option(input,doc.body[name],doc.body[name]);
        input.value = doc?.body?.[name] || '';
      }
      if (name === '拟生效场次') input.setAttribute('list','match-list');
      if (name === '改期类别' && !input.value) input.value = '单方改期';
      if (name === '稿件版本' && !input.value) input.value = '2026-11-19';
      if (type === 'number') input.min = '1';
      if (name === '拟开赛时间') input.step = '1800';
      fields.push([name,input]);
      if (name === '执行方式' && kinds.value === 'decision') {
        const region = el('fieldset',null,body);
        el('legend','赛果更正',region);
        el('p','按关联场次的队伍顺序填写比分。',region);
        correctionFields = {};
        for (const key of ['原比分','公布比分','更正理由']) {
          const value = field(region,key,key === '更正理由' ? 'textarea' : 'text',doc?.body?.[key]);
          if (key !== '更正理由') value.placeholder = '例如 3:1';
          correctionFields[key] = value;
        }
        function toggle() {
          region.hidden = region.disabled = input.value !== '变更赛果';
          Object.values(correctionFields).forEach(value => { value.required = !region.disabled; });
        }
        input.onchange = toggle; toggle();
      }
    }
  }
  function updateForm() {
    change(); showOrder();
    if (kinds.value !== 'appeal') return;
    const inputs = Object.fromEntries(fields);
    const category = inputs['争议类别'];
    function updateAppeal() {
      inputs['小局结束时间'].required = category.value === '首次嘲讽';
      inputs['所涉正式文书编号'].required = ['正式改期','弃权','判罚异议','赛果异议'].includes(category.value);
      for (const key of ['小局结束时间','所涉正式文书编号']) {
        inputs[key].parentElement.firstChild.textContent = key+(inputs[key].required ? '（必填）' : '');
      }
    }
    category.onchange = updateAppeal; updateAppeal();
  }
  updateForm(); kinds.onchange = updateForm;
  const shared = field(form,'随文附件（所有可查看本版本者均可下载）','file');
  const privateFiles = field(form,'受限证据原件（作者及组委会查阅）','file');
  shared.multiple = privateFiles.multiple = true;
  async function attachments(input) {
    return Promise.all(Array.from(input.files,file => new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({name:file.name,data:String(reader.result).split(',')[1]});
      reader.onerror = () => reject(new Error('读取附件失败，请重新选择。'));
      reader.readAsDataURL(file);
    })));
  }
  const save = el('button',doc ? '保存新版本' : '保存草稿',form);
  save.type = 'submit';
  form.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const body = {...doc?.body,...Object.fromEntries(fields.map(([k,v]) => [k,v.value]))};
      if (correctionFields) {
        for (const [key,input] of Object.entries(correctionFields)) {
          if (body['执行方式'] === '变更赛果') body[key] = input.value.trim();
          else delete body[key];
        }
      }
      if (kinds.value === 'briefing') body['宣读内容及适用判罚'] = [...body['已宣读条款'],body['罚选边及其他判罚']].filter(Boolean).join('\n');
      for (const [key,input] of [['attachments',shared],['restricted_attachments',privateFiles]]) {
        if (input.files.length) body[key] = [...(body[key] || []),...await attachments(input)];
      }
      const saved = await api(doc ? 'revise' : 'create',{id:doc?.id,version:doc?.version,kind:kinds.value,title:title.value.trim(),body,team_id:team.value.trim() || null,match_id:match.value.trim() || null});
      await detail(saved.id || doc.id);
    },save);
  };
}
function showData(parent,data,documentVersion) {
  if (data == null || data === '') return;
  if (typeof data !== 'object') { el('p',String(data),parent); return; }
  for (const [key,value] of Object.entries(data)) {
    if (['attachments','restricted_attachments'].includes(key) && Array.isArray(value)) {
      el('h3',key === 'attachments' ? '随文附件' : '受限证据原件',parent);
      for (const [index,file] of value.entries()) {
        if (documentVersion) {
          const ref = new URL('/documents.html',location.origin);
          ref.search = new URLSearchParams({doc:documentVersion.id,version:String(documentVersion.version)});
          ref.hash = key+'-'+index;
          const permalink = el('a','此附件的固定链接',parent);
          permalink.href = ref.href;
          permalink.id = key+'-'+index;
        }
        button(parent,file.name || '下载附件',() => {
        const bytes = Uint8Array.from(atob(file.data),c => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
        const link = el('a'); link.href = url; link.download = file.name || '附件'; link.click();
        setTimeout(() => URL.revokeObjectURL(url),30000);
        });
      }
    } else if (typeof value === 'object' && value !== null) {
      const group = el('details',null,parent); el('summary',Array.isArray(data) ? '记录 '+(Number(key)+1) : key,group); showData(group,value);
    } else if (value != null && value !== '') el('p',(words[key] || key)+'　'+(words[value] || value),parent);
  }
}
async function detail(id,version) {
  const doc = await api('detail',{id,version});
  openId = id; fresh(doc.title);
  el('p',[titleFor(doc.kind),states[doc.state] || doc.state,'第 '+doc.version+' 版',doc.id].join(' · '),content);
  if (doc.match_id) {
    const matchInfo = el('p','关联场次　'+doc.match_id,content);
    window.pkcDocumentSchedule?.().then(schedule => {
      const game = schedule?.matches?.find(m => String(m.id) === String(doc.match_id));
      if (!game) return;
      const names = [game.team_one?.name,game.team_two?.name].filter(Boolean).join(' 对 ');
      const time = game.scheduled_at ? new Date(game.scheduled_at).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong'}) : '';
      matchInfo.textContent = '关联场次　'+[game.match_code,names,time].filter(Boolean).join(' · ');
    }).catch(() => {});
  }
  if (doc.captain_change) {
    el('h3','队长交接',content); showData(content,doc.captain_change);
  }
  if (doc.published_at) el('p','公开时间　'+new Date(doc.published_at).toLocaleString('zh-HK',{timeZone:'Asia/Hong_Kong'}),content);
  const ref = new URL('/documents.html',location.origin);
  ref.search = new URLSearchParams({doc:id,version:String(doc.version)});
  const permalink = el('a','此版本的固定链接',content);
  permalink.href=ref.href;
  showData(content,doc.body,doc);
  if (doc.withdrawal) { el('h3','退赛处理结果',content); showData(content,doc.withdrawal); }
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  if (doc.match_effects?.length || (doc.match_effects && !Array.isArray(doc.match_effects))) { el('h3','关联比赛执行记录',content); showData(content,doc.match_effects); }
  for (const [key,label] of [['signatures','签署记录'],['deliveries','送达记录'],['reads','阅读记录'],['decisions','决定及理由'],['versions','历史版本']]) {

    const box = el('details',null,content); el('summary',label,box);
    if (!doc[key]?.length) el('p','暂无记录。',box);
    else if (key === 'versions') for (const item of doc.versions) {
      const v = item.version ?? item; button(box,'查看第 '+v+' 版',() => detail(id,v));
    } else showData(box,doc[key]);
  }
  if (!version && ['decision','violation'].includes(doc.kind)) window.pkcDiscipline?.(doc,content);
  if (!version && doc.kind === 'appeal') window.pkcCaseClock?.(doc,content);
  if (version) { button(content,'返回当前版本',() => detail(id)); return; }
  const actions = el('div',null,content); actions.className = 'row';
  if (doc.permissions?.revise) button(actions,'修订文书',() => editor(doc));
  for (const [action,label] of [['read','登记已读'],['sign','本人签署'],['send','正式发送'],['publish','公开此版本'],['approve','批准并执行'],['archive','归档'],['reject','驳回并说明理由'],['waive','批准不可抗力免签']]) {
    if (action === 'approve' && ['decision','violation'].includes(doc.kind)) continue;
    if (action !== 'read' && !doc.permissions?.[action]) continue;
    button(actions,label,async () => {
      if (!window.confirm('确认'+label+'《'+doc.title+'》第 '+doc.version+' 版？')) return;
      const extra = {};
      if (action === 'approve' && doc.kind === 'captain_change') {
        if (!window.confirm('已核验材料属实，且候选人无禁赛或失格情形？')) return;
        extra.eligibility_checked = true;
        const reason = window.prompt('强制更替依据（普通交接或联署可留空）','');
        if (reason === null) return;
        if (reason.trim()) extra.forced_reason = reason.trim();
      }
      if (action === 'reject' || action === 'waive') {
        extra.reason = window.prompt('填写书面理由')?.trim();
        if (!extra.reason) return;
      }
      await api(action,{id,version:doc.version,...extra}); await detail(id);
    });
  }
  if (doc.captain_change?.effective_at && !doc.captain_change.saibao_confirmed_at && (await api('context')).admin) {
    button(actions,'确认已同步赛宝',async () => {
      if (!window.confirm('已在赛宝完成队长变更？')) return;
      await api('confirm_saibao',{id,version:doc.version}); await detail(id);
    });
  }
  if (doc.permissions?.delegate) {
  const delegation = el('details',null,content); el('summary','队内授权',delegation);
  const delegate = field(delegation,'队员账号编号');
  const scope = field(delegation,'办理范围','select');
  for (const [value,label] of [['edit','编辑'],['submit','提交'],['revoke','撤销授权']]) option(scope,value,label);
  button(delegation,'保存授权',async () => {
    if (!delegate.value.trim()) { delegate.focus(); return; }
    await api('delegate',{id,version:doc.version,user_id:delegate.value.trim(),scope:scope.value}); await detail(id);
  });
  }
  if (doc.permissions?.contact) {
    const panel = el('details',null,content); el('summary','临时联络人备案',panel);
    const who = field(panel,'临时联络人账号编号');
    const reason = field(panel,'备案或恢复履职依据','textarea');
    for (const [action,label] of [['contact','备案临时联络人'],['restore_contact','登记队长恢复履职']]) {
      button(panel,label,async () => {
        if (action === 'contact' && !who.value.trim()) { who.focus(); return; }
        if (!reason.value.trim()) { reason.focus(); return; }
        await api(action,{id,version:doc.version,user_id:who.value.trim(),reason:reason.value.trim()}); await detail(id);
      });
    }
  }
  if (!doc.permissions?.recuse) return;
  const manager = el('details',null,content); el('summary','事件回避',manager);
  const user = field(manager,'回避人员账号编号');
  button(manager,'登记回避',async () => {
    if (!user.value.trim()) { user.focus(); return; }
    if (window.confirm('确认登记该人员回避？')) { await api('recuse',{id,version:doc.version,user_id:user.value.trim()}); await detail(id); }
  });
}
async function audit() {
  fresh('送达记录');
  const query = field(content,'按标题、文书编号、收件人或发送人检索','search');
  const start = field(content,'送达日期起（香港时间）','date');
  const end = field(content,'送达日期止（香港时间）','date');
  const result = el('div',null,content);
  const records = await api('audit');
  function filter() {
    result.replaceChildren();
    for (const row of records) {
      const date = new Date(row.sent_at);
      const day = Number.isFinite(date.getTime()) ? new Date(+date + 8*3600000).toISOString().slice(0,10) : '';
      if ((start.value && day < start.value) || (end.value && day > end.value)) continue;
      if (!Object.values(row).join(' ').toLowerCase().includes(query.value.trim().toLowerCase())) continue;
      const record = el('article',null,result);
      button(record,row.title || row.doc,() => detail(row.doc,row.version));
      showData(record,row);
    }
    if (!result.childElementCount) el('p','没有匹配的送达记录。',result);
  }
  for (const input of [query,start,end]) input.oninput = filter;
  filter();
}
document.querySelector('#audit').onclick = () => run(audit);
document.querySelector('#inbox').onclick = () => run(inbox);
document.querySelector('#create').onclick = () => run(() => editor());
document.querySelector('#audit').hidden = true;
api('context').then(context => {
  document.querySelector('#audit').hidden = !context.admin;
  document.querySelector('#create').hidden = !context.create_kinds?.length;
}).catch(()=>{});
const officeParams = new URLSearchParams(location.search);
if (officeParams.has('doc')) {
  run(() => detail(officeParams.get('doc'),Number(officeParams.get('version')) || undefined));
} else {
  run(officeParams.get('kind') === 'result_notice' ? () => editor() : inbox);
}


if (document.querySelector('meta[name="pkc-local-office"]')) {
  const accounts = el('a','切换预览账号',document.querySelector('nav'));
  accounts.href = '/__office/accounts';
}
