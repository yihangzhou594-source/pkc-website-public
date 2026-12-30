(() => {
  function rpc(method, args) {
    if (window.PkcLocalMatchRpc && location.hostname === '127.0.0.1') {
      return Promise.resolve(window.PkcLocalMatchRpc(method, args));
    }
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ error: { message: 'Request timed out' } }), 8000);
      const finish = result => { clearTimeout(timer); resolve(result); };
      window.dispatchEvent(new CustomEvent('pkc-match-rpc', { detail: { method, args, resolve: finish } }));
    });
  }

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function currentRate(market, outcome) {
    if (!market || !outcome) return null;
    const pool = Number(market.carry || 0) + Object.values(market.pools).reduce((total, value) => total + Number(value), 0);
    const outcomePool = Number(market.pools[outcome] || 0);
    if (!outcomePool) return null;
    return Math.floor(pool * .95) / outcomePool;
  }

  function estimate(market, outcome, stake) {
    const pool = Number(market.carry || 0) + Object.values(market.pools).reduce((total, value) => total + Number(value), 0);
    if (pool < (market.kind === 'winner' ? 40 : 30)) return null;
    const rate = currentRate(market, outcome);
    return rate === null ? null : Math.floor(stake * rate);
  }

  window.PkcMatchDetail = {
    mount(code, actions, panel, en) {
      const t = (zh, english) => en ? english : zh;
      let timing;
      const form = element('form');
      form.className = 'pkc-match-prediction';
      panel.append(form);
      const status = element('p');
      status.setAttribute('role', 'status');
      form.append(status);
      const timingStatus = element('p');
      timingStatus.className = 'pkc-match-timing';
      timingStatus.setAttribute('role', 'status');
      actions.after(timingStatus);
      function showTimes() {
        const start = new Date(timing.scheduled_at);
        const end = new Date(timing.settle_at);
        const format = new Intl.DateTimeFormat(en ? 'en-HK' : 'zh-HK', {
          timeZone: 'Asia/Hong_Kong', dateStyle: 'medium', timeStyle: 'short'
        });
        timingStatus.textContent = t('开赛及封盘', 'Start and close') + ' ' + format.format(start) +
          ' HK / ' + t('预计结算', 'Scheduled settlement') + ' ' + format.format(end) + ' HK';
      }
      void rpc('get_knockout_match_timing', { p_code: code }).then(({ data }) => {
        if (!data?.scheduled_at || !data.settle_at) return;
        timing = data;
        showTimes();
        if (!data.can_reschedule) return;
        const edit = element('button', t('修改开赛时间', 'Change start time'));
        edit.type = 'button';
        actions.append(edit);
        edit.addEventListener('click', () => {
          const editor = element('form');
          const label = element('label', t('香港开赛时间 ', 'Hong Kong start time '));
          const input = element('input');
          input.type = 'datetime-local';
          input.required = true;
          input.value = new Date(Date.parse(timing.scheduled_at) + 8 * 3600000).toISOString().slice(0, 16);
          label.append(input);
          const save = element('button', t('保存', 'Save'));
          const cancel = element('button', t('取消', 'Cancel'));
          cancel.type = 'button';
          editor.append(label, save, cancel);
          actions.after(editor);
          edit.disabled = true;
          input.focus();
          function close() { editor.remove(); edit.disabled = false; edit.focus(); }
          cancel.onclick = close;
          editor.onsubmit = async event => {
            event.preventDefault();
            save.disabled = true;
            const result = await rpc('reschedule_knockout_match', {
              p_code: code, p_start: new Date(input.value + '+08:00').toISOString(),
              p_expected_start: timing.scheduled_at
            });
            save.disabled = false;
            if (result.error) {
              timingStatus.textContent = result.error.message;
              return;
            }
            timing = result.data;
            showTimes();
            close();
            if (panel.open) void load();
          };
        });
      });
      let loading = false;
      let boundary;
      let refreshRates;
      let polling = false;
      const rateTimer = setInterval(async () => {
        if (polling || loading || !panel.open || !panel.isConnected || !refreshRates) return;
        polling = true;
        const refresh = refreshRates;
        try {
          const { data } = await rpc('get_r16_pool');
          const match = data?.matches?.find(item => item.code === code);
          if (match && refresh === refreshRates && panel.open && panel.isConnected) refresh(match);
        } finally {
          polling = false;
        }
      }, 5000);
      panel.closest('dialog')?.addEventListener('close', () => clearInterval(rateTimer), { once: true });
      panel.closest('dialog')?.addEventListener('close', () => clearTimeout(boundary), { once: true });
      async function load() {
        if (loading || !panel.isConnected) return;
        loading = true;
        refreshRates = null;
        clearTimeout(boundary);
        form.replaceChildren(status);
        status.textContent = t('正在载入竞猜…', 'Loading predictions…');
        const { data, error } = await rpc('get_r16_pool');
        loading = false;
        if (error) {
          status.textContent = t('竞猜加载失败，请重新展开。', 'Could not load predictions. Reopen to retry.');
          return;
        }
        const match = data?.matches?.find(item => item.code === code);
        let market = match?.markets?.find(item => item.kind === 'winner');
        if (!market) {
          status.textContent = t('本场竞猜尚未发布。', 'Predictions are unavailable for this match.');
          return;
        }
        const cutoff = Date.parse(timing?.scheduled_at || match.scheduled_at || match.starts_at);
        const balance = Number(data.wallet?.balance || 0);
        const active = market.entries.find(item => item.mine && item.status === 'active');
        const open = market.status === 'open' && !match.result && !(Date.now() >= cutoff);
        const canSubmit = open && Boolean(data.wallet) && !active && balance >= 5;
        if (open && Number.isFinite(cutoff) && cutoff - Date.now() < 2147483647) {
          boundary = setTimeout(load, Math.max(0, cutoff - Date.now()));
        }
        status.textContent = active
          ? t('已支持 ', 'Submitted for ') + (active.outcome === 'A' ? match.one : match.two) + ' / ' + active.stake
          : open && data.wallet ? t('可用积分 ', 'Available points ') + balance
          : open ? '' : t('本场当前不可竞猜。', 'Predictions are closed.');
        const feedback = element('p');
        feedback.className = 'pkc-prediction-feedback';
        let picked;
        let busy = false;
        let scoreMarket = match.markets.find(item => item.kind === 'score');
        const activeScore = scoreMarket?.entries.find(item => item.mine && item.status === 'active');
        const scoreOpen = scoreMarket?.status === 'open' && !match.result && !(Date.now() >= cutoff);
        for (const [entry, book, label] of [[active, market, t('胜方', 'Winner')], [activeScore, scoreMarket, t('比分', 'Score')]]) {
          if (!entry) continue;
          const record = element('p', label + ' ' + entry.outcome + ' / ' + entry.stake);
          if (!match.result && !(Date.now() >= cutoff) && ['open', 'paused'].includes(book.status)) {
            const cancel = element('button', t('取消竞猜', 'Cancel prediction'));
            cancel.type = 'button';
            cancel.setAttribute('aria-label', t('取消竞猜 ', 'Cancel prediction ') + label);
            cancel.onclick = async () => {
              if (busy || !confirm(t('取消这项竞猜并退回积分？', 'Cancel and return the points?'))) return;
              busy = true;
              cancel.disabled = true;
              update();
              const { error } = await rpc('r16_cancel', { p_entry: entry.id, p_request: crypto.randomUUID() });
              busy = false;
              if (error) { status.textContent = error.message; cancel.disabled = false; update(); }
              else await load();
            };
            record.append(' ', cancel);
          }
          form.append(record);
        }
        const output = element('output');
        output.setAttribute('aria-live', 'polite');
        const submit = element('button', t('确认竞猜', 'Submit prediction'));
        submit.disabled = true;
        const rows = ['A', 'B'].map(side => {
          const row = element('div');
          row.className = 'pkc-prediction-team';
          const choice = element('input');
          choice.type = 'radio';
          choice.name = 'winner';
          choice.value = side;
          choice.disabled = !canSubmit;
          const team = side === 'A' ? match.one : match.two;
          const label = element('label');
          const name = element('span', team);
          const odds = element('small');
          odds.className = 'pkc-team-rate';
          label.append(choice, name, odds);
          const points = element('input');
          points.type = 'number';
          points.min = '5';
          points.max = String(balance);
          points.step = '1';
          points.value = active?.outcome === side ? active.stake : '5';
          points.disabled = !canSubmit;
          points.setAttribute('aria-label', team + t(' 投入积分', ' points'));
          const entry = { side, points, choice, odds };
          choice.onchange = points.oninput = () => {
            choice.checked = true;
            picked = entry;
            update();
          };
          row.append(label, points);
          form.append(row);
          return entry;
        });
        const score = element('select');
        const scoreStake = element('input');
        scoreStake.type = 'number';
        scoreStake.min = '5';
        scoreStake.step = '1';
        scoreStake.max = String(balance);
        scoreStake.value = '5';
        scoreStake.setAttribute('aria-label', t('比分投入积分', 'Score points'));
        score.append(element('option', t('不猜比分', 'Skip score prediction')));
        score.options[0].value = '';
        const wins = Math.floor(Number(match.best_of || 5) / 2) + 1;
        for (let losses = 0; losses < wins; losses++) {
          const option = element('option', wins + ':' + losses);
          option.value = option.textContent;
          score.append(option);
        }
        if (scoreMarket && !activeScore) {
          const row = element('div');
          row.className = 'pkc-prediction-team';
          const label = element('label', t('猜比分 ', 'Predict score '));
          label.append(score);
          row.append(label, scoreStake);
          form.append(row);
        }
        score.onchange = scoreStake.oninput = update;
        function scoreOutcome(value = score.value) {
          const side = active?.outcome || picked?.side;
          return side === 'B' ? value.split(':').reverse().join(':') : value;
        }
        function rateText(rate) {
          return rate === null ? t('暂无倍率', 'No rate yet') : (Math.floor(rate * 100) / 100).toFixed(2) + '×';
        }
        refreshRates = latest => {
          if (busy) return;
          const winner = latest.markets?.find(item => item.kind === 'winner');
          const exact = latest.markets?.find(item => item.kind === 'score');
          if (winner?.status !== market.status || exact?.status !== scoreMarket?.status || latest.result !== match.result) {
            void load();
            return;
          }
          market = winner;
          scoreMarket = exact;
          update();
        };
        function update() {
          rows.forEach(({ side, odds }) => { odds.textContent = rateText(currentRate(market, side)); });
          const side = active?.outcome || picked?.side;
          for (const option of Array.from(score.options).slice(1)) {
            option.textContent = side
              ? option.value + '  (' + rateText(currentRate(scoreMarket, scoreOutcome(option.value))) + ')'
              : option.value;
          }
          const points = picked ? Number(picked.points.value) : 0;
          const scorePoints = score.value ? Number(scoreStake.value) : 0;
          const allowScore = Boolean(scoreOpen && !activeScore && data.wallet && (active || (canSubmit && picked)));
          score.disabled = busy || !allowScore;
          scoreStake.disabled = score.disabled || !score.value;
          const valid = !busy && Boolean(picked || score.value) && (!picked || (canSubmit && Number.isInteger(points) && points >= 5))
            && (!score.value || (allowScore && Number.isInteger(scorePoints) && scorePoints >= 5))
            && points + scorePoints <= balance;
          submit.disabled = !valid;
          feedback.textContent = !data.wallet && open ? t('登录后可参与竞猜', 'Sign in to make a prediction')
            : (picked && (!Number.isInteger(points) || points < 5)) || (score.value && (!Number.isInteger(scorePoints) || scorePoints < 5))
              ? t('每项至少投入 5 整数分', 'Enter at least 5 whole points per prediction')
              : points + scorePoints > balance ? t('本次投入超过可用积分', 'Total exceeds your available points')
                : open && !active && balance < 5 ? t('可用积分不足 5 分', 'At least 5 available points are needed')
                  : canSubmit && !picked ? t('请先选择胜方', 'Choose a winner first') : '';
          const estimates = valid ? [
            ...(picked ? [estimate(market, picked.side, points)] : []),
            ...(score.value ? [estimate(scoreMarket, scoreOutcome(), scorePoints)] : [])
          ] : [];
          const payout = estimates.length && estimates.every(value => value !== null)
            ? estimates.reduce((total, value) => total + value, 0) : '—';
          output.textContent = t('预计命中返还 ', 'Estimated return if correct ') + payout;
        }
        const footer = element('section');
        footer.className = 'pkc-prediction-footer';
        footer.append(output, submit);
        form.append(feedback, footer);
        update();
        form.onsubmit = async event => {
          event.preventDefault();
          if (submit.disabled) return;
          if (Date.now() >= cutoff) { void load(); return; }
          busy = true;
          update();
          rows.forEach(row => { row.points.disabled = row.choice.disabled = true; });
          const result = await rpc('r16_submit_match', {
            p_match: match.id, p_winner: picked?.side ?? null, p_winner_stake: picked ? Number(picked.points.value) : null,
            p_score: score.value ? scoreOutcome() : null, p_score_stake: score.value ? Number(scoreStake.value) : null, p_request: crypto.randomUUID()
          });
          if (result.error) {
            status.textContent = result.error.message;
            busy = false;
            rows.forEach(row => { row.points.disabled = row.choice.disabled = !canSubmit; });
            update();
          } else {
            await load();
          }
        };
      }
      panel.addEventListener('toggle', () => { if (panel.open) void load(); });
    }
  };
})();
