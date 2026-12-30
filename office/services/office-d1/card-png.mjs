import {err} from './common.mjs';

export const maxCardBytes=2*1024*1024;
const signature=new Uint8Array([137,80,78,71,13,10,26,10]);
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 let code=i;
 for(let bit=0;bit<8;bit++)code=(code&1)?0xedb88320^(code>>>1):code>>>1;
 return code>>>0;
});
function invalid(){throw err('请选择有效的 PNG 图片。',400);}

export async function boundedCardBody(request){
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxCardBytes))throw err('证件图片最多 2 MB。',413);
 if(request.headers.get('content-type')!=='image/png'||!request.body)throw err('请上传 PNG 图片。',415);
 const reader=request.body.getReader(),chunks=[];
 let size=0;
 let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;reader.cancel().catch(()=>{});},10000);
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>maxCardBytes){await reader.cancel();throw err('证件图片最多 2 MB。',413);}
   chunks.push(value);
  }
 }finally{clearTimeout(timer);reader.releaseLock();}
 if(timedOut)throw err('请求上传超时，请重新提交。',408);
 const bytes=new Uint8Array(size);
 let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return bytes;
}

// Only ordinary 8-bit RGB/RGBA PNG. Validate integrity and decoded scanline bounds.
// Keep the critical image chunks only, removing embedded time, location and text.
export async function cleanPng(bytes){
 if(bytes.length<45||bytes.length>maxCardBytes||signature.some((value,index)=>bytes[index]!==value))invalid();
 const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const critical=[signature],compressed=[];
 let offset=8,rows=0,stride=0,seenHeader=false,seenEnd=false,dataEnded=false,count=0;
 while(offset+12<=bytes.length){
  if(++count>192)invalid();
  const start=offset,len=data.getUint32(offset);
  if(len>bytes.length-offset-12)invalid();
  const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
  if(!/^[A-Za-z]{4}$/.test(type))invalid();
  const body=offset+8;
  let crc=0xffffffff;
  for(let i=offset+4;i<body+len;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
  if(((crc^0xffffffff)>>>0)!==data.getUint32(body+len))invalid();
  offset=body+len+4;
  if(!seenHeader&&type!=='IHDR')invalid();
  if(type==='IHDR'){
   if(seenHeader||len!==13)invalid();
   const width=data.getUint32(body),height=data.getUint32(body+4),mode=bytes[body+9];
   if(width<1||height<1||width>2048||height>2048||width*height>2600000||bytes[body+8]!==8||
      ![2,6].includes(mode)||bytes[body+10]||bytes[body+11]||bytes[body+12])invalid();
   rows=height;stride=1+width*(mode===2?3:4);seenHeader=true;
  }else if(type==='IDAT'){
   if(dataEnded)invalid();
   compressed.push(bytes.subarray(body,body+len));
  }else if(type==='IEND'){
   if(len!==0||offset!==bytes.length||!compressed.length)invalid();
   seenEnd=true;
  }else{
   if(type[0]===type[0].toUpperCase())invalid();
   if(compressed.length)dataEnded=true;
   continue;
  }
  critical.push(bytes.subarray(start,offset));
  if(seenEnd)break;
 }
 if(!seenEnd)invalid();
 try{
  const reader=new Blob(compressed).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let at=0;
  try{
   for(;;){
    const {value,done}=await reader.read();if(done)break;
    if(at+value.length>rows*stride)invalid();
    for(let i=(stride-at%stride)%stride;i<value.length;i+=stride){if(value[i]>4)invalid();}
    at+=value.length;
   }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(at!==rows*stride)invalid();
 }catch{invalid();}
 return new Uint8Array(await new Blob(critical).arrayBuffer());
}

