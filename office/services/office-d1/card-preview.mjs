import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fixture} from './card-fixture.mjs';
import {cardHttp} from './card-http.mjs';

const port=Number(process.env.PKC_CARD_PREVIEW_PORT||8790);
const origin='http://127.0.0.1:'+port;
const {Miniflare}=createRequire(import.meta.url)(process.env.PKC_MINIFLARE_MODULE||'miniflare');
const mf=new Miniflare({workers:[{config:{name:'cards-preview-fixture',compatibilityDate:'2026-11-17',manifest:{
 mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}
 }},env:{CARDS:{type:'r2',name:'cards-preview-fixture'}}}}]});
const {service,image,actors,db,proof,time}=await fixture(await mf.getR2Bucket('CARDS'),origin);
const files={
 '/_next/static/media/geist_latin-s.p.09~u27dqhyhd6.woff2':['../../site/_next/static/media/geist_latin-s.p.09~u27dqhyhd6.woff2','font/woff2'],
 '/':['card-preview.html','text/html; charset=utf-8'],
 '/card-preview.js':['card-preview.js','text/javascript; charset=utf-8']
};
proof.get(actors.player.subject).picsAccepted=false;
proof.get(actors.player.subject).cardAccepted=false;
const safe={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'self'; style-src 'self'; img-src 'self' blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const server=createServer(async (incoming,out)=>{
 try{
  if(incoming.headers.host!==new URL(origin).host){out.writeHead(403,safe).end();return;}
  const url=new URL(incoming.url,origin),path=url.pathname;
  let response;
  if(incoming.method==='GET'){
   if(path==='/synthetic-card.png'){
    response=new Response(image,{headers:{'Content-Type':'image/png','Content-Disposition':'attachment; filename="synthetic-card.png"'}});
   }else if(path==='/style.css'){
    let css=(await readFile(new URL('public/app.css',import.meta.url),'utf8'));
    css+='\n.demo-card{width:min(100% - 2rem,56rem);margin:1rem auto}.demo-card .panel{margin-block:1rem}.demo-card img{display:block;max-width:100%;height:auto}.actions{display:flex;gap:.5rem;flex-wrap:wrap}.sample-link{display:inline-block;padding:.65rem 0}\n';
    response=new Response(css,{headers:{'Content-Type':'text/css; charset=utf-8'}});
   }else if(Object.hasOwn(files,path)){
    const [file,type]=files[path];
    response=new Response(await readFile(new URL(file,import.meta.url)),{headers:{'Content-Type':type}});
   }else{out.writeHead(404,safe).end();return;}
  }else if(incoming.method==='POST'){
   const req=new Request(url,{method:'POST',headers:incoming.headers,body:Readable.toWeb(incoming),duplex:'half'});
   if(path.startsWith('/api/cards/'))response=await cardHttp(req,service,origin);
   else {
    if(req.headers.get('Origin')!==origin){out.writeHead(403,safe).end();return;}
    const actor=req.headers.get('X-Demo-Actor');
    if(path==='/demo/consent'&&actor==='player'){
     const body=await req.json();
     if(body.pics!==true||body.card!==true||body.picsVersion!=='demo-pics-v1'||body.cardVersion!=='demo-card-v1'){
      out.writeHead(403,safe).end();return;
     }
     const p=proof.get(actors.player.subject);
     Object.assign(p,{picsAccepted:true,cardAccepted:true});
     response=Response.json({accepted:true});
    }else if(path==='/demo/end'&&actor==='chair'){
     db.native.prepare('UPDATE oa_card_scope SET delete_at=?').run(time());
     response=Response.json({...await service.cleanup(),...await (async()=>{
      const sweep=await service.sweep();return {orphans:sweep.removed,orphanErrors:sweep.failed};
     })()});
    }else if(path==='/demo/context'&&actor==='chair'){
     response=Response.json({admin:actors.admin.id});
    }else{out.writeHead(404,safe).end();return;}
   }
  }else{out.writeHead(405,safe).end();return;}
  out.writeHead(response.status,{...Object.fromEntries(response.headers),...safe});
  out.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){
  out.writeHead(e.status||503,{...safe,'Content-Type':'application/json; charset=utf-8'});
  out.end(JSON.stringify({message:e.status?e.message:'演练暂不可用。'}));
 }
});
server.listen(port,'127.0.0.1',()=>console.log('Synthetic student card preview: '+origin));
process.once('SIGTERM',()=>{server.close();mf.dispose().catch(()=>{});});

