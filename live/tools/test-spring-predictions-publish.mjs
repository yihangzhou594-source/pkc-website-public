import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {publishSpringPredictionChart} from '../cloudflare/spring-predictions-publish.mjs';
import {handleChartV2} from '../cloudflare/chart-api.mjs';

const key='7'.repeat(64);
const env={PKC_PREDICTIONS_LIVE_ENABLED:'1',PKC_PREDICTIONS_LIVE_KEY:key};
const mapping={season:'2027-spring',match_id:'b3b53fa2-1c5a-4a85-a202-cf77a0db9374',
 match_version:2,release_revision:3,series_id:'series1',match_key:'R16-1',left_id:'a',right_id:'b',best_of:3};
const index={manifestVersion:2,source:'r2',revision:3,publishedAt:'2027-01-26T13:00:00.000Z',charts:[{name:'overview',png:{sha256:'5'.repeat(64)}}]};
const chart={seriesId:'series1',gameId:'g1',index};
const game=(id,ourId='a',oppId='b',result='win')=>({id,ourId,oppId,result,matchKey:'R16-1'});

function fixture(){
 const games=[game('g1')];
 const bodies=[];
 const lookup=[];
 const records={
  matches:{games:{series1:games}},
  bracket:{series1:{draw:[{a:'a',b:'b'},{a:'c',b:'d'}],bestOf:{'R16-1':3}}},
  library:{series:[{id:'series1',teams:['a','b','c','d'].map(id=>({id,name:id}))}]},
 };
 let lookupStatus=200,postStatus=200,currentMapping=mapping,lostResponse=false;
 const send=(options={})=>publishSpringPredictionChart(env,{...chart,...options},{
  read:async name=>({data:records[name]}),
  post:async (url,init)=>{
   assert.equal(new URL(url).origin,'https://oa.pkc.example.invalid');
   assert.equal(init.headers.Authorization,'Bearer '+key);
   assert.equal(init.method,'POST');
   assert.equal(init.redirect,'manual');
   if(url.endsWith('/lookup')){
    lookup.push(JSON.parse(init.body));
    return Response.json(currentMapping,{status:lookupStatus});
   }
   assert.equal(new URL(url).pathname,'/api/predictions/live');
   bodies.push(JSON.parse(init.body));
   if(lostResponse){lostResponse=false;throw new Error('lost response');}
   return Response.json({received:true,settled:!!JSON.parse(init.body).final,correction:null},{status:postStatus});
  }
 });
 return {send,games,records,bodies,lookup,setLookup:(status,value=mapping)=>{lookupStatus=status;currentMapping=value;},
  setPost:status=>{postStatus=status;},loseNext:()=>{lostResponse=true;}};
}

test('chart first, trusted live result later, dropped receipt and stable retry without re-upload',async()=>{
 const f=fixture();
 assert.deepEqual(await f.send(),{state:'awaiting_final',status:200});
 assert.deepEqual(f.lookup,[{series_id:'series1',match_key:'R16-1'}]);
 const {best_of,...fields}=mapping;
 const report={...fields,game_id:'g1',chart_revision:3,chart_hash:'5'.repeat(64),chart_published_at:'2027-01-26T13:00:00.000Z',final:null};
 assert.deepEqual(f.bodies,[report]);
 f.games.push(game('g2','b','a','lose'));
 f.loseNext();
 assert.deepEqual(await f.send(),{state:'unavailable',status:503});
 assert.deepEqual(await f.send(),{state:'delivered',status:200});
 const final={...report,final:{left:2,right:0}};
 assert.deepEqual(f.bodies,[report,final,final]);
});

test('forfeit, inconsistent game winners and mismatched BO do not settle',async()=>{
 const f=fixture();
 f.records.bracket.series1.win={'R16-1':'a'};
 f.records.bracket.series1.score={'R16-1':{a:2,b:0}};
 assert.equal((await f.send()).state,'awaiting_final');
 f.games.push(game('g2'),game('g2','a','b','lose'));
 assert.equal((await f.send()).state,'awaiting_final');
 f.games.pop();
 f.setLookup(200,{...mapping,best_of:5});
 assert.equal((await f.send()).state,'awaiting_final');
 assert.deepEqual(f.bodies.map(body=>body.final),[null,null,null]);
});

test('unknown game, uncommitted chart and stale or mismatched binding never send a result',async()=>{
 const f=fixture();
 assert.equal((await f.send({gameId:'fake'})).status,404);
 assert.equal((await f.send({index:{...index,source:'legacy'}})).status,409);
 assert.equal((await f.send({index:{...index,publishedAt:'yesterday'}})).status,409);
 assert.equal(f.lookup.length,0);
 f.setLookup(404);
 assert.deepEqual(await f.send(),{state:'unmapped',status:200});
 f.setLookup(200,{...mapping,left_id:'another-team'});
 assert.deepEqual(await f.send(),{state:'mapping_conflict',status:409});
 assert.equal(f.bodies.length,0);
 f.setLookup(200);f.setPost(409);
 assert.equal((await f.send()).state,'mapping_conflict');
});

