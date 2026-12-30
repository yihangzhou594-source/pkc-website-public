import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../director/console.html',import.meta.url),'utf8');
const hotkeyCode = html.slice(html.indexOf('document.addEventListener("keydown"'), html.indexOf('  if (e.key === "b"'));
let handleKey;
let hotkeyPushes = 0;
const body = { closest() { return null; } };
const hotkeys = {
  document: { body, addEventListener(type, handler) { handleKey = handler; } },
  window: { __wkView: "director" },
  pushCurrent() { hotkeyPushes++; },
  hotkeyBlocked() { return false; },
};
vm.createContext(hotkeys);
vm.runInContext(hotkeyCode + "});", hotkeys);
let prevented = 0;
const key = { target: body, preventDefault() { prevented++; } };
await handleKey({ ...key, code: "Space" });
assert.equal(prevented, 0);
await handleKey({ ...key, shiftKey: true, code: "KeyP", repeat: true });
assert.equal(hotkeyPushes, 0);
await handleKey({ ...key, shiftKey: true, code: "KeyP" });
assert.equal(prevented, 1);
assert.equal(hotkeyPushes, 1);
const button={disabled:false,setAttribute(){},textContent:''}, status={textContent:''};
let resolvePush, calls=0;
const pending=new Promise(resolve=>resolvePush=resolve);
const context={$(id){return id==='btnPush'?button:status},postPush(){calls++;return pending},paint(){},syncFrame(){},window:{},state:{preview:{},actionToken:'synthetic'}};
vm.createContext(context);
const pushCode=html.slice(html.indexOf('let directorActionNotice = "";'),html.indexOf('function paintScenes()'));
vm.runInContext(pushCode,context);
const first=context.pushCurrent();assert.equal(button.disabled,true);
assert.equal(await context.pushCurrent(),false);assert.equal(calls,1);
resolvePush({preview:{},actionToken:'next'});assert.equal(await first,true);assert.equal(button.disabled,false);
context.postPush=async()=>{throw new Error('offline')};
assert.equal(await context.pushCurrent(),false);assert.match(status.textContent,/offline/);assert.equal(button.disabled,false);
const scenes = ['blank', 'bracket', 'spotlight'].map(id => ({ id }));
const sent=[];
const pushConfirm={state:{actionToken:'initial'},window:{},post:async (action,body)=>{sent.push({...body});return sent.length===1?{error:'blank_confirm_required'}:{error:'director_state_changed'};},confirm(){pushConfirm.state={actionToken:'new-preview'};return true;},reportDirectorActionError(data){assert.equal(data.error,'director_state_changed');}};
vm.createContext(pushConfirm);
vm.runInContext(html.slice(html.indexOf('async function postPush('),html.indexOf('function reportDirectorActionError(')),pushConfirm);
assert.equal(await pushConfirm.postPush(),null);
assert.deepEqual(sent,[{force:false,expected:'initial'},{force:true,expected:'initial'}],'forced confirmation stays bound to original preview');
let preview = { scene: 'interval' };
const onAir = { scene: 'blank' };
const saved = new Map();
const fields = new Map();
const timer = { minutes: '12', seconds: '15' };
let startupRemoved = false;
fields.set('pkcStartup', { remove() { startupRemoved = true; } });
const editor = {
  state: null,
  $(id) {
    if (!fields.has(id)) fields.set(id, { dataset: {} });
    return fields.get(id);
  },
  localStorage: {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  },
  async fetch(url, options) {
    if (url.endsWith('/scene')) preview = { scene: JSON.parse(options.body).id };
    return { ok: true, json: async () => ({ preview, onAir, scenes, lastManualScene: "commentary", directorDraft: { timer } }) };
  },
  window: {},
  paint() {},
  syncFrame() {},
  applyContextToInterval: async () => {},
  connectDirector() {},
};
vm.createContext(editor);
vm.runInContext(html.slice(html.indexOf('async function sendDirectorRequest('), html.indexOf('async function postPush(')), editor);
await editor.post('scene', { id: 'bracket' });
await editor.post('scene', { id: 'spotlight' }, { rememberScene: false });
preview = { scene: 'interval' };
const startup = html.slice(html.lastIndexOf('fetch("/api/director/state"'), html.lastIndexOf('loadTeams();'));
await vm.runInContext(startup, editor);
assert.equal(startupRemoved, true, 'loading indicator clears once the director is initialized');
assert.equal(editor.state.preview.scene, 'interval', 'refresh preserves the server preview when the remembered scene differs');
assert.equal(editor.state.onAir.scene, 'blank', 'refresh preserves the on-air scene');
assert.equal(editor.$('mm').value, '12', 'refresh restores typed countdown minutes');
assert.equal(editor.$('ss').value, '15', 'refresh restores typed countdown seconds');
console.log('test-director-editor: push shortcut, duplicate push, recovery and preview persistence passed');
