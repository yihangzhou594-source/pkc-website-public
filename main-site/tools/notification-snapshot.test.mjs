import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
const dir=new URL('../site/season2027/',import.meta.url);
const source=readFileSync(new URL('notifications.js',dir),'utf8').replace(/^import .*;\s*/gm,'');
const helperPath=new URL('notification-state.js',dir),helper=existsSync(helperPath)?readFileSync(helperPath,'utf8').replace(/\bexport\s+/g,''):'';
const node=()=>({children:[],textContent:'',hidden:false,append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x},setAttribute(){},addEventListener(){},querySelector(){return null;}});
const text=n=>[n.textContent,...n.children.map(text)].join('\n');
test('a malformed successful notification response must not be interpreted as an empty verified inbox',async()=>{
 const root=node(),document={documentElement:{lang:'zh'},getElementById:()=>root,createElement:node,addEventListener(){}};
 const context=vm.createContext({document,window:{addEventListener(){},pkcLanguage:{get:()=> 'zh'}},sessionSnapshot:async()=>({state:'authenticated',session:{user:{id:'same'},access_token:'synthetic'}}),AbortController,AbortSignal,SESSION_KEY:'fixture',fetch:async()=>({ok:true,status:200,json:async()=>({items:null,unread:0,action_count:0})}),setTimeout,clearTimeout,queueMicrotask,Intl,Date});
 vm.runInContext(helper+'\n'+source,context);
 await new Promise(r=>setImmediate(r));
 assert.match(text(root),/暂时无法读取通知/);assert.doesNotMatch(text(root),/暂无待办或通知/);
});
test('snapshot matches current public service shape, accepts explicit null and legacy timestamp formats, strips extras and rejects partial/mis-scoped data',async()=>{
 const {validateNotificationSnapshot:validate,retainAuthorizedRows:retain,validateNotificationReceipt:receipt}=await import('../site/season2027/notification-state.js');
 const a={key:'a'.repeat(64),kind:'team_create',action:true,section:'registration',time:null,seen_at:null},b={key:'b'.repeat(64),kind:'permission',action:false,section:'office',time:'2027-01-01T04:00+08:00',seen_at:'2027-01-01 04:00:00Z'};
 const snap=items=>({items,unread:items.filter(x=>x.seen_at===null).length,action_count:items.filter(x=>x.action).length});
 assert.deepEqual(validate(snap([{...a,extra:'never retain'},b])),[a,b]);assert.deepEqual(validate(snap([])),[]);
 for(const malformed of [{...a,key:'short'},{...a,time:'invalid'},{...a,action:'true'},{...a,section:'documents'},{...a,kind:['team_create']},{...a,seen_at:undefined}])assert.throws(()=>validate(snap([malformed])));
 assert.throws(()=>validate(snap([a,a])));assert.throws(()=>validate({...snap([a]),unread:0}));assert.throws(()=>validate({...snap([a]),action_count:0}));
 const next={...a,action:false},fresh={...b,key:'c'.repeat(64)};
 assert.deepEqual(retain([a,b],[next,fresh]),{rows:[next],revoked:true});
 assert.deepEqual(retain([a],[a,fresh]),{rows:[a],revoked:false});
 assert.throws(()=>retain([a],[{...a,kind:'registration_returned'}]));
 assert.equal(receipt({seen_at:b.seen_at}),b.seen_at);for(const bad of [null,{}, {seen_at:'never'}, {seen_at:null}])assert.throws(()=>receipt(bad));
});