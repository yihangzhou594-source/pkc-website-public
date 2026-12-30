import {oaFixtureWritable,unsupportedOaManagedSeries} from '../lib/oa-participation.mjs';
import { liteMode, protectLiteMatchRecord, projectLiteMatchRecord } from '../lib/live-lite-mode.mjs';
import { teamAvailability } from '../lib/team-availability.mjs';
import { buildRemoteMatchContext, buildRemoteGame } from '../lib/remote-match-data.mjs';

const keys = new Set(['library', 'matches', 'prefs', 'heroPick', 'bracket', 'context', 'heroStats']);
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
function fail(code, status = 400) { throw Object.assign(new Error(code), { code, status }); }

async function rest(env, path, options = {}) {
  const secret = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!env.SUPABASE_URL || !secret) fail('data_not_configured', 503);
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${path}`, {
    ...options,
    redirect:'manual',
    headers: { apikey: secret, ...(!secret.startsWith('sb_secret_') && {Authorization: `Bearer ${secret}`}), 'Content-Type': 'application/json', ...options.headers },
  });
  if(response.redirected||response.status>=300&&response.status<400)fail('data_service_failed',502);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (data?.message === 'pkc_revision_conflict' || data?.code === '23505') fail('revision_conflict', 409);
    fail('data_service_failed', 502);
  }
  return data;
}
export async function readRecord(env, key) {
  const rows = await rest(env, `pkc_records?key=eq.${encodeURIComponent(key)}&select=data,revision`);
  return rows[0] || { data: null, revision: 0 };
}
export async function writeRecord(env, key, data, revision, actor = '') {
  if (!Number.isSafeInteger(Number(revision)) || Number(revision) < 0) fail('revision_required');
  return rest(env, 'rpc/pkc_write_record', { method: 'POST', body: JSON.stringify({ p_key: key, p_data: data, p_expected_revision: Number(revision), p_actor: actor }) });
}
export async function readCatalog(env) {
  const [library, matches, bracket, context] = await Promise.all(['library', 'matches', 'bracket', 'context'].map(key => readRecord(env, key)));
  const source = { library: library.data, matches: matches.data || { games: {} }, bracket: bracket.data || {}, context: context.data };
  return { ...buildRemoteMatchContext({ ...source, matchesRevision: String(matches.revision), contextRevision: Number(context.data?.revision || 0) }), source };
}

async function saveContext(env, candidate, expected, actor, hooks) {
  if (expected === undefined || expected === null || expected === '') fail('revision_required');
  const [current, library, matches] = await Promise.all(['context', 'library', 'matches'].map(key => readRecord(env, key)));
  const revision = Number(current.data?.revision || 0);
  if (Number(expected) !== revision) return { conflict: true, context: current.data, revision };
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) fail('invalid_context');
  const series = library.data?.series?.find(item => String(item.id) === String(candidate.seriesId));
  if (!series) fail('series_not_found', 404);
  if(unsupportedOaManagedSeries(series))fail('unsupported_managed_season',409);
  const games = matches.data?.games?.[series.id] || [];
  if (candidate.gameId && !games.some(game => String(game.id) === String(candidate.gameId))) fail('game_not_found', 404);
  const ids = new Set((series.teams || []).map(team => String(team.id)));
  for (const field of ['blueId', 'redId']) if (candidate[field] && !ids.has(String(candidate[field]))) fail('team_not_found', 404);
  if (candidate.blueId && candidate.blueId === candidate.redId) fail('invalid_teams');
  if(series.oaSchedule?.source==='pkc-oa-live-sync-v1'&&!candidate.matchKey&&(candidate.gameId||candidate.blueId||candidate.redId))fail('fixture_scope_denied',409);
  if(series.oaSchedule?.source==='pkc-oa-live-sync-v1'&&candidate.matchKey){
    const fixture=series.oaSchedule.fixtures.find(f=>f.action==='publish'&&'oa:'+f.match_id===candidate.matchKey);
    if(!fixture||!candidate.blueId||!candidate.redId||![candidate.blueId,candidate.redId].every(v=>v===fixture.left_id||v===fixture.right_id))fail('fixture_scope_denied',409);
    const historical=candidate.gameId&&games.some(g=>String(g.id)===String(candidate.gameId)&&g.matchKey===candidate.matchKey);
    if(!historical){if(!oaFixtureWritable(series.oaSchedule,fixture))fail('fixture_participation_frozen',409);await verifyManagedFixture(env,series,fixture);}
  }
  const clean = Object.fromEntries(Object.entries(candidate).filter(([, value]) => value == null || ['string', 'number', 'boolean'].includes(typeof value)));
  const saved = { ...clean, seriesName: series.name || '', revision: revision + 1, updatedAt: new Date().toISOString() };
  try { await writeRecord(env, 'context', saved, current.revision, actor); }
  catch (error) {
    if (error.status !== 409) throw error;
    const latest = await readRecord(env, 'context');
    return { conflict: true, context: latest.data, revision: latest.data?.revision || 0 };
  }
  const result = { conflict: false, context: saved, revision: saved.revision };
  try { await hooks.publishContext?.(saved); } catch { result.projectionPending = true; }
  return result;
}

function backupVersion(row) {
  return {name:String(row.id), key:row.key, revision:String(row.revision),
    mtime:Date.parse(row.created_at), size:new TextEncoder().encode(JSON.stringify(row.data)).byteLength};
}
function auditEntry(row) {
  return {at:row.created_at, action:row.action, key:row.record_key, detail:row.detail, actor:row.actor};
}
async function appendAudit(env, body, actor) {
  const [row] = await rest(env, 'pkc_audit', { method:'POST', headers:{Prefer:'return=representation'},
    body:JSON.stringify({action:String(body.action || '').slice(0, 80), detail:String(body.detail || '').slice(0, 500),
      record_key:String(body.key || '').slice(0, 120), actor}) });
  return auditEntry(row);
}
async function handleRecovery(request, env, actor) {
  const url = new URL(request.url);
  const action = url.pathname.split('/').at(-1);
  if (!['backups', 'audit', 'restore', 'snapshot'].includes(action)) return null;
  const method = request.method;
  if (action === 'backups' && method === 'GET') {
    const key = url.searchParams.get('key');
    if (!keys.has(key)) fail('invalid_backup_key');
    const rows = await rest(env, `pkc_backups?key=eq.${key}&select=id,key,revision,created_at,data&order=created_at.desc&limit=100`);
    return json({ok:true, key, versions:rows.map(backupVersion)});
  }
  if (action === 'audit' && method === 'GET') {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50));
    const rows = await rest(env, `pkc_audit?select=*&order=created_at.desc&limit=${Math.floor(limit)}`);
    return json({ok:true, entries:rows.map(auditEntry)});
  }
  if (method !== 'POST' || action === 'backups') return json({error:'method_not_allowed'}, 405);
  const body = await request.json();
  if (action === 'audit') return json({ok:true, entry:await appendAudit(env, body, actor)});
  if (action === 'snapshot') {
    const requested = [...new Set(Array.isArray(body.keys) ? body.keys.filter(key => keys.has(key)) : [])];
    const snapshots = [];
    for (const key of requested) {
      const record = await readRecord(env, key);
      if (!record.revision) continue;
      const [row] = await rest(env, 'pkc_backups', {method:'POST', headers:{Prefer:'return=representation'},
        body:JSON.stringify({key, data:record.data, revision:record.revision, created_by:actor})});
      snapshots.push(backupVersion(row));
    }
    const audit = await appendAudit(env, {action:body.action || 'snapshot', detail:body.detail, key:requested.join(',')}, actor);
    return json({ok:true, snapshots, audit});
  }
  const { key, name, baseRev } = body;
  const id = Number(name);
  if (!keys.has(key) || !Number.isSafeInteger(id) || id <= 0) fail('invalid_backup_key');
  const [backup] = await rest(env, `pkc_backups?id=eq.${id}&key=eq.${key}&select=id,key,data,revision,created_at`);
  if (!backup) fail('backup_not_found', 404);
  const current = await readRecord(env, key);
  if (String(baseRev) !== String(current.revision)) return json({error:'conflict', key, rev:String(current.revision)}, 409);
  if(key==='library'&&current.data?.series?.some(s=>s.oaSchedule?.source==='pkc-oa-live-sync-v1'||unsupportedOaManagedSeries(s)))fail('managed_library_restore_requires_review',409);
  const restored = key === 'matches' && liteMode(env) ? protectLiteMatchRecord(current.data,backup.data) : backup.data;
  if(key==='matches')await protectManagedMatches(env,current.data,restored);
  if(['bracket','context','heroStats'].includes(key))assertUnsupportedManagedUnchanged((await readRecord(env,'library')).data,current.data,restored,key);
  const result = await writeRecord(env, key, restored, current.revision, actor);
  return json({ok:true, key, rev:String(result.revision), restored:{...backupVersion(backup), revision:String(result.revision)}});
}

export async function verifyManagedFixture(env,series,fixture,post=fetch){
 if(unsupportedOaManagedSeries(series))fail('unsupported_managed_season',409);
 if(!Object.hasOwn(series.oaSchedule,'participation_checked_at'))return;
 if(!oaFixtureWritable(series.oaSchedule,fixture)||!/^[a-f0-9]{64}$/.test(env.PKC_PREDICTIONS_LIVE_KEY||''))fail('fixture_participation_frozen',409);
 let proof;try{
  const response=await post('https://oa.pkc.example.invalid/api/predictions/live/lookup',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(4000),headers:{Authorization:'Bearer '+env.PKC_PREDICTIONS_LIVE_KEY,'Content-Type':'application/json'},body:JSON.stringify({series_id:series.id,match_key:'oa:'+fixture.match_id,write_check:true})});
  if(!response.ok||response.redirected)throw Error('denied');proof=await response.json();
 }catch{fail('fixture_participation_frozen',409);}
 if(proof?.write_allowed!==true||proof.season!==series.id||proof.series_id!==series.id||proof.match_key!=='oa:'+fixture.match_id||proof.match_id!==fixture.match_id||proof.match_version!==fixture.match_version||proof.release_revision!==fixture.release_revision||proof.left_id!==fixture.left_id||proof.right_id!==fixture.right_id)fail('fixture_participation_frozen',409);
}
export function assertUnsupportedManagedUnchanged(library,before,after,key='matches'){
 const canonical=value=>JSON.stringify(value??null,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const same=(a,b)=>canonical(a)===canonical(b);
 for(const s of (library?.series||[]).filter(unsupportedOaManagedSeries)){
  const bp=record=>Object.entries(record?.bpGames||{}).filter(([,g])=>g?.seriesId===s.id).sort(([a],[b])=>a.localeCompare(b));
  if(key==='matches'&&(!same(before?.games?.[s.id],after?.games?.[s.id])||!same(bp(before),bp(after))))fail('unsupported_managed_season',409);
  if(key==='bracket'&&!same(before?.[s.id],after?.[s.id]))fail('unsupported_managed_season',409);
  if(key==='context'&&after?.seriesId===s.id&&!same(before,after))fail('unsupported_managed_season',409);
  if(key==='heroStats'){
   const bans=record=>Object.entries(record?.banGames||{}).filter(([k,g])=>k.startsWith(s.id+'::')||g?.seriesId===s.id).sort(([a],[b])=>a.localeCompare(b));
   const linked=record=>(Array.isArray(record?.series)?record.series:[]).filter(g=>g?.sourceSeriesId===s.id);
   if(!same(bans(before),bans(after))||!same(linked(before),linked(after)))fail('unsupported_managed_season',409);
  }
 }
}
export function assertManagedMatchesUnchanged(library,before,after){
 assertUnsupportedManagedUnchanged(library,before,after);
 const managed=library?.series?.find(s=>s.id==='2027-spring'&&s.oaSchedule?.source==='pkc-oa-live-sync-v1');if(!managed)return [];
 const changed=new Set();const old=before?.games?.['2027-spring']||[],fresh=after?.games?.['2027-spring']||[];
 const prior=new Map(old.map(g=>[String(g.id),g])),next=new Map(fresh.map(g=>[String(g.id),g]));
 if(prior.size!==old.length||next.size!==fresh.length)fail('duplicate_game_id',409);
 const fixture=g=>managed.oaSchedule.fixtures.find(f=>'oa:'+f.match_id===g?.matchKey);
 for(const g of old){if(JSON.stringify(g)===JSON.stringify(next.get(String(g.id))))continue;if(!oaFixtureWritable(managed.oaSchedule,fixture(g)))fail('fixture_participation_frozen',409);changed.add(fixture(g));}
 for(const g of fresh){if(JSON.stringify(prior.get(String(g.id)))===JSON.stringify(g))continue;
  const f=fixture(g);if(!f||!g.ourId||!g.oppId||g.ourId===g.oppId||![g.ourId,g.oppId].every(v=>v===f.left_id||v===f.right_id))fail('fixture_scope_denied',409);
  if(!oaFixtureWritable(managed.oaSchedule,f))fail('fixture_participation_frozen',409);changed.add(f);
 }
 return [...changed];
}
async function protectManagedMatches(env,before,after,library){
 const lib=library||(await readRecord(env,'library')).data;const changed=assertManagedMatchesUnchanged(lib,before,after);
 const series=lib?.series?.find(s=>s.id==='2027-spring'&&s.oaSchedule?.source==='pkc-oa-live-sync-v1');for(const f of changed||[])await verifyManagedFixture(env,series,f);
}
export async function handleDataApi(request, env, hooks = {}) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (!path.startsWith('/api/store/') && !path.startsWith('/api/competition/') && !['/api/remote/match-context', '/api/remote/match-data'].includes(path)) return null;
  const actor = hooks.actor || '';
  try {
    if (path === '/api/remote/match-context' && method === 'GET') {
      const { source, ...catalog } = await readCatalog(env);
      return json(catalog);
    }
    if (path === '/api/remote/match-data' && method === 'POST') {
      const body = await request.json(), catalog = await readCatalog(env), { source } = catalog;
      const series = source.library.series.find(item => String(item.id) === catalog.seriesId);
      if (body.seriesId && String(body.seriesId) !== String(series.id)) fail('series_scope_denied');
      if(unsupportedOaManagedSeries(series))fail('unsupported_managed_season',409);
      const match = catalog.matches.find(item => item.matchKey === body.matchKey);
      if (!match) fail('match_not_found', 404);
      const games = source.matches.games?.[series.id] || [];
      const existing = body.gameId ? games.find(game => String(game.id) === String(body.gameId)) : null;
      if (body.gameId && (!existing || existing.matchKey !== match.matchKey)) fail('game_not_found', 404);
      if (body.saveId && !/^[a-f0-9]{32}$/i.test(body.saveId)) fail('invalid_draft');
      let gameId = '';
      if (body.saveId && !body.gameId) {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([series.id, match.matchKey, body.saveId])));
        gameId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      }
      const prior = games.find(game => game.id === gameId);
      if(series.oaSchedule?.source==='pkc-oa-live-sync-v1'&&!existing&&!prior){const f=series.oaSchedule.fixtures.find(f=>'oa:'+f.match_id===match.matchKey);if(!oaFixtureWritable(series.oaSchedule,f))fail('fixture_participation_frozen',409);}
      let built = { game: prior || existing, missing: [], warnings: [] }, revision = catalog.matchesRevision;
      if (!body.activateOnly && !prior) {
        if (body.overwriteLatest !== true && String(body.baseRev) !== catalog.matchesRevision) fail('revision_conflict', 409);
        built = buildRemoteGame({ seriesId: series.id, matchKey: match.matchKey, blueTeam: series.teams.find(team => String(team.id) === match.blueId), redTeam: series.teams.find(team => String(team.id) === match.redId), draft: body.draft, existingGames: games, existingGame: existing, gameId });
        const next = { ...source.matches, games: { ...source.matches.games, [series.id]: existing ? games.map(game => game.id === existing.id ? built.game : game) : [...games, built.game] } };
        await protectManagedMatches(env,source.matches,next,source.library);
        revision = String((await writeRecord(env, 'matches', next, catalog.matchesRevision, actor)).revision);
        await hooks.refreshGameLive?.().catch(() => {});
        await hooks.wakeSpringDelivery?.().catch(() => {});
      }
      if (!built.game) fail('game_not_found', 404);
      let activation;
      try {
        const result = await saveContext(env, { ...source.context, seriesId: series.id, matchKey: match.matchKey, gameId: built.game.id, blueId: built.game.ourId, redId: built.game.oppId, gameLabel: built.game.label }, body.contextRevision ?? (body.activateOnly ? -1 : catalog.contextRevision), actor, hooks);
        activation = result.conflict ? { activated: false, activationError: '当前场次已更新，请核对后重试切换' } : { activated: true, context: result.context, contextRevision: result.revision };
      } catch { activation = { activated: false, activationError: '对局已保存，切换当前场次失败，请重试' }; }
      return json({ ok: true, ...built, revision, ...activation });
    }
    if (path === '/api/competition/context' || path === '/api/store/context') {
      if (method === 'GET') { const record = await readRecord(env, 'context'); return json(path.includes('/store/') ? record.data : { context: record.data, revision: record.data?.revision || 0 }); }
      if (method === 'POST') {
        const body = await request.json();
        const result = await saveContext(env, path.includes('/store/') ? body : body.context, body.revision, actor, hooks);
        return json(result.conflict ? { error: 'context_conflict', ...result } : result, result.conflict ? 409 : 200);
      }
    }
    if (path === '/api/competition/teams') {
      const record = await readRecord(env, 'library');
      const series = record.data?.series?.find(item => String(item.id) === String(url.searchParams.get('seriesId') || record.data.currentId));
      if (!series) fail('series_not_found', 404);
      if (method === 'GET') {
        const [bracket, matches] = await Promise.all(['bracket', 'matches'].map(key => readRecord(env, key)));
        return json({ seriesId: series.id, teams: teamAvailability(series.teams || [], bracket.data?.[series.id], matches.data?.games?.[series.id]), revision: String(record.revision) });
      }
      if (method === 'PUT') {
        const body = await request.json();
        if (body.revision === undefined) fail('team_revision_required');
        if (String(body.revision) !== String(record.revision)) fail('team_revision_conflict', 409);
        if (!Array.isArray(body.teams) || body.teams.some(team => !team || !team.id || !team.name)) fail('invalid_teams');
        if (new Set(body.teams.map(team => String(team.id))).size !== body.teams.length) fail('duplicate_team_id');
        if(series.oaSchedule?.source==='pkc-oa-live-sync-v1'||unsupportedOaManagedSeries(series))fail('managed_roster_read_only',409);
        series.teams = body.teams;
        const written = await writeRecord(env, 'library', record.data, record.revision, actor);
        await hooks.refreshGameLive?.().catch(() => {});
        return json({ seriesId: series.id, teams: series.teams, revision: String(written.revision) });
      }
    }
    if (path.startsWith('/api/store/')) {
      const key = path.slice('/api/store/'.length);
      const recovery = await handleRecovery(request, env, actor);
      if (recovery) return recovery;
      if (!keys.has(key)) return json({ error: 'unknown key' }, 400);
      const record = await readRecord(env, key);
      if (method === 'GET') return json(key === 'matches' && liteMode(env) ? projectLiteMatchRecord(record.data) : record.data, 200, { 'X-PKC-Rev': String(record.revision) });
      if (method === 'POST') {
        let incoming = await request.json();
        const base = request.headers.get('X-PKC-Base-Rev');
        if (key === 'library') {
          if (!Array.isArray(incoming?.series)) fail('invalid_library');
          if (record.revision && !base) return json({ error: 'library_revision_required', rev: String(record.revision) }, 428);
          if (record.data?.migrationAudit) incoming.migrationAudit = record.data.migrationAudit;
          const managed=record.data?.series?.find(s=>s.id==='2027-spring'&&s.oaSchedule?.source==='pkc-oa-live-sync-v1');
          if(managed&&incoming.series.filter(s=>s.id===managed.id).length!==1)fail('managed_season_required',409);
          const unsupported=(record.data?.series||[]).filter(unsupportedOaManagedSeries);
          for(const s of unsupported){if(incoming.series.filter(v=>v.id===s.id).length!==1)fail('unsupported_managed_season',409);}
          for(const s of incoming.series)if(s&&typeof s==='object')delete s.oaSchedule;
          // Preserve the complete opaque managed entry, even on unrelated local-series saves.
          incoming.series=incoming.series.map(s=>unsupported.find(previous=>previous.id===s.id)||s);
          if(managed){const target=incoming.series.find(s=>s.id===managed.id);if(!target)fail('managed_season_required',409);target.oaSchedule=managed.oaSchedule;target.acceptedRosterSource=managed.acceptedRosterSource;target.acceptedRosterAsOf=managed.acceptedRosterAsOf;target.teams=managed.teams;}
        }
        if (base !== null && String(base) !== String(record.revision)) return json({ error: 'conflict', key, rev: String(record.revision) }, 409, { 'X-PKC-Rev': String(record.revision) });
        if (key === 'matches' && liteMode(env)) incoming = protectLiteMatchRecord(record.data,incoming);
        else if (key === 'matches' && record.data?.bpGames) incoming.bpGames = record.data.bpGames;
        if(key==='matches')await protectManagedMatches(env,record.data,incoming);
        if(key==='bracket'||key==='heroStats')assertUnsupportedManagedUnchanged((await readRecord(env,'library')).data,record.data,incoming,key);
        const result = await writeRecord(env, key, incoming, record.revision, actor);
        if (key === 'matches' || key === 'library' || key === 'bracket') await hooks.refreshGameLive?.().catch(() => {});
        if (key === 'matches' || key === 'bracket') await hooks.wakeSpringDelivery?.().catch(() => {});
        return json({ ok: true, key, bytes: JSON.stringify(incoming).length }, 200, { 'X-PKC-Rev': String(result.revision) });
      }
    }
    return null;
  } catch (error) {
    return json({ error: error.code || (error instanceof SyntaxError ? 'invalid_json' : 'data_request_failed'), message: error.code || '数据请求失败' }, error.status || (error instanceof SyntaxError ? 400 : 500));
  }
}
