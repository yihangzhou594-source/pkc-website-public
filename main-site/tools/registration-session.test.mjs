import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {pages,aliases,default as worker,prefix} from './pkc-public-html-worker.mjs';
const read=(p)=>readFileSync(new URL('../site/'+p,import.meta.url),'utf8');
test('registration uses the pinned official browser authentication SDK',()=>{
 const vendor=readFileSync(new URL('../site/season2027/vendor/supabase-2.112.0.js',import.meta.url));
 assert.equal(createHash('sha256').update(vendor).digest('hex'),'eb7564b09d311fd7b0375a7c0dc687a4c7c8ca9eda22c7823285fe86cfb21601');
 assert.match(read('season2027/vendor/LICENSE.supabase.txt'),/MIT License/);
 assert.match(read('season2027/main-session.js'),/a\.getSession\(\)/);
 assert.match(read('season2027/main-session.js'),/a\.getUser\(s\.access_token\)/);
 assert.doesNotMatch(read('season2027/my-registration.js'),/JSON\.parse\(localStorage\.getItem\(SESSION_KEY\)\)/);
});
test('registration and current season routes resolve explicitly',async()=>{
 assert.equal(pages['/season2027/my-registration'],'season2027/my-registration.html');
 assert.equal(pages['/predictions'],'season2027/predictions.html');
 assert.equal(pages['/data'],'season2027/data.html');
 for(const p of ['/my-registration','/season2027/my-registration.html','/season2027/predictions','/season2027/data']){
  const response=await worker.fetch(new Request('https://synthetic.invalid'+p,{headers:{accept:'text/html'}}),{ASSETS:{fetch(){throw Error('aliases must not hit storage')}}});
  assert.equal(response.status,302);assert.equal(new URL(response.headers.get('location')).pathname,aliases[p]);
 }
 const response=await worker.fetch(new Request('https://synthetic.invalid/season2027/my-registration',{headers:{accept:'text/html'}}),{ASSETS:{fetch(req){assert.equal(new URL(req.url).pathname,prefix+'season2027/my-registration');return new Response(read('season2027/my-registration.html'),{headers:{'Content-Type':'text/html'}})}}});
 assert.equal(response.status,200);assert.match(await response.text(),/registration-center/);
});
test('OA bridge keeps state validation and only permits exact auth and office origins',()=>{
 const html=read('oa-connect.html'),script=read('oa-connect.js');
 assert.match(html,/connect-src https:\/\/oa\.pkchku\.com https:\/\/example-project\.supabase\.co;/);
 assert.match(script,/states\.size!==1/);assert.match(script,/await sessionSnapshot\(\)/);
 assert.match(script,/redirect!==officeOrigin\+'\/\?view='\+view/);
 assert.match(read('registration-return.js'),/target='\/season2027\/my-registration'/);
 assert.match(read('registration-return.js'),/location\.replace\(target\)/);
});