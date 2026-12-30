import assert from 'node:assert/strict';
import {ChartQuota, CHART_QUOTA, reserveChartQuota, createChartQuotaClient} from '../lib/chart-quota.mjs';
import {createLiveChartStorage} from '../lib/chart-r2-storage.mjs';
class AtomicStorage {
  records=new Map();tail=Promise.resolve();
  async get(key){return structuredClone(this.records.get(key));}
  transaction(fn){
    const run=this.tail.then(async()=>{
      const snapshot=new Map([...this.records].map(([k,v])=>[k,structuredClone(v)]));
      const result=await fn({get:async key=>structuredClone(snapshot.get(key)),put:async(key,val)=>snapshot.set(key,structuredClone(val))});
      this.records=snapshot;return result;
    });
    this.tail=run.catch(()=>{});return run;
  }
}
let lists=0,writes=0,reads=0;
const storage=new AtomicStorage();
const bucket={list:async()=>{lists++;return {objects:[],truncated:false};},get:async()=>{reads++;return null;},head:async()=>null,put:async()=>{writes++;throw Error('simulated R2 write failure');}};
const env={PKC_CHARTS_QUOTA_INIT_ALLOWED:'1',PKC_CHARTS_R2:bucket};
const durable=new ChartQuota({storage},env);
env.PKC_CHARTS_QUOTA={idFromName:x=>x,get:()=>durable};
const quota=createChartQuotaClient(env);
await assert.rejects(quota.reserve({classB:1}),/chart_quota_uninitialized/);
assert.equal((await quota.status()).quota,null);
const guard=createLiveChartStorage({enabled:true,env,bucket,quota,legacy:{read:async()=>{throw Error('fallback not allowed');}}});
await assert.rejects(guard.index('s','g'),/chart_quota_uninitialized/);
assert.equal(reads,0);
const init=await Promise.allSettled([quota.initialize(),quota.initialize()]);
assert(init.some(x=>x.status==='fulfilled'));
assert.equal(lists,1,'only one initialization check');
assert.equal((await quota.status()).quota.status,'active');
const initialized=(await quota.status()).quota;
assert.equal(initialized.classA,1);
assert.equal(initialized.storedBytes,0);
// Failed stage writes retain the pessimistic byte reservation.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGPkEpH7z0ABYKJE86gBEMDEQCFgGjWAYTQMGCgPAwBAgwFbXqxAEAAAAABJRU5ErkJggg==','base64');
await assert.rejects(guard.stage('s','g','top','png',png),/simulated R2 write failure/);
const failed=(await quota.status()).quota;
assert.equal(failed.storedBytes,png.length);
assert.equal(failed.classA,initialized.classA+1);
assert.equal(writes,1);
// Atomic concurrent reservations near hard cap: one may be accepted, not both.
await storage.transaction(async tx=>tx.put('quota-v1',{...failed,storedBytes:CHART_QUOTA.storedBytes-1000}));
const concurrent=await Promise.allSettled([quota.reserve({classA:1,bytes:700}),quota.reserve({classA:1,bytes:700})]);
assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
assert.equal(concurrent.filter(x=>x.status==='rejected'&&x.reason.status===429).length,1);
assert.equal((await quota.status()).quota.storedBytes,CHART_QUOTA.storedBytes-300);
// Daily cap is enforced before a R2 read or write is performed.
await storage.transaction(async tx=>tx.put('quota-v1',{...failed,dailyCalls:CHART_QUOTA.dailyCalls}));
await assert.rejects(guard.index('s','g'),/chart_quota_exhausted/);
assert.equal(reads,0);
const monthly={...initialized,month:'2026-11',day:'2026-11-30',classA:CHART_QUOTA.classA,classB:CHART_QUOTA.classB,dailyCalls:CHART_QUOTA.dailyCalls,storedBytes:500};
const reset=reserveChartQuota(monthly,{classB:1,calls:1},new Date('2026-12-01T00:00:00Z'));
assert.equal(reset.classA,0);assert.equal(reset.classB,1);assert.equal(reset.dailyCalls,1);assert.equal(reset.storedBytes,500);
assert.throws(()=>reserveChartQuota({...reset,classA:CHART_QUOTA.classA},{classA:1,bytes:1},new Date('2026-12-01T00:00:00Z')),/chart_quota_exhausted/);
assert.throws(()=>reserveChartQuota({...reset,classB:CHART_QUOTA.classB},{classB:1},new Date('2026-12-01T00:00:00Z')),/chart_quota_exhausted/);
// Init refuses nonempty bucket and cannot retry unmetered list.
let badLists=0;const nonempty=new AtomicStorage();
const badEnv={PKC_CHARTS_QUOTA_INIT_ALLOWED:'1',PKC_CHARTS_R2:{list:async()=>{badLists++;return {objects:[{key:'unknown'}],truncated:false};}}};
const badDO=new ChartQuota({storage:nonempty},badEnv);badEnv.PKC_CHARTS_QUOTA={idFromName:x=>x,get:()=>badDO};
const bad=createChartQuotaClient(badEnv);
await assert.rejects(bad.initialize(),/chart_quota_bucket_not_verified_empty/);
await assert.rejects(bad.initialize(),/chart_quota_initialization_requires_review/);assert.equal(badLists,1);
console.log('Atomic quota init, fail-closed, concurrent stored-byte cap, monthly/daily and failure reservations: pass');
