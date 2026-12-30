import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTestDb} from './test-db.mjs';
import {availability,release,releaseList,publicMatches} from './event-matches.mjs';
import {eventWrite} from './event.mjs';

const teams=['1','2','3'].map(n=>'spring27:'+n.repeat(8)+'-0000-4000-8000-000000000000');
const admitted=new Set(teams), [a,b,c]=teams;
const at='2026-11-01T00:00:00.000Z', start='2027-03-03T11:00:00.000Z';
const base={match_id:'m',match_version:1,release_revision:0};
const opening={...base,action:'open',poll_revision:0,deadline:'2027-03-01T12:00+08:00',
 slots:['2027-03-02T18:00+08:00','2027-03-02T19:00+08:00']};
const vote={...base,action:'reply',poll_revision:1,reply_revision:0,choices:[1]};
const publish={...base,action:'publish',confirmed:true};
const withdraw={...publish,action:'withdraw',release_revision:1};
async function setup(){
 const DB=await createTestDb(),env={DB,OA_MAIN_AUTH_ENABLED:'1',OA_REGISTRATION_AUTH_ENABLED:'1'};
 const run=(sql,...args)=>DB.native.prepare(sql).run(...args);
 for(const [i,t] of teams.entries())run('INSERT INTO teams VALUES(?,?,1,?,?)',t,['青龙','白虎','无关队'][i],at,at);
 const actors={};
 for(const [name,role,team] of [['chair','chair'],['ref','admin'],['dir','admin'],['caster','admin'],['other','admin'],
  ['alpha','captain',a],['beta','captain',b],['player','member',a],['outsider','member',c]]){
  const hash=name.padEnd(64,'0'),team_id=team??null;
  run('INSERT INTO people VALUES(?,?,?,?,1,1,1,?,?,?,?,?)',name,name,role,team_id,hash,'hkul-main',crypto.randomUUID(),at,at);
  run('INSERT INTO sessions VALUES(?,?,1,?,?)',hash,name,'2030-01-01T00:00:00.000Z',at);
  run('INSERT INTO audit VALUES(?,NULL,?,?,?,1)',crypto.randomUUID(),'registration_login',name,at);
  actors[name]={id:name,role,team_id,version:1,epoch:1,session_hash:hash};
 }
 run("INSERT INTO matches VALUES('m','R1-M1',1,'草稿请勿公开',?,?,3,?,'ref',1,'dir',1,'caster',1,0,1,?,?)",a,b,start,at,at);
 const poll=(role,payload=null,ids=admitted)=>availability(env,actors[role],payload,ids);
 const send=(payload,ids=admitted,role='chair')=>release(env,actors[role],payload,ids);
 return {DB,env,run,poll,send,actors};
}
const denied=promise=>assert.rejects(promise,e=>[400,401,403,409].includes(e.status));

test('authorized referee collects individual votes with per-team totals and no disclosure of draft or other replies',async()=>{
 const {poll,run}=await setup();
 assert.deepEqual(await poll('alpha'),[]);
 assert.deepEqual(await poll('dir'),[]);
 await denied(poll('other',opening));
 await denied(poll('alpha',opening));
 await denied(poll('ref',opening,new Set([a])));
 await poll('ref',opening);
 assert.deepEqual(await poll('outsider'),[]);
 await denied(poll('outsider',vote));
 await denied(poll('alpha',{...vote,person_id:'beta'}));
 await poll('alpha',vote);
 await poll('player',{...vote,choices:[]});
 await poll('beta',{...vote,choices:[0,1]});
 const [mine]=await poll('alpha');
 assert.deepEqual(mine.choices,[1]);
 assert.equal(mine.reply_revision,1);
 assert.equal(mine.slots[0],'2027-03-02T10:00:00.000Z');
 assert.doesNotMatch(JSON.stringify(mine),/spring27|scheduled_at|草稿|2027-03-03|alpha|beta|stats|referee|caster|person_id/);
 const [report]=await poll('chair');
 assert.deepEqual(report.stats,{a:{total:2,counts:[0,1]},b:{total:1,counts:[1,1]}});
 run("UPDATE people SET version=version+1 WHERE id='alpha'");
 run("UPDATE people SET enabled=0 WHERE id='beta'");
 run("UPDATE people SET epoch=epoch+1 WHERE id='player'");
 assert.deepEqual((await poll('ref'))[0].stats,{a:{total:0,counts:[0,0]},b:{total:0,counts:[0,0]}});
 await denied(poll('player',{...vote,reply_revision:1}));
});

