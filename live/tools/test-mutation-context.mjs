import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const source=await readFile(new URL('../assets/pkc-data.js',import.meta.url),'utf8');
const ocr=await readFile(new URL('../assets/pkc-ocr.js',import.meta.url),'utf8');
const helperStart=source.indexOf('function captureMutationContext('),helper=helperStart<0?'':source.slice(helperStart,source.indexOf('function renderGameBar(',helperStart));
const del=source.slice(source.indexOf('del.onclick = async () => {'),source.indexOf('$("#btnSwapTop").after(del);'));
const teamStart=source.indexOf('mk("删","",async (e)=>{');
const team=source.slice(teamStart,source.indexOf('grid.appendChild(el);',teamStart));
const swap=ocr.slice(ocr.indexOf('async function swapSides(){'));
function fixture(){
 const makeGame=(id)=>({id,label:id,matchKey:'local',ourId:'ta',oppId:'tb',rows:[{our:{k:1},opp:{k:2},pos:'top',posOpp:'bottom'}],ourScore:1,oppScore:2,result:'lose'});
 const A={id:'a',current:0,games:[makeGame('one'),makeGame('two')],teams:[{id:'ta',name:'A'},{id:'tb',name:'B'}]};
 const B={id:'b',current:0,games:[makeGame('other')],teams:[{id:'ta',name:'A clone'},{id:'tb',name:'B clone'}]};
 let selected=A, frozen=false, remove, teamDelete, resume, fetchResume, saves=0;const backups=[],notices=[],confirmations=[],ctxRev=new Map([['matches','1'],['library','1'],['bracket','1']]);
 const noop=()=>{};const s=A,t=A.teams[0],S={get series(){return selected},get game(){return selected.games[selected.current]}};
 const ctx={S,s,t,renderedSeries:A,STORE_REV:ctxRev,contextRevision:1,storeWriteBlocked:false,del:{},mk:(...args)=>{teamDelete=args.at(-1)},currentMatchReadOnly:()=>frozen,unsupportedManagedSeries:()=>frozen,confirm:v=>{confirmations.push(v);return true},toast:v=>notices.push(v),window:{PKC_RECOVERY:{snapshotBeforeChange:(action,keys,detail)=>{backups.push({action,keys,detail,snapshot:JSON.stringify(selected)});return new Promise(r=>resume=r)}}},clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),renderMatchBar:noop,renderGameBar:noop,renderGameForm:noop,renderTables:noop,renderPreview:noop,renderTeamGrid:noop,renderMgInfo:noop,renderMatchWarn:noop,bkOnTeamsChanged:noop,publishContext:async()=>{saves++;return true},scheduleSave:()=>{saves++},saveAll:async()=>{saves++;return true},gameHasData:()=>true,isBlank:v=>v==null||v==='',fetch:()=>new Promise(r=>fetchResume=()=>r({ok:true,json:async()=>({})}))};
 runInNewContext(helper+del+team+swap,ctx);remove=ctx.del.onclick;
 return {A,B,ctx,notices,confirmations,backups,remove,teamDelete:()=>teamDelete({stopPropagation(){}}),swap:()=>ctx.swapSides(),next:()=>resume?.(),fetchNext:()=>fetchResume?.(),fetchWaiting:()=>!!fetchResume,setSeries:s=>selected=s,freeze:()=>frozen=true,saveCount:()=>saves,rev:ctxRev};
}
const settle=()=>new Promise(r=>setImmediate(r));
test('confirmed game deletion cancels if same-series selection changed',async()=>{const f=fixture(),p=f.remove();f.A.current=1;f.next();await p;assert.deepEqual(f.A.games.map(g=>g.id),['one','two']);assert.equal(f.saveCount(),0);assert.match(f.notices.at(-1),/未执行/);});
test('confirmed team deletion cancels after series switch even with same team ID',async()=>{const f=fixture(),p=f.teamDelete();f.setSeries(f.B);f.next();await p;assert.equal(f.B.teams.length,2);assert.equal(f.B.games[0].ourId,'ta');assert.equal(f.A.teams.length,2);assert.equal(f.saveCount(),0);});
test('reorder, remove, edit, version change, or new freeze while snapshot pending cannot mutate another game',async()=>{for(const change of [f=>{f.A.games.reverse()},f=>{f.A.games.shift()},f=>{f.A.games[0].ourScore=9},f=>{f.rev.set('matches','2')},f=>f.freeze()]){const f=fixture(),p=f.remove();change(f);const before=JSON.stringify(f.A.games);f.next();await p;assert.equal(JSON.stringify(f.A.games),before);assert.equal(f.saveCount(),0);}});
test('unchanged explicitly confirmed game and team deletion still succeed once',async()=>{const f=fixture(),p=f.remove();f.next();await p;assert.deepEqual(f.A.games.map(g=>g.id),['two']);assert.match(f.confirmations[0],/one/);const t=fixture(),q=t.teamDelete();t.next();await q;assert.equal(t.A.teams.length,1);assert.equal(t.A.games[0].ourId,'');assert.equal(t.B.teams.length,2);});
test('side switch refuses newly frozen or changed target before any mutation',async()=>{for(const change of [f=>f.freeze(),f=>f.setSeries(f.B),f=>{f.A.games[0].ourScore=8},f=>f.rev.set('matches','2')]){const f=fixture(),p=f.swap();f.next();await settle();change(f);const before=JSON.stringify(f.A.games);f.fetchNext();await p;assert.equal(JSON.stringify(f.A.games),before);assert.equal(f.saveCount(),0);}});
test('unchanged side swap succeeds once',async()=>{const f=fixture(),p=f.swap();f.next();await settle();f.fetchNext();assert.equal(await p,true);assert.equal(f.A.games[0].ourId,'tb');assert.equal(f.A.games[0].ourScore,2);assert.equal(f.saveCount(),1);});

test('stale, missing or duplicate targets never start snapshot, muted action leaves original data',async()=>{for(const change of [f=>f.setSeries(f.B),f=>f.A.teams.shift(),f=>f.A.teams.push({...f.A.teams[0]}),f=>f.freeze()]){const f=fixture();change(f);const before=JSON.stringify(f.A);await f.teamDelete();assert.equal(JSON.stringify(f.A),before);assert.equal(f.backups.length,0);assert.equal(f.saveCount(),0);}});
test('successful action snapshots original target before mutation, original synthetic record recoverable',async()=>{const f=fixture(),p=f.remove();assert.equal(f.backups.length,1);assert.equal(f.backups[0].action,'delete-game');assert.match(f.backups[0].detail,/one/);const saved=JSON.parse(f.backups[0].snapshot);assert.deepEqual(saved.games.map(g=>g.id),['one','two']);f.next();await p;assert.deepEqual(f.A.games.map(g=>g.id),['two']);f.A.games=saved.games;assert.deepEqual(f.A.games.map(g=>g.id),['one','two']);});
test('side swap waits for the original backup, then cancels if frozen before read',async()=>{const f=fixture(),p=f.swap();assert.equal(f.fetchWaiting(),false);assert.equal(f.backups.length,1);f.freeze();f.next();assert.equal(await p,false);assert.equal(f.fetchWaiting(),false);assert.equal(f.saveCount(),0);});