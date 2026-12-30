import {err} from './common.mjs';
import {maxCardBytes} from './card-png.mjs';

async function smallBody(request,limit){
 if(Number(request.headers.get('content-length'))>limit)throw err('请求过大。',413);
 if(!request.body)throw err('缺少请求内容。',400);
 const reader=request.body.getReader(),chunks=[];
 let size=0;
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;reader.cancel().catch(()=>{});},10000);
 try{
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   size+=value.length;
   if(size>limit){await reader.cancel();throw err('请求过大。',413);}
   chunks.push(value);
  }
 }finally{clearTimeout(timer);reader.releaseLock();}
 if(timedOut)throw err('请求上传超时，请重新提交。',408);
 return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
async function jsonBody(request){
 if(request.headers.get('content-type')!=='application/json')throw err('需要 JSON 请求。',415);
 let value;
 try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await smallBody(request,4096)));}
 catch(error){if(error?.status)throw error;throw err('请求格式不正确。',400);}
 if(!value||typeof value!=='object'||Array.isArray(value))throw err('请求格式不正确。',400);
 return value;
}
async function uploadInput(request){
 const type=request.headers.get('content-type')||'';
 if(type==='image/png')return request;
 if(!type.startsWith('multipart/form-data; boundary=')||type.length>180)throw err('请上传 PNG 图片。',415);
 const bytes=await smallBody(request,maxCardBytes+8192);
 let data;
 try{data=await new Response(bytes,{headers:{'Content-Type':type}}).formData();}
 catch{throw err('上传格式不正确。',400);}
 const entries=[...data.entries()];
 if(entries.length!==1||entries[0][0]!=='card'||!(entries[0][1] instanceof File))throw err('请仅选择一张证件图片。',400);
 const file=entries[0][1];
 if(!/\.png$/i.test(file.name)||file.type!=='image/png')throw err('请上传 PNG 图片。',415);
 if(file.size>maxCardBytes)throw err('证件图片最多 2 MB。',413);
 // Discard the original filename. Keep the authenticated request metadata.
 const headers=new Headers(request.headers);
 headers.set('content-type','image/png');
 headers.set('content-length',String(file.size));
 return new Request(request.url,{method:'POST',headers,body:file});
}
const MAIN_ORIGIN='https://pkc.example.invalid';
const APPLICANT_ACTIONS=new Set(['reserve','upload','status','self-preview']);
export async function cardHttp(request,service,origin){
 const url=new URL(request.url),requestOrigin=request.headers.get('Origin');
 const parts=url.pathname.split('/');
 const action=parts.length===4&&parts[1]==='api'&&parts[2]==='cards'?parts[3]:null;
 if(url.origin!==origin||!action)throw err('请求来源不符。',403);
 const fromMain=requestOrigin===MAIN_ORIGIN&&APPLICANT_ACTIONS.has(action);
 if(requestOrigin!==origin&&!fromMain)throw err('请求来源不符。',403);
 const cors=fromMain?{'Access-Control-Allow-Origin':MAIN_ORIGIN,Vary:'Origin'}:{};
 if(request.method==='OPTIONS'){
  if(!fromMain)throw err('请求方法不受支持。',405);
  return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Card-Case, X-Card-Nonce','Access-Control-Max-Age':'600','Cache-Control':'no-store'}});
 }
 if(request.method!=='POST')throw err('请求不支持。',404);
 let value;
 switch(action){
  case 'reserve':value=await service.reserve(request);break;
  case 'upload':{
   value=await service.upload(request,request.headers.get('X-Card-Case'),request.headers.get('X-Card-Nonce'),uploadInput);break;
  }
  case 'review':{const {caseId}=await jsonBody(request);return service.read(request,caseId);}
  case 'review-bundle':{const input=await jsonBody(request);if(Object.keys(input).length!==1||!Object.hasOwn(input,'caseId'))throw err('请求字段无效。',400);return service.reviewBundle(request,input.caseId);}
  case 'workflow':value=await service.workflow(request,await jsonBody(request));break;
  case 'details':{const input=await jsonBody(request);if(Object.keys(input).length!==1||!Object.hasOwn(input,'caseId'))throw err('请求字段无效。',400);value=await service.details(request,input.caseId);break;}
  case 'decision':{const {caseId,result,reason}=await jsonBody(request);value=await service.decision(request,caseId,result,reason);break;}
  case 'queue':{const input=await jsonBody(request);if(Object.keys(input).some(key=>key!=='page'))throw err('请求字段无效。',400);value=await service.queue(request,input.page===undefined?0:input.page);break;}
  case 'status':value=await service.status(request);break;
  case 'self-preview':{
   if(!fromMain)throw err('请求来源不符。',403);
   const input=await jsonBody(request);
   if(Object.keys(input).length!==1||!Object.hasOwn(input,'application_version'))throw err('请求字段无效。',400);
   const result=await service.selfPreview(request,input.application_version);
   const headers=new Headers(result.headers);for(const [key,v] of Object.entries(cors))headers.set(key,v);
   return new Response(result.body,{status:result.status,headers});
  }
  case 'operators':{const input=await jsonBody(request);if(Object.keys(input).length)throw err('请求字段无效。',400);value=await service.operators(request);break;}
  case 'grant':{const {target,enabled}=await jsonBody(request);value=await service.grant(request,target,enabled);break;}
  default:throw err('请求不受支持。',404);
 }
 return Response.json(value,{headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff',...cors}});
}

