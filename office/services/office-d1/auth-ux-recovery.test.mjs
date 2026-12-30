import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
const fragment=source.slice(source.indexOf('async function switchIdentity(){'),source.indexOf('function updateChrome(){'));
const mockNode=()=>({inert:false,children:[],append(...children){this.children.push(...children)},replaceChildren(...children){this.children=children},setAttribute(){},focus(){},isConnected:true});
test('uncertain role mutation and failed dashboard read must not keep the old role actionable; explicit read recovers',async()=>{
 let writes=0,reads=0,fail=true,actualRole='captain',override=null;
 const events=[],view=mockNode(),identity=mockNode(),account=mockNode(),nav=mockNode();
 let ctx;
 const request=async(path,body)=>{if(path==='/api/auth/identity'){writes++;assert.deepEqual(JSON.parse(JSON.stringify(body)),{identity:'admin'});actualRole='admin';return {ok:true};}
  if(path==='/api/dashboard'){reads++;if(fail)throw Object.assign(new Error('unavailable'),{status:503});return {user:override||{id:'same',role:actualRole,active_identity:'admin',dual:true,enabled:true,version:1},mainLinked:true};}
  throw Error(path);};
 const sandbox={busy:false,data:{user:{id:'same',role:'captain',active_identity:'player'},mainLinked:true},current:'documents',workspaceGeneration:0,renewGeneration:0,renewProofUntil:0,mainAccessToken:null,roles:{captain:'Captain',admin:'Admin'},view,identity,account,nav,document:{cookie:'',body:mockNode()},location:{assign(){throw Error('unexpected navigation')}},
 api:request,rawApi:request,notify:(...args)=>events.push(args),feedbackText:zh=>zh,showError:e=>events.push(['error',e.message]),navItems:()=>[['home'],['documents']],show:(target)=>{ctx.current=target;events.push(['show',target]);},renderLogin(){ctx.data=null;events.push(['login']);},releaseReview(){},clearSession(){ctx.workspaceGeneration++;ctx.renewGeneration++;ctx.data=null;ctx.current='home';for(const node of [view,identity,account,nav])node.replaceChildren();},title:(heading,desc)=>events.push(['title',heading,desc]),panel:()=>view,button:(label,fn)=>({label,fn}),make:()=>mockNode(),closeSidebarDrawer(){},sessionExpired(){ctx.data=null;events.push(['login']);}};
 ctx=vm.createContext(sandbox);
 await vm.runInContext(fragment+'\nswitchIdentity()',ctx);
 assert.equal(writes,1);assert.equal(ctx.data,null,'unverified workspace must not keep the former user/role data');assert.equal(reads,1);
 const retry=view.children.find(x=>x.label==='重新核对身份');assert(retry);fail=false;await retry.fn();assert.equal(writes,1);assert.equal(ctx.data.user.role,'admin');
 // Repeat on the restored dual account; permission is independently revoked
 // while the server outcome is being checked. Only exact same-ID authority can
 // restore a reduced nondual workspace. A malformed dual role is not enough.
 ctx.data={user:{id:'same',role:'captain',active_identity:'player',dual:true},mainLinked:true};fail=true;
 await vm.runInContext('switchIdentity()',ctx);assert.equal(ctx.data,null);const retry2=view.children.find(x=>x.label==='重新核对身份');assert(retry2);fail=false;
 override={id:'same',role:'captain',dual:true,enabled:true,version:2};await retry2.fn();assert.equal(ctx.data,null,'malformed dual missing active identity stays blocked');
 override={id:'same',role:'captain',team_id:'team',enabled:true,version:2};await retry2.fn();assert.equal(writes,2);assert(ctx.data,'exact same-account nondual role must recover');assert.equal(ctx.data.user.role,'captain');assert.match(events.at(-1)[0],/权限已变化/);
 // Different verified subject must not replace prior account automatically.
 ctx.data={user:{id:'same',role:'captain',active_identity:'player',dual:true},mainLinked:true};fail=true;
 await vm.runInContext('switchIdentity()',ctx);const retry3=view.children.find(x=>x.label==='重新核对身份');fail=false;override={id:'other',role:'captain',team_id:'team',enabled:true,version:1};await retry3.fn();assert.equal(ctx.data,null);assert.equal(writes,3);assert.deepEqual(events.at(-1),['login']);
});