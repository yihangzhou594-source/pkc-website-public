// This module is served by the authenticated Worker, not as a public asset.
export async function hashBytes(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');}
export async function preparePilotArchive(file, expectedSize, expectedHash){
  if(file.size!==expectedSize||!/^[a-f0-9]{64}$/.test(expectedHash))throw Error('Archive size or previously downloaded digest does not match');
  const source=await file.arrayBuffer();if(await hashBytes(source)!==expectedHash)throw Error('Archive SHA-256 does not match the download');
  const record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(source));
  const names=['top','jungle','mid','bottom','support','overview'];
  if(!Number.isFinite(Date.parse(record.publishedAt))||!record.images||Object.keys(record.images).length!==6||names.some(n=>typeof record.images[n]!=='string'))throw Error('Invalid original bundle');
  const images=[];
  for(const name of names){
    const value=record.images[name];if(!/^[A-Za-z0-9+/]+={0,2}$/.test(value)||value.length>16*1024*1024)throw Error('Invalid encoded image: '+name);
    const raw=Uint8Array.from(atob(value),c=>c.charCodeAt(0));if(raw.length<33||raw.length>12*1024*1024)throw Error('Invalid image size: '+name);
    const hex=a=>Array.from(a,v=>v.toString(16).padStart(2,'0')).join('');
    const view=new DataView(raw.buffer);
    if(hex(raw.subarray(0,8))!=='89504e470d0a1a0a'||view.getUint32(8)!==13||String.fromCharCode(...raw.subarray(12,16))!=='IHDR'||hex(raw.subarray(-12))!=='0000000049454e44ae426082')throw Error('Invalid PNG: '+name);
    const width=view.getUint32(16),height=view.getUint32(20);if(!width||!height||width>4096||height>4096)throw Error('Invalid image dimensions: '+name);
    images.push({name,blob:new Blob([raw],{type:'image/png'}),descriptor:{sha256:await hashBytes(raw),bytes:raw.length,width,height,contentType:'image/png'}});
  }
  return {images,publishedAt:new Date(record.publishedAt).toISOString(),legacySourceSha256:expectedHash};
}
export async function migratePilotArchive(prepared,api,request,progress=()=>{}){
  const json=async(path,options={})=>{const r=await request(api+'/'+path,{cache:'no-store',credentials:'same-origin',...options});if(!r.ok)throw Error('Migration HTTP '+r.status+' at '+path);return r.json();};
  const exact=(got,want)=>['sha256','bytes','width','height','contentType'].every(k=>got?.[k]===want[k]);
  const same=index=>index?.source==='r2'&&index.legacySourceSha256===prepared.legacySourceSha256&&index.publishedAt===prepared.publishedAt&&Array.isArray(index.charts)&&index.charts.length===6&&prepared.images.every(i=>exact(index.charts.find(c=>c.name===i.name)?.png,i.descriptor));
  let current=await json('manifest');
  if(current.revision!==0){if(!same(current))throw Error('Different published manifest exists. No overwrite.');}
  else {
    const charts=[];
    for(const i of prepared.images){progress('上传 '+i.name);const d=await json(i.name+'.png',{method:'PUT',headers:{'Content-Type':'image/png'},body:i.blob});if(!exact(d,i.descriptor))throw Error('Stage checksum mismatch: '+i.name);charts.push({name:i.name,png:d});}
    current=await json('manifest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:0,charts,migration:{publishedAt:prepared.publishedAt,legacySourceSha256:prepared.legacySourceSha256}})});
    if(!same(current))throw Error('Published manifest differs');
  }
  for(const i of prepared.images){progress('校验 '+i.name);const r=await request(api+'/'+i.name+'.png',{cache:'no-store',credentials:'same-origin'});if(!r.ok||r.headers.get('Content-Type')!=='image/png')throw Error('Remote PNG unavailable: '+i.name);const bytes=await r.arrayBuffer();if(bytes.byteLength!==i.descriptor.bytes||await hashBytes(bytes)!==i.descriptor.sha256)throw Error('Remote byte mismatch: '+i.name);}
  return {verified:true,seriesId:'nb24ulp',gameId:'mw7bqpj',legacySourceSha256:prepared.legacySourceSha256,revision:current.revision,verifiedAt:new Date().toISOString(),charts:prepared.images.map(i=>({name:i.name,...i.descriptor}))};
}
function ui(){
  const size=19501682,api='/api/game-charts/v2/nb24ulp/mw7bqpj',source='/api/game-charts/v2/pilot/source',key='pkc-chart-pilot-source-v1';
  const $=id=>document.getElementById(id),status=$('status'),download=$('download'),upload=$('upload'),file=$('archive'),confirm=$('confirm');
  const report=s=>{status.textContent=s;};
  const save=(blob,name)=>{const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000);};
  const update=()=>{upload.disabled=!(file.files.length===1&&confirm.checked&&sessionStorage.getItem(key));};
  file.addEventListener('change',()=>{confirm.checked=false;update();});confirm.addEventListener('change',update);
  download.addEventListener('click',async()=>{download.disabled=true;try{
    report('下载指定旧统计图源文件（约 19.5 MB）…');const r=await fetch(source,{method:'POST',credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Source HTTP '+r.status);
    const blob=await r.blob();if(blob.size!==size)throw Error('Source size differs');const hash=await hashBytes(await blob.arrayBuffer());sessionStorage.setItem(key,hash);
    save(blob,'pkc-chart-nb24ulp-mw7bqpj-'+hash+'.json');report('下载已发起。请确认本地文件已保存，再选择该文件。SHA-256: '+hash);update();
  }catch(e){report(e.message);download.disabled=false;}});
  upload.addEventListener('click',async()=>{upload.disabled=true;download.disabled=true;file.disabled=true;confirm.disabled=true;try{
    const archive=await preparePilotArchive(file.files[0],size,sessionStorage.getItem(key)||'');report('本地源文件校验通过，开始逐图迁移。');
    const receipt=await migratePilotArchive(archive,api,fetch,report);save(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}),'pkc-chart-pilot-receipt.json');
    report('迁移及六张线上 PNG SHA-256 校验成功。请保存校验回执。旧 Supabase 源文件未删除。');
  }catch(e){report('已停止：'+e.message+'。保留原始文件；如需恢复，可使用同一归档文件重新核验，无需再次下载。');file.disabled=false;confirm.disabled=false;update();}});
  if(sessionStorage.getItem(key)){download.disabled=true;report('已记录本次会话下载的 SHA-256；请选择此前保存的原始文件。');}update();
}
export function pilotBrowserScript(){return [hashBytes,preparePilotArchive,migratePilotArchive].map(f=>f.toString()).join('\n')+'\n('+ui.toString()+')();';}
