(() => {
  const aliases = {
    'WB1-1': 'QF-W-M1', 'WB1-2': 'QF-W-M2', 'WB1-3': 'QF-W-M3', 'WB1-4': 'QF-W-M4',
    'WB2-1': 'QF-U-M2', 'WB2-2': 'QF-U-M1', 'LB1-1': 'QF-L-M2', 'LB1-2': 'QF-L-M1'
  };
  const matchCode = key => aliases[key] || key?.replace(/^R16-(\d+)$/, 'R16-M$1');
  const metricNames = {
    k: '击杀', d: '死亡', a: '助攻', cs: '补刀', gold: '金币', gpm: '每分钟金币',
    goldShare: '经济占比', dmgPct: '伤害占比', tankPct: '承伤占比', kp: '参团率', rating: '评分',
    dmgRaw: '输出伤害（点）', tankRaw: '承受伤害（点）', dmgPerGold: '每金币输出', dmgWan: '输出伤害（万）'
  };
  function summarize(games) {
    const teams = new Map();
    let review = false;
    for (const game of games) {
      const sides = [game.blue, game.red];
      if (!sides.every(side => side?.teamId && side.teamName) || sides[0].teamId === sides[1].teamId) {
        review = true;
        continue;
      }
      for (const side of sides) {
        if (!teams.has(side.teamId)) teams.set(side.teamId, { name: side.teamName, wins: 0 });
      }
      if (['blue', 'red'].includes(game.winner)) teams.get(game[game.winner].teamId).wins++;
      else review = true;
    }
    const sides = [...teams.values()];
    return { teams: sides, review: review || sides.length !== 2 };
  }

  function node(tag, value) {
    const element = document.createElement(tag);
    if (value !== undefined && value !== null) element.textContent = value;
    return element;
  }

  function showData(groups, syncedAt) {
    const root = document.querySelector('.data-page, .site-shell');
    if (!root) return;
    const section = node('section');
    section.className = 'pkc-live-data';
    section.dataset.noI18n = '';
    section.append(node('h2', '逐局赛事数据'), node('p', '同步时间 ' + new Date(syncedAt).toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' }) + '（香港时间）'));
    const selected = new URL(location.href).searchParams.get('match');
    let target;
    for (const [code, games] of groups) {
      const match = node('details');
      const summary = summarize(games);
      const result = window.PkcMatchFeed.get(code);
      const resultText = result?.review ? '赛果待核对' : result?.final ? '赛果 ' + result.teams.map(team => team.wins).join(':') : '';
      const title = node('summary', [code.startsWith('unlinked:') ? '未关联赛程' : code, summary.teams.length === 2 && summary.teams.map(team => team.name).join(' vs '), games.length + ' 局', resultText].filter(Boolean).join(' / '));
      match.append(title);
      for (const game of games) {
        const detail = node('details');
        const blue = game.blue || {};
        const red = game.red || {};
        detail.append(node('summary', [game.label || game.id, blue.teamName + ' vs ' + red.teamName].join(' / ')));
        detail.addEventListener('toggle', () => {
          if (!detail.open || detail.dataset.loaded) return;
          detail.dataset.loaded = 'true';
          for (const [label, value] of [
            ['小局编号', game.id], ['图表发布时间', game.publishedAt], ['日期', game.date], ['时长', game.duration], ['胜方', game[game.winner]?.teamName],
            ['蓝方击杀', blue.score], ['红方击杀', red.score], ['蓝方总伤害（万）', blue.totalDamageWan],
            ['红方总伤害（万）', red.totalDamageWan]
          ]) detail.append(node('p', label + '　' + (value ?? '—')));
          for (const side of [blue, red]) {
            const players = side.players || [];
            const keys = [...new Set([...Object.keys(metricNames), ...players.flatMap(player => Object.keys(player.metrics || {}))])];
            const scroller = node('div');
            scroller.className = 'pkc-stats-table';
            scroller.tabIndex = 0;
            scroller.setAttribute('role', 'region');
            scroller.setAttribute('aria-label', (side.teamName || '队伍') + '选手数据');
            const table = node('table');
            table.append(node('caption', side.teamName || '队伍'));
            const thead = node('thead');
            const head = node('tr');
            for (const value of ['位置序号', '选手', '英雄', '分路', ...keys.map(key => metricNames[key] || key)]) head.append(node('th', value));
            thead.append(head);
            table.append(thead);
            const tbody = node('tbody');
            for (const player of players) {
              const row = node('tr');
              for (const value of [player.slot, player.name, player.hero, player.lane, ...keys.map(key => player.metrics?.[key])]) row.append(node('td', value ?? '—'));
              tbody.append(row);
            }
            table.append(tbody);
            scroller.append(table);
            detail.append(scroller);
          }
          if (!game.charts.length) detail.append(node('p', '本局数据图尚未发布'));
          const chartNames = { top: '对抗路', jungle: '打野', mid: '中路', bottom: '发育路', support: '游走', overview: '五路总览' };
          for (const chart of game.charts) {
            if (!/^\/match-feed\/charts\/[a-f0-9]{64}\.png$/.test(chart.url)) continue;
            const figure = node('figure');
            const title = chartNames[chart.name] || chart.name;
            const image = node('img');
            image.src = chart.url;
            image.alt = title + '数据图';
            image.loading = 'lazy';
            const full = node('a', '打开' + title + '原图');
            full.href = chart.url;
            figure.append(node('figcaption', title), image, full);
            detail.append(figure);
          }
        });
        match.append(detail);
      }
      if (code && code === selected) { match.open = true; target = match; }
      section.append(match);
    }
    const footer = root.querySelector('footer');
    if (footer?.parentElement === root) root.insertBefore(section, footer);
    else root.append(section);
    target?.scrollIntoView({ block: 'start' });
  }

  const dataPage = /^\/data(?:\.html)?\/?$/.test(location.pathname);
  let syncing = false;
  async function refresh() {
    if (syncing) return;
    syncing = true;
    try {
      const response = await fetch('/match-feed/latest.json', { cache: 'no-cache' });
      if (!response.ok) throw Error('Snapshot unavailable');
      const snapshot = await response.json();
      const pulls = dataPage ? {} : await fetch('/match-feed/result-pulls.json', { cache: 'no-cache' })
        .then(response => response.ok ? response.json() : {}).catch(() => ({}));
      const groups = new Map();
      for (const game of snapshot.games) {
        const code = matchCode(game.matchKey);
        const pair = [game.blue?.teamId, game.red?.teamId];
        const key = code || 'unlinked:' + (pair.every(Boolean) ? JSON.stringify(pair.sort()) : game.id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(game);
      }
      window.PkcMatchFeed = new Map([...groups].filter(([code]) => code && !code.startsWith('unlinked:'))
        .map(([code, games]) => [code, summarize(games)]));

      const teamNames = new Map();
      for (const game of snapshot.games) {
        for (const team of [game.blue, game.red]) {
          if (team?.teamId && team.teamName) teamNames.set(team.teamId, team.teamName);
        }
      }
      const results = new Map((snapshot.matches || []).map(match => [match.matchKey, match]));
      for (const record of Object.values(pulls)) {
        if (record.result) {
          const key = record.result.matchKey;
          results.set(key, { ...results.get(key), ...record.result });
        }
      }
      for (const match of results.values()) {
        const code = matchCode(match.matchKey);
        if (!code) continue;
        const ids = match.teamIds;
        const hasScores = Array.isArray(match.score) && match.score.length === 2 &&
          match.score.every(score => Number.isInteger(score) && score >= 0);
        const valid = Array.isArray(ids) && ids.length === 2 && ids.every(Boolean) && ids[0] !== ids[1] && hasScores;
        const final = valid && match.status === 'final' && ids.includes(match.winnerTeamId);
        const teams = valid ? ids.map((id, index) => ({ id, name: teamNames.get(id), wins: match.score[index] })) : [];
        window.PkcMatchFeed.set(code, {
          teams, final, stage: match.stage, winnerTeamId: final ? match.winnerTeamId : null, bestOf: match.bestOf,
          review: match.status === 'conflict' || (match.status === 'final' && !final),
          hasGames: groups.has(code)
        });
      }
      window.PkcResultPulls = pulls;
      window.dispatchEvent(new Event('pkc-match-feed'));
      if (dataPage) showData(groups, snapshot.syncedAt);
    } catch {
      if (dataPage) {
        const root = document.querySelector('.data-page, .site-shell');
        root?.append(node('p', '逐局赛事数据暂不可用，请稍后刷新。'));
      }
    } finally {
      syncing = false;
    }
  }
  if (document.readyState === 'complete') void refresh();
  else window.addEventListener('load', () => void refresh(), { once: true });
  if (!dataPage) setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
})();
