(() => {
  const rounds = [[], [], [], [], [], [], []];
  const match = (column, row, code, ...sources) => {
    const item = { column, row, code, sources };
    rounds[column].push(item);
    return item;
  };
  const winners = (...items) => items.map(item => ({ item, loss: false }));
  const losers = (...items) => items.map(item => ({ item, loss: true }));
  const r16 = Array.from({ length: 8 }, (_, i) => match(0, i, 'R16-M' + (i + 1)));
  const opening = Array.from({ length: 4 }, (_, i) =>
    match(1, i * 2 + .5, 'QF-W-M' + (i + 1), ...winners(...r16.slice(i * 2, i * 2 + 2))));
  const upperA = match(2, 1.5, 'QF-U-M2', ...winners(...opening.slice(0, 2)));
  const upperB = match(2, 5.5, 'QF-U-M1', ...winners(...opening.slice(2)));
  const upperFinal = match(3, 3.5, 'WBF', ...winners(upperA, upperB));
  const lowerA = match(2, 9, 'QF-L-M2', ...losers(...opening.slice(0, 2)));
  const lowerB = match(2, 11, 'QF-L-M1', ...losers(...opening.slice(2)));
  const crossA = match(3, 9, 'LB2-1', ...winners(lowerA), ...losers(upperB));
  const crossB = match(3, 11, 'LB2-2', ...winners(lowerB), ...losers(upperA));
  const lowerSemi = match(4, 10, 'LB3', ...winners(crossA, crossB));
  const lowerFinal = match(5, 10, 'LBF', ...winners(lowerSemi), ...losers(upperFinal));
  match(6, 7.5, 'GF', ...winners(upperFinal, lowerFinal));
  const items = rounds.flat();
  const selected = new URL(location.href).searchParams.get('match');
  const section = document.createElement('section');
  section.className = 'pkc-bracket';
  section.dataset.noI18n = '';
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const link = (href, label) => {
    const node = el('a', label);
    node.href = href;
    return node;
  };
  const ns = 'http://www.w3.org/2000/svg';
  let rendered = '';
  let openedDirectMatch = false;
  let listView = matchMedia('(max-width: 640px)').matches;
  const openOnLoad = selected || new URL(location.href).searchParams.get('stage') === 'knockout';
  let opened = false;
  function render() {
    if (openOnLoad && !opened) {
      const tab = document.querySelector('.schedule-module-tabs button:nth-child(2)');
      if (tab) tab.click();
      opened = Boolean(document.querySelector('.knockout-module'));
    }
    const languageIsEnglish = document.documentElement.lang.startsWith('en');
    const pulls = window.PkcResultPulls || {};
    const byPair = new Map();
    const pairKey = names => JSON.stringify(names.map(name => name.normalize('NFKC').trim().toLowerCase()).sort());
    for (const entry of window.PkcMatchFeed?.values() || []) {
      if (entry.stage !== 'group' || entry.teams.length !== 2 || !entry.teams.every(team => team.name)) continue;
      const key = pairKey(entry.teams.map(team => team.name));
      byPair.set(key, byPair.has(key) ? null : entry);
    }
    for (const card of document.querySelectorAll('.tournament-schedule-page .fixture-match:not(.knockout-module .fixture-match)')) {
      const names = [...card.querySelectorAll('.fixture-team-name b')].map(node => node.textContent);
      const entry = byPair.get(pairKey(names));
      const code = card.querySelector('header span')?.textContent?.trim();
      const failed = pulls[code]?.status === 'error' && !entry?.final && !card.classList.contains('completed');
      let label = card.querySelector('.pkc-group-feed-score');
      if (!failed && (!entry || card.classList.contains('completed') || (!entry.final && !entry.review && !entry.hasGames && !entry.teams.some(team => team.wins)))) {
        label?.remove();
        continue;
      }
      const score = names.map(name => entry?.teams.find(team => pairKey([team.name]) === pairKey([name]))?.wins).join(':');
      const winner = entry?.teams.find(team => team.id === entry.winnerTeamId);
      const value = failed ? (languageIsEnglish ? 'Result sync failed' : '赛果拉取失败') : entry.review ? (languageIsEnglish ? 'Result needs review' : '局分待核对')
        : (entry.final ? (languageIsEnglish ? 'Result ' : '赛果 ') : (languageIsEnglish ? 'Recorded ' : '已录入 ')) + score
          + (winner ? ' / ' + winner.name + (languageIsEnglish ? ' wins' : ' 获胜') : '');
      if (!label) {
        label = el('p', value, 'pkc-group-feed-score');
        card.append(label);
      } else if (label.textContent !== value) label.textContent = value;
      label.classList.toggle('pkc-result-pull-error', failed);
    }
    const module = document.querySelector('.knockout-module');
    if (!module) return;
    const en = document.documentElement.lang.startsWith('en');
    const t = (zh, english) => en ? english : zh;
    const cards = new Map([...module.querySelectorAll('.fixture-match')].map(card =>
      [card.querySelector('header span')?.textContent.trim(), card]));
    const teams = code => [...(cards.get(code)?.querySelectorAll('.fixture-team-name b') || [])].map(node => node.textContent);
    const feed = window.PkcMatchFeed;
    const signature = JSON.stringify([en, pulls, feed ? [...feed] : null, ...[...cards].map(([code, card]) => [code, teams(code), card.querySelector('.fixture-result-summary')?.textContent, Boolean(card.querySelector('.edit-match-result'))])]);
    module.classList.add('pkc-bracket-source');
    if (section.parentElement === module && rendered === signature) return;
    rendered = signature;
    section.lang = en ? 'en' : 'zh-HK';
    section.replaceChildren();
    const names = item => {
      const live = teams(item.code);
      if (live.length === 2) return live;
      const imported = feed?.get(item.code);
      if (imported?.teams.length === 2 && imported.teams.every(team => team.name)) return imported.teams.map(team => team.name);
      return item.sources.length ? item.sources.map(({ item: from, loss }) => {
        const prior = cards.get(from.code);
        const sides = [...(prior?.querySelectorAll('.fixture-team') || [])];
        const winner = sides.findIndex(side => side.classList.contains('winner'));
        const result = feed?.get(from.code);
        if (!prior?.classList.contains('completed') && result?.final && result.teams.every(team => team.name)) {
          return result.teams.find(team => (team.id !== result.winnerTeamId) === loss).name;
        }
        return winner >= 0 && sides.length === 2
          ? teams(from.code)[loss ? 1 - winner : winner]
          : from.code + t(loss ? ' 败者' : ' 胜者', loss ? ' loser' : ' winner');
      }) : [t('队伍待定', 'Team TBD'), t('队伍待定', 'Team TBD')];
    };
    const stage = item => ({ WBF: t('胜者组决赛', 'Upper final'), LBF: t('败者组决赛', 'Lower final'),
      LB3: t('败者组半决赛', 'Lower semifinal'), GF: t('总决赛', 'Grand final') })[item.code] || item.code;
    function importedScore(item) {
      const entry = feed?.get(item.code);
      if (!entry) return '';
      if (entry.review) return t('局分待核对', 'Game results need review');
      if (!entry.teams.length || (!entry.final && entry.teams.every(team => team.wins === 0) && !entry.hasGames)) return "";
      const ordering = names(item);
      const normalize = value => value.normalize('NFKC').trim().toLowerCase();
      const ordered = ordering.map(name => entry.teams.find(team => team.name && normalize(team.name) === normalize(name)));
      if (!ordered.every(Boolean) || ordered[0] === ordered[1]) return t('局分待核对', 'Game results need review');
      return { score: ordered.map(team => team.wins).join(':'), final: entry.final, leader: entry.final ? ordered.find(team => team.id === entry.winnerTeamId)?.name : ordered.find(team => team.wins > ordered.find(other => other !== team).wins)?.name };
    }
    function showMatch(detail) {
      const dialog = el('dialog', '', 'pkc-match-sheet');
      dialog.setAttribute('aria-labelledby', 'pkc-sheet-title');
      const title = el('h2', stage(detail));
      title.id = 'pkc-sheet-title';
      const close = el('button', t('关闭', 'Close'));
      close.type = 'button';
      close.autofocus = true;
      close.onclick = () => dialog.close();
      dialog.append(title, close, el('p', names(detail).join('  vs  ')));
      const score = cards.get(detail.code)?.querySelector('.fixture-result-summary strong')?.textContent;
      if (score) {
        const winner = cards.get(detail.code)?.querySelector('.fixture-team.winner .fixture-team-name b')?.textContent;
        dialog.append(el('p', t('正式赛果 ', 'Official result ') + score +
          (winner ? ' / ' + winner + t(' 获胜', ' wins') : '')));
      }
      if (!score && !feed?.get(detail.code)?.final && pulls[detail.code]?.status === 'error')
        dialog.append(el('p', t('赛果拉取失败', 'Result sync failed'), 'pkc-result-pull-error'));
      const imported = importedScore(detail);
      if (imported && !score) {
        dialog.append(el('p', typeof imported === 'string' ? imported
          : (imported.final ? t('赛果 ', 'Result ') : t('已录入小局 ', 'Recorded games ')) + imported.score));
        if (typeof imported !== 'string' && imported.leader)
          dialog.append(el('p', imported.leader + (imported.final ? t(' 获胜', ' wins') : t(' 暂时领先', ' leads'))));
      }
      const actions = el('div', '', 'pkc-match-actions');
      if ((feed?.has(detail.code) && feed.get(detail.code).hasGames !== false) || r16.slice(0, 2).includes(detail)) {
        actions.append(link('/data?match=' + detail.code, t('比赛数据图', 'Match data')));
      } else {
        actions.append(el('span', t('比赛数据图尚未收录', 'Match charts unavailable')));
      }
      actions.append(link('/documents.html?match=' + encodeURIComponent(detail.code), t('本场文书', 'Match documents')));
      const resultEditor = cards.get(detail.code)?.querySelector('.edit-match-result');
      if (resultEditor) {
        const editResult = el('button', cards.get(detail.code).classList.contains('completed')
          ? t('修改赛果', 'Edit result') : t('录入赛果', 'Record result'));
        editResult.type = 'button';
        editResult.onclick = () => {
          if (resultEditor.disabled || !resultEditor.isConnected) return;
          dialog.close();
          resultEditor.click();
        };
        actions.append(editResult);
      }
      dialog.append(actions);
      const panel = el('details');
      panel.append(el('summary', t('本场竞猜', 'Match predictions')));
      dialog.append(panel);
      window.PkcMatchDetail?.mount(detail.code, actions, panel, en);
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
      panel.open = true;
    }
    {
      section.append(el('h2', t('淘汰赛赛程', 'Knockout bracket')));
      const scroll = el('div', '', 'pkc-bracket-scroll');
      scroll.tabIndex = 0;
      scroll.setAttribute('role', 'region');
      scroll.setAttribute('aria-label', t('淘汰赛对阵图', 'Knockout bracket'));
      const guide = el('div', '', 'pkc-bracket-guide');
      const legend = el('p', t('实线：胜者晋级　虚线：败者流向', 'Solid: winner advances / Dashed: loser drops'));
      const shortcuts = el('div', '', 'pkc-bracket-shortcuts');
      for (const [name, code] of [[t('胜者组', 'Upper'), 'QF-W-M1'], [t('败者组', 'Lower'), 'QF-L-M2'], [t('总决赛', 'Final'), 'GF']]) {
        const shortcut = el('button', name);
        shortcut.type = 'button';
        shortcut.onclick = () => {
          const target = scroll.querySelector('[data-match="' + code + '"]');
          target?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
          target?.focus({ preventScroll: true });
        };
        shortcuts.append(shortcut);
      }
      guide.append(legend, shortcuts);
      section.append(guide, el('p', t('横向滑动查看后续轮次', 'Scroll sideways to see later rounds'), 'pkc-bracket-swipe'));
      const canvas = el('div', '', 'pkc-bracket-canvas');
      const lines = document.createElementNS(ns, 'svg');
      lines.setAttribute('viewBox', '0 0 1536 1024');
      lines.setAttribute('aria-hidden', 'true');
      canvas.append(lines);
      for (const [row, label] of [[8.5, t('败者组', 'Lower bracket')]]) {
        const heading = el('h3', label);
        heading.style.top = (row ? row * 76 : 0) + 'px';
        canvas.append(heading);
      }
      const roundNames = [t('十六强', 'Round of 16'), t('八强首轮', 'Quarter-final opening'),
        t('八强第二轮', 'Quarter-final round 2'), t('四强阶段', 'Final four'),
        t('败者组半决赛', 'Lower semifinal'), t('败者组决赛', 'Lower final'), t('总决赛', 'Grand final')];
      const view = el('button', '', 'pkc-bracket-view');
      view.type = 'button';
      const list = el('div', '', 'pkc-bracket-list');
      const swipeHint = section.querySelector('.pkc-bracket-swipe');
      function updateView() {
        list.hidden = !listView;
        scroll.hidden = listView;
        guide.hidden = listView;
        swipeHint.hidden = listView;
        view.textContent = listView ? t('切换至对阵图', 'Show bracket') : t('切换至场次列表', 'Show match list');
      }
      view.onclick = () => {
        listView = !listView;
        updateView();
      };
      section.insertBefore(view, guide);
      section.insertBefore(list, guide);
      for (const [index, matches] of rounds.entries()) {
        const group = el('section');
        group.append(el('h3', roundNames[index]));
        const rows = el('ul');
        for (const item of matches) {
          const row = el('li');
          const button = el('button', '', 'pkc-bracket-list-match');
          button.type = 'button';
          button.setAttribute('aria-haspopup', 'dialog');
          button.onclick = () => showMatch(item);
          button.append(el('b', names(item).join(' vs ')), el('small', item.code));
          row.append(button);
          rows.append(row);
        }
        group.append(rows);
        list.append(group);
      }
      updateView();
      roundNames.forEach((name, index) => {
        const heading = el('p', name, 'pkc-bracket-round');
        heading.style.left = (16 + index * 218) + 'px';
        canvas.append(heading);
      });
      for (const item of items) {
        const x = 16 + item.column * 218;
        const y = 42 + item.row * 76;
        const box = el('button');
        box.type = 'button';
        box.dataset.match = item.code;
        box.setAttribute('aria-haspopup', 'dialog');
        box.onclick = () => showMatch(item);
        box.className = 'pkc-bracket-match';
        box.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        const liveCard = cards.get(item.code);
        box.append(el('small', stage(item)), ...names(item).map(name => el('b', name)));
        const score = liveCard?.querySelector('.fixture-result-summary strong')?.textContent;
        if (score) box.append(el('small', score));
        else if (!feed?.get(item.code)?.final && pulls[item.code]?.status === 'error')
          box.append(el('small', t('赛果拉取失败', 'Result sync failed'), 'pkc-result-pull-error'));
        else {
          const imported = importedScore(item);
          if (imported) box.append(el('small', typeof imported === 'string' ? imported
            : (imported.final ? t('赛果 ', 'Result ') : t('已录入 ', 'Recorded ')) + imported.score));
        }
        canvas.append(box);
        for (const { item: source, loss } of item.sources) {
          const fromX = 16 + source.column * 218 + 184;
          const fromY = 75 + source.row * 76;
          const mid = x - (loss ? 9 : 23);
          const path = document.createElementNS(ns, 'path');
          const endY = y + 33;
          const routeY = loss ? 693 : 632;
          const d = item.column - source.column === 1
            ? ' H' + mid + ' V' + endY
            : ' H' + (fromX + 8) + ' V' + routeY + ' H' + mid + ' V' + endY;
          path.setAttribute('d', 'M' + fromX + ',' + fromY + d + ' H' + x);
          if (loss) path.classList.add('pkc-drop-line');
          lines.append(path);
        }
      }
      scroll.append(canvas);
      section.append(scroll);
    }
    module.prepend(section);
    const directMatch = items.find(item => item.code === selected);
    if (directMatch && !openedDirectMatch) {
      openedDirectMatch = true;
      showMatch(directMatch);
    }
  }
  let pending = false;
  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; render(); });
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  window.addEventListener('pkc-match-feed', schedule);
  schedule();
})();
