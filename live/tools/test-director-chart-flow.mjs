import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
await import('../assets/director-chart-flow.js');
const items=Array.from({length:6},()=>({seriesId:'s',game:{id:'g',matchKey:'m'}}));
const context={seriesId:'s',gameId:'g',matchKey:'m'};
function setup(){const calls=[];return {calls,post:async(action,body)=>{calls.push([action,body]);return {preview:{scene:'chart'}}},push:async()=>{calls.push(['push']);return true}}}
const live=setup();await PKCChartFlow.play({items,context,intervalMs:8000,...live});
assert.deepEqual(live.calls.map(x=>x[0]),['chart/playlist','scene','push']);
assert.equal(live.calls[0][1].stage,true);assert.equal(live.calls[0][1].patch.running,true);
const preview=setup();await PKCChartFlow.play({items,context,...preview,previewOnly:true});assert.equal(preview.calls.length,2);
const mismatch=setup();await assert.rejects(()=>PKCChartFlow.play({items,context:{...context,gameId:'other'},...mismatch}),/不一致/);assert.equal(mismatch.calls.length,0);
const failed=setup();await assert.rejects(()=>PKCChartFlow.play({items,context,...failed,push:async()=>false}),/尚未切到直播/);assert.equal(failed.calls.length,2);
await assert.rejects(()=>PKCChartFlow.play({items:[],context,...setup()}),/尚未生成/);
await assert.rejects(()=>PKCChartFlow.play({items,context,...setup(),post:async()=>({error:'offline'})}),/offline/);
console.log('test-director-chart-flow: live, preview, mismatch, cancellation and failure passed');

const consoleSource=await readFile(new URL('../director/console.html',import.meta.url),'utf8');
const from=consoleSource.indexOf('function springChartStatus('),to=consoleSource.indexOf('async function pushCurrent(',from);
assert(from>=0&&to>from);
const status=runInNewContext(consoleSource.slice(from,to)+'\nspringChartStatus');
assert.match(status({springDelivery:'delivered'},'2027-spring'),/积分到账以积分流水为准/);
assert.doesNotMatch(status({springDelivery:'delivered'},'2027-spring'),/自动入账|已到账/);
assert.match(status({springDelivery:'awaiting_final',springRetryQueued:true},'2027-spring'),/待最终赛果/);
assert.match(status({springDelivery:'unavailable',springRetryQueued:true},'2027-spring'),/待自动重试/);
assert.match(status(null,'2027-spring'),/同步状态未确认/);
assert.equal(status(null,'historical'),'图已存储');
