import test from 'node:test';
import assert from 'node:assert/strict';
import {googleLinkReview} from './google-link-review.mjs';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),actor={role:'chair',team_id:null,subject:id(1),id:'chair',epoch:1,version:1,session_hash:'synthetic'};
const fixture={request_id:id(20),source_subject:id(2),target_subject:id(3),requested_at:'2026-12-29T12:00:00Z',confirmed_at:'2026-12-29T12:01:00Z',expires_at:'2026-12-30T12:01:00Z',state:'awaiting_staff_review',blockers:['manual_inventory_required']};
test('read-only queue: exact dedicated credential, chair only, both-account recusal, no browser UUIDs, stale grant and malformed upstream rejected',async()=>{
 let active=true,mode='good',calls=0;const old=globalThis.fetch;
 const DB={prepare:()=>({bind:()=>({first:async()=>active?{ok:1}:null})})};
 const env={DB,OA_GOOGLE_LINK_REVIEW_ENABLED:'1',OA_GOOGLE_LINK_REVIEW_KEY:'b'.repeat(64),OA_MAIN_PUBLIC_KEY:'synthetic'};
 globalThis.fetch=async(url,opts)=>{calls++;assert.equal(url,'https://example-project.supabase.invalid/rest/v1/rpc/pkc_oa_google_link_queue_v1');assert.equal(opts.headers['x-pkc-google-link-review'],'b'.repeat(64));assert.equal(opts.headers['x-pkc-control'],undefined);assert.equal(opts.redirect,'manual');assert.equal(opts.body,'{}');
  if(mode==='revoked')active=false;
  return Response.json({requests:mode==='bad'?[{...fixture,provider_fingerprint:'private'}]:[fixture,{...fixture,request_id:id(21),source_subject:id(1)},{...fixture,request_id:id(22),target_subject:id(1)}]});
 };
 try{
  await assert.rejects(googleLinkReview({...env,OA_GOOGLE_LINK_REVIEW_ENABLED:'0'},actor),{status:404});
  await assert.rejects(googleLinkReview(env,{...actor,role:'admin'}),{status:403});
  await assert.rejects(googleLinkReview(env,{...actor,subject:null}),{status:403});assert.equal(calls,0);
  const v=await googleLinkReview(env,actor);assert.deepEqual(v,{requests:[{request_id:id(20),requested_at:fixture.requested_at,confirmed_at:fixture.confirmed_at,expires_at:fixture.expires_at,state:fixture.state,blockers:fixture.blockers}]});
  assert(!JSON.stringify(v).includes(id(2)));assert(!JSON.stringify(v).includes(id(3)));
  mode='bad';await assert.rejects(googleLinkReview(env,actor),{status:503});
  mode='revoked';await assert.rejects(googleLinkReview(env,actor),{status:401});
 }finally{globalThis.fetch=old;}
});
