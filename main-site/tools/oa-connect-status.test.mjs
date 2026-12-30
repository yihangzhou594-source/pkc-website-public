import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {requestTimeout} from '../site/request-timeout.js';
const source=readFileSync(new URL('../site/oa-connect.js',import.meta.url),'utf8').replace(/^import .*;\s*/gm,'');
test('OA connection status distinguishes invalid identity, authorization, rate limit and transport without redirect loops',async()=>{
 for(const [code,copy] of [[401,'官网登录状态未能通过核对'],[403,'当前账号未获工作台授权，或连接已过期'],[429,'连接请求过于频繁'],[503,'暂时无法连接工作台']]){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:true,href:'',querySelector(){return node(id+' a');},setAttribute(name,v){this[name]=v;}});return nodes.get(id);};
  let calls=0;const ctx=vm.createContext({URLSearchParams,URL,AbortSignal,requestTimeout,SESSION_KEY:'fixture',sessionSnapshot:async()=>({state:'authenticated',session:{access_token:'aa.bb.cc',user:{id:'same'}}}),window:{top:null,self:null,addEventListener(){},pkcLanguage:{get:()=> 'zh'}},document:{querySelector:node},localStorage:{getItem:()=>JSON.stringify({user:{id:'same'}})},location:{origin:'https://pkc.example.invalid',search:'?state='+'a'.repeat(64),pathname:'/oa-connect',replace(){throw Error('unexpected redirect');}},history:{replaceState(){}},fetch:async()=>{calls++;return {status:code,ok:false};}});
  await vm.runInContext(source,ctx);
  assert.equal(calls,1);assert.match(node('#oa-status').textContent,new RegExp(copy));assert.equal(node('#oa-retry').hidden,false);
  if(code===401){assert.equal(node('#oa-login').hidden,false);assert.equal(node('#oa-login a').getAttribute?.('href')||node('#oa-login a').href,'/login');}
  if(code===403)assert.equal(node('#oa-registration').hidden,false);
 }
});