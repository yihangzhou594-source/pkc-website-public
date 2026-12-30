const paused = new Set(['bp', 'spotlight']);

export function liteMode(env) {
  return String(env?.PKC_LIVE_LITE_MODE) === '1';
}

export const pausedScene = value => paused.has(String(value || '').toLowerCase());
export const pausedDraft = key => pausedScene(key) || String(key || '').startsWith('settings:bp') || String(key || '').startsWith('settings:spotlight');

export function pausedPath(url) {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return /^\/api\/director\/(?:bp(?:\/|$|-background$)|spotlight(?:\/|$))/.test(path)
    || /^\/api\/obs\/bp-background(?:\/|$)/.test(path)
    || /^\/director\/(?:bp|spotlight)(?:\/|$)/.test(path)
    || /^\/obs\/(?:bp|spotlight)$/.test(path)
    || (path === '/obs' && pausedScene(url.searchParams.get('scene')))
    || (['/', '/director', '/director/console.html'].includes(path) && pausedScene(url.searchParams.get('view')));
}
export function pausedAction(action, body = {}, current) {
  if (/^(?:bp|spotlight)(?:\/|$)/.test(action)) return true;
  if (['scene','settings'].includes(action) && pausedScene(body.id)) return true;
  if (action === 'draft' && pausedDraft(body.section)) return true;
  return action === 'push' && pausedScene(current?.preview?.scene);
}

export function pausedReply(path = '/api/') {
  const headers = {'Cache-Control':'no-store'};
  if (path.startsWith('/api/')) return Response.json({error:'feature_temporarily_unavailable',message:'BP 和赛前宣传轮播暂时下线。'}, {status:410,headers});
  return new Response(path.startsWith('/obs')
    ? '<!doctype html><html lang="zh"><meta charset="utf-8"><title>场景暂时下线</title><body style="background:transparent"></body></html>'
    : '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>功能暂时下线</title><h1>该功能暂时下线</h1><p>BP 和赛前宣传轮播暂停开放；导播、录入、赛程和赛后数据图仍可使用。</p><p><a href="/director">返回导播台</a></p></html>',
    {status:410,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}

function filteredScene(value) {
  const settings = {...value.settings};
  delete settings.bp; delete settings.spotlight;
  return {...value,settings,scene:pausedScene(value.scene) ? 'blank' : value.scene};
}

/** Projection only: no remote checkpoint is mutated until a verified archive exists. */
export function projectLiteSnapshot(snapshot) {
  const draft = Object.fromEntries(Object.entries(snapshot.directorDraft || {}).filter(([key])=>!pausedDraft(key)));
  const preview = filteredScene(snapshot.preview);
  const onAir = filteredScene(snapshot.onAir);
  const live = {...snapshot.live,bp:null,spotlightPlaylist:null};
  return {
    ...snapshot, preview, onAir, live, directorDraft:draft,
    lastManualScene:pausedScene(snapshot.lastManualScene) ? null : snapshot.lastManualScene,
    lastPush:pausedScene(snapshot.lastPush?.scene) ? null : snapshot.lastPush,
    scenes:snapshot.scenes.filter(item=>!pausedScene(item.id)),
    isPreviewDirty:(preview.scene==='chart' && preview.chartPlaylist !== null)
      || preview.scene!==onAir.scene || JSON.stringify(preview.settings)!==JSON.stringify(onAir.settings),
  };
}

export function projectLiteMatchRecord(existing) {
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return existing;
  const { bpGames, ...safe } = existing;
  return safe;
}

export function protectLiteMatchRecord(existing,incoming) {
  // Do not let cached/incoming off-feature state resurrect deleted records, and
  // do not erase existing backups before the operator verifies them.
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return incoming;
  const filtered = {...incoming};
  if (existing && Object.hasOwn(existing,'bpGames')) filtered.bpGames=existing.bpGames;
  else delete filtered.bpGames;
  return filtered;
}

export const LITE_UI_STYLE = '<style>[data-view="bp"],[data-view="spotlight"],[data-scene="bp"],[data-scene="spotlight"],[data-workflow-go="bp"],[data-workflow-go="spotlight"],#bpOps,#spotlightOps,.wk-obs-row:has([data-copy="/obs/spotlight"]),.wk-obs-row:has([data-copy="/obs/bp"]){display:none!important}</style>';
export const LITE_UI_NOTE = '<p style="padding:8px 12px;margin:6px 0">精简运行模式：BP 与赛前宣传轮播暂时下线，历史资料另行留存；原轮播快捷键 3 暂停使用。</p>';
// Existing inline console scripts still bind to these DOM nodes. Hide/inert
// rather than deleting them, and intercept the retired keyboard shortcut.
export const LITE_SHORTCUT_GUARD = '<script>document.addEventListener("keydown",function(e){const t=e.target;if(e.key==="3"&&window.__wkView==="director"&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!(t?.closest?.("input,textarea,select,button,a,summary,[contenteditable]"))){e.preventDefault();e.stopImmediatePropagation();}},true);</script>';
export function withLiteConsole(response) {
  if (!response.ok) return response;
  const modified = new Response(response.body,response);
  modified.headers.set('Cache-Control','private, no-store');
  return new HTMLRewriter()
    .on('head',{element(el){el.append(LITE_UI_STYLE+LITE_SHORTCUT_GUARD,{html:true});}})
    .on('#pane-director',{element(el){el.prepend(LITE_UI_NOTE,{html:true});}})
    .on('[data-view="bp"],[data-view="spotlight"]',{element(el){el.setAttribute('hidden','');el.setAttribute('inert','');}})
    .transform(modified);
}
