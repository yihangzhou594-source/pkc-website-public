import {unsupportedOaManagedSeries} from "../lib/oa-participation.mjs";
import "../assets/pkc-chart-scope.js";
import { liteMode, pausedAction, pausedReply, projectLiteSnapshot } from '../lib/live-lite-mode.mjs';
import { bpUsedHistory, changeBpLane, isBpSideSwap, projectBpMatchData, swapBpGameSides } from "../lib/bp-match-data.mjs";
import { buildGameLive, gameLiveSelectionKey } from "../lib/game-live.mjs";
import { readRecord, writeRecord } from "./data-api.mjs";
import { buildProductionReadiness } from "../lib/production-readiness.mjs";
import { bracketGameSnapshot } from "../lib/season-insights.mjs";
import { createRemoteControl, RemoteControlError } from "../lib/remote-control.mjs";
import { createStore } from '../bp-core/src/store.js';
import { SCENES } from '../bp-core/src/scenes.js';

import { createGame, lock, undo, redo, resetGame, snapshot, normalizeConfig } from '../bp-core/src/machine.js';
import { bpPickCue, bpCueEvent } from '../lib/bp-pick-cue.mjs';
import { resolveRuleLines, ruleTitle } from '../bp-core/src/rulesText.js';

const json = (body, status = 200) => Response.json(body, {status});
export class DirectorState {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.store = createStore();
    this.streams = new Map();
    this.draft = {};
    this.lastManualScene = null;
    this.gameLiveSwapped = false;
    this.tail = Promise.resolve();
    ctx.blockConcurrencyWhile(async () => {
      let saved = await ctx.storage.get('workspace');
      if (!saved && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
        const [{data:source}, {data:context}] = await Promise.all([
          readRecord(env, 'directorWorkspace'), readRecord(env, 'context'),
        ]);
        if (source?.version === 1 && source.state) {
          this.store.restore(source.state);
          const countdown = this.store.snapshot().live.countdown;
          if (countdown.running && !countdown.endsAt) {
            this.store.setCountdown({endsAt:(Number(source.savedAt) || Date.now()) + countdown.remainingMs});
          }
        }
        this.store.setContext(context, await this.gameLive(context, source?.gameLiveSwapped === true));
        saved = {
          state:this.store.checkpoint(), draft:source?.draft || {},
          lastManualScene:source?.lastManualScene || null,
          gameLiveSwapped:source?.gameLiveSwapped === true,
        };
        await ctx.storage.put('workspace', saved);
      }
      if (saved) {
        this.store.restore(saved.state);
        const timer = this.store.snapshot().live.countdown;
        if (timer.running && !timer.endsAt) this.store.setCountdown(timer);
        if (saved.stagedChart) this.store.setChartPlaylist(saved.stagedChart, true);
        this.bpSession = saved.bpSession;
        this.draft = saved.draft || {};
        this.lastManualScene = saved.lastManualScene || null;
        this.gameLiveSwapped = saved.gameLiveSwapped === true;
      }
    });
  }
  snapshot() {
    const state = structuredClone(this.store.snapshot());
    for (const key of liteMode(this.env) ? ['chartPlaylist'] : ['chartPlaylist','spotlightPlaylist']) {
      const playlist = state.live[key];
      if (playlist?.running && playlist.items?.length) {
        const steps = Math.max(0, Math.floor((Date.now() - playlist.startedAt) / playlist.intervalMs));
        playlist.index = (playlist.index + steps) % playlist.items.length;
        playlist.startedAt += steps * playlist.intervalMs;
      }
    }
    const expanded = {...state, scenes: SCENES, directorDraft: this.draft, lastManualScene:this.lastManualScene};
    return liteMode(this.env) ? projectLiteSnapshot(expanded) : expanded;
  }
  playback(state) {
    return { onAir:state.onAir, preview:state.onAir, live:globalThis.PKCChartScope.projectChartPlayback(state.live), scenes:state.scenes };
  }
  broadcast(channel = "onAir") {
    const state = this.snapshot();
    const encoder = new TextEncoder();
    const encode = data => encoder.encode(`event: ${channel}\ndata: ${JSON.stringify(data)}\n\n`);
    let directorEvent, playbackEvent, socketMessage;
    for (const [stream, playback] of this.streams) {
      try { stream.enqueue(playback ? (playbackEvent ??= encode(this.playback(state))) : (directorEvent ??= encode(state))); }
      catch { this.streams.delete(stream); }
    }
    for (const socket of this.ctx.getWebSockets()) { try { socket.send(socketMessage ??= JSON.stringify({channel, state})); } catch { socket.close(1011, 'Send failed'); } }
  }
  async remote(request, action) {
    const saved = await this.ctx.storage.get("remote");
    const remote = createRemoteControl({ checkpoint:saved });
    const body = await request.json();
    const { sessionId, csrf } = body;
    let result;
    let status = 200;
    try {
      if (action === "access") result = remote.accessInfo();
      else if (action === "refresh-pin") result = remote.refreshPin();
      else if (action === "pair") result = remote.pair(body);
      else {
        const session = remote.authenticate(sessionId);
        if (!session) return json({ error:"remote_auth_required" }, 401);
        if (body.mutating && !remote.verifyCsrf(sessionId, csrf)) return json({ error:"csrf_rejected" }, 403);
        if (action === "logout") remote.revoke(sessionId);
        else return json({ remote:session });
        result = { ok:true };
      }
    } catch (error) {
      if (!(error instanceof RemoteControlError)) throw error;
      result = { error:error.code, message:error.message };
      status = error.code === "rate_limited" ? 429 : 403;
    }
    await this.ctx.storage.put("remote", remote.checkpoint());
    return json(result, status);
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/ws') && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({channel:'hello', state:this.snapshot()}));
      return new Response(null, {status:101, webSocket:pair[0]});
    }
    if (path.startsWith("/internal/remote/")) {
      const action = path.split("/").at(-1);
      const task = this.tail.then(() => this.remote(request, action));
      this.tail = task.catch(() => {});
      return task;
    }
    if (path.endsWith('/events') || path.endsWith('/stream')) {
      let controller;
      const playback = new URL(request.url).searchParams.has('playback');
      const stream = new ReadableStream({
        start: c => {
          controller = c;
          this.streams.set(c, playback);
          const state = this.snapshot();
          c.enqueue(new TextEncoder().encode(`event: hello\ndata: ${JSON.stringify(playback ? this.playback(state) : state)}\n\n`));
        },
        cancel: () => this.streams.delete(controller),
      });
      await this.scheduleStreamTick();
      return new Response(stream, {headers:{'Content-Type':'text/event-stream', 'Cache-Control':'no-store'}});
    }
    if (request.method === 'GET' && path.endsWith('/readiness')) return json(await this.readiness());
    if (request.method === 'GET' && path.endsWith('/state')) return json(this.snapshot());
    if (request.method !== 'POST') return json({error:'unsupported_cloudflare_api', path}, 501);
    const task = this.tail.then(() => this.mutate(request));
    this.tail = task.catch(() => {});
    return task;
  }
  async readiness() {
    const [library, matches, bracket, context] = await Promise.all(
      ['library', 'matches', 'bracket', 'context'].map(key => readRecord(this.env, key)),
    );
    return buildProductionReadiness({
      library:library.data, matches:matches.data, bracket:bracket.data, context:context.data,
      disabledScenes:liteMode(this.env) ? ["bp","spotlight"] : [],
    });
  }

  async gameLive(context, swapped) {
    const [library, matches, bracket] = await Promise.all(["library", "matches", "bracket"].map(key => readRecord(this.env, key)));
    return buildGameLive(context, library.data, matches.data, swapped, bracket.data);
  }

  async mutate(request) {
    const previous = this.store.checkpoint();
    const previousBpSession = structuredClone(this.bpSession);
    const previousDraft = structuredClone(this.draft);
    const previousManualScene = this.lastManualScene;
    const previousSwapped = this.gameLiveSwapped;
    const previousStaged = structuredClone(this.store.snapshot().preview.chartPlaylist);
    try {
      const body = await request.json();
      const action = new URL(request.url).pathname.replace('/api/director/', '');
      if (liteMode(this.env) && pausedAction(action, body, this.store.snapshot())) return pausedReply('/api/director/' + action);
      if (['push','undo-push','discard'].includes(action)) {
        const current=this.snapshot();
        if (typeof body.expected !== 'string') return json({error:'director_refresh_required',message:'请刷新导播台后重试。',state:current},428);
        if (body.expected !== current.actionToken) return json({error:'director_state_changed',message:'导播画面已变化，请核对后重新操作。',state:current},409);
      }
      let pickCue;
      if (action.startsWith('bp/') && body.expected) {
        const { context, bp } = this.store.snapshot().live;
        if ((action !== "bp/start" && bp?.selectionKey != null && bp.selectionKey !== gameLiveSelectionKey(context))
          || body.expected.selectionKey !== gameLiveSelectionKey(context)
          || JSON.stringify(body.expected.snapshot) !== JSON.stringify(bp ?? null)) {
          return json({ error:"bp_state_changed", message:"小局或 BP 步骤已变化，请重新确认。" }, 409);
        }
      }
      if (action === 'push') {
        const { preview, onAir, live } = this.store.snapshot();
        if (body.force !== true && preview.scene === 'blank' && onAir.scene !== 'blank') {
          return json({error:'blank_confirm_required', message:'推送到空白画面前需要确认'}, 409);
        }
        if (preview.scene === 'chart') {
          const playlist = preview.chartPlaylist || live.chartPlaylist;
          const context = live.context;
          if (playlist?.items?.length !== 6 || !playlist.items.every(item =>
            context?.gameId && String(item.game?.id) === String(context.gameId)
            && String(item.seriesId) === String(context.seriesId)
            && String(item.game?.matchKey || item.matchKey) === String(context.matchKey))) {
            return json({error:'chart_not_prepared', message:'请先准备当前局的六张数据图'}, 409);
          }
        }
      }
      if (action === 'push' && body.force !== true && this.env.SUPABASE_URL) {
        const readiness = await this.readiness();
        const scene = this.store.snapshot().preview.scene;
        const check = readiness.scenes.find(item => item.id === scene);
        if (check?.status === 'blocked') {
          return json({error:'readiness_blocked', message:check.blockers?.[0]?.label || check.summary, readiness}, 409);
        }
      }
      const projected = this.snapshot();
      for (const key of liteMode(this.env) ? ['chartPlaylist'] : ['chartPlaylist','spotlightPlaylist']) {
        const value = projected.live[key];
        if (value?.running) {
          if (key === 'chartPlaylist') this.store.setChartPlaylist(value);
          else this.store.setSpotlightPlaylist(value);
        }
      }
      switch (action) {
        case 'context-sync': {
          const context = body.context || null;
          const oldContext = this.store.snapshot().live.context;
          const changedSides = isBpSideSwap(oldContext, context);
          const swapped = !changedSides && gameLiveSelectionKey(oldContext) === gameLiveSelectionKey(context) && this.gameLiveSwapped;
          this.store.setContext(context, await this.gameLive(context, swapped));
          if (!liteMode(this.env) && changedSides && this.bpSession?.selectionKey === gameLiveSelectionKey(context)) {
            const session = this.bpSession;
            swapBpGameSides(session.game);
            session.teams = { blue:context.blueTeam, red:context.redTeam };
            session.teamIds = { blue:context.blueId, red:context.redId };
            session.usedHistory = session.usedHistory?.map(row => ({ ...row, blue:row.red, red:row.blue }));
            this.syncBp();
          }
          this.gameLiveSwapped = swapped;
          break;
        }
        case 'game-live/refresh': {
          const { context, bracket } = this.store.snapshot().live;
          this.store.setGameLive(await this.gameLive(context, this.gameLiveSwapped));
          if (bracket?.seriesId) {
            const games = bracketGameSnapshot((await readRecord(this.env, "matches")).data, bracket.seriesId);
            if (JSON.stringify(games) !== JSON.stringify(bracket.games)) {
              this.store.setBracket({snapshot:{...bracket, games}});
            }
          }
          break;
        }
        case 'game-live/sides': {
          const { context, gameLive } = this.store.snapshot().live;
          if (!['swap', 'auto'].includes(body.mode)) return json({error:'unknown_side_mode'}, 400);
          if (!gameLive?.assigned) return json({error:'game_live_teams_missing'}, 409);
          if (body.selectionKey !== gameLiveSelectionKey(context)) return json({error:'game_live_selection_changed'}, 409);
          const swapped = body.mode === 'swap' && !this.gameLiveSwapped;
          this.store.setGameLive(await this.gameLive(context, swapped));
          this.gameLiveSwapped = swapped;
          break;
        }
        case 'import-workspace': {
          this.store.restore(body.state);
          this.bpSession = body.bpGame ? { game:body.bpGame, teams:body.bpTeams, selectionKey:body.bpGame.selectionKey, teamIds:body.bpGame.teamIds } : undefined;
          this.draft = body.draft || {};
          this.lastManualScene = body.lastManualScene || null;
          this.gameLiveSwapped = body.gameLiveSwapped === true;
          const timer = this.store.snapshot().live.countdown;
          if (timer?.running && !timer.endsAt) {
            this.store.setCountdown({...timer, endsAt:Number(body.savedAt) + timer.remainingMs});
          }
          break;
        }
        case 'scene':
          this.store.setScene(body.id);
          if (body.rememberScene !== false) this.lastManualScene = body.id;
          break;
        case 'settings':
          if (body.id === 'peak') return json({ error: 'use_peak_prepare' }, 400);
          this.store.setSceneSettings(body.id, body.patch || {});
          break;
        case 'music': this.store.setMusic(body); break;
        case 'music/cue': this.store.setMusicCue(body); break;
        case 'peak/prepare': this.store.preparePeak(body); break;
        case 'peak/reveal': this.store.revealPeak(body); break;
        case 'push': this.store.push({force:body.force === true}); break;
        case 'undo-push': this.store.undoPush(); break;
        case 'discard': this.store.discardPreview(); break;
        case 'draft': this.draft[body.section] = body.value; break;
        case 'countdown': this.store.setCountdown(body.patch ?? {}); break;
        case 'bp':
          this.bpSession = undefined;
          this.store.setBp(body.snapshot || null);
          break;
        case 'bp/start': {
          const { context } = this.store.snapshot().live;
          const config = normalizeConfig({ banCount:5, globalBp:true, peakDuel:true, boFormat:7 });
          const matches = config.globalBp ? await readRecord(this.env, 'matches').catch(() => null) : null;
          this.bpSession = {
            selectionKey:gameLiveSelectionKey(context),
            teamIds:context?.blueId && context?.redId ? { blue:context.blueId, red:context.redId } : undefined,
            game:createGame(config, { carriedOver:body.carriedOver ?? [] }),
            usedHistory:bpUsedHistory(matches?.data, context),
            teams:{ blue:context?.blueTeam || body.teams?.blue || "", red:context?.redTeam || body.teams?.red || "" },
          };
          this.syncBp();
          break;
        }
        case 'bp/lock':
        case 'bp/undo':
        case 'bp/redo':
        case 'bp/reset': {
          if (!this.bpSession) return json({ error:'bp_not_started' }, 400);
          const { game } = this.bpSession;
          if (action === 'bp/lock') {
            pickCue = bpPickCue(game, body.heroId);
            lock(game, body.heroId ?? null);
          }
          else if (action === 'bp/undo') undo(game);
          else if (action === 'bp/redo') redo(game);
          else { resetGame(game); delete game.laneOrder; }
          this.syncBp();
          break;
        }
        case 'bp/lane':
          if (!this.bpSession) return json({ error:'bp_not_started' }, 400);
          changeBpLane(this.bpSession.game, this.store.snapshot().live.bp, body);
          this.syncBp();
          break;
        case 'bp/save':
          break;
        case 'bp/end':
          this.bpSession = undefined;
          this.store.setBp(null);
          break;
        case 'chart': this.store.setChart(body.data || null); break;
        case 'chart/playlist': { const patch = body.patch || body; this.store.setChartPlaylist(patch, body.stage === true || Object.hasOwn(patch, 'items')); break; }
        case 'chart/step': this.store.stepChartPlaylist(Number(body.dir) || 1, body.stage === true); break;
        case 'spotlight/playlist': this.store.setSpotlightPlaylist(body.patch || body); break;
        case 'spotlight/step': this.store.stepSpotlightPlaylist(Number(body.dir) || 1); break;
        case 'bracket': this.store.setBracket(body); break;
        case 'bracket/replay': this.store.replayBracket(); break;
        default: return json({error:'unsupported_cloudflare_api', action}, 501);
      }
      await this.ctx.storage.put('workspace', {state:this.store.checkpoint(), bpSession:this.bpSession ?? null, stagedChart:this.store.snapshot().preview.chartPlaylist, draft:this.draft, lastManualScene:this.lastManualScene, gameLiveSwapped:this.gameLiveSwapped});
      this.broadcast();
      const cueEvent = bpCueEvent(pickCue, action);
      if (cueEvent) {
        const bytes = new TextEncoder().encode(cueEvent);
        for (const stream of this.streams.keys()) {
          try { stream.enqueue(bytes); } catch { this.streams.delete(stream); }
        }
      }
      if (this.streams.size) await this.scheduleStreamTick();
      const bpDataSync = ["bp/lock","bp/undo","bp/redo","bp/reset","bp/lane","bp/save"].includes(action)
        ? await this.saveBpMatch().catch(() => "failed") : undefined;
      return json({ ...this.snapshot(), bpDataSync });
    } catch (error) {
      this.store.restore({...previous, stagedChart:previousStaged});
      if (previousStaged) this.store.setChartPlaylist(previousStaged, true);
      this.draft = previousDraft;
      this.lastManualScene = previousManualScene;
      this.gameLiveSwapped = previousSwapped;
      this.bpSession = previousBpSession;
      return json({error:error.code || 'director_write_failed', message:error.message}, error.code ? 400 : 503);
    }
  }
  async saveBpMatch() {
    const { bp, context } = this.store.snapshot().live;
    if (!bp || !context?.gameId || bp.selectionKey !== gameLiveSelectionKey(context)) return "unlinked";
    const library = await readRecord(this.env, "library");
    if(library.data?.series?.some(series=>String(series.id)===String(context.seriesId)&&unsupportedOaManagedSeries(series)))return "unlinked";
    for (let attempt = 0; attempt < 3; attempt++) {
      const record = await readRecord(this.env, "matches");
      const next = projectBpMatchData(record.data, library.data, context, bp);
      if (!next) return "unlinked";
      if (next === record.data) return "saved";
      try {
        await writeRecord(this.env, "matches", next, record.revision, "director-bp");
        return "saved";
      } catch (error) {
        if (error.code !== "revision_conflict" || attempt === 2) throw error;
      }
    }
  }
  syncBp() {
    const { game, teams, selectionKey, teamIds, usedHistory } = this.bpSession;
    const { config } = game;
    this.store.setBp({ config, teams, selectionKey, teamIds, usedHistory, ruleTitle:ruleTitle(config),
      ruleLines:resolveRuleLines(config), laneOrder:game.laneOrder, ...snapshot(game) });
  }
  needsStreamTick() {
    const live = this.snapshot().live;
    return Boolean(live.chartPlaylist?.running || live.spotlightPlaylist?.running);
  }
  async scheduleStreamTick() {
    this.streamTickActive = this.needsStreamTick();
    await this.ctx.storage.setAlarm(Date.now() + (this.streamTickActive ? 1000 : 15000));
  }
  async alarm() {
    if (!this.streams.size) return;
    if (this.streamTickActive || this.needsStreamTick()) this.broadcast('live');
    else {
      const heartbeat = new TextEncoder().encode('event: heartbeat\ndata: {}\n\n');
      for (const stream of this.streams.keys()) {
        try { stream.enqueue(heartbeat); } catch { this.streams.delete(stream); }
      }
    }
    if (this.streams.size) await this.scheduleStreamTick();
  }
  webSocketMessage(socket, message) { if (message === 'ping') socket.send('pong'); }
  webSocketClose(socket, code) { socket.close(code, 'Closed'); }
  webSocketError(socket) { socket.close(1011, 'Socket error'); }
}



