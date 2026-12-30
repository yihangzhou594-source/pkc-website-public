import { liteMode, pausedPath, pausedReply, withLiteConsole } from '../lib/live-lite-mode.mjs';
import { bpBackgroundBodyLimit, bpBackgroundReadPath, bpBackgroundUploadPath, readBpBackground, uploadBpBackground } from "../lib/bp-background.mjs";
import { createChartStorage } from "../lib/game-chart-storage.mjs";
import { readBoundedJson } from "./ocr.mjs";
import { handleAnalytics } from "./analytics-api.mjs";
import { readPublishedMatch, savePublishedCharts, handleChartV2 } from "./chart-api.mjs";
import { handleOCR } from "./ocr.mjs";
import { createAuthGate } from '../lib/auth-gate.mjs';
import { obsReadAllowed, tokenMatches } from '../lib/obs-access.mjs';
import { handleDataApi, readRecord, writeRecord } from './data-api.mjs';
import { handleAcceptedRosterImport, rosterImportAllowed } from './accepted-roster-import.mjs';
import {handleOaLiveSync,syncPath} from './oa-schedule-sync.mjs';
import { handleRemoteApi } from './remote-api.mjs';
import { withGameCapture } from './game-capture.mjs';
import { getTencentHeroes } from '../lib/tencent-heroes.mjs';
export { DirectorState } from './director-state.mjs';
export { ChartQuota } from '../lib/chart-quota.mjs';
export { SpringDeliveryQueue } from './spring-delivery-queue.mjs';
import {wakeSpringDelivery} from './spring-delivery-queue.mjs';

