import "../assets/pkc-chart-scope.js";
import { teamAvailability } from '../lib/team-availability.mjs';
import { bpUsedHistory, changeBpLane, isBpSideSwap, projectBpMatchData, swapBpGameSides } from "../lib/bp-match-data.mjs";
import { getTencentHeroes } from "../lib/tencent-heroes.mjs";
/**
 * 导播台与 OBS 场景页的路由 / 状态 API。
 *
 * 单独成模块，server.mjs 只插入一次委托调用，尽量不动既有代码。
 *
 * 端点：
 *   GET  /director                  导播台页面
 *   GET  /obs/<场景>                 OBS 浏览器源页面（透明背景）
 *   GET  /api/director/state         当前快照 + 场景清单
 *   GET  /api/director/stream        SSE 事件流（替代轮询）
 *   POST /api/director/scene         { id }                切换预览场景
 *   POST /api/director/settings      { id, patch }         改某场景设置
 *   POST /api/director/push          推送到直播端
 *   POST /api/director/discard       丢弃预览改动
 *   POST /api/director/countdown     { patch }             现场通道
 *   POST /api/director/bp            { snapshot|null }     现场通道
 *   POST /api/director/chart         { data|null }         现场通道
 *   POST /api/director/chart/playlist { patch }            数据图轮播设置 / 推六张
 *   POST /api/director/chart/step     { dir }               上一张 / 下一张
 *   POST /api/director/context      { seriesId, matchKey, gameId, ... }  现场通道
 *   POST /api/director/bracket       { snapshot, change }  现场通道（赛程图实时落位）
 *   POST /api/director/bracket/replay                      重播最近一次落位动画
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../bp-core/src/store.js';
import { bracketGameSnapshot } from '../lib/season-insights.mjs';
import { SCENES, SceneId, isSceneId } from '../bp-core/src/scenes.js';
import {
  createGame, lock as bpLock, undo as bpUndo, redo as bpRedo,
  resetGame as bpReset, snapshot as bpSnapshot, normalizeConfig,
} from '../bp-core/src/machine.js';
import { buildSequence } from '../bp-core/src/sequence.js';
import { bpPickCue, bpCueEvent } from '../lib/bp-pick-cue.mjs';
import { resolveRuleLines, ruleTitle } from '../bp-core/src/rulesText.js';
import {
  currentSeriesId, listCompetitionTeams, replaceCompetitionTeams,
  toDirectorTeams, fromDirectorTeams, previewLegacyTeams, importLegacyTeams,
} from '../lib/competition-teams.mjs';
import { readCompetitionContext, saveCompetitionContext } from '../lib/competition-context.mjs';
import { buildProductionReadiness } from '../lib/production-readiness.mjs';
import { buildGameLive, DEFAULT_GAME_BACKGROUND, GAME_BACKGROUNDS, gameLiveSelectionKey } from '../lib/game-live.mjs';
import { getSharedDataStore } from '../lib/data-store.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(DIR);
const DIRECTOR_PAGE = path.join(DIR, 'console.html');
const OBS_PAGE = path.join(DIR, 'obs.html');
const GENERATOR_PAGE = path.join(ROOT, 'PKC赛后数据图生成器.html');

const store = createStore();
let gameLiveSelection = "";
let gameLiveSwapped = false;

function gameLiveData(context) {
  const selection = gameLiveSelectionKey(context);
  if (selection !== gameLiveSelection) {
    gameLiveSelection = selection;
    gameLiveSwapped = false;
  }
  const data = getSharedDataStore();
  return buildGameLive(context, data.readData('library', null), data.readData('matches', null), gameLiveSwapped,
    data.readData('bracket', null));
}

export function refreshGameLive() {
  const { context, bracket } = store.snapshot().live;
  store.setGameLive(gameLiveData(context));
  if (bracket?.seriesId) {
    const games = bracketGameSnapshot(getSharedDataStore().readData('matches', null), bracket.seriesId);
    if (JSON.stringify(games) !== JSON.stringify(bracket.games)) store.setBracket({snapshot:{...bracket, games}});
  }
}

/* 数据图轮播：服务端权威推进，导播预览与 OBS 看到同一张。 */
setInterval(() => {
  const p = store.snapshot().live.chartPlaylist;
  if (!p || !p.running || !Array.isArray(p.items) || p.items.length < 2) return;
  if (Date.now() - (p.startedAt || 0) >= p.intervalMs) store.stepChartPlaylist(1);
}, 500).unref?.();

