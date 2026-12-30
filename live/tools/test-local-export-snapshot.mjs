import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
const source=await readFile(new URL('../assets/pkc-export.js',import.meta.url),'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const code=part('function exportList(', '/** 导播台数据图轮播')+part('function canvasBytes(', 'function downloadBlob(')+part('const CRC_TABLE =','function downloadBigMatch(');
const textEncoder=new TextEncoder(),textDecoder=new TextDecoder();

function fixture({switchDuring=false,failBlob=false,history=false}={}){
 const id=history?'history':'a';
 const model={id,name:'Synthetic A',teams:[{id:'ab',name:'A Blue'},{id:'ar',name:'A Red'}],games:[{id:'a1',label:'A-1',matchKey:'ma',ourId:'ab',oppId:'ar',ourScore:7},{id:'a2',label:'A-2',matchKey:'ma',ourId:'ar',oppId:'ab',ourScore:12}],current:0,bracket:{tag:'A-bracket'},...(history?{oaSchedule:{source:'pkc-oa-live-sync-v1',fixtures:[{frozen:true}]}}:{})};
 const other={id:'b',name:'Synthetic B',teams:[{id:'bb',name:'B Blue'},{id:'br',name:'B Red'}],games:[{id:'b1',matchKey:'mb',label:'B-1',ourId:'bb',oppId:'br',ourScore:99}],current:0,bracket:{tag:'B-bracket'}};
 const originalPrefs={overview:true,bracket:true,footer:'A footer',size:'1920x1080'},DB={series:[model,other],currentId:id,prefs:originalPrefs,heroPick:{hero:'A'}};
 const liveSeries=DB.series;
 const S={get series(){return DB.series.find(s=>s.id===DB.currentId)},get game(){return this.series.games[this.series.current]},team(id){return this.series.teams.find(t=>t.id===id)||{}}};
 const draws=[],downloads=[],statuses=[],timers=[];let calls=0;
 const switchContext=()=>{assert.equal(DB.series,liveSeries,'live DB restored before encoding await');DB.currentId='b';model.games[0].ourScore=444;model.name='A edited';originalPrefs.footer='edited';DB.prefs={overview:false,bracket:false,footer:'B footer',size:'800x600'};DB.heroPick={hero:'B'};};
 const ctx={DB,S,POSITIONS:['top','jungle','mid','bottom','support'],targetSize:()=>DB.prefs.size.split('x').map(Number),sanitizeName:s=>s,bkFileName:k=>S.series.name+'_'+k+'.png',gamesForExport:all=>all?S.series.games:[S.game],multiGames:()=>S.series.games,bigMatchSummary:()=>({games:S.series.games.length,blue:S.team(S.game.ourId),red:S.team(S.game.oppId)}),status:(...x)=>statuses.push(x),toast(){},TextEncoder,DataView,Uint8Array,Blob,downloadBlob:(blob,name)=>downloads.push({blob,name}),setTimeout:(fn,ms)=>timers.push({fn,ms}),fetch:()=>{throw Error('local export must never call server')},drawExport(item,W,H){
  const draw={kind:item.kind,series:S.series.name,seriesId:S.series.id,game:item.game?.id||S.game.id,score:item.game?.ourScore??S.game.ourScore,footer:DB.prefs.footer,hero:DB.heroPick.hero,bracket:S.series.bracket.tag,size:[W,H]};draws.push(draw);
  return {toBlob(callback){queueMicrotask(()=>{if(++calls===1&&switchDuring)switchContext();if(failBlob&&calls===2)return callback(null);callback(new Blob([JSON.stringify(draw)],{type:'image/png'}));});}};
 }};
 const f=runInNewContext(code+'\n({exportZip,downloadFixed,downloadMulti})',ctx);
 return {f,draws,downloads,statuses,timers,switchContext,DB,liveSeries};
}
async function unpack(blob){
 const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);let pos=0;const files=[];
 while(view.getUint32(pos,true)===0x04034b50){const size=view.getUint32(pos+18,true),nameSize=view.getUint16(pos+26,true),dataStart=pos+30+nameSize+view.getUint16(pos+28,true);files.push({name:textDecoder.decode(bytes.slice(pos+30,pos+30+nameSize)),data:JSON.parse(textDecoder.decode(bytes.slice(dataStart,dataStart+size)))});pos=dataStart+size;}
 return files;
}

test('actual ZIP orchestration uses one immutable selection across async switch and edit',async()=>{
 const f=fixture({switchDuring:true});await f.f.exportZip(true);
 assert.equal(f.downloads.length,1);assert.equal(f.downloads[0].name,'Synthetic A_A-1_赛后数据图.zip');
 const files=await unpack(f.downloads[0].blob);assert.equal(files.length,16);assert(files.every(v=>v.name.startsWith('A ')||v.name.startsWith('Synthetic A')));
 assert(files.every(v=>v.data.series==='Synthetic A'&&v.data.footer==='A footer'&&v.data.hero==='A'&&v.data.bracket==='A-bracket'));
 assert(files.filter(v=>v.data.kind==='card').every(v=>v.data.game==='a1'?v.data.score===7:v.data.score===12));
 assert(files.every(v=>v.data.size.join('x')==='1920x1080'));
 assert.equal(f.DB.series,f.liveSeries);assert.equal(f.DB.currentId,'b');assert.equal(f.DB.prefs.footer,'B footer');
});

test('normal and historical read-only game ZIP export still generates the same current-game package',async()=>{
 for(const history of [false,true]){const f=fixture({history});await f.f.exportZip(false);const files=await unpack(f.downloads[0].blob);assert.equal(files.length,10);assert.equal(f.downloads[0].name,'Synthetic A_A-1_赛后数据图.zip');assert(files.every(v=>v.data.seriesId===(history?'history':'a')));assert.equal(f.DB.series,f.liveSeries);}
});

test('PNG encoding failure does not release a partial ZIP',async()=>{
 const f=fixture({switchDuring:true,failBlob:true});await f.f.exportZip(true);assert.equal(f.downloads.length,0);assert.match(f.statuses.at(-1)[0],/打包失败/);assert.equal(f.DB.series,f.liveSeries);assert.equal(f.DB.currentId,'b');
});

test('staggered individual download and async multi-chart filename stay in click snapshot',async()=>{
 const f=fixture();f.f.downloadFixed(false);f.switchContext();for(const {fn} of f.timers)fn();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.downloads.length,9);assert(f.draws.every(d=>d.series==='Synthetic A'&&d.footer==='A footer'));assert.equal(f.DB.currentId,'b');
 const multi=fixture({switchDuring:true});multi.f.downloadMulti();await new Promise(resolve=>setImmediate(resolve));assert.equal(multi.downloads[0].name,'Synthetic A_多局对比.png');assert.equal(multi.DB.currentId,'b');
});

test('single bracket export retains click-time series name after asynchronous switch',async()=>{
 const calls=[],notes=[],names=[];let selected='A',fail=false;
 const ctx={targetSize:()=>[24,16],bkExportSize:()=>[24,16],BK_VIEW:{bk16:{w:24}},makeCanvas:()=>({getContext:()=>({setTransform(){}}),toBlob(cb){calls.push(cb)}}),drawBk(){names.push(selected)},bkFileName:k=>`${selected}_${k}.png`,downloadBlob:(b,name)=>notes.push({b,name}),status(){},toast:v=>notes.push(v)};
 const fn=runInNewContext(source.slice(source.indexOf('function downloadBracket(kind)'))+'\ndownloadBracket',ctx);
 fn('bk16');selected='B';calls.shift()(new Blob(['A']));assert.equal(names[0],'A');assert.equal(notes[0].name,'A_bk16.png');
 fn('bk16');calls.shift()(null);assert.equal(notes.length,2);assert.match(notes[1],/图片生成失败/);
});