import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTestDb} from './test-db.mjs';
import {digest} from './common.mjs';
import worker from './worker.mjs';

const oa='https://oa.pkc.example.invalid';
const supabase='https://example-project.supabase.invalid';
const secret='a'.repeat(64),publishable='LOCAL_ONLY_PUBLISHABLE_KEY';
const raw={chair:'1'.repeat(64),admin:'2'.repeat(64),captain:'3'.repeat(64)};
const ids={chair:'a0000000-0000-4000-8000-000000000001',admin:'a0000000-0000-4000-8000-000000000002',captain:'a0000000-0000-4000-8000-000000000003'};
const validOrder='b0000000-0000-4000-8000-000000000001';

async function fixture(){
  const DB=await createTestDb();
  const at=new Date(Date.now()-60000).toISOString();
  DB.native.prepare('insert into teams(id,name,version,created_at,updated_at) values(?,?,1,?,?)')
    .run('synthetic-team','合成队伍',at,at);
  for(const who of ['chair','admin','captain']){
    const role=who,team=who==='captain'?'synthetic-team':null,hash=await digest(raw[who]);
    DB.native.prepare(`insert into people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at)
      values(?,?,?,?,1,1,1,?,NULL,NULL,?,?)`).run(ids[who],'合成'+who,role,team,hash,at,at);
    DB.native.prepare('insert into sessions(hash,person_id,epoch,expires_at,created_at) values(?,?,1,?,?)')
      .run(hash,ids[who],'2030-01-01T00:00:00.000Z',at);
  }
  const env={DB,OA_PUBLIC_ORIGIN:oa,PKC_POINTS_SHOP_ENABLED:'1',PKC_POINTS_SHOP_ADMIN_SECRET:secret,OA_MAIN_PUBLIC_KEY:publishable};
  const request=(path,{method='GET',who='chair',body,origin=oa}={})=>worker.fetch(new Request(oa+path,{
    method,headers:{...(who?{Cookie:'__Host-pkc_oa='+raw[who]}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...(origin?{Origin:origin}:{})},
    ...(body!==undefined?{body:JSON.stringify(body)}:{})
  }),env);
  return {DB,env,request};
}

test('points shop management is default-off, role-gated, same-origin and service-key bridged',async()=>{
  const f=await fixture(),original=globalThis.fetch,calls=[];let reply=()=>Response.json({});
  globalThis.fetch=async(url,init)=>{
    calls.push({url,headers:init.headers,body:JSON.parse(init.body)});
    return reply(calls.at(-1));
  };
  try{
    const disabled=await worker.fetch(new Request(oa+'/api/points-shop/dashboard',{headers:{Cookie:'__Host-pkc_oa='+raw.chair}}),{...f.env,PKC_POINTS_SHOP_ENABLED:'0'});
    assert.equal(disabled.status,404);assert.equal(calls.length,0);

    const captain=await f.request('/api/points-shop/dashboard',{who:'captain'});
    assert.equal(captain.status,403);assert.equal(calls.length,0);
    const cross=await f.request('/api/points-shop/settings',{method:'POST',body:{},origin:'https://foreign.invalid'});
    assert.equal(cross.status,403);assert.equal(calls.length,0);
    const method=await f.request('/api/points-shop/dashboard',{method:'POST',body:{}});
    assert.equal(method.status,405);assert.equal(calls.length,0);

    reply=()=>Response.json({server_time:'2026-12-28T00:00:00Z',settings:{store_enabled:false,state:'closed',version:1},products:[],orders:[],audits:[]});
    const chair=await f.request('/api/points-shop/dashboard');
    assert.equal(chair.status,200);
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,supabase+'/rest/v1/rpc/pkc_points_shop_manage_bridge_v1');
    assert.equal(calls[0].headers.apikey,publishable);
    assert.equal(calls[0].headers.Authorization,undefined);
    assert.equal(calls[0].headers['x-pkc-points-shop-admin'],secret);
    assert.deepEqual(calls[0].body,{p_action:'dashboard',p_payload:{status:null},p_actor_id:ids.chair,p_actor_label:'合成chair'});
    assert(!JSON.stringify(await chair.json()).includes(secret));
    assert.equal(f.DB.native.prepare('select count(*) n from audit').get().n,0,'dashboard itself does not create audit');

    reply=()=>Response.json({orders:[{id:validOrder,status:'pending_pickup'}]});
    const admin=await f.request('/api/points-shop/orders?status=pending_pickup',{who:'admin'});
    assert.equal(admin.status,200);
    assert.deepEqual((await admin.json()).orders.map(o=>o.status),['pending_pickup']);
    assert.deepEqual(calls.at(-1).body.p_payload,{status:'pending_pickup'});
    assert.equal((await f.request('/api/points-shop/orders?status=bad')).status,400);

    reply=()=>Response.json({store_enabled:true,state:'open',version:2});
    const settings=await f.request('/api/points-shop/settings',{method:'POST',body:{
      version:1,store_enabled:true,redemption_opens_at:null,redemption_closes_at:'2027-01-01T00:00:00.000Z'
    }});
    assert.equal(settings.status,200);
    assert.deepEqual(calls.at(-1).body,{
      p_action:'settings',p_payload:{version:1,store_enabled:true,redemption_opens_at:null,redemption_closes_at:'2027-01-01T00:00:00.000Z'},
      p_actor_id:ids.chair,p_actor_label:'合成chair'
    });

    reply=()=>Response.json({id:'c0000000-0000-4000-8000-000000000001',name_zh:'合成商品',version:1,state:'available'});
    const product=await f.request('/api/points-shop/product',{method:'POST',body:{
      name_zh:'合成商品',name_en:'Synthetic item',description_zh:'',description_en:'',image_url:'https://example.invalid/a.png',
      points_price:10,stock_total:2,stock_remaining:2,available_from:null,available_until:null,is_active:true
    }});
    assert.equal(product.status,200);
    assert.equal(calls.at(-1).body.p_payload.name_zh,'合成商品');
    assert.equal(calls.at(-1).body.p_actor_id,ids.chair);
    assert.equal((await f.request('/api/points-shop/product',{method:'POST',body:{name_zh:'x',name_en:'x',stock_total:1,stock_remaining:2,is_active:true}})).status,400);
    assert.equal(calls.at(-1).body.p_payload.name_zh,'合成商品','invalid body is rejected before upstream');

    const voucher='PKC1'+'A'.repeat(64);
    reply=()=>Response.json({ok:false,code:'invalid_voucher',message:'核销凭证无效'});
    const invalid=await f.request('/api/points-shop/verify',{method:'POST',body:{token:voucher}});
    assert.equal(invalid.status,404);
    assert.equal((await invalid.json()).message,'核销凭证无效。');
    assert.equal(calls.at(-1).body.p_payload.token,voucher);

    reply=()=>Response.json({ok:false,code:'already_used',message:'凭证已核销'});
    const used=await f.request('/api/points-shop/pickup',{method:'POST',body:{token:voucher}});
    assert.equal(used.status,409);
    assert.equal((await used.json()).error,'already_used');

    reply=()=>Response.json({ok:false,code:'rate_limited',message:'过于频繁'});
    const limited=await f.request('/api/points-shop/verify',{method:'POST',body:{token:voucher}});
    assert.equal(limited.status,429);
    assert(!JSON.stringify(await limited.json()).includes(voucher));

    reply=()=>Response.json({ok:true,order:{id:validOrder,status:'picked_up',picked_up_by_label:'合成chair'}});
    const picked=await f.request('/api/points-shop/pickup',{method:'POST',body:{token:voucher}});
    assert.equal(picked.status,200);
    assert.equal((await picked.json()).status,'picked_up');
    assert.equal(calls.at(-1).body.p_actor_id,ids.chair);

    const cancelId=crypto.randomUUID();
    reply=()=>Response.json({id:validOrder,status:'cancelled',refund_balance_after:100});
    const cancelled=await f.request('/api/points-shop/cancel',{method:'POST',body:{order_id:validOrder,reason:'合成取消',request_id:cancelId}});
    assert.equal(cancelled.status,200);
    assert.deepEqual(calls.at(-1).body,{
      p_action:'cancel',p_payload:{order_id:validOrder,reason:'合成取消',request_id:cancelId},p_actor_id:ids.chair,p_actor_label:'合成chair'
    });
    const before=calls.length;
    assert.equal((await f.request('/api/points-shop/cancel',{method:'POST',body:{order_id:'bad',reason:'x',request_id:cancelId}})).status,400);
    assert.equal(calls.length,before);

    reply=()=>new Response('not JSON',{status:200});
    assert.equal((await f.request('/api/points-shop/settings',{method:'POST',body:{version:1,store_enabled:true}})).status,503);
    reply=()=>Response.json({unknown:true});
    assert.equal((await f.request('/api/points-shop/verify',{method:'POST',body:{token:voucher}})).status,503);
    const count=calls.length;
    const legacyOnly=await worker.fetch(new Request(oa+'/api/points-shop/dashboard',{headers:{Cookie:'__Host-pkc_oa='+raw.chair}}),{...f.env,PKC_POINTS_SHOP_ADMIN_SECRET:undefined,PKC_POINTS_SHOP_ADMIN_KEY:'legacy-synthetic-service-role'});
    assert.equal(legacyOnly.status,503);assert.equal(calls.length,count,'never fall back to broad service-role key');
    const stale=await f.request('/api/points-shop/dashboard?status=bad');
    assert.equal(stale.status,400);assert.equal(calls.length,count);
    globalThis.fetch=async()=>{throw new Error('network details must not escape')};
    const unavailable=await f.request('/api/points-shop/dashboard');
    assert.equal(unavailable.status,503);
    assert(!JSON.stringify(await unavailable.json()).includes('network details'));
  }finally{globalThis.fetch=original;}
});

test('points-shop bridge rejects redirects before reading body or following credentials',async()=>{
 const f=await fixture(),original=globalThis.fetch;let calls=0,reads=0;
 globalThis.fetch=async(url,init)=>{
  calls++;assert.equal(url,supabase+'/rest/v1/rpc/pkc_points_shop_manage_bridge_v1');assert.equal(init.redirect,'manual');
  const result=new Response(JSON.stringify({ok:true,order:{id:validOrder,status:'picked_up'}}),{status:302,headers:{Location:'https://foreign.invalid/steal'}});
  result.text=async()=>{reads++;throw Error('unexpected body read');};return result;
 };
 try{const r=await f.request('/api/points-shop/pickup',{method:'POST',body:{token:'PKC1'+'A'.repeat(64)}});assert.equal(r.status,503);assert.equal(calls,1);assert.equal(reads,0);assert(!JSON.stringify(await r.json()).includes('picked_up'));}finally{globalThis.fetch=original;}
});