test('redirect at lookup or result is rejected without following, parsing or delivering',async()=>{
 for(const stage of ['lookup','result'])for(const redirected of [false,true]){
  const f=fixture(),calls=[],parsed=[];f.games.push(game('g2','b','a','lose'));
  const result=await publishSpringPredictionChart(env,chart,{
   read:async name=>({data:f.records[name]}),
   post:async(url,init)=>{calls.push(new URL(url).pathname);assert.equal(new URL(url).origin,'https://oa.pkc.example.invalid');assert.equal(init.redirect,'manual');
    const looking=url.endsWith('/lookup');
    if((stage==='lookup')===looking){const response=new Response('secret redirect payload',{status:redirected?200:302,headers:{Location:'https://redirect.invalid/secret'}});if(redirected)Object.defineProperty(response,'redirected',{value:true});response.json=async()=>{parsed.push(true);throw Error('redirect response parsed');};return response;}
    return Response.json(mapping);
   }
  });
  assert.deepEqual(result,{state:'unavailable',status:503});assert.deepEqual(parsed,[]);assert.deepEqual(calls,stage==='lookup'?['/api/predictions/live/lookup']:['/api/predictions/live/lookup','/api/predictions/live']);
 }
});
test('retry path requires authenticated staff, exact Live origin, POST and an enabled rollout',async()=>{
 const request=(method='POST',origin='https://live.pkc.example.invalid')=>new Request(
  'https://live.pkc.example.invalid/api/game-charts/v2/series1/g1/spring-retry',{method,headers:{Origin:origin}}
 );
 const enabled={...env,PKC_CHARTS_R2_ENABLED:'1'};
 assert.equal((await handleChartV2(request(),enabled,null)).status,401);
 assert.equal((await handleChartV2(request('GET'),enabled,'staff')).status,405);
 assert.equal((await handleChartV2(request('POST','https://other.example'),enabled,'staff')).status,403);
 assert.equal((await handleChartV2(request(),{...enabled,PKC_PREDICTIONS_LIVE_ENABLED:'0'},'staff')).status,404);
});

test('an unfinished placeholder cannot carry a finalized BO3 score',async()=>{
 const f=fixture();
 f.games.push(game('g2','b','a','lose'),game('g3','a','b',null));
 const notFinished=await f.send({gameId:'g3'});
 assert.deepEqual(notFinished,{state:'awaiting_final',status:200});
 assert.equal(f.bodies.at(-1).final,null);
 assert.deepEqual(await f.send({gameId:'g2'}),{state:'delivered',status:200});
 assert.deepEqual(f.bodies.at(-1).final,{left:2,right:0});
});

test('durable queue survives restart, waits for final and retries dropped delivery without re-upload',async()=>{
 const {SpringDeliveryQueue}=await import('../cloudflare/spring-delivery-queue.mjs');
 let now=Date.parse('2027-01-26T13:00:00.000Z'),alarm=null;const saved=new Map();
 const storage={get:async k=>structuredClone(saved.get(k)),put:async(k,v)=>saved.set(k,structuredClone(v)),
   setAlarm:async at=>{alarm=at;},getAlarm:async()=>alarm,deleteAlarm:async()=>{alarm=null;}};
 const enabled={...env,PKC_PREDICTIONS_QUEUE_ENABLED:'1'};
 const outcomes=['awaiting_final','unavailable','delivered'];let calls=0;
 const hooks={now:()=>now,index:async()=>index,publish:async()=>({state:outcomes[calls++]})};
 let queue=new SpringDeliveryQueue({storage},enabled,hooks);
 const req=(action,body)=>new Request('https://spring-delivery.internal/'+action,{method:'POST',body:JSON.stringify(body)});
 assert.equal((await queue.fetch(req('enqueue',{seriesId:'2026-autumn',gameId:'g1'}))).status,400);
 assert.equal((await queue.fetch(req('enqueue',{seriesId:'2027-spring',gameId:'g1'}))).status,200);
 assert.equal((await queue.fetch(req('enqueue',{seriesId:'2027-spring',gameId:'g1'}))).status,200);
 assert(alarm>now);now=alarm;await queue.alarm();assert.equal(calls,1);assert(alarm>now);
 queue=new SpringDeliveryQueue({storage},enabled,hooks);
 now+=30000;await queue.fetch(req('wake',{}));now=alarm;await queue.alarm();assert.equal(calls,2);assert(alarm>now);
 now=alarm;await queue.alarm();assert.equal(calls,3);assert.equal(alarm,null);
 queue=new SpringDeliveryQueue({storage},{...enabled,PKC_PREDICTIONS_QUEUE_ENABLED:'0'},hooks);
 assert.equal((await queue.fetch(req('enqueue',{seriesId:'2027-spring',gameId:'g2'}))).status,404);
 await queue.alarm();assert.equal(calls,3);
});

test('private delivery queue is declared with default-off production gates and isolated additive migration',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 assert.equal(cfg.vars.PKC_PREDICTIONS_LIVE_ENABLED,'0');assert.equal(cfg.vars.PKC_PREDICTIONS_QUEUE_ENABLED,'0');
 assert.deepEqual(cfg.durable_objects.bindings.find(x=>x.name==='SPRING_DELIVERY'),{name:'SPRING_DELIVERY',class_name:'SpringDeliveryQueue'});
 assert.deepEqual(cfg.migrations.at(-1),{tag:'v3-spring-delivery',new_sqlite_classes:['SpringDeliveryQueue']});
});
