import assert from 'node:assert/strict';
import { DirectorState } from '../cloudflare/director-state.mjs';
import worker from '../cloudflare/worker.mjs';
import { projectLiteMatchRecord, protectLiteMatchRecord } from '../lib/live-lite-mode.mjs';
import { buildProductionReadiness } from '../lib/production-readiness.mjs';
import { createStore } from '../bp-core/src/store.js';

function request(path, body) {
  return new Request('https://live.pkc.example.invalid' + path, {
    headers: {'Cookie':'pkc_auth_access=fake-local-test','Content-Type':'application/json'},
    ...(body === undefined ? {} : { method:'POST', body:JSON.stringify(body) }),
  });
}
const original = createStore();
original.setScene('bp');
original.setSceneSettings('bp', { background: {id:'private-asset'}, promo1:{image:'private-promo'} });
original.setBp({ picks:{blue:['hero']} });
original.push();
original.setScene('spotlight');
original.setSpotlightPlaylist({items:[{blue:{player:'test-a'},red:{player:'test-b'}}],running:true});
original.setChartPlaylist({items:[{label:'preserve-chart'}],running:false});
original.setContext({seriesId:'fixture',gameId:'g1'},{seriesId:'fixture',gameId:'g1',blueScore:2,redScore:1});
const saved = {state:original.checkpoint(), draft:{spotlight:{note:'test-spotlight'},timer:{seconds:180}}, lastManualScene:'spotlight',bpSession:{secret:'bp-data'}};
const originalSaved = structuredClone(saved);
let writes=0;
const pending=[];
const ctx = {
  storage:{get:async key=>key==='workspace'?structuredClone(saved):undefined,put:async()=>{writes++},setAlarm:async()=>{}},
  blockConcurrencyWhile(fn){ pending.push(fn()); },
  getWebSockets(){return[];},
};
const state = new DirectorState(ctx,{PKC_LIVE_LITE_MODE:'1'});
await Promise.all(pending);
let response=await state.fetch(request('/api/director/state'));
let s=await response.json();
assert.equal(s.onAir.scene,'blank','Existing BP broadcast must mask to blank');
assert.equal(s.preview.scene,'blank','Existing spotlight preview must mask to blank');
assert.equal(s.live.bp,null);
assert.equal(s.live.spotlightPlaylist,null);
assert.equal(s.preview.settings.bp,undefined);
assert.equal(s.directorDraft.spotlight,undefined);
assert.deepEqual(s.directorDraft.timer,{seconds:180});
assert.equal(s.live.chartPlaylist.items[0].label,'preserve-chart');
assert.equal(s.live.context.gameId,'g1');
assert.equal(s.scenes.some(x=>['bp','spotlight'].includes(x.id)),false);
assert.deepEqual(saved,originalSaved,'Read-only mask must not delete checkpoint before backup');
for(const [path,body] of [
  ['/api/director/bp',{}],['/api/director/bp/start',{}],['/api/director/spotlight/playlist',{}],
  ['/api/director/scene',{id:'bp'}],['/api/director/settings',{id:'spotlight',patch:{x:1}}],
  ['/api/director/draft',{section:'spotlight',value:{x:1}}],['/api/director/push',{}],
]){
  response = await state.fetch(request(path,body)); assert.equal(response.status,410,path);
}
assert.equal(writes,0,'Disabled operations must not write any state');
response=await state.fetch(request('/api/director/scene',{id:'commentary'}));
assert.equal(response.status,200);
assert.equal((await response.json()).preview.scene,'commentary');
assert.equal(writes,1);

// Test public Worker guards with a stubbed authenticated request; no external traffic.
const savedFetch=globalThis.fetch;
let stubAccess=0;
globalThis.fetch=async url=>{
  assert.match(String(url), /^https:\/\/example\.test\/auth\/v1\/user$/);
  return Response.json({id:'fixture-user',email:'fixture@example.test'});
};
const env={PKC_LIVE_LITE_MODE:'1',SUPABASE_URL:'https://example.test',SUPABASE_ANON:'fixture-anon',ASSETS:{fetch:()=>new Response('<html>OBS fixture</html>',{headers:{'Content-Type':'text/html'}})},DIRECTOR:{idFromName:x=>x,get:()=>({fetch:()=>{stubAccess++; return Response.json({ok:true})}})}};
try{
  for(const p of ['/director/bp','/?view=spotlight','/obs/bp','/obs/spotlight','/obs?scene=bp','/api/director/bp/start','/api/director/spotlight/step','/api/director/bp-background','/api/obs/bp-background/'+'a'.repeat(64)]){
    response=await worker.fetch(request(p),env);
    assert.equal(response.status,410,p);
  }
  assert.equal(stubAccess,0);
  for(const p of ['/obs','/obs/','/obs/commentary','/obs/game-live','/obs/chart']) {
    response=await worker.fetch(request(p),env);
    assert.equal(response.status,200,p);
  }
  assert.equal(stubAccess,0);
  response=await worker.fetch(request('/api/director/chart/playlist',{}),env);
  assert.equal(response.status,200);
  assert.equal(stubAccess,1);
}finally{globalThis.fetch=savedFetch;}
const beforeBackup={games:{s:[1]},bpGames:{linked:'history'},unrelated:{result:2}};
const oldClient={games:{s:[1,2]},bpGames:{linked:'old-cached'},unrelated:{result:3}};
assert.deepEqual(projectLiteMatchRecord(beforeBackup),{games:beforeBackup.games,unrelated:beforeBackup.unrelated});
assert.deepEqual(protectLiteMatchRecord(beforeBackup,oldClient),{...oldClient,bpGames:beforeBackup.bpGames});
assert.deepEqual(protectLiteMatchRecord({games:{s:[1]}},oldClient),{games:oldClient.games,unrelated:oldClient.unrelated});
assert.equal(buildProductionReadiness({disabledScenes:['bp','spotlight']}).scenes.some(x=>x.id==='spotlight'),false);
assert.equal(buildProductionReadiness().scenes.some(x=>x.id==='spotlight'),true);
console.log('live-lite guards pass');