setInterval(() => {
  const p = store.snapshot().live.spotlightPlaylist;
  if (!p?.running || !Array.isArray(p.items) || p.items.filter((x) => x.blue?.player && x.red?.player).length < 2) return;
  if (Date.now() - (p.startedAt || 0) >= p.intervalMs) store.stepSpotlightPlaylist(1);
}, 500).unref?.();

/* ---------- BP 现场会话（服务端权威状态） ---------- */

let bpGame = null;
let bpConfig = normalizeConfig({ banCount: 5, globalBp: true, peakDuel: true, boFormat: 7 });
let bpTeams = { blue: '', red: '' };
const workspaceKey = 'directorWorkspace';
let directorDraft = {};
let lastManualScene = null;
let workspaceWrite = Promise.resolve();

function saveDirectorWorkspace(actor) {
  const data = getSharedDataStore();
  if (!data.hasCloudDataStore()) return;
  const saved = {
    version: 1, savedAt: Date.now(), state: store.checkpoint(),
    draft: structuredClone(directorDraft), lastManualScene,
    bpGame: structuredClone(bpGame), bpConfig, bpTeams,
    gameLiveSelection, gameLiveSwapped,
  };
  const write = workspaceWrite.then(() => data.writeData(workspaceKey, saved, { actor }));
  workspaceWrite = write.catch(() => {});
  return write;
}

export function restoreDirectorWorkspace() {
  const saved = getSharedDataStore().readData(workspaceKey, null);
  if (saved?.version !== 1) return;
  store.restore(saved.state);
  directorDraft = saved.draft || {};
  lastManualScene = isSceneId(saved.lastManualScene) ? saved.lastManualScene : null;
  bpGame = saved.bpGame ?? null;
  bpConfig = normalizeConfig(saved.bpConfig || bpConfig);
  bpTeams = saved.bpTeams || bpTeams;
  gameLiveSelection = saved.gameLiveSelection || '';
  gameLiveSwapped = saved.gameLiveSwapped === true;
  const countdown = store.snapshot().live.countdown;
  if (countdown.running && !countdown.endsAt) {
    const remainingMs = Math.max(0, countdown.remainingMs - Math.max(0, Date.now() - saved.savedAt));
    store.setCountdown({ remainingMs, running: remainingMs > 0 });
  }
}

/** 每次变更后写入现场通道，OBS 端据此重绘。 */
function syncBp() {
  if (!bpGame) return store.setBp(null);
  const cfg = bpGame.config;
  store.setBp({
    config: cfg,
    teams: bpTeams,
    selectionKey: bpGame.selectionKey,
    laneOrder: bpGame.laneOrder,
    teamIds: bpGame.teamIds,
    usedHistory: bpGame.usedHistory,
    ruleTitle: ruleTitle(cfg),
    ruleLines: resolveRuleLines(cfg),
    ...bpSnapshot(bpGame),
  });
  return null;
}

/** SSE 订阅者 */
const streams = new Set();
function playbackSnapshot(state) {
  const result = {onAir:state.onAir, preview:state.onAir, live:globalThis.PKCChartScope.projectChartPlayback(state.live), scenes:sceneList()};
  return JSON.parse(JSON.stringify(result, (key,value) => key === "obsAccessToken" ? undefined : value));
}

store.subscribe((payload) => {
  // 必须带上 scenes：前端渲染场景列时要读它，缺了会直接抛错。
  const data = `event: ${payload.channel}\ndata: ${JSON.stringify({ ...payload.state, scenes: sceneList() })}\n\n`;
  for (const res of streams) {
    try { res.write(res.pkcObs ? `event: ${payload.channel}\ndata: ${JSON.stringify(playbackSnapshot(payload.state))}\n\n` : data); } catch { streams.delete(res); }
  }
});

function sceneList() {
  return SCENES.map((s) => ({ id: s.id, label: s.label, obsPath: s.obsPath }));
}

/** 主进程退出时清理长连接，避免端口占用。 */
export function closeDirectorStreams() {
  for (const res of streams) { try { res.end(); } catch { /* ignore */ } }
  streams.clear();
}

