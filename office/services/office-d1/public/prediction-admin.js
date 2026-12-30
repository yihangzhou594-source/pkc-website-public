'use strict';

(() => {
  const endpoint = '/api/predictions/manage';
  const statuses = {open:'竞猜开放',closed:'已截止',waiting:'待最终赛果',settled:'已结算',cancelled:'已取消'};
  const correctionStatuses = {pending:'待审',accepted:'已批准',rejected:'已拒绝',superseded:'已失效'};

  const L=(zh,en)=>window.pkcLanguage?.get?.()==='en'?en:zh;
  const bindLabel=(el,render)=>{if(window.pkcLanguage?.bindText)return window.pkcLanguage.bindText(el,render);el.textContent=render();return el;};
  // Task labels are descriptive only; the service continues to authorize all actions.
  function priority(match){
    if(match.correction_pending||match.corrections?.some(c=>c.hold_pending||(c.status==='pending'&&c.base_revision===match.result_revision)))return L('赛果更正待处理','Correction to review');
    if(match.points_release?.pending>0)return L('积分入账待核对','Points payment to verify');
    if(match.can_bind===true&&!match.binding)return L('待绑定直播','Live binding needed');
    return '';
  }
  window.pkcPredictionAdmin = ({api,make,title,panel,empty,badge,stamp,field,checkbox,formButtons,get,button,notify,showError}) => {
    title('竞猜管理','绑定已发布场次与直播记录。收到有效最终比分及已提交统计图后，系统自动结算榜单并将积分计入跨赛季账户。异常更正须独立对账。');
    const page = panel('正式场次');
    const matches = make('div');
    const refresh = button('刷新场次',()=>{
      notify('');
      return load();
    });
    page.append(refresh,matches);

    let firstLoad=true;
    async function load(selected) {
      refresh.disabled = true;
      matches.replaceChildren();if(!firstLoad)matches.append(make('p','help',L('正在读取场次…','Loading fixtures…')));const finish=firstLoad?(window.pkcInitialLoading?.(matches,'正在读取场次…','Loading fixtures…')||(()=>{})):(()=>{});firstLoad=false;
      try {
        const response = await api(endpoint);
        if (!page.isConnected) return false;
        matches.replaceChildren();
        if (!response.matches.length) empty(matches,'暂无已发布的正式场次。');
        const actionable=response.matches.filter(priority);
        if(response.matches.length)matches.append(bindLabel(make('p','help'),()=>L('共 '+response.matches.length+' 场 · '+actionable.length+' 场需处理',response.matches.length+' fixtures · '+actionable.length+' need attention')));
        const ordered=[...actionable,...response.matches.filter(match=>!priority(match))];
        for (const match of ordered) {
          const active = selected?.match_id===match.match_id && selected.release_revision===match.release_revision;
          renderMatch(match,active);
        }
        return true;
      } catch (error) {
        if (page.isConnected) {
          matches.replaceChildren();
          empty(matches,'暂时无法读取场次。');
          showError(error);
        }
        return false;
      } finally {
        finish();refresh.disabled = false;
      }
    }

    function renderMatch(match,active) {
      const record = make('details');
      record.name = 'prediction-matches';
      const teamA = match.team_a_name;
      const teamB = match.team_b_name;
      const summary = make('summary','',teamA+' vs '+teamB+'（'+match.code+'） ');
      summary.append(badge(statuses[match.status]||'状态待核对'));
      if(priority(match))summary.append(bindLabel(make('span','help'),()=>' · '+priority(match)));
      record.append(summary);
      const info = make('div','row start');
      info.append(make('span','help',stamp(match.scheduled_at)+' · BO'+match.best_of));
      record.append(info,make('p','help','赛程版本 '+match.match_version+' · 发布版本 '+match.release_revision));
      if (match.result) record.append(make('p','','最终比分：'+teamA+' '+match.result.a+' : '+match.result.b+' '+teamB));
      record.append(make('p','help',match.chart?'已收到统计图。':'尚未收到统计图。'));
      matches.append(record);
      if (active) {
        record.open = true;
        summary.focus({preventScroll:true});
      }

      if (match.binding) {
        const binding=make('details');binding.append(bindLabel(make('summary'),()=>L('直播绑定详情','Live binding details')));record.append(binding);
        for (const [label,value] of [['直播系列 ID',match.binding.series_id],['直播场次键',match.binding.match_key],
          [teamA+'（直播左方）队伍 ID',match.binding.left_id],[teamB+'（直播右方）队伍 ID',match.binding.right_id]]) {
          const line = make('p','help',label+'：'+value);
          line.style.overflowWrap = 'anywhere';
          binding.append(line);
        }
      }

      if (match.corrections?.length) {
        record.append(make('h3','','赛果更正'));
        if (match.correction_pending) record.append(make('p','help','直播报告与已确认比分不同。审批前，本场继续使用当前比分。'));
        for (const correction of match.corrections) {
          const description = teamA+' '+correction.a+' : '+correction.b+' '+teamB;
          const line = make('p','help',description+' · '+correctionStatuses[correction.status]+' · '+stamp(correction.reported_at));
          record.append(line);
          const evidence = make('p','help','统计图游戏：'+correction.game_id+' · 图表版本 '+correction.chart_revision);
          evidence.style.overflowWrap = 'anywhere';
          record.append(evidence);
          if(correction.hold_pending){
            record.append(make('p','help','此报告触发了积分对账，暂缓新的商城兑换。'));
            if(correction.status==='rejected'){const form=make('form');record.append(form);confirmation(form,'我确认重试解除这条已拒绝报告的对账暂停。','重试解除暂停','retry_reconciliation',match,[],{correction_id:correction.correction_id});}
          }
          if (correction.status !== 'pending' || correction.base_revision !== match.result_revision) continue;
          if(match.points_release?.released)record.append(make('p','help','积分已自动发布；如确认比分错误，须单独核对已兑换商品及积分，不可直接覆盖。'));
          const form = make('form');
          form.setAttribute('aria-label','处理 '+description+' 更正');
          record.append(form);
          field(form,'本次决定','decision',{type:'select',required:true,options:[
            ['','请选择决定'],...(!match.points_release?.released?[['accepted','批准更正']]:[]),['rejected','拒绝更正']
          ]});
          confirmation(form,'我已核对直播报告与当前比分。','提交更正决定','correction',match,['decision'],{
            correction_id:correction.correction_id,result_revision:match.result_revision
          });
        }
      }

      if(match.scoring)record.append(make('p','help','本场评分：准确比分 '+match.scoring.exact+' 分，胜负 '+match.scoring.winner+' 分。'));
      if(match.points_release){
        const points=match.points_release;
        record.append(make('h3','','账户积分入账'));
        if(points.released)record.append(make('p','help',points.pending?'已提交，尚有 '+points.pending+' 笔待确认入账。':'本场积分已发布并完成入账。'));
        else record.append(make('p','help','等待有效赛果及统计图，到账会自动执行。'));
        if(points.released&&points.pending>0){
          const form=make('form');record.append(form);
          confirmation(form,'我确认重试未确认的积分入账。','重试积分入账','retry_points',match,[],{result_revision:match.result_revision});
        }
      }

      if (match.can_bind === true && !match.binding) {
        const form = make('form');
        form.setAttribute('aria-label','绑定直播场次');
        record.append(make('h3','','绑定直播场次'),make('p','help','仅绑定 2027-spring。复制直播工作台中的完整场次键（小组赛含冒号）；双方队伍 ID 必须与已发布赛程 A/B 队伍顺序一致。'),form);
        field(form,'直播系列 ID','series_id',{required:true,maxlength:100});
        field(form,'直播场次键','match_key',{required:true,maxlength:256});
        field(form,teamA+'（直播左方）队伍 ID','left_id',{required:true,maxlength:100});
        field(form,teamB+'（直播右方）队伍 ID','right_id',{required:true,maxlength:100});
        confirmation(form,'我已核对直播场次及双方队伍。','保存直播绑定','bind',match,['series_id','match_key','left_id','right_id']);
      }

      if (match.can_cancel === true && !match.result && match.status !== 'cancelled' && match.status !== 'settled') {
        const form = make('form');
        form.setAttribute('aria-label','取消本场竞猜');
        record.append(make('h3','','取消本场竞猜'),make('p','help','取消后无法恢复本版本的竞猜。已有回执会保留。'),form);
        field(form,'取消原因','reason',{type:'select',required:true,options:[
          ['','请选择原因'],['双弃权','双弃权'],['场次取消','场次取消'],['赛果需复核','赛果需复核']
        ]});
        confirmation(form,'我确认取消本场竞猜。','取消本场竞猜','cancel',match,['reason']).classList.add('danger');
      }
    }

    function confirmation(form,label,caption,action,match,keys,extra={}) {
      const confirm = checkbox(form,label,'confirmed',false,true);
      const submit = formButtons(form,caption,async fields => {
        if (!confirm.checked || !form.reportValidity()) return;
        const values = Object.fromEntries(keys.map(key=>[key,get(fields,key)]));
        if (Object.values(values).some(value=>!value)) throw new Error('请填写所需资料。');
        if (action === 'bind' && values.left_id === values.right_id) throw new Error('双方直播队伍 ID 必须不同。');
        const result=await api(endpoint,{action,confirmed:true,match_id:match.match_id,match_version:match.match_version,release_revision:match.release_revision,...values,...extra});
        if (!page.isConnected) return;
        if (await load(match)) {
          const pointsMessage=result.pending?'积分已发布，部分入账待重试。':'积分已发布，入账完成。';
          const messages={retry_reconciliation:result.hold_pending?'对账暂停仍待解除，将重试。':'已解除本条对账暂停。',retry_points:pointsMessage,bind:'直播绑定已保存。',cancel:'本场竞猜已取消。',
            correction:values.decision==='accepted'?'更正已批准，竞猜结果已更新。':result.hold_pending?'更正已拒绝，解除兑换暂停待重试。':'更正已拒绝，当前比分未变。'};
          notify(messages[action]);
        }
      });
      submit.disabled = true;
      confirm.addEventListener('change',()=>{submit.disabled=!confirm.checked;});
      return submit;
    }

    void load();
  };
})();
