import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launchBrowser} from './browser-test-fixture.mjs';
const source=await readFile(new URL('../assets/pkc-export.js',import.meta.url),'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const code=part('function exportList(', '/** 导播台数据图轮播')+part('function canvasBytes(', 'function downloadBlob(')+part('const CRC_TABLE =','function downloadBigMatch(')+source.slice(source.indexOf('function downloadBracket(kind)'));
const browser=await launchBrowser();
try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());
 await page.setContent('<button id="zip">ZIP</button><button id="bracket">Bracket</button><button id="switch">Switch</button><div id="status"></div>');
 await page.addScriptTag({content:`
 const initial={id:'a',name:'Synthetic A',teams:[{id:'ab',name:'A Blue'},{id:'ar',name:'A Red'}],games:[{id:'a1',label:'A-1',matchKey:'ma',ourId:'ab',oppId:'ar',ourScore:7},{id:'a2',label:'A-2',matchKey:'ma',ourId:'ar',oppId:'ab',ourScore:12}],current:0,bracket:{tag:'a'}};
 const other={id:'b',name:'Synthetic B',teams:[{id:'bb',name:'B Blue'},{id:'br',name:'B Red'}],games:[{id:'b1',label:'B-1',matchKey:'mb',ourId:'bb',oppId:'br',ourScore:99}],current:0,bracket:{tag:'b'}};
 const DB={series:[initial,other],currentId:'a',prefs:{overview:true,bracket:true,footer:'A footer'},heroPick:{hero:'A'}};
 const S={get series(){return DB.series.find(s=>s.id===DB.currentId)},get game(){return this.series.games[this.series.current]},team(id){return this.series.teams.find(t=>t.id===id)||{}}};
 const POSITIONS=['top','jungle','mid','bottom','support'],targetSize=()=>[24,16],sanitizeName=s=>s,bkFileName=k=>S.series.name+'_'+k+'.png',gamesForExport=all=>all?S.series.games:[S.game],multiGames=()=>S.series.games,bigMatchSummary=()=>({games:S.series.games.length,blue:S.team(S.game.ourId),red:S.team(S.game.oppId)}),status=(v)=>document.querySelector('#status').textContent=v,toast=(v)=>window.notices.push(v);
 const nativeEncode=HTMLCanvasElement.prototype.toBlob,makeCanvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h}),BK_VIEW={bk16:{w:24}},bkExportSize=()=>[24,16];
 window.downloads=[];window.notices=[];window.draws=0;window.pending=[];
 // Native PNG encoding, but callback delivery held until user clicks Switch.
 HTMLCanvasElement.prototype.toBlob=function(cb,type){nativeEncode.call(this,blob=>{const deliver=()=>cb(window.failBlob?null:blob);if(window.hold){window.pending.push(deliver);}else deliver();},type);};
 const draw=(c,item)=>{const ctx=c.getContext('2d');ctx.fillStyle=S.series.id==='b'?'rgb(0,0,255)':DB.prefs.footer==='A footer'&&DB.heroPick.hero==='A'?'rgb(255,0,0)':'rgb(0,255,0)';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='rgb('+ (item?.game?.ourScore??S.game.ourScore) +',0,0)';ctx.fillRect(0,0,1,1);++window.draws;return c;};
 const drawExport=(item,w,h)=>draw(makeCanvas(w,h),item),drawBk=ctx=>draw(ctx.canvas,null);
 const downloadBlob=(blob,name)=>window.downloads.push({blob,name});
 const reset=()=>{DB.currentId='a';initial.name='Synthetic A';initial.games[0].ourScore=7;DB.prefs={overview:true,bracket:true,footer:'A footer'};DB.heroPick={hero:'A'};window.downloads=[];window.notices=[];window.hold=true;window.pending=[];window.failBlob=false;};
 ${code}
 document.querySelector('#zip').onclick=()=>exportZip(true);document.querySelector('#bracket').onclick=()=>downloadBracket('bk16');
 document.querySelector('#switch').onclick=()=>{DB.currentId='b';initial.name='A edited';initial.games[0].ourScore=44;DB.prefs={footer:'B footer'};DB.heroPick={hero:'B'};window.hold=false;window.pending.splice(0).forEach(fn=>fn());};
 window.reset=reset;window.current=()=>DB.currentId;window.unpack=async()=>{const out=downloads[0],bytes=new Uint8Array(await out.blob.arrayBuffer()),view=new DataView(bytes.buffer);let pos=0;const files=[];while(view.getUint32(pos,true)===0x04034b50){const size=view.getUint32(pos+18,true),nl=view.getUint16(pos+26,true),start=pos+30+nl+view.getUint16(pos+28,true);const b=new Blob([bytes.slice(start,start+size)],{type:'image/png'}),img=await createImageBitmap(b),c=makeCanvas(img.width,img.height),ctx=c.getContext('2d');ctx.drawImage(img,0,0);files.push({name:new TextDecoder().decode(bytes.slice(pos+30,pos+30+nl)),pixel:[...ctx.getImageData(2,2,1,1).data],score:ctx.getImageData(0,0,1,1).data[0]});img.close();pos=start+size;}return {name:out.name,files};};
 window.bracketResult=async()=>{const {name,blob}=downloads[0];const img=await createImageBitmap(blob),c=makeCanvas(img.width,img.height),ctx=c.getContext('2d');ctx.drawImage(img,0,0);return {name,pixel:[...ctx.getImageData(2,2,1,1).data]};};
 reset();`});
 await page.locator('#zip').click();await page.waitForFunction(()=>pending.length===1);await page.locator('#switch').click();await page.waitForFunction(()=>downloads.length===1);
 const zip=await page.evaluate(()=>unpack());assert.equal(zip.name,'Synthetic A_A-1_赛后数据图.zip');assert.equal(zip.files.length,16);assert(zip.files.every(f=>f.name.startsWith('A ')||f.name.startsWith('Synthetic A')));assert(zip.files.every(f=>f.pixel.join(',')==='255,0,0,255'));assert(zip.files.every(f=>[7,12].includes(f.score)));assert.equal(await page.evaluate(()=>current()),'b');
 console.log('Native PNG ZIP: 16 original-series files, decoded PNG red/score pixels, original archive name, context switched');
 await page.evaluate(()=>reset());await page.locator('#bracket').click();await page.waitForFunction(()=>pending.length===1);await page.locator('#switch').click();await page.waitForFunction(()=>downloads.length===1);
 assert.deepEqual(await page.evaluate(()=>bracketResult()),{name:'Synthetic A_bk16.png',pixel:[255,0,0,255]});
 await page.evaluate(()=>{reset();window.failBlob=true;});await page.locator('#bracket').click();await page.waitForFunction(()=>pending.length===1);await page.locator('#switch').click();await page.waitForFunction(()=>notices.length===1);assert.equal(await page.evaluate(()=>downloads.length),0);
 console.log('Native bracket: clicked-series filename and pixels; null Blob exposes retry, no download');
}finally{await browser.close();}