function streamApi(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  // hello 是前端初始化的主要来源，必须与广播使用同一份完整载荷。
  res.write(`event: hello\ndata: ${JSON.stringify(res.pkcObs ? playbackSnapshot(store.snapshot()) : { ...store.snapshot(), scenes: sceneList() })}\n\n`);
  streams.add(res);
  // 心跳：防止代理或浏览器静默断开
  const beat = setInterval(() => {
    try { res.write(': keep-alive\n\n'); } catch { /* ignore */ }
  }, 15000);
  res.on('close', () => {
    clearInterval(beat);
    streams.delete(res);
  });
}

function stateBody() {
  return {
    ...store.snapshot(),
    scenes: sceneList(),
    directorDraft,
    lastManualScene,
  };
}

export function remoteDirectorState() {
  const snapshot = store.snapshot();
  return {
    onAir: { scene: snapshot.onAir.scene, revision: snapshot.onAir.revision },
    preview: { scene: snapshot.preview.scene, revision: snapshot.preview.revision },
    isPreviewDirty: snapshot.isPreviewDirty,
    canUndoPush: snapshot.canUndoPush,
    lastPush: snapshot.lastPush,
    live: { context: snapshot.live.context || null },
    scenes: sceneList(),
    readiness: readinessBody(),
  };
}

export function setDirectorContext(context) {
  const changedSides = isBpSideSwap(store.snapshot().live.context, context);
  if (changedSides) gameLiveSwapped = false;
  store.setContext(context || null, gameLiveData(context));
  if (changedSides && bpGame?.selectionKey === gameLiveSelectionKey(context)) {
    swapBpGameSides(bpGame);
    bpTeams = { blue:context.blueTeam, red:context.redTeam };
    bpGame.teamIds = { blue:context.blueId, red:context.redId };
    bpGame.usedHistory = bpGame.usedHistory?.map(row => ({ ...row, blue:row.red, red:row.blue }));
    syncBp();
  }
}

function pushPreview(force = false) {
  const snapshot = store.snapshot();
  const readiness = readinessBody();
  const selected = readiness.scenes.find((item) => item.id === snapshot.preview.scene);
  if (!force && snapshot.preview.scene === SceneId.BLANK && snapshot.onAir.scene !== SceneId.BLANK) {
    return {
      status: 409,
      body: {
        error: "blank_confirm_required",
        message: "当前推送会把直播画面切为空白，请确认后再继续。",
      },
    };
  }
  if (snapshot.preview.scene === SceneId.CHART) {
    const playlist = snapshot.preview.chartPlaylist || snapshot.live.chartPlaylist;
    const context = snapshot.live.context;
    const matchesContext = (item) => context?.gameId && item?.game
      && String(item.game.id) === String(context.gameId)
      && String(item.seriesId) === String(context.seriesId)
      && String(item.game.matchKey || item.matchKey) === String(context.matchKey);
    if (playlist?.items?.length !== 6 || !playlist.items.every(matchesContext)) {
      return { status: 409, body: {
        error: "chart_not_prepared",
        message: "请先准备当前局的六张数据图，直播画面未切换。",
      } };
    }
  }
  if (!force && selected?.status === "blocked") {
    return {
      status: 409,
      body: {
        error: "readiness_blocked",
        message: selected.blockers?.[0]?.label || selected.summary,
        readiness,
      },
    };
  }
  store.push({ force });
  return { status: 200, body: remoteDirectorState() };
}

export function remoteDirectorAction(body = {}) {
  const action = String(body.action || "");
  if (action === "select-scene") {
    if (!isSceneId(body.scene)) return { status: 400, body: { error: "unknown_scene" } };
    if (body.scene === SceneId.BLANK) return { status: 400, body: { error: "blank_requires_hold" } };
    store.setScene(body.scene);
    return { status: 200, body: remoteDirectorState() };
  }
  if (action === "push") return pushPreview(body.force === true);
  if (action === "undo-push") {
    store.undoPush();
    return { status: 200, body: remoteDirectorState() };
  }
  if (action === "blank") {
    store.setScene(SceneId.BLANK);
    return pushPreview(true);
  }
  return { status: 400, body: { error: "unknown_remote_action" } };
}

export function directorStreamApi(res) {
  streamApi(res);
}

function readinessBody() {
  const store = getSharedDataStore();
  const library = store.readData('library', null);
  const matches = store.readData('matches', null);
  const bracket = store.readData('bracket', null);
  const context = readCompetitionContext().context;
  return buildProductionReadiness({ library, matches, bracket, context });
}

