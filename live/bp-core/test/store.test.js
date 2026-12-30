import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, StoreError } from '../src/store.js';
import { SceneId, SCENES, sceneLabel, isSceneId } from '../src/scenes.js';

test('场景注册表包含十个场景且标签正确', () => {
  assert.equal(SCENES.length, 10);
  assert.deepEqual(
    SCENES.map((s) => s.label),
    ['解说', '比赛直播', '赛间', 'BP', '巅峰对决', '阵容', '赛程图', '赛后数据图', '宣传轮播', '空白'],
  );
  assert.equal(sceneLabel(SceneId.CHART), '赛后数据图');
  assert.equal(sceneLabel(SceneId.BRACKET), '赛程图');
  assert.equal(sceneLabel(SceneId.SPOTLIGHT), '宣传轮播');
  assert.equal(isSceneId('nope'), false);
});

test('巅峰对决的阵容和揭晓独立于 BP，并拒绝过期的揭晓指令', () => {
  const store = createStore();
  store.setContext({ seriesId: 's', matchKey: 'm', gameId: '1' });
  store.setBp({ picks: { blue: ['后羿'], red: [] } });
  store.setScene(SceneId.PEAK);
  assert.throws(() => store.push(), { code: 'peak_not_prepared' });
  const team = ['项羽', '澜', '小乔', '狄仁杰', '张飞'].map(hero => ({ hero }));
  store.preparePeak({ selectionKey: '["s","m","1"]', players: { blue: team, red: team } });
  assert.equal(store.snapshot().onAir.scene, SceneId.BLANK);
  const { id } = store.snapshot().preview.settings.peak;
  const reveal = (step, action = 'next') => store.revealPeak({ id, step, action });
  assert.throws(() => reveal(0), { code: 'peak_state_changed' });
  store.push();
  for (let step = 0; step < 5; step++) assert.equal(reveal(step).live.peak.step, step + 1);
  assert.throws(() => reveal(4), { code: 'peak_state_changed' });
  const restored = createStore();
  restored.restore(store.checkpoint());
  assert.deepEqual(restored.snapshot().live.peak, { id, step: 5 });
  assert.equal(reveal(5, 'reset').live.peak.step, 0);
  assert.deepEqual(store.snapshot().live.bp.picks.blue, ['后羿']);
  store.setContext({ seriesId: 's', matchKey: 'm', gameId: '2' });
  assert.throws(() => reveal(0), { code: 'peak_state_changed' });
  assert.throws(() => store.push(), { code: 'peak_not_prepared' });
});

test('切换场景只改预览，不影响在播', () => {
  const s = createStore();
  s.setScene(SceneId.COMMENTARY);
  const snap = s.snapshot();
  assert.equal(snap.preview.scene, SceneId.COMMENTARY);
  assert.equal(snap.onAir.scene, SceneId.BLANK);
  assert.equal(snap.isPreviewDirty, true);
});

test('存档恢复未推送设置、直播和撤回历史', () => {
  const original = createStore();
  original.setScene(SceneId.INTERVAL);
  original.push();
  original.setScene(SceneId.COMMENTARY);
  original.setSceneSettings(SceneId.COMMENTARY, { title: '未推送标题' });
  const restored = createStore();
  restored.restore(JSON.parse(JSON.stringify(original.checkpoint())));
  const {actionToken:oldToken,...oldState}=original.snapshot();
  const {actionToken:newToken,...restoredState}=restored.snapshot();
  assert.deepEqual(restoredState,oldState);
  assert.notEqual(newToken,oldToken,"restore invalidates outstanding operator actions");
  assert.equal(restored.undoPush().onAir.scene, SceneId.BLANK);
});

test('推送后预览与在播一致，脏标记清除', () => {
  const s = createStore();
  s.setScene(SceneId.INTERVAL);
  s.push();
  const snap = s.snapshot();
  assert.equal(snap.onAir.scene, SceneId.INTERVAL);
  assert.equal(snap.isPreviewDirty, false);
});

