import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createTestDb} from './test-db.mjs';
import {cardService} from './student-cards.mjs';
import {cardHttp} from './card-http.mjs';

function chunk(kind,payload){
 const type=Buffer.from(kind),size=Buffer.alloc(4),crc=Buffer.alloc(4);
 size.writeUInt32BE(payload.length);
 let value=0xffffffff;
 for(const b of Buffer.concat([type,payload])){
  value^=b;
  for(let j=0;j<8;j++)value=(value&1)?0xedb88320^(value>>>1):value>>>1;
 }
 crc.writeUInt32BE((value^0xffffffff)>>>0);
 return Buffer.concat([size,type,payload,crc]);
}
export function syntheticCard(){
 const width=360,height=180,head=Buffer.alloc(13),pixels=Buffer.alloc((3*width+1)*height);
 head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
 for(let y=0;y<height;y++){
  for(let x=0;x<width;x++){
   const i=y*(3*width+1)+1+x*3;
   const ink=y<28||x>=24&&x<90&&y>50&&y<143||x>106&&x<312&&[59,84,115,140].some(p=>y>p&&y<p+5);
   const color=ink?[23,58,100]:((x+y)%23<3?[244,228,186]:[245,248,253]);
   pixels.set(color,i);
  }
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),
  chunk('tEXt',Buffer.from('purpose\0PKC synthetic card - not a real identification document')),
  chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
const uuid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');

export async function fixture(bucket,origin='http://127.0.0.1:8790',features={}){
 const db=await createTestDb();
 const env={DB:db,CARD_BUCKET:bucket,OA_CARD_ENABLED:'1',OA_CARD_LEDGER_KEY:'b'.repeat(64),...features};
 const native=db.native;
 const table=n=>native.prepare(n);
 let time=new Date().toISOString();
 const future=ms=>new Date(Date.parse(time)+ms).toISOString();
 const actors={chair:{id:uuid(1),subject:uuid(11),role:'chair'},admin:{id:uuid(2),subject:uuid(12),role:'admin'},
  player:{id:uuid(3),subject:uuid(13),role:'member',team:'demo'},outsider:{subject:uuid(14)},reviewerSelf:{subject:uuid(12)}};
 table('INSERT INTO teams VALUES(?,?,1,?,?)').run('demo','合成测试队',time,time);
 for(const a of [actors.chair,actors.admin,actors.player]){
  Object.assign(a,{epoch:1,version:1,team_id:a.team??null,session_hash:createHash('sha256').update('test-session-'+a.id).digest('hex')});
  table(`INSERT INTO people(id,alias,role,team_id,enabled,version,epoch,key_hash,external_provider,external_subject,created_at,updated_at)
    VALUES(?,?,?,?,1,1,1,?,'hkul-main',?,?,?)`).run(a.id,a.role,a.role,a.team_id,createHash('sha256').update('test-key-'+a.id).digest('hex'),a.subject,time,time);
  table('INSERT INTO sessions VALUES(?,?,1,?,?)').run(a.session_hash,a.id,future(86400000),time);
 }
 table('INSERT INTO oa_card_scope VALUES(1,?,?,?,?)').run('2027-spring',future(86400000),'demo-pics-v1','demo-card-v1');
 const proof=new Map(Object.values(actors).map(a=>[a.subject,{subject:a.subject,season:'2027-spring',
  version:1,picsVersion:'demo-pics-v1',cardVersion:'demo-card-v1',picsAccepted:true,cardAccepted:true,available:true}]));
 const who=request=>actors[request.headers.get('X-Demo-Actor')];
 const authority={
  applicant:async request=>proof.get(who(request)?.subject),
  reviewer:async request=>who(request),
  current:async subject=>proof.get(subject)
 };
 const image=syntheticCard();
 const expected=createHash('sha256').update(image).digest('hex');
 const service=cardService({env,authority,clock:()=>time,acceptFixture:raw=>createHash('sha256').update(raw).digest('hex')===expected});
 async function call(action,actor,body={},headers={}){
  const request=new Request(origin+'/api/cards/'+action,{method:'POST',headers:{Origin:origin,'X-Demo-Actor':actor,
    ...(body instanceof FormData?{}:{'Content-Type':'application/json'}),...headers},body:body instanceof FormData?body:JSON.stringify(body)});
  try{return await cardHttp(request,service,origin);}
  catch(e){return Response.json({message:e.status?e.message:'暂不可用。'},{status:e.status||503});}
 }
 return {db,env,actors,proof,service,authority,origin,image,call,advance:ms=>{time=future(ms);},time:()=>time};
}

export function makeForm(image=syntheticCard(),name='synthetic-card.png',mime='image/png'){
 const value=new FormData();value.append('card',new Blob([image],{type:mime}),name);return value;
}

