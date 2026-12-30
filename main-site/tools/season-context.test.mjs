import test from 'node:test';import assert from 'node:assert/strict';
import {LEGACY_SCOPE,matchesSeasonScope,validatePublicSeasonContext,fetchPublicSeasonScope,requireScopedPrivateRead} from '../site/season-context.js';
const context=(id='2027-autumn',active='2027-autumn',state='active')=>({id,active_season_id:active,lifecycle_state:state,context_revision:6,revision:2,archived:state==='archived',registration_open:false,full:false,capacity:20,closes_at:'2027-09-01T12:00:00+08:00',schedule_public:false,matches:[],rules:'hidden',announcement:''});
test('old explicit route never adopts another season or an initialized draft',()=>{
 assert(matchesSeasonScope({id:'2027-spring',archived:false},LEGACY_SCOPE));assert(!matchesSeasonScope({id:'2027-autumn'},LEGACY_SCOPE));
 assert(!matchesSeasonScope({...context('2027-spring','2027-autumn','draft'),archived:false},LEGACY_SCOPE));
 assert(matchesSeasonScope(context('2027-spring','2027-autumn','archived'),LEGACY_SCOPE));
 assert(!matchesSeasonScope({...context('2027-spring','2027-autumn','archived'),archived:false},LEGACY_SCOPE));
 assert(!matchesSeasonScope({id:'2027-spring',lifecycle_state:'active'},LEGACY_SCOPE));
 assert(!matchesSeasonScope({season:'2027-autumn'},LEGACY_SCOPE,'season'));
});
test('generic context checks requested ID, active marker and revision; no legacy fallback',()=>{
 const active=validatePublicSeasonContext(context());assert.equal(active.id,'2027-autumn');assert.equal(active.readOnly,true);assert.equal(active.registrationOpen,false);
 const old=validatePublicSeasonContext(context('2027-spring','2027-autumn','archived'),{requestedSeason:'2027-spring'});assert(old.archived);
 for(const invalid of [context('2027-spring','2027-autumn','archived'),context('2027-autumn','2027-spring','active'),context('2027-autumn','2027-autumn','draft'),{id:'2027-autumn'},{...context(),context_revision:0},{...context(),schedule_public:false,matches:[{}]},{...context(),registration_open:true,full:true},{...context(),closes_at:'tomorrow'}])assert.throws(()=>validatePublicSeasonContext(invalid));
 assert.throws(()=>validatePublicSeasonContext(context(),{requestedSeason:'2027-spring'}));
 const same={season:'2027-autumn',active_season_id:'2027-autumn',lifecycle_state:'active',context_revision:6};assert.equal(requireScopedPrivateRead(same,active),same);
 for(const bad of [{...same,season:'2027-spring'},{...same,context_revision:7},{...same,lifecycle_state:'draft'},{season:'2027-autumn'}])assert.throws(()=>requireScopedPrivateRead(bad,active));
 assert.throws(()=>requireScopedPrivateRead({...same,season:'2027-spring'},old));
});
test('request uses pinned origin, no redirects, explicit scope; unavailable never falls back',async()=>{
 let count=0;const fetcher=async(url,options)=>{count++;assert.equal(new URL(url).origin,'https://oa.pkc.example.invalid');assert.equal(new URL(url).searchParams.get('season'),'2027-spring');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');return {ok:true,json:async()=>context('2027-spring','2027-autumn','archived')};};
 assert.equal((await fetchPublicSeasonScope({requestedSeason:'2027-spring',fetcher})).id,'2027-spring');assert.equal(count,1);
 await assert.rejects(fetchPublicSeasonScope({requestedSeason:'../2027-autumn',fetcher}));assert.equal(count,1);
 await assert.rejects(fetchPublicSeasonScope({fetcher:async()=>({ok:false})}));await assert.rejects(fetchPublicSeasonScope({fetcher:async()=>({ok:true,json:async()=>({id:'2027-spring'})})}));
});