function withTeamAvailability(teams, seriesId) {
  const data = getSharedDataStore();
  const saved = data.readData('bracket', null);
  const live = store.snapshot().live.bracket;
  const bracket = saved?.[seriesId] || (live?.seriesId === seriesId ? live : null);
  return teamAvailability(teams, bracket, data.readData('matches', null)?.games?.[seriesId]);
}

async function persistContext(candidate, revision, opts = {}, actor = '') {
  const result = await saveCompetitionContext(candidate, revision, { ...opts, actor });
  if (!result.conflict) setDirectorContext(result.context);
  return result;
}

/**
 * @returns {Promise<boolean>} 是否已处理该请求
 */
export async function handleDirector(req, res, url, helpers) {
  const { sendJSON, readBody, serveFile } = helpers;
  const p = url.pathname;

  /* ---------- 页面 ---------- */
  /* 这两个页面是现场一直在调的对象，别让浏览器缓存住旧版 */
  if (/^\/director(?:\/bp)?\/?$/.test(p)) return serveFile(res, DIRECTOR_PAGE, { 'Cache-Control': 'no-store' }), true;
  if (req.method === 'GET' && p === '/assets/live-background/catalog.json') {
    return sendJSON(res, {
      defaultId: DEFAULT_GAME_BACKGROUND,
      backgrounds: GAME_BACKGROUNDS.map(({ file, ...preset }) => preset),
      usbCapture: process.env.PKC_USB_CAPTURE === '1',
    }), true;
  }
  if (req.method === 'GET' && p.startsWith('/assets/live-background/')) {
    const preset = GAME_BACKGROUNDS.find((item) => item.url === p);
    if (!preset) return sendJSON(res, { error: 'unknown_background' }, 404), true;
    return serveFile(res, path.join(ROOT, '直播素材', preset.file)), true;
  }
  if (p === '/obs' || p.startsWith('/obs/')) return serveFile(res, OBS_PAGE, { 'Cache-Control': 'no-store' }), true;

  /**
   * 生成器原样提供（iframe 内嵌用），不修改其任何脚本。
   * bare=1 时只隐藏外壳已接管的主导航与预览按钮，保留数据工具栏和状态提示。
   */
  if (p === '/generator') {
    try {
      let html = fs.readFileSync(GENERATOR_PAGE, 'utf8');
      if (url.searchParams.get('bare') === '1') {
        html = html.replace('<body>', '<body class="pkc-embed-mode">');
        html = html.replace('</head>',
          '<style id="pkcEmbedMode">.pkc-embed-mode .tabs{display:none !important}'
          + '.pkc-embed-mode .topbar .brand,.pkc-embed-mode .topbar .appnav,'
          + '.pkc-embed-mode #btnPreviewToggle{display:none !important}</style>'
          + '<link rel="stylesheet" href="/assets/embed-theme.css" /></head>');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    } catch (err) {
      sendJSON(res, { error: 'generator_unavailable', message: err.message }, 500);
    }
    return true;
  }

  /* ---------- 读状态 ---------- */
  if (p === '/api/director/state' && req.method === 'GET') {
    await workspaceWrite;
    return sendJSON(res, stateBody()), true;
  }
  if (p === '/api/director/readiness' && req.method === 'GET') {
    return sendJSON(res, readinessBody()), true;
  }
  if (p === '/api/tencent-heroes' && req.method === 'GET') {
    try { return sendJSON(res, { heroes: await getTencentHeroes() }), true; }
    catch (err) { return sendJSON(res, { error: 'tencent_catalog_unavailable', message: err.message }, 503), true; }
  }
  const heroImageMatch = p.match(/^\/tencent-hero\/(\d+)$/);
  if (heroImageMatch && req.method === 'GET') {
    try {
      const id = heroImageMatch[1];
      if (!(await getTencentHeroes()).some((h) => h.id === id)) return sendJSON(res, { error: 'unknown_hero' }, 404), true;
      const upstream = await fetch(`https://game.gtimg.cn/images/yxzj/img201606/skin/hero-info/${id}/${id}-mobileskin-1.jpg`, { signal: AbortSignal.timeout(8000) });
      if (!upstream.ok) return sendJSON(res, { error: 'hero_image_unavailable' }, 502), true;
      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(200, { 'Content-Type': upstream.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'public, max-age=3600' }); res.end(bytes);
    } catch { sendJSON(res, { error: 'hero_image_unavailable' }, 502); }
    return true;
  }

  /* ---------- SSE ---------- */
  if (p === '/api/director/stream' && req.method === 'GET') {
    streamApi(res);
    return true;
  }

  /* ---------- 规范队伍 API 与显式迁移 ---------- */
  if (p === '/api/competition/teams' && (req.method === 'GET' || req.method === 'PUT')) {
    try {
      const seriesId = url.searchParams.get('seriesId');
      if (req.method === 'GET') {
        const result = listCompetitionTeams(seriesId);
        return sendJSON(res, { ...result, teams: withTeamAvailability(result.teams, seriesId) }), true;
      }
      const body = JSON.parse((await readBody(req)) || '{}');
      return sendJSON(res, await replaceCompetitionTeams(
        seriesId,
        body.teams,
        body.revision,
        { actor:req.pkcUser?.email || '' },
      )), true;
    } catch (err) {
      if (err.code === 'team_revision_conflict') {
        return sendJSON(res, { error: err.code, message: err.message, revision: err.revision }, 409), true;
      }
      const status = err.code === 'series_not_found' ? 404
        : ['series_id_required', 'team_revision_required', 'invalid_teams', 'duplicate_team_id'].includes(err.code) ? 400 : 500;
      return sendJSON(res, { error: err.code || 'invalid_teams', message: err.message }, status), true;
    }
  }
  if (p === '/api/competition/teams/migration-preview' && req.method === 'GET') {
    try { return sendJSON(res, previewLegacyTeams()), true; }
    catch (err) { return sendJSON(res, { error: err.code || 'migration_preview_failed', message: err.message }, 500), true; }
  }
  if (p === '/api/competition/teams/import' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      return sendJSON(res, await importLegacyTeams({
        ...body,
        actor:req.pkcUser?.email || '',
      })), true;
    } catch (err) {
      const status = err.code === 'series_not_found' ? 404
        : ['confirmation_required', 'series_id_required'].includes(err.code) ? 400 : 500;
      return sendJSON(res, { error: err.code || 'migration_failed', message: err.message }, status), true;
    }
  }

  /* ---------- 规范上下文 API ---------- */
  if (p === '/api/competition/context' && req.method === 'GET') {
    return sendJSON(res, readCompetitionContext()), true;
  }
  if (p === '/api/competition/context' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const result = await persistContext(body.context, body.revision, {}, req.pkcUser?.email || '');
      if (result.conflict) return sendJSON(res, { error: 'context_conflict', context: result.context, revision: result.revision }, 409), true;
      return sendJSON(res, result), true;
    } catch (err) {
      const status = ['series_not_found', 'game_not_found', 'match_not_found', 'team_not_found'].includes(err.code) ? 404
        : ['revision_required', 'series_id_required', 'invalid_context', 'invalid_teams'].includes(err.code) ? 400 : 500;
      return sendJSON(res, { error: err.code || 'context_save_failed', message: err.message }, status), true;
    }
  }
  /* 旧通用 context URL 也必须经过同一服务，避免绕开 revision、落盘和 SSE。 */
  if (p === '/api/store/context' && req.method === 'GET') {
    return sendJSON(res, readCompetitionContext().context), true;
  }
  if (p === '/api/store/context' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)) || 'null');
      const revision = body && typeof body === 'object' ? body.revision : undefined;
      const result = await persistContext(
        body,
        revision,
        { allowLegacy: !Number.isFinite(Number(revision)) },
        req.pkcUser?.email || '',
      );
      if (result.conflict) return sendJSON(res, { error: 'context_conflict', context: result.context, revision: result.revision }, 409), true;
      return sendJSON(res, { ok: true, context: result.context, revision: result.revision }), true;
    } catch (err) {
      const status = ['series_not_found', 'game_not_found', 'match_not_found', 'team_not_found'].includes(err.code) ? 404
        : ['revision_required', 'series_id_required', 'invalid_context', 'invalid_teams'].includes(err.code) ? 400 : 500;
      return sendJSON(res, { error: err.code || 'context_save_failed', message: err.message }, status), true;
    }
  }

  /* ---------- 旧队伍 API 适配器：library.json 仍是唯一写入来源 ---------- */
  if (p === '/api/director/teams') {
    const contextSeriesId = store.snapshot().live.context?.seriesId;
    const seriesId = contextSeriesId || currentSeriesId();
    if (req.method === 'GET') {
      const result = listCompetitionTeams(seriesId);
      return sendJSON(res, { teams: toDirectorTeams(withTeamAvailability(result.teams, seriesId)), seriesId, revision: result.revision }), true;
    }
    if (req.method === 'POST') {
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        const incoming = Array.isArray(body?.teams) ? body.teams : [];
        const result = await replaceCompetitionTeams(
          seriesId,
          fromDirectorTeams(incoming),
          body.revision,
          { actor:req.pkcUser?.email || '' },
        );
        const teams = toDirectorTeams(result.teams);
        return sendJSON(res, { teams, seriesId, revision: result.revision }), true;
      } catch (err) {
        if (err.code === 'team_revision_conflict') {
          return sendJSON(res, { error: err.code, message: err.message, revision: err.revision }, 409), true;
        }
        const status = ['series_not_found', 'game_not_found', 'match_not_found', 'team_not_found'].includes(err.code) ? 404
          : ['series_id_required', 'team_revision_required', 'invalid_teams', 'duplicate_team_id'].includes(err.code) ? 400 : 500;
        return sendJSON(res, { error: err.code || 'invalid_teams', message: err.message }, status), true;
      }
    }
  }

  if (!p.startsWith('/api/director/')) return false;
  if (req.method !== 'POST') return sendJSON(res, { error: 'method_not_allowed' }, 405), true;

  /* ---------- 写操作 ---------- */
  const action = p.slice('/api/director/'.length);
  let body = {};
  if (req.method === 'POST') {
    try {
      body = JSON.parse((await readBody(req)) || '{}');
    } catch {
      return sendJSON(res, { error: 'invalid_json' }, 400), true;
    }
  }

  let pickCue;
  try {
    if (action.startsWith('bp/') && body.expected) {
      const { context, bp } = store.snapshot().live;
      if ((action !== "bp/start" && bp?.selectionKey != null && bp.selectionKey !== gameLiveSelectionKey(context))
        || body.expected.selectionKey !== gameLiveSelectionKey(context)
        || JSON.stringify(body.expected.snapshot) !== JSON.stringify(bp ?? null)) {
        return sendJSON(res, { error: "bp_state_changed", message: "小局或 BP 步骤已变化，请重新确认。" }, 409), true;
      }
    }
    switch (action) {
      case 'scene':
        if (!isSceneId(body.id)) return sendJSON(res, { error: 'unknown_scene' }, 400), true;
        if (body.rememberScene !== false) lastManualScene = body.id;
        store.setScene(body.id);
        break;
      case 'draft': {
        if (body.section === 'timer' && [body.value?.minutes, body.value?.seconds].every(value => typeof value === 'string' && value.length <= 12)) {
          directorDraft = { ...directorDraft, timer: body.value };
        } else if (body.section === 'spotlight' && (body.value === null ||
          (Array.isArray(body.value?.items) && body.value.items.length === 5 && JSON.stringify(body.value).length <= 12000))) {
          directorDraft = { ...directorDraft, spotlight: body.value };
        } else {
          return sendJSON(res, { error: 'invalid_director_draft' }, 400), true;
        }
        break;
      }
      case 'settings':
        if (!isSceneId(body.id)) return sendJSON(res, { error: 'unknown_scene' }, 400), true;
        if (body.id === SceneId.PEAK) return sendJSON(res, { error: 'use_peak_prepare' }, 400), true;
        if (body.id === SceneId.GAME_LIVE) {
          const backgroundId = body.patch?.backgroundId;
          if (!GAME_BACKGROUNDS.some((item) => item.id === backgroundId)) {
            return sendJSON(res, { error: 'unknown_background' }, 400), true;
          }
          store.setSceneSettings(body.id, { backgroundId });
          break;
        }
        if (body.id === SceneId.COMMENTARY && body.patch?.banner) {
          const current = store.snapshot().preview.settings.commentary?.banner;
          store.setSceneSettings(body.id, { ...body.patch, banner: { ...current, ...body.patch.banner } });
        } else {
          store.setSceneSettings(body.id, body.patch ?? {});
        }
        break;
      case 'music':
        store.setMusic(body);
        break;
      case 'music/cue':
        store.setMusicCue(body);
        break;
      case 'peak/prepare':
        store.preparePeak(body);
        break;
      case 'peak/reveal':
        store.revealPeak(body);
        break;
      case 'game-live/sides':
        if (!['swap', 'auto'].includes(body.mode)) return sendJSON(res, { error: 'unknown_side_mode' }, 400), true;
        if (body.mode === 'swap' && !store.snapshot().live.gameLive?.assigned) {
          return sendJSON(res, { error: 'game_live_teams_missing', message: '请先选择双方队伍' }, 409), true;
        }
        if (body.selectionKey !== gameLiveSelection) {
          return sendJSON(res, { error: 'game_live_selection_changed', message: '当前场次已变更，请重试' }, 409), true;
        }
        gameLiveSwapped = body.mode === 'swap' && !gameLiveSwapped;
        refreshGameLive();
        break;
      case 'push':
        {
          const current=stateBody();
          if (typeof body.expected !== 'string') return sendJSON(res,{error:'director_refresh_required',message:'请刷新导播台后重试。',state:current},428),true;
          if (body.expected !== current.actionToken) return sendJSON(res,{error:'director_state_changed',message:'导播画面已变化，请核对后重新操作。',state:current},409),true;
        }
        {
          const pushed = pushPreview(body.force === true);
          if (pushed.status !== 200) return sendJSON(res, pushed.body, pushed.status), true;
        }
        break;
      case 'undo-push':
        {
          const current=stateBody();
          if (typeof body.expected !== 'string') return sendJSON(res,{error:'director_refresh_required',message:'请刷新导播台后重试。',state:current},428),true;
          if (body.expected !== current.actionToken) return sendJSON(res,{error:'director_state_changed',message:'导播画面已变化，请核对后重新操作。',state:current},409),true;
        }
        store.undoPush();
        break;
      case 'discard':
        {
          const current=stateBody();
          if (typeof body.expected !== 'string') return sendJSON(res,{error:'director_refresh_required',message:'请刷新导播台后重试。',state:current},428),true;
          if (body.expected !== current.actionToken) return sendJSON(res,{error:'director_state_changed',message:'导播画面已变化，请核对后重新操作。',state:current},409),true;
        }
        store.discardPreview();
        break;
      case 'countdown':
        store.setCountdown(body.patch ?? {});
        break;
      case 'bp':
        store.setBp(body.snapshot ?? null);
        break;
      case 'chart':
        store.setChart(body.data ?? null);
        break;
      case 'chart/playlist': {
        const patch = body.patch ?? body;
        store.setChartPlaylist(patch, body.stage === true || Object.hasOwn(patch, 'items'));
        break;
      }
      case 'chart/step':
        store.stepChartPlaylist(Number(body.dir) || 1, body.stage === true);
        break;
      case 'spotlight/playlist':
        store.setSpotlightPlaylist(body.patch ?? body);
        break;
      case 'spotlight/step':
        store.stepSpotlightPlaylist(Number(body.dir) || 1);
        break;
      case 'context':
        {
          const context = body.context || body;
          const revision = body.revision ?? context.revision;
          const result = await persistContext(
            context,
            revision,
            { allowLegacy: !Number.isFinite(Number(revision)) },
            req.pkcUser?.email || '',
          );
          if (result.conflict) return sendJSON(res, { error: 'context_conflict', context: result.context, revision: result.revision }, 409), true;
        }
        break;
      case 'bracket':
        store.setBracket(body ?? {});
        break;
      case 'bracket/replay':
        store.replayBracket();
        break;
      case 'bp/config':
        bpConfig = normalizeConfig({ ...bpConfig, ...(body.patch ?? {}) });
        if (bpGame) { bpGame.config = bpConfig; bpGame.steps = buildSequence(bpConfig); }
        syncBp();
        break;
      case 'bp/start': {
        const context = store.snapshot().live.context;
        bpTeams = { blue:context?.blueTeam || body.teams?.blue || "", red:context?.redTeam || body.teams?.red || "" };
        bpGame = createGame(bpConfig, { carriedOver: body.carriedOver ?? [] });
        if (bpConfig.globalBp) bpGame.usedHistory = bpUsedHistory(getSharedDataStore().readData("matches"), context);
        bpGame.selectionKey = gameLiveSelectionKey(context);
        if (context?.blueId && context?.redId) bpGame.teamIds = { blue:context.blueId, red:context.redId };
        syncBp();
        break;
      }
      case 'bp/lock':
        if (!bpGame) return sendJSON(res, { error: 'bp_not_started' }, 400), true;
        pickCue = bpPickCue(bpGame, body.heroId);
        bpLock(bpGame, body.heroId ?? null);
        syncBp();
        break;
      case 'bp/undo':
        if (!bpGame) return sendJSON(res, { error: 'bp_not_started' }, 400), true;
        bpUndo(bpGame);
        syncBp();
        break;
      case 'bp/redo':
        if (!bpGame) return sendJSON(res, { error: 'bp_not_started' }, 400), true;
        bpRedo(bpGame);
        syncBp();
        break;
      case 'bp/reset':
        if (bpGame) { bpReset(bpGame); delete bpGame.laneOrder; }
        syncBp();
        break;
      case 'bp/lane':
        if (!bpGame) return sendJSON(res, { error:'bp_not_started' }, 400), true;
        changeBpLane(bpGame, store.snapshot().live.bp, body);
        syncBp();
        break;
      case 'bp/save':
        break;
      case 'bp/end':
        bpGame = null;
        syncBp();
        break;
      default:
        return sendJSON(res, { error: 'unknown_action', action }, 404), true;
    }
  } catch (err) {
    const status = /^(peak|music)_/.test(err.code || '') ? 400
      : ['series_not_found', 'game_not_found', 'match_not_found', 'team_not_found'].includes(err.code) ? 404
      : ['revision_required', 'series_id_required', 'invalid_context', 'invalid_teams', 'unknown_scene', 'invalid_countdown', 'bp_invalid_lane'].includes(err.code) ? 400 : 500;
    return sendJSON(res, { error: err.code || 'error', message: err.message }, status), true;
  }

  try {
    await saveDirectorWorkspace(req.pkcUser?.email || 'director');
  } catch (error) {
    console.error('导播台云端保存失败', error.message);
    return sendJSON(res, { ...stateBody(), workspaceSaveFailed: true }, 503), true;
  }
  const cueEvent = bpCueEvent(pickCue, action);
  if (cueEvent) for (const stream of streams) {
    try { stream.write(cueEvent); } catch { streams.delete(stream); }
  }
  let bpDataSync;
  if (["bp/lock","bp/undo","bp/redo","bp/reset","bp/lane","bp/save"].includes(action)) {
    try {
      const data = getSharedDataStore();
      const { bp, context } = store.snapshot().live;
      const baseRevision = data.revisionOf("matches");
      const existing = data.readData("matches");
      const next = bp?.selectionKey === gameLiveSelectionKey(context)
        && projectBpMatchData(existing, data.readData("library"), context, bp);
      bpDataSync = !next ? "unlinked" : next === existing ? "saved"
        : (await data.writeData("matches", next, { baseRevision, actor:req.pkcUser?.email || "director-bp" })).ok
          ? "saved" : "failed";
    } catch { bpDataSync = "failed"; }
  }
  return sendJSON(res, { ...stateBody(), bpDataSync }), true;
}

