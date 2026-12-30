(() => {
  const role = new URL(location.href).searchParams.get('role') || 'admin';
  const key = 'pkc-preview-' + role;
  const start = new Date(Math.floor((Date.now() + 3600000) / 60000) * 60000).toISOString();
  const state = JSON.parse(sessionStorage.getItem(key) || 'null') || { start, balance: 50, entry: null };
  const timing = () => ({
    scheduled_at: state.start,
    settle_at: new Date(Date.parse(state.start) + 6 * 3600000).toISOString(),
    can_reschedule: role === 'admin'
  });
  const persist = () => sessionStorage.setItem(key, JSON.stringify(state));
  const failure = message => ({ error: { message } });
  window.PkcLocalMatchRpc = (method, args) => {
    const published = args?.p_code === 'R16-M1';
    switch (method) {
      case 'get_tournament_schedule':
        return { data: { groups: [], matches: [{
          id: 'fixture-r16-1', stage: 'round_of_16', match_no: 1, match_code: 'R16-M1', best_of: 5,
          team_one_score: state.result?.one ?? null, team_two_score: state.result?.two ?? null, winner_team_id: state.result?.winner ?? null, scheduled_at: state.start,
          team_one: { team_id: 'fixture-a', name: '香港狠队', lineups: [] }, team_two: { team_id: 'fixture-b', name: 'GGbond', lineups: [] }
        }] } };
      case 'get_knockout_match_timing':
        return { data: published ? timing() : null };
      case 'set_tournament_match_result': {
        if (role !== 'admin' || args.p_match_id !== 'fixture-r16-1') return failure('权限不足');
        const { p_team_one_score: one, p_team_two_score: two, p_winner_team_id: winner } = args;
        const winning = one > two ? 'fixture-a' : 'fixture-b';
        if (![one, two].every(Number.isInteger) || Math.min(one, two) < 0 ||
          Math.max(one, two) !== 3 || one === two || winner !== winning) return failure('比分与胜方不一致');
        state.result = { one, two, winner };
        persist();
        return { data: true };
      }
      case 'reschedule_knockout_match':
        if (role !== 'admin' || !published) return failure('权限不足');
        if (args.p_expected_start !== state.start) return failure('开赛时间已变更，请刷新');
        state.start = args.p_start;
        persist();
        return { data: timing() };
      case 'get_r16_pool':
        return { data: {
          wallet: role === 'guest' ? null : { balance: state.balance },
          matches: [{
            id: 'fixture-r16-1', code: 'R16-M1', one: '香港狠队', two: 'GGbond', result: state.result ? state.result.one + ':' + state.result.two : null,
            scheduled_at: state.start,
            markets: [{ kind: 'winner', status: Date.now() < Date.parse(state.start) ? 'open' : 'locked',
              carry: 0, pools: { A: 35, B: 65 }, entries: state.entry ? [state.entry] : [] },
              { kind: "score", status: Date.now() < Date.parse(state.start) ? "open" : "locked",
                carry: 0, pools: {"3:0": 25, "3:1": 25, "1:3": 25, "0:3": 25}, entries: state.score ? [state.score] : [] }]
          }]
        }};
      case 'r16_submit_match': {
        if (role === 'guest' || state.result || Date.now() >= Date.parse(state.start)) return failure('本场不可提交');
        const winner = args.p_winner;
        const score = args.p_score;
        const points = winner ? args.p_winner_stake : 0;
        const scorePoints = score ? args.p_score_stake : 0;
        const selected = winner || state.entry?.outcome;
        const validStake = value => Number.isInteger(value) && value >= 5;
        const validScore = selected === 'A' ? /^3:[012]$/ : /^[012]:3$/;
        if (args.p_match !== 'fixture-r16-1' || (!winner && !score) ||
          (winner && (state.entry || !['A', 'B'].includes(winner) || !validStake(points))) ||
          (score && (state.score || !selected || !validScore.test(score) || !validStake(scorePoints))) ||
          points + scorePoints > state.balance) return failure('竞猜选项或投入积分无效');
        state.balance -= points + scorePoints;
        if (winner) state.entry = { id: 'fixture-winner', mine: true, status: 'active', outcome: winner, stake: points };
        if (score) state.score = { id: 'fixture-score', mine: true, status: 'active', outcome: score, stake: scorePoints };
        persist();
        return { data: true };
      }
      case 'r16_cancel': {
        if (role === 'guest' || state.result || Date.now() >= Date.parse(state.start)) return failure('本场已封盘');
        const key = ['entry', 'score'].find(name => state[name] && (state[name].id || 'fixture-winner') === args.p_entry);
        if (!key) return failure('竞猜记录不存在');
        state.balance += state[key].stake;
        state[key] = null;
        persist();
        return { data: true };
      }
      default:
        return failure('预览接口不可用');
    }
  };
})();
