const el=id=>document.getElementById(id);
let activeCase,objectURL,epoch=0;
const message=text=>{el('card-status').textContent=text;};
async function post(path,data,headers={}){
 const actor=el('role').value;
 const response=await fetch(path,{method:'POST',cache:'no-store',headers:{'X-Demo-Actor':actor,
  ...(data instanceof FormData?{}:{'Content-Type':'application/json'}),...headers},
  body:data instanceof FormData?data:JSON.stringify(data)});
 if(!response.ok){let detail;try{detail=(await response.json()).message;}catch{}
  throw Error(detail||'未能办理。请核对权限或当前版本。');
 }
 return response;
}
function hideCard(){
 if(objectURL){URL.revokeObjectURL(objectURL);objectURL=undefined;}
 el('card-image').removeAttribute('src');el('card-image').hidden=true;
 el('approve').disabled=true;el('return').disabled=true;
}
function update(){
 epoch++;hideCard();message('');
 const role=el('role').value;
 el('upload-area').hidden=role!=='player';
 el('review-area').hidden=role==='player';
 el('chair-area').hidden=role!=='chair';
}
function act(id,fn){
 const button=el(id);button.addEventListener('click',async ()=>{
  if(button.disabled)return;
  button.disabled=true;
  try{await fn();}catch(error){message(error.message);}
  finally{button.disabled=false;}
 });
}
el('role').addEventListener('change',update);
el('uploader').addEventListener('submit',async event=>{
 event.preventDefault();
 const button=event.submitter;
 if(button.disabled)return;
 button.disabled=true;
 el('role').disabled=true;
 try{
  await post('/demo/consent',{picsVersion:'demo-pics-v1',cardVersion:'demo-card-v1',pics:el('pics').checked,card:el('consent').checked});
  const ticket=await (await post('/api/cards/reserve',{})).json();
  const body=new FormData();body.append('card',el('file').files[0]);
  const result=await (await post('/api/cards/upload',body,{'X-Card-Case':ticket.caseId,'X-Card-Nonce':ticket.nonce})).json();
  activeCase=result.caseId;
  el('uploader').reset();
  message('合成证件已上传，等待获授权人员核验。');
 }catch(error){message(error.message);}
 finally{button.disabled=false;el('role').disabled=false;}
});
act('view-card',async ()=>{
 hideCard();
 if(!activeCase)throw Error('请先以演练申请人身份上传合成证件。');
 const snapshot=epoch;
 const response=await post('/api/cards/review',{caseId:activeCase}),blob=await response.blob();
 if(snapshot!==epoch)return;
 objectURL=URL.createObjectURL(blob);el('card-image').src=objectURL;el('card-image').hidden=false;
 el('approve').disabled=false;el('return').disabled=false;message('查看已记录至访问审计。');
});
for(const [id,result] of [['approve','approved'],['return','returned']])act(id,async ()=>{
 if(!activeCase||el('card-image').hidden)throw Error('请先查看本版证件。');
 await post('/api/cards/decision',{caseId:activeCase,result,reason:el('return-reason').value});
 hideCard();
 message(result==='approved'?'合成证件核验通过。':'已记录退回补充。');
});
for(const [id,enabled] of [['grant',true],['revoke',false]])act(id,async ()=>{
 const {admin}=await (await post('/demo/context',{})).json();
 await post('/api/cards/grant',{target:admin,enabled});
 message(enabled?'管理员已获证件核验授权。':'管理员证件核验授权已撤销。');
});
act('purge',async ()=>{
 hideCard();
 const result=await (await post('/demo/end',{})).json();
 message('已核实删除 '+(result.removed+result.orphans)+' 份合成证件。待重试 '+(result.failed+result.orphanErrors)+' 项。');
});
update();