const json = (body, status = 200) => Response.json(body, {status});
function cookies(request) {
  return Object.fromEntries((request.headers.get('Cookie') || '').split(';').map(part => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    try { return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1))]; } catch { return ['', '']; }
  }));
}
function staticPage(env, request, pathname) {
  const target = new URL(request.url);
  target.pathname = pathname;
  return env.ASSETS.fetch(new Request(target, request));
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (/^\/api\/v[12]\/series(?:\/|$)/.test(url.pathname)) return readPublishedMatch(request, env);
    if (url.pathname === '/healthz') return json({ok:true, runtime:'cloudflare-workers'});
    if(url.pathname===syncPath)return handleOaLiveSync(request,env);
    const anonKey = env.SUPABASE_ANON_KEY || env.SUPABASE_ANON;
    if (!env.SUPABASE_URL || !anonKey) return json({error:'auth_not_configured'}, 503);
    const auth = createAuthGate({supabaseUrl:env.SUPABASE_URL, anonKey, enabled:true, secureCookies:true});
    if (!['GET','HEAD','OPTIONS'].includes(request.method)) {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return json({error:'origin_rejected'}, 403);
    }
    if (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/register') {
      if (request.method !== 'POST') return json({error:'method_not_allowed'}, 405);
      let body;
      try { body = await request.json(); } catch { return json({error:'invalid_json'}, 400); }
      const result = await auth[url.pathname.endsWith('/login') ? 'login' : 'register'](body.email, body.password);
      const response = json(result.ok ? {ok:true, user:result.user} : result, result.ok ? 200 : result.status || 400);
      for (const cookie of auth.sessionCookies(result)) response.headers.append('Set-Cookie', cookie);
      return response;
    }
    if (['/login', '/login/'].includes(url.pathname)) return staticPage(env, request, '/director/login.html');
    if (url.pathname === '/favicon.ico') return env.ASSETS.fetch(request);
    const jar = cookies(request);
    const session = await auth.resolveSession({accessToken:jar[auth.accessCookie], refreshToken:jar[auth.refreshCookie]});
    const suppliedObsToken = url.searchParams.get('obs_token') || jar.pkc_obs;
    const obsOnly = !session.ok && suppliedObsToken && obsReadAllowed(request.method, url.pathname)
      && tokenMatches(suppliedObsToken, (await readRecord(env, 'prefs')).data?.obsAccessToken);
    if (!session.ok && !obsOnly) return url.pathname.startsWith('/api/') ? json(session, 401) : Response.redirect(new URL('/login?next=' + encodeURIComponent(url.pathname + url.search), url), 302);
    if (session.ok && env.PKC_ALLOWED_EMAILS && !env.PKC_ALLOWED_EMAILS.split(',').map(s => s.trim().toLowerCase()).includes(session.user.email)) return json({error:'access_denied'}, 403);
    if (url.pathname === '/api/auth/logout') {
      if (request.method !== 'POST') return json({error:'method_not_allowed'}, 405);
      await auth.logout(session.accessToken);
      const response = json({ok:true});
      for (const cookie of auth.clearCookies()) response.headers.append('Set-Cookie', cookie);
      return response;
    }
    if (url.pathname === '/api/auth/session') return json({ok:true, user:session.user});
    if(url.pathname==='/api/competition/accepted-roster/sync-status'){
      if(request.method!=='GET')return json({error:'method_not_allowed'},405);
      if(!session.ok||!rosterImportAllowed(env,session.user?.email))return json({error:'access_denied'},403);
      const library=await readRecord(env,'library');const s=library.data?.series?.find(row=>row.id==='2027-spring'),schedule=s?.oaSchedule;
      const status={enabled:env.PKC_OA_LIVE_SYNC_ENABLED==='1',as_of:schedule?.as_of||null,team_count:s?.teams?.length||0,fixtures:schedule?.source==='pkc-oa-live-sync-v1'?schedule.fixtures.map(f=>({match_key:'oa:'+f.match_id,match_version:f.match_version,release_revision:f.release_revision,action:f.action,code:f.code,scheduled_at:f.scheduled_at,left:s.teams.find(t=>t.id===f.left_id)?.name||'',right:s.teams.find(t=>t.id===f.right_id)?.name||''})):[]};
      return Response.json(status,{headers:{'Cache-Control':'private,no-store'}});
    }
    if(url.pathname==='/api/competition/accepted-roster/access') return new Response(JSON.stringify({allowed:session.ok&&rosterImportAllowed(env,session.user?.email)}),{headers:{'Content-Type':'application/json','Cache-Control':'private,no-store'}});
    if(['/roster-import','/roster-import/','/director/roster-import.html'].includes(url.pathname)){
      if(!session.ok||!rosterImportAllowed(env,session.user?.email))return json({error:'access_denied'},403);
      const page=await staticPage(env, request, '/director/roster-import.html');const result=new Response(page.body,page);result.headers.set('Cache-Control','private,no-store');if(session.refreshed)for(const cookie of auth.sessionCookies(session))result.headers.append('Set-Cookie',cookie);return result;
    }
    if (liteMode(env) && pausedPath(url)) return pausedReply(url.pathname);
    if (['/api/director/context-sync','/api/director/import-workspace','/api/director/game-live/refresh'].includes(url.pathname)) return json({error:'internal_route'}, 404);
    const stub = env.DIRECTOR.get(env.DIRECTOR.idFromName(url.hostname === 'live.pkc.example.invalid' ? 'production' : 'main'));
    const context = {actor:session.user?.email || '', cookies:jar,
      wakeSpringDelivery: () => url.origin==='https://live.pkc.example.invalid'?wakeSpringDelivery(env):Promise.resolve(),
      remote: (action, value) => stub.fetch(new Request('https://director/internal/remote/' + action, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(value),
      })),
      refreshGameLive: () => stub.fetch(new Request('https://director/api/director/game-live/refresh', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:'{}',
      })),
      publishContext: async value => {
      const result = await stub.fetch(new Request('https://director/api/director/context-sync', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({context:value})}));
      if (!result.ok) throw new Error('director_context_sync_failed');
    }};
    let response;
    if (url.pathname === '/api/migration/import-workspace' && request.method === 'POST') {
      if (liteMode(env)) return pausedReply(url.pathname);
      if (!env.PKC_MIGRATION_ADMIN || context.actor !== env.PKC_MIGRATION_ADMIN) return json({error:'access_denied'}, 403);
      const saved = (await readRecord(env, 'directorWorkspace')).data;
      if (!saved?.state) return json({error:'source_workspace_missing'}, 404);
      return stub.fetch(new Request('https://director/api/director/import-workspace', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(saved),
      }));
    }
    if (url.pathname === '/api/game-charts') response = await savePublishedCharts(request, env);
    else if (['/chart-storage-admin','/chart-storage-migration','/chart-storage-migration.js'].includes(url.pathname) || url.pathname.startsWith('/api/game-charts/v2/')) response = await handleChartV2(request, env, context.actor);
    else if (url.pathname === '/api/ping') response = json({ok:true, runtime:'cloudflare-workers'});
    else if (['/api/ai-status', '/api/ai-ocr'].includes(url.pathname)) response = await handleOCR(request, env);
    else if (url.pathname === '/api/auth/me') response = json({ok:true, user:session.user});
    else if (request.method === 'GET' && url.pathname === '/api/tencent-heroes') {
      try { response = json({heroes:await getTencentHeroes()}); }
      catch { response = json({error:'tencent_catalog_unavailable'}, 503); }
    } else if (request.method === 'GET' && /^\/tencent-hero\/\d+$/.test(url.pathname)) {
      const id = url.pathname.split('/').pop();
      try {
        if (!(await getTencentHeroes()).some(hero => hero.id === id)) return json({error:'unknown_hero'}, 404);
        const upstream = await fetch(`https://game.gtimg.cn/images/yxzj/img201606/skin/hero-info/${id}/${id}-mobileskin-1.jpg`, {signal:AbortSignal.timeout(8000)});
        response = upstream.ok
          ? new Response(upstream.body, {headers:{'Content-Type':upstream.headers.get('content-type') || 'image/jpeg', 'Cache-Control':'private, max-age=3600'}})
          : json({error:'hero_image_unavailable'}, 502);
      } catch { response = json({error:'hero_image_unavailable'}, 502); }
    }
    else if (url.pathname === '/api/obs-links' && ['GET', 'POST'].includes(request.method)) {
      const prefs = await readRecord(env, 'prefs');
      const token = request.method === 'GET' && prefs.data?.obsAccessToken
        || Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('');
      if (token !== prefs.data?.obsAccessToken) {
        await writeRecord(env, 'prefs', {...prefs.data, obsAccessToken:token}, prefs.revision, context.actor);
      }
      response = json({token});
      response.headers.set('Cache-Control', 'no-store');
    } else if (url.pathname === '/api/obs/hero-picks') {
      response = json((await readRecord(env, 'heroPick')).data || {});
    } else if (url.pathname === '/api/obs/teams') {
      const [{data:current}, {data:library}] = await Promise.all([readRecord(env, 'context'), readRecord(env, 'library')]);
      const series = library?.series?.find(item => item.id === current?.seriesId);
      const teams = (series?.teams || []).filter(team => [current?.blueTeam, current?.redTeam].includes(team.name))
        .map(team => ({name:team.name, players:(team.players || []).map(player => typeof player === 'string' ? player : player.name), playerLanes:team.playerLanes || []}));
      response = json({seriesId:current?.seriesId || '', blueTeam:current?.blueTeam || "", redTeam:current?.redTeam || "", teams});
    } else if (url.pathname === bpBackgroundUploadPath && request.method === "POST") {
      response = await uploadBpBackground(createChartStorage({ cloud:true, env }), () => readBoundedJson(request, bpBackgroundBodyLimit));
    } else if (request.method === "GET" && bpBackgroundReadPath.test(url.pathname)) {
      response = await readBpBackground(createChartStorage({ cloud:true, env }), bpBackgroundReadPath.exec(url.pathname)[1]);
    } else if (url.pathname.startsWith('/api/director/') && !['/api/director/context','/api/director/teams'].includes(url.pathname)) response = await stub.fetch(request);
    else if (url.pathname === '/api/obs/stream') {
      const target = new URL('/api/director/stream', url);
      if (obsOnly) target.searchParams.set('playback', '1');
      response = await stub.fetch(new Request(target, request));
    }
    else if (url.pathname === '/api/heroes') {
      const asset = await env.ASSETS.fetch(new Request(new URL('/hero-catalog.json', url)));
      response = new Response(asset.body, {status:asset.status, headers:{'Content-Type':'application/json'}});
    } else {
      response = await handleAcceptedRosterImport(request, env, context) || await handleRemoteApi(request, env, context) || await handleDataApi(request, env, context) || await handleAnalytics(request, env, context.actor);
    }
    if (!response && url.pathname.startsWith('/api/')) response = json({error:'unsupported_cloudflare_api', path:url.pathname}, 501);
    if (!response) {
      const page = url.pathname.replace(/\/$/, '');
      if (['', '/director', '/director/bp', '/director/console.html'].includes(page)) {
        const pageResponse = await staticPage(env, request, '/director/console.html');
        response = new Response(pageResponse.body, pageResponse);
        response.headers.set('Cache-Control', 'private, no-store');
        if (liteMode(env)) response = withLiteConsole(response);
      }
      else if (/^\/obs(?:\/[^/]+)?$/.test(page)) {
        response = withGameCapture(await staticPage(env, request, '/director/obs.html'), env.PKC_GAME_PLAYER_URL);
      }
      else if (['/remote','/herostats','/season','/promo'].includes(page)) response = await staticPage(env, request, '/director' + page + '.html');
      else if (page === '/generator') {
        response = await staticPage(env, request, '/generator/index.html');
        if (response.ok) {
          response = new HTMLRewriter().on('#btnAiKey, #btnLegacyTeamMigration', {
            element(el) { el.setAttribute('hidden', ''); el.setAttribute('style', 'display:none!important'); },
          }).transform(response);
        }
        if (response.ok && url.searchParams.get('bare') === '1') {
          response = new HTMLRewriter()
            .on('body', {element(el) { el.setAttribute('class', 'pkc-embed-mode'); }})
            .on('head', {element(el) { el.append(
              '<style>.pkc-embed-mode .tabs,.pkc-embed-mode .topbar .brand,.pkc-embed-mode .topbar .appnav,.pkc-embed-mode #btnPreviewToggle{display:none!important}</style><link rel="stylesheet" href="/assets/embed-theme.css">',
              {html:true},
            ); }})
            .transform(response);
        }
      } else response = await env.ASSETS.fetch(request);
    }
    if (obsOnly && /^\/obs(?:\/|$)/.test(url.pathname) && url.searchParams.has('obs_token')) {
      response = new Response(response.body, response);
      response.headers.append('Set-Cookie', 'pkc_obs=' + encodeURIComponent(suppliedObsToken)
        + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000');
      response.headers.set('Referrer-Policy', 'no-referrer');
    }
    if (session.refreshed && response.status !== 101) {
      response = new Response(response.body, response);
      for (const cookie of auth.sessionCookies(session)) response.headers.append('Set-Cookie', cookie);
    }
    return response;
  }
};

