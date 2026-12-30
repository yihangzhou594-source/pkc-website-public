import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {DirectorState} from '../cloudflare/director-state.mjs';
import '../assets/pkc-chart-scope.js';
const project=globalThis.PKCChartScope.projectChartItem;
const positions=['上单','打野','中路','发育路','游走'];
const rows=positions.map((pos,i)=>({pos,posOpp:pos,hidden:'PRIVATE_ROW',our:{name:'Alias '+i,hero:'Hero A'+i,k:1,d:2,a:3,gold:1000,spell:'惩击',playerId:'PRIVATE_MEMBER_UID',realName:'PRIVATE_REALNAME',wechat:'PRIVATE_WECHAT'},opp:{name:'Opponent '+i,hero:'Hero B'+i,gold:2000,email:'PRIVATE_EMAIL',token:'PRIVATE_SECRET'}}));
const game={id:'g',matchKey:'oa:m',ourId:'a',oppId:'b',ourScore:7,oppScore:3,result:'win',date:'2027-01-01',duration:'10:00',dmgBlue:10,dmgRed:8,rows,identityDocument:'PRIVATE_CARD'};
const teams=[{id:'a',name:'Blue',color:'#0000ff',players:['Alias'],playerMeta:[{id:'PRIVATE_MEMBER_HASH',realName:'PRIVATE_REALNAME'}],acceptedRoster:{members:[{id:'PRIVATE_ROSTER_HASH'}]},note:'PRIVATE_TEAM_NOTE'},{id:'b',name:'Red',color:'#ff0000'},{id:'other',name:'PRIVATE_OTHER_TEAM',playerMeta:[{id:'PRIVATE_OTHER_ID'}]}];
const prefs={theme:'dark',chartStyle:'kpl',footer:'Visible footer',values:true,heroLift:'auto',showSummonerSpells:true,obsAccessToken:'PRIVATE_OBS_TOKEN',apiKey:'PRIVATE_API_KEY'};
const heroPick={'HeroA0':'hero-A.png','unrelated':'PRIVATE_OTHER_HERO'};
const laneReferences={上单:{values:{rating:8.5,gpm:500,secret:'PRIVATE_REF'},counts:{gpm:1,secret:'PRIVATE_REF'}}};
const sourceSeries={id:'s',name:'PKC Synthetic',teams,games:[game],current:0,private:'PRIVATE_SERIES'};
const full={kind:'card',idx:0,label:'上单对位图',game,series:[sourceSeries],seriesId:'s',matchKey:'oa:m',matchLabel:'M1',gameLabel:'第1局',prefs,heroPick,laneReferences,accessToken:'PRIVATE_ITEM_TOKEN'};
const noPrivate=value=>assert.doesNotMatch(JSON.stringify(value),/PRIVATE_/);

test('render-only projection retains visible six slide fields, not hidden user data or credentials',()=>{
 const items=Array.from({length:6},(_,idx)=>({...full,kind:idx===5?'overview':'card',idx:idx===5?-1:idx}));const frozen=structuredClone(items);
 for(const item of items){const safe=project(item);noPrivate(safe);assert.deepEqual(safe.series[0].teams,[{id:'a',name:'Blue',color:'#0000ff'},{id:'b',name:'Red',color:'#ff0000'}]);assert.equal(safe.game.rows[0].our.name,'Alias 0');assert.equal(safe.game.rows[0].our.gold,1000);assert.equal(safe.game.rows[0].our.spell,'惩击');assert.equal(safe.laneReferences.上单.values.rating,8.5);assert.equal(safe.prefs.footer,'Visible footer');assert.equal(safe.heroPick.HeroA0,'hero-A.png');assert.deepEqual(project(safe),safe,'projection remains idempotent for saved new items');}
 assert.deepEqual(items,frozen,'previously stored objects not mutated');
});

test('old playlists and singular chart are projected at playback only, other visible scene state remains',()=>{
 const state={onAir:{scene:'chart'},preview:{scene:'blank'},live:{chart:full,chartPlaylist:{items:[full],index:0,running:true,intervalMs:8000,startedAt:1,private:'PRIVATE_PLAYLIST'},countdown:{remaining:123},context:{matchLabel:'M1'}},scenes:[{id:'chart'}]};const original=structuredClone(state);
 const playback=DirectorState.prototype.playback(state);noPrivate(playback);assert.equal(playback.live.chartPlaylist.running,true);assert.equal(playback.live.chartPlaylist.items[0].game.id,'g');assert.deepEqual(playback.live.countdown,{remaining:123});assert.equal(playback.preview.scene,'chart');assert.deepEqual(state,original);
});

test('legacy slide without precomputed lane references retains anonymous prior numeric data only',()=>{
 const prior={...game,id:'PRIVATE_PREVIOUS_GAME_ID',ourId:'PRIVATE_PREVIOUS_TEAM',oppId:'PRIVATE_SECOND_TEAM',rows:rows.map(r=>({...r,our:{...r.our,name:'PRIVATE_PRIOR_NAME',hero:'PRIVATE_PRIOR_HERO',rating:9}}))};
 const legacy={...full,laneReferences:undefined,series:[{...sourceSeries,games:[prior,game],current:1}]};
 const safe=project(legacy);noPrivate(safe);assert.equal(safe.laneReferences,undefined);assert.equal(safe.series[0].games.length,2);assert.equal(safe.series[0].games[0].rows[0].our.rating,9);assert.equal(safe.series[0].games[0].rows[0].our.name,undefined);assert.equal(safe.series[0].games[1].id,'g');assert.deepEqual(project(safe),safe);
});

test('new chartItems uses shared scope before any upload or persisted playlist',async()=>{
 const data=await readFile(new URL('../assets/pkc-export.js',import.meta.url),'utf8');const a=data.indexOf('function chartItems('),b=data.indexOf('/** Render the exact playlist',a);
 const ctx={window:{PKCChartScope:globalThis.PKCChartScope},S:{series:sourceSeries,game},DB:{prefs,heroPick},POSITIONS:positions,laneReferencesForSeries:()=>laneReferences,contextSnapshot:()=>({matchKey:'oa:m',matchLabel:'M1'})};
 const items=runInNewContext(data.slice(a,b)+'\nchartItems',ctx)();assert.equal(items.length,6);noPrivate(items);assert.equal(items[5].kind,'overview');assert.equal(items[0].heroPick.HeroA0,'hero-A.png');
});