test('only a chair can publish a current, conflict-free minimal snapshot and withdraw even with unavailable upstream',async()=>{
 const {env,send,poll,actors,DB,run}=await setup();
 assert.deepEqual(await publicMatches(env,admitted),[]);
 await denied(releaseList(env,actors.ref,admitted));
 await denied(send(publish,admitted,'ref'));
 await denied(send({...publish,confirmed:false}));
 await denied(send(publish,new Set([a])));
 await poll('chair',opening);
 await send(publish);
 await denied(send(publish));
 assert.deepEqual(await publicMatches(env,admitted),[{match_id:'m',match_version:1,release_revision:1,code:'R1-M1',round:1,best_of:3,scheduled_at:start,
   team_a_name:'青龙',team_b_name:'白虎',referee_name:'ref',director_name:'dir',commentator_name:'caster'}]);
 assert.deepEqual(await publicMatches(env,new Set([b])),[]);
 assert.deepEqual({...DB.native.prepare('SELECT published,version FROM matches').get()},{published:1,version:1});
 const {listMatches}=await import('./matches.mjs');
 assert.equal((await listMatches(env,actors.alpha))[0].id,'m','captain sees the same released fixture');
 assert.deepEqual(await poll('alpha'),[]);
 await denied(poll('alpha',vote));
 run("UPDATE people SET epoch=2 WHERE id='dir'");
 assert.deepEqual(await publicMatches(env,admitted),[]);
 assert.equal((await releaseList(env,actors.chair,new Set()))[0].can_withdraw,true);
 await send(withdraw,new Set());
 assert.deepEqual({...DB.native.prepare('SELECT published,version FROM matches').get()},{published:0,version:1});
 await denied(send(withdraw,new Set()));
 run("UPDATE people SET epoch=1 WHERE id='dir'");
 assert.deepEqual(await publicMatches(env,admitted),[]);
 assert.deepEqual(await poll('alpha'),[]);
 await denied(poll('alpha',{...vote,release_revision:2}));
 const rescheduled='2027-03-04T11:00:00.000Z';
 run("UPDATE matches SET scheduled_at=?,version=2 WHERE id='m'",rescheduled);
 await denied(send({...publish,release_revision:2}));
 await send({...publish,match_version:2,release_revision:2});
 const [revised]=await publicMatches(env,admitted);
 assert.equal(revised.match_id,'m');
 assert.equal(revised.match_version,2);
 assert.equal(revised.release_revision,3);
 assert.equal(revised.scheduled_at,rescheduled);
 await send({...withdraw,match_version:2,release_revision:3},new Set());
 assert.deepEqual(await publicMatches(env,admitted),[]);
});

test('Worker routes check actor, Origin, revision, and scope of public schedule',async()=>{
 const {env,run}=await setup();
 const {digest}=await import('./common.mjs');
 const {default:worker}=await import('./worker.mjs');
 const origin='https://oa.pkc.example.invalid';
 const key='d'.repeat(64);
 Object.assign(env,{OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_EVENT_CONTROL:key});
 const tokens={chair:'1'.repeat(64),alpha:'2'.repeat(64),ref:'3'.repeat(64)};
 for(const [actor,token] of Object.entries(tokens))
  run('UPDATE sessions SET hash=?,created_at=?,expires_at=? WHERE person_id=?',await digest(token),new Date().toISOString(),new Date(Date.now()+840000).toISOString(),actor);
 const call=(path,who,body,from=origin)=>worker.fetch(new Request(origin+path,{
  method:body?'POST':'GET',headers:{Origin:from,'Content-Type':'application/json',...(who?{Cookie:'__Host-pkc_oa='+tokens[who]}:{})},
  ...(body?{body:JSON.stringify(body)}:{})
 }),env);
 const state={id:'2027-spring',rules:'preview',registration_enabled:false,registration_open:false,intake_ready:false,
  archived:false,schedule_public:false,revision:1,capacity:20,announcement:'',closes_at:'2027-01-24T04:00:00Z'};
 const fetchBefore=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  assert.equal(new URL(url).origin,'https://example-project.supabase.invalid');
  if(url.endsWith('pkc_event_public_v1'))return Response.json(state);
  assert.equal(options.headers['x-pkc-control'],key);
  const {p_action,p_payload}=JSON.parse(options.body);
  if(p_action==='save'){
   if(p_payload.revision!==state.revision)return Response.json({error:'settings_stale'},{status:400});
   assert.equal(p_payload.actor,'chair');
   Object.assign(state,{revision:state.revision+1,schedule_public:p_payload.schedule_public});
  }
  return Response.json({...state,team_ids:teams.map(team=>team.slice(9))});
 };
 try{
  assert.equal((await call('/api/event/settings')).status,401);
  assert.equal((await call('/api/event/settings','alpha')).status,403);
  assert.equal((await call('/api/event/settings','ref')).status,403);
  assert.equal((await call('/api/event/settings','chair')).status,200);
  const settings={confirmed:true,revision:1,capacity:20,closes_at:'2027-01-24T12:00+08:00',announcement:'',
   rules:'preview',archived:false,schedule_public:true,registration_enabled:false};
  assert.equal((await call('/api/event/settings','chair',settings,'https://unrelated.example')).status,403);
  assert.equal((await call('/api/event/settings','chair',{...settings,confirmed:false})).status,400);
  assert.equal((await call('/api/event/settings','chair',settings)).status,200);
  assert.equal((await call('/api/event/settings','chair',settings)).status,409);
  assert.equal((await call('/api/event/public',null,null,'https://unrelated.example')).status,403);
  const main=()=>call('/api/event/public',null,null,'https://pkc.example.invalid');
  assert.deepEqual((await (await main()).json()).matches,[]);
  assert.equal((await call('/api/event/release','alpha',publish)).status,403);
  assert.equal((await call('/api/event/release','chair',publish)).status,200);
  const response=await main(),data=await response.json();
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://pkc.example.invalid');
  assert.equal(data.matches[0].team_a_name,'青龙');
  assert.deepEqual(Object.keys(data.matches[0]).sort(),[
   'best_of','code','commentator_name','director_name','match_id','match_version','referee_name',
   'release_revision','round','scheduled_at','team_a_name','team_b_name'
  ]);
  assert.equal(data.matches[0].match_id,'m');
  assert.equal(data.matches[0].match_version,1);
  assert.equal(data.matches[0].release_revision,1);
  assert(!('team_ids' in data));
  assert.doesNotMatch(JSON.stringify(data),/草稿|referee_id|actor_id|intake_ready/);
  state.schedule_public=false;
  assert.deepEqual((await (await main()).json()).matches,[]);
  assert.equal((await call('/api/event/release','chair',withdraw)).status,200);
 }finally{globalThis.fetch=fetchBefore;}
});

test('live poll cannot be replaced; explicit scoped close preserves aggregate and blocks old replies',async()=>{
 const {poll,DB}=await setup();await poll('ref',opening);await poll('alpha',vote);
 const reopened={...opening,poll_revision:1,confirmed:true};
 await denied(poll('ref',{...opening,poll_revision:1}));
 await denied(poll('ref',reopened));
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_event_polls').get().n,1);
 const close={...base,action:'close',poll_revision:1,confirmed:true};
 await denied(poll('other',close));await denied(poll('alpha',close));await denied(poll('ref',{...close,confirmed:false}));
 await poll('ref',close);
 const [result]=await poll('chair');assert.equal(result.collecting,false);assert.equal(result.closed,true);
 assert.deepEqual(result.stats,{a:{total:1,counts:[0,1]},b:{total:0,counts:[0,0]}});
 await denied(poll('alpha',{...vote,reply_revision:1}));assert.deepEqual(await poll('alpha'),[]);
 await denied(poll('ref',{...reopened,confirmed:false}));
 await poll('ref',reopened);
 const [next]=await poll('ref');assert.equal(next.collecting,true);assert.equal(next.poll_revision,2);assert.equal(next.stats.a.total,0);
 await denied(poll('ref',close));assert.equal((await poll('ref'))[0].collecting,true);
 assert.equal(DB.native.prepare('SELECT count(*) n FROM oa_event_replies').get().n,1,'historical replies retained');
});

test('event control redirects are rejected manually without a second request or credential forwarding',async()=>{
 const {eventAuthority}=await import('./event.mjs');const old=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(new URL(url).origin,'https://example-project.supabase.invalid');assert.equal(opts.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://untrusted.invalid/never-follow'}});};
 try{const env={OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'f'.repeat(64)};await assert.rejects(eventAuthority(env,'read'),e=>e.status===503);await assert.rejects(eventAuthority(env,'save',{}),e=>e.status===503);assert.equal(calls,2);}finally{globalThis.fetch=old;}
});

test('ordinary registration settings cannot archive or restore a season; chair can still toggle intake',async()=>{
 const {DB,env,actors}=await setup();Object.assign(env,{OA_MAIN_PUBLIC_KEY:'synthetic-public',OA_EVENT_CONTROL:'a'.repeat(64)});
 const original=globalThis.fetch;let writes=0;
 let state={id:'2027-spring',revision:1,registration_enabled:false,registration_open:false,intake_ready:true,archived:false,capacity:20,closes_at:'2027-01-24T04:00:00.000Z',schedule_public:false,rules:'preview',announcement:'',full:false,team_ids:[]};
 globalThis.fetch=async(url,opts)=>{assert(new URL(url).pathname.endsWith('/pkc_event_control_v1'));const {p_action,p_payload}=JSON.parse(opts.body);if(p_action==='read')return Response.json(state);assert.equal(p_action,'save');writes++;state={...state,...p_payload,revision:state.revision+1,registration_open:p_payload.registration_enabled};return Response.json(state);};
 const payload={confirmed:true,revision:1,capacity:20,closes_at:'2027-01-24T12:00+08:00',announcement:'',archived:false,registration_enabled:false,schedule_public:false,rules:'preview'};
 try{
  const count=()=>DB.native.prepare("SELECT count(*) n FROM audit WHERE action='event.settings.request'").get().n;
  await assert.rejects(eventWrite('/api/event/settings',env,actors.ref,{...payload,registration_enabled:true}),e=>e.status===403);
  await assert.rejects(eventWrite('/api/event/settings',env,actors.chair,{...payload,archived:true}),e=>e.status===409);
  assert.equal(writes,0);assert.equal(count(),0);
  const opened=await eventWrite('/api/event/settings',env,actors.chair,{...payload,registration_enabled:true});assert.equal(opened.registration_enabled,true);assert.equal(writes,1);
  const closed=await eventWrite('/api/event/settings',env,actors.chair,{...payload,revision:2});assert.equal(closed.registration_enabled,false);assert.equal(writes,2);
  state={...state,archived:true,revision:4};
  await assert.rejects(eventWrite('/api/event/settings',env,actors.chair,{...payload,revision:4,archived:false}),e=>e.status===409);
  assert.equal(writes,2);assert.equal(count(),2);
 }finally{globalThis.fetch=original;}
});

test('notification poll projection treats collecting staff polls as informational, while invited unanswered players retain the task',async()=>{
 const {env,actors,poll}=await setup();await poll('ref',opening);
 const oa='https://oa.pkc.example.invalid',oldFetch=globalThis.fetch;
 const {notificationRoute}=await import('./notifications.mjs');
 Object.assign(env,{OA_PUBLIC_ORIGIN:oa,OA_NOTIFICATIONS_ENABLED:'1',OA_EVENT_CONTROL:'a'.repeat(64),OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY'});
 globalThis.fetch=async(url)=>{assert.match(String(url),/pkc_event_control_v1$/);return Response.json({id:'2027-spring',archived:false,schedule_public:false,team_ids:teams.map(t=>t.slice(9))});};
 const call=(name,payload)=>notificationRoute(new Request(oa+'/api/notifications'+(payload?'/read':''),{method:payload?'POST':'GET',headers:{Origin:oa,...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})}),env,{authenticate:async()=>actors[name],body:r=>r.json()});
 try{
  const notices=async name=>{const r=await call(name);assert.equal(r.status,200);return (await r.json()).items.filter(x=>x.kind==='availability');};
  const ref=await notices('ref'),chair=await notices('chair'),player=await notices('player');
  assert.equal(ref.length,1);assert.equal(ref[0].action,false,'managing a live poll is not a personal reply task');
  assert.equal(chair.length,1);assert.equal(chair[0].action,false);assert.equal(player.length,1);assert.equal(player[0].action,true);
  assert.equal((await notices('outsider')).length,0);
  const seen=await call('ref',{key:ref[0].key});assert.equal(seen.status,200);const updated=(await notices('ref'))[0];assert.equal(updated.key,ref[0].key);assert(updated.seen_at);
  await poll('player',{...vote,choices:[]});assert.equal((await notices('player')).length,0);
 }finally{globalThis.fetch=oldFetch;}
});

test('student poll context constrains a shared session without becoming an authorization credential',async()=>{
 const {DB,env,run,poll}=await setup();
 await poll('ref',opening);
 const {digest}=await import('./common.mjs');
 const {default:worker}=await import('./worker.mjs');
 const origin='https://oa.pkc.example.invalid',path='/api/event/availability',header='X-PKC-Poll-Context';
 const key='d'.repeat(64),sessions={};let reads=0;
 Object.assign(env,{OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_EVENT_CONTROL:key});
 for(const actor of ['alpha','player','ref','outsider']){
  const raw=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');
  sessions[actor]=raw;
  run('UPDATE sessions SET hash=?,created_at=?,expires_at=? WHERE person_id=?',await digest(raw),new Date().toISOString(),new Date(Date.now()+840000).toISOString(),actor);
 }
 const call=(person,context,body,route=path,from=origin)=>{
  const headers={Origin:from,'Content-Type':'application/json'};
  if(person)headers.Cookie='__Host-pkc_oa='+sessions[person];
  if(context!==undefined)headers[header]=context;
  return worker.fetch(new Request(origin+route,{headers,method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{})}),env);
 };
 const getTag=async person=>{
  const result=await call(person,undefined,undefined,'/api/dashboard');assert.equal(result.status,200);
  return (await result.json()).pollContext;
 };
 const old=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  assert.equal(new URL(url).origin,'https://example-project.supabase.invalid');
  assert.equal(options.headers['x-pkc-control'],key);assert.equal(JSON.parse(options.body).p_action,'read');reads++;
  return Response.json({id:'2027-spring',rules:'preview',registration_enabled:false,registration_open:false,intake_ready:false,
   archived:false,schedule_public:false,revision:1,capacity:20,announcement:'',closes_at:'2027-01-24T04:00:00Z',team_ids:teams.map(t=>t.slice(9))});
 };
 try{
  const tag=await getTag('alpha'),another=await getTag('player'),payload={...vote,requires_poll_context:true};
  assert.match(tag,/^[a-f0-9]{64}$/);assert.notEqual(tag,another);assert.equal(await getTag('ref'),undefined);
  assert.equal((await call(null,tag,payload)).status,401);
  assert.equal((await call('alpha',tag,payload,path,'https://unrelated.example')).status,403);
  const before=reads;
  for(const [person,expected] of [['alpha',''],['alpha','bad'],['alpha',another],['ref',tag],['player',tag]]){
   for(const data of [undefined,payload]){
    const res=await call(person,expected,data);assert.equal(res.status,412);
    assert.deepEqual(await res.json(),{error:'poll_context_changed'});assert(!res.headers.has('X-PKC-Poll-Checked'));
   }
  }
  assert.equal((await call('alpha',undefined,payload)).status,412);
  assert.equal((await call('alpha',tag,vote)).status,412);
  assert.equal(reads,before,'reject mismatches before asking the event service');
  assert.equal(DB.native.prepare('SELECT count(*) AS n FROM oa_event_replies').get().n,0);
  const current=await call('alpha',tag);assert.equal(current.headers.get('X-PKC-Poll-Checked'),'1');assert.equal((await current.json()).length,1);
  assert.equal((await call('outsider',await getTag('outsider'),payload)).ok,false);
  assert.equal((await call('alpha',tag,{...payload,person_id:'player'})).status,400);
  assert.equal((await call('alpha',tag,payload)).status,200);
  assert.equal((await call('alpha',tag,payload)).status,409);
  // Older callers still go through the original server ACL and version checks.
  assert.equal((await call('player',undefined,vote)).status,200);
  assert.equal((await call('player',undefined)).headers.get('X-PKC-Poll-Checked'),null);
  await assert.rejects(poll('alpha',{...payload,reply_revision:1}),e=>e?.status===400);
  run("UPDATE people SET version=version+1 WHERE id='alpha'");
  assert.equal((await call('alpha',tag)).status,412);
  assert.notEqual(await getTag('alpha'),tag);
  assert.equal(DB.native.prepare('SELECT count(*) AS n FROM oa_event_replies').get().n,2);
 }finally{globalThis.fetch=old;}
});
