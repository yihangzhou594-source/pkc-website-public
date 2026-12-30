import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {googleSignIn,linkGoogle} from '../site/account-google.js';

const location={origin:'https://pkc.example.invalid'};
const existing={id:'synthetic-legacy',email:'3030000001@accounts.legacy.pkc.example.invalid',is_anonymous:false};
test('Google sign-in uses minimum scopes and same-origin callback',async()=>{
 let called;
 const auth={getSession:async()=>({data:{session:null}}),signInWithOAuth:async options=>{called=options;return {data:{}};}};
 await googleSignIn(auth,location);
 assert.deepEqual(called,{provider:'google',options:{redirectTo:'https://pkc.example.invalid/login',
 scopes:'openid email profile',queryParams:{prompt:'select_account'}}});
 auth.getSession=async()=>({data:{session:{user:existing}}});
 await assert.rejects(googleSignIn(auth,location),/绑定/);
});
test('Google linking requires fresh proof for original UUID and an unchanged primary session',async()=>{
 let links=0,next=existing,verified=existing,redirects=0,changeDuringLink=false;
 const auth={getUser:async()=>({data:{user:next}}),linkIdentity:async()=>assert.fail('primary session must not initiate identity link')};
 const linkAuth={signInWithPassword:async({email,password})=>{assert.equal(email,existing.email);assert.equal(password,'synthetic-password');return {data:{user:verified,session:{user:verified,access_token:'proof-a'}}};},
  linkIdentity:async options=>{links++;assert.equal(options.provider,'google');assert.equal(options.options.skipBrowserRedirect,true);if(changeDuringLink)next={...existing,id:'other'};return {data:{url:'https://accounts.google.com/authorize',flowId:'demo'}};}};

 const args={auth,location:{...location,assign:()=>redirects++},expected:existing.id,password:'synthetic-password',reauth:linkAuth,createLinkAuth:()=>linkAuth};
 verified={...existing,id:'other'};
 await assert.rejects(linkGoogle(args),/密码/);
 verified=existing;
 next={...existing,id:'other'};
 await assert.rejects(linkGoogle(args),/原有/);
 next=existing;
 assert.equal(links,0);
 await linkGoogle(args);
 assert.equal(links,1);
 assert.equal(redirects,1);
 changeDuringLink=true;
 await assert.rejects(linkGoogle(args),/登录状态已变化/);
 assert.equal(redirects,1,'switching account while link authorization is pending prevents navigation');
 next=existing;changeDuringLink=false;
 linkAuth.linkIdentity=async()=>({error:{message:'provider conflict'}});
 await assert.rejects(linkGoogle(args),/其他账号/);
});


test('legacy password recovery endpoint is absent from the released account bundle',()=>{
 const bundle=readFileSync(new URL('../site/_next/static/chunks/0kzfny-dwz~9x.js',import.meta.url),'utf8');
 assert(!bundle.includes('reset_uid_password'));assert.match(bundle,/联系工作人员找回密码/);assert.match(bundle,/Contact staff to recover your password/);
});