test('推送记录回退点并可撤回', () => {
  const s = createStore();
  s.setScene(SceneId.INTERVAL);
  s.push();
  s.setScene(SceneId.CHART);
  s.push();
  let snap = s.snapshot();
  assert.equal(snap.canUndoPush, true);
  assert.equal(snap.lastPush.scene, SceneId.CHART);

  s.undoPush();
  snap = s.snapshot();
  assert.equal(snap.onAir.scene, SceneId.INTERVAL);
  assert.equal(snap.preview.scene, SceneId.INTERVAL);
  assert.equal(snap.isPreviewDirty, false);
  assert.equal(snap.canUndoPush, true);

  s.undoPush();
  assert.equal(s.snapshot().onAir.scene, SceneId.BLANK);
  assert.equal(s.snapshot().canUndoPush, false);
});

test('非空画面切空白需要 force', () => {
  const s = createStore();
  s.setScene(SceneId.COMMENTARY);
  s.push();
  s.setScene(SceneId.BLANK);
  assert.throws(
    () => s.push(),
    (e) => e instanceof StoreError && e.code === 'blank_confirm_required',
  );
  const snap = s.push({ force: true });
  assert.equal(snap.onAir.scene, SceneId.BLANK);
});

test('丢弃预览回到在播状态', () => {
  const s = createStore();
  s.setScene(SceneId.COMMENTARY);
  s.push();
  s.setScene(SceneId.CHART);
  assert.equal(s.snapshot().preview.scene, SceneId.CHART);
  s.discardPreview();
  assert.equal(s.snapshot().preview.scene, SceneId.COMMENTARY);
  assert.equal(s.snapshot().isPreviewDirty, false);
});

test('场景设置按场景隔离，推送后整体复制', () => {
  const s = createStore();
  s.setSceneSettings(SceneId.INTERVAL, { bottomTitle: '2026 春季赛 · 季后赛' });
  s.setSceneSettings(SceneId.COMMENTARY, { showTeamPanel: true });
  s.push();
  const snap = s.snapshot();
  assert.equal(snap.onAir.settings[SceneId.INTERVAL].bottomTitle, '2026 春季赛 · 季后赛');
  assert.equal(snap.onAir.settings[SceneId.COMMENTARY].showTeamPanel, true);
});

test('在播设置是深拷贝，改预览不会连带改在播', () => {
  const s = createStore();
  s.setSceneSettings(SceneId.COMMENTARY, { showTeamPanel: true });
  s.push();
  s.setSceneSettings(SceneId.COMMENTARY, { showTeamPanel: false });
  const snap = s.snapshot();
  assert.equal(snap.preview.settings[SceneId.COMMENTARY].showTeamPanel, false);
  assert.equal(snap.onAir.settings[SceneId.COMMENTARY].showTeamPanel, true);
});

test('倒计时与 BP 走现场通道，不经推送即可见（与指南一致）', () => {
  const s = createStore();
  s.setCountdown({ running: true, durationMs: 90000, remainingMs: 32000 });
  s.setBp({ phase: 'ban', step: { current: 4, total: 20 } });

  const snap = s.snapshot();
  assert.equal(snap.live.countdown.running, true);
  assert.equal(snap.live.bp.step.current, 4);
  // 现场改动不产生预览脏标记
  assert.equal(snap.isPreviewDirty, false);
});

test('数据图数据进现场通道，可供 OBS 端同源重绘', () => {
  const s = createStore();
  const chart = { kind: 'postmatch', seriesId: 's1', games: [{ index: 1, winner: 'a' }] };
  s.setChart(chart);
  assert.deepEqual(s.snapshot().live.chart, chart);
  // 深拷贝：外部改原对象不影响存储
  chart.games[0].winner = 'b';
  assert.equal(s.snapshot().live.chart.games[0].winner, 'a');
});

test('赛程图快照进现场通道，并可重播最近落位', () => {
  const s = createStore();
  s.setBracket({
    snapshot: { title: '测试赛程', draw: [{ a: 't1', b: '' }] },
    change: { kind: 'draw', match: 0, side: 'a', teamId: 't1' },
  });
  let snap = s.snapshot();
  assert.equal(snap.live.bracket.draw[0].a, 't1');
  assert.equal(snap.live.bracketChange.kind, 'draw');
  const seq = snap.live.bracketChange.seq;
  s.replayBracket();
  snap = s.snapshot();
  assert.equal(snap.live.bracketChange.seq, seq + 1);
  assert.equal(snap.live.bracketChange.replay, true);
});

test('数据图轮播进现场通道，可循环上一张 / 下一张', () => {
  const s = createStore();
  s.setChartPlaylist({
    items: [{ label: '上单' }, { label: '打野' }, { label: '总览' }],
    index: 0, running: true, intervalMs: 8000,
  });
  let p = s.snapshot().live.chartPlaylist;
  assert.equal(p.items.length, 3);
  assert.equal(p.running, true);
  s.stepChartPlaylist(1);
  assert.equal(s.snapshot().live.chartPlaylist.index, 1);
  s.stepChartPlaylist(-1);
  assert.equal(s.snapshot().live.chartPlaylist.index, 0);
  s.stepChartPlaylist(-1);
  assert.equal(s.snapshot().live.chartPlaylist.index, 2);
});

test('订阅者收到带通道名的通知', () => {
  const s = createStore();
  const seen = [];
  const off = s.subscribe((p) => seen.push(p.channel));

  s.setScene(SceneId.COMMENTARY);
  s.push();
  s.setCountdown({ running: true });

  assert.deepEqual(seen, ['preview', 'onAir', 'live']);
  off();
  s.setScene(SceneId.BLANK);
  assert.equal(seen.length, 3);
  assert.equal(s.subscriberCount(), 0);
});

test('单个订阅者抛错不影响其他订阅者', () => {
  const s = createStore();
  let reached = false;
  s.subscribe(() => { throw new Error('boom'); });
  s.subscribe(() => { reached = true; });
  s.setScene(SceneId.COMMENTARY);
  assert.equal(reached, true);
});

test('未知场景被拒绝', () => {
  const s = createStore();
  assert.throws(() => s.setScene('nope'), (e) => e instanceof StoreError && e.code === 'unknown_scene');
  assert.throws(() => s.setSceneSettings('nope', {}), (e) => e.code === 'unknown_scene');
});

test('context 走现场通道，订阅者能收到', () => {
  const s = createStore();
  let got = null;
  s.subscribe((p) => { if (p.channel === 'live') got = p.state.live.context; });
  s.setContext({ seriesId: 's1', matchKey: 'R16-5', gameId: 'g1' });
  assert.equal(s.snapshot().live.context.matchKey, 'R16-5');
  assert.equal(got.matchKey, 'R16-5');
  s.setContext(null);
  assert.equal(s.snapshot().live.context, null);
});



test('赛间自动计时只在成功切入时启动，手动操作沿同一个截止时间推进', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const s = createStore();
  const channels = [];
  s.subscribe(({ channel }) => channels.push(channel));
  s.setScene(SceneId.INTERVAL);
  s.setSceneSettings(SceneId.INTERVAL, { autoStart: true, autoStartSeconds: 30 });
  assert.equal(s.snapshot().live.countdown.running, false);
  s.push();
  assert.deepEqual(channels, ['preview', 'preview', 'onAir']);
  assert.equal(s.snapshot().live.countdown.endsAt, 31000);

  t.mock.timers.setTime(4000);
  s.push();
  assert.equal(s.snapshot().live.countdown.endsAt, 31000);
  assert.equal(s.snapshot().live.countdown.remainingMs, 27000);
  s.setCountdown({ running: false });

  t.mock.timers.setTime(6000);
  assert.equal(s.snapshot().live.countdown.remainingMs, 27000);
  s.setCountdown({ running: true });
  assert.equal(s.snapshot().live.countdown.endsAt, 33000);
  t.mock.timers.setTime(34000);
  assert.equal(s.snapshot().live.countdown.remainingMs, 0);
  assert.equal(s.snapshot().live.countdown.running, false);

  s.setScene(SceneId.COMMENTARY);
  s.push();
  s.setScene(SceneId.INTERVAL);
  s.push();
  assert.equal(s.snapshot().live.countdown.endsAt, 64000);
});