/* ---------- 赛程图初始快照 ----------
 * OBS 的「赛程图」场景可能在导播打开淘汰赛页面之前就上线；
 * 服务启动时先把 数据/library.json 的当前系列 + 数据/bracket.json 读进 live，
 * 避免抽签开始前画面是空的。之后生成器每次改动都会覆盖这份快照。
 */
function seedBracketFromDisk() {
  const dataStore = getSharedDataStore();
  const lib = dataStore.readData('library', null);
  const brackets = dataStore.readData('bracket', null);
  const series = lib && Array.isArray(lib.series)
    ? (lib.series.find((s) => s.id === lib.currentId) || lib.series[0])
    : null;
  if (!series) return;
  const br = brackets && (brackets[series.id] || brackets[lib.currentId]);
  if (!br) return;
  store.setBracket({
    snapshot: {
      seriesId: series.id,
      title: br.title === undefined ? series.name : br.title,
      short: br.short || 'PKC',
      note: br.note || '',
      groups: br.groups || {},
      draw: br.draw || [],
      win: br.win || {},
      score: br.score || {},
      bestOf: br.bestOf || {},
      games: bracketGameSnapshot(dataStore.readData('matches', null), series.id),
      teams: (series.teams || []).map((t) => ({
        id: t.id, name: t.name, color: t.color || '', group: t.group || '',
      })),
    },
    change: null,
  });
}
seedBracketFromDisk();

function seedContextFromDisk() {
  const ctx = readCompetitionContext().context;
  setDirectorContext(ctx);
}
seedContextFromDisk();

export function refreshDirectorDataFromStore() {
  seedBracketFromDisk();
  seedContextFromDisk();
}

export { SceneId, SCENES };

