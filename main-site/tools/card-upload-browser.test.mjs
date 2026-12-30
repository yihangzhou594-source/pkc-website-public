import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import worker from '../../office/services/office-d1/worker.mjs';
import {createTestDb} from '../../office/services/office-d1/test-db.mjs';

const req=createRequire(import.meta.url);
const {chromium}=req(process.env.PKC_PLAYWRIGHT_MODULE||'playwright');
const {Miniflare}=req(process.env.PKC_MINIFLARE_MODULE||'miniflare');
const MAIN='https://pkc.example.invalid',OA='https://oa.pkc.example.invalid',HKUL='https://example-project.supabase.invalid';
const subject='11111111-1111-4111-8111-000000000013';
const token='eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({iss:HKUL+'/auth/v1',sub:subject,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url')+'.signature';
const SESSION_KEY='sb-example-project-auth-token';
const at=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
const DB=await createTestDb(),native=DB.native;
native.prepare('INSERT INTO oa_card_scope(singleton,jurisdiction,delete_at,pics_version,card_version) VALUES(1,?,?,?,?)').run('2027-spring',future,'pics-20261229','card-manual-20261229');
const hk={state:'pending',intake:true,version:2,pics:'pics-20261229',card:'card-manual-20261229'};
const mf=new Miniflare({workers:[{config:{name:'cards-upload-synthetic',compatibilityDate:'2026-11-17',manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:'export default {fetch(){return new Response(null,{status:404})}}'}}},env:{CARDS:{type:'r2',name:'cards-upload-synthetic'}}}}]});
const bucket=await mf.getR2Bucket('CARDS');
const env={DB,CARD_BUCKET:bucket,OA_CARD_ENABLED:'1',OA_CARD_LEDGER_KEY:'b'.repeat(64),OA_MAIN_AUTH_ENABLED:'1',OA_MAIN_PUBLIC_KEY:'LOCAL_ONLY_PUBLISHABLE_KEY',OA_PUBLIC_ORIGIN:OA,
 CARD_AUTHORITY:{async fetch(url,init){const data=JSON.parse(init.body);if(data?.season!=='2027-spring'||data.subject!==subject)return new Response(null,{status:404});return Response.json({subject,season:'2027-spring',version:hk.version,picsVersion:hk.pics,cardVersion:hk.card,picsAccepted:true,cardAccepted:true,available:hk.state==='pending'});}}};
const realFetch=globalThis.fetch;
globalThis.fetch=async (url,options={})=>{
 const parsed=new URL(url);assert.equal(parsed.origin,HKUL,'worker may only call HKUL in this test');
 if(parsed.pathname==='/auth/v1/user'){assert.equal(options.headers.Authorization,'Bearer '+token);return Response.json({id:subject,is_anonymous:false});}
 throw Error('unexpected worker fetch '+parsed.href);
};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
function withExif(jpeg){
 const payload=Buffer.concat([Buffer.from('Exif\0\0','binary'),Buffer.from('SYNTHETIC-EXIF-SECRET')]);
 const len=Buffer.alloc(2);len.writeUInt16BE(payload.length+2);
 return Buffer.concat([jpeg.subarray(0,2),Buffer.from([0xFF,0xE1]),len,payload,jpeg.subarray(2)]);
}
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:390,height:844}});
 await context.addInitScript(([key,value,user])=>{try{localStorage.setItem(key,JSON.stringify({access_token:value,refresh_token:"synthetic-refresh",token_type:"bearer",expires_at:Math.floor(Date.now()/1000)+3600,user}));}catch{}},[SESSION_KEY,token,{id:subject,is_anonymous:false}]);
 const seenOrigins=new Set();let failUpload=null,reserveCalls=0,applyCalls=0,storedData=null,statusFaults=1,statusCalls=0,uploadCalls=0;
 const season={id:'2027-spring',revision:1,capacity:20,archived:false,schedule_public:false,rules:'preview',announcement:'',closes_at:'2027-01-24T12:00:00+08:00',full:false,registration_open:true};
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());seenOrigins.add(url.origin);
  const corsMain={'Access-Control-Allow-Origin':MAIN,'Access-Control-Allow-Headers':'apikey,authorization,content-type,x-client-info,x-supabase-api-version','Access-Control-Allow-Methods':'POST,OPTIONS'};
  if(url.origin===HKUL){
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:corsMain});
   const name=url.pathname.slice('/rest/v1/rpc/'.length);const args=request.postData()?JSON.parse(request.postData()):{};
   const json=body=>route.fulfill({status:200,headers:{...corsMain,'content-type':'application/json'},body:JSON.stringify(body)});
   if(name==='pkc_event_public_v1')return json(season);
   assert.equal(request.headers()['authorization'],'Bearer '+token,'HKUL RPC must use the signed-in session');
   if(name==='pkc_spring_application_v2')return json({version:hk.version,state:hk.state,real_intake:hk.intake,pics_version:hk.pics,card_version:hk.card});
   if(name==='pkc_spring_apply_v2'){
    assert.deepEqual(Object.keys(args).sort(),['p_agree_card','p_agree_pics','p_card','p_data','p_pics','p_version'].sort());
    assert.equal(args.p_version,hk.version);assert.equal(args.p_agree_pics,true);assert.equal(args.p_agree_card,true);
    assert.equal(args.p_pics,'pics-20261229');assert.equal(args.p_card,'card-manual-20261229');
    assert.equal(args.p_data.name,'CHAN TAI MAN');assert.equal(args.p_data.uid,'0123456789');
    assert.equal(args.p_data.rank,'黄金','low rank value must be accepted as optional recruitment display');
    hk.version+=1;hk.state='pending';applyCalls++;storedData=args.p_data;
    return json({version:hk.version,state:hk.state,real_intake:hk.intake,pics_version:hk.pics,card_version:hk.card});
   }
   throw Error('unexpected HKUL RPC '+name);
  }
  if(url.origin===OA){
   if(request.method()==='OPTIONS')assert.equal(request.headers()['origin'],MAIN);
   else assert.equal(request.headers()['origin'],MAIN,'OA card requests must come from the exact main-site origin');
   if(request.method()!=='OPTIONS')assert.equal(request.headers()['authorization'],'Bearer '+token,'OA card requests must carry the current HKUL bearer');
   if(url.pathname==='/api/cards/reserve'&&request.method()==='POST')reserveCalls++;
   if(url.pathname==='/api/cards/upload'&&request.method()==='POST')uploadCalls++;
   if(url.pathname==='/api/cards/status'&&request.method()==='POST'){
    statusCalls++;if(statusFaults>0){statusFaults--;return route.abort('failed');}
   }
   if(failUpload&&url.pathname==='/api/cards/'+failUpload.path&&request.method()==='POST'){
    const state=failUpload;failUpload=null;
    return route.fulfill({status:state.status,headers:{'Access-Control-Allow-Origin':MAIN,'content-type':'application/json'},body:JSON.stringify({message:state.message})});
   }
   const headers={...request.headers()};
   const init={method:request.method(),headers};
   if(!['GET','HEAD'].includes(request.method()))init.body=request.postDataBuffer();
   const response=await worker.fetch(new Request(url.href,init),env);
   const out={};response.headers.forEach((value,key)=>{out[key]=value;});
   return route.fulfill({status:response.status,headers:out,body:Buffer.from(await response.arrayBuffer())});
  }
  if(url.origin!==MAIN||request.method()!=='GET')return route.abort();
  let pathname=url.pathname;if(pathname==='/login')pathname='/login.html';
  const file=path.resolve('site','.'+pathname);
  if(!file.startsWith(path.resolve('site')))return route.fulfill({status:404});
  try{return route.fulfill({status:200,headers:{'content-type':mime[path.extname(file)]||'application/octet-stream'},body:await readFile(file)});}
  catch{return route.fulfill({status:404});}
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const noOverflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const panel=page.locator('#card-upload-card');
 await page.goto(MAIN+'/season2027/my-registration.html#registration-next');
 await panel.getByRole('heading',{name:'学生证上传（人工核验）',exact:true}).waitFor();
 await page.locator('#pending-card').waitFor();
 await panel.locator('input[type=file]').waitFor();assert.equal(statusCalls,2,'one transient network failure gets exactly one read retry');assert.equal(reserveCalls,0);assert.equal(uploadCalls,0);
 const jump=page.locator('.rc-registration-progress .rc-step-jump').first();
 assert.equal(await jump.getAttribute('href'),'#card-upload-card');
 assert.equal(await jump.innerText(),'上传学生证');
 assert(!/提交申请后/.test(await page.locator('.rc-step-next').innerText()));
 await page.locator('#card-upload-card:focus').waitFor({timeout:4000});
 const order=await page.locator('#registration-stage-1 > section').evaluateAll(nodes=>nodes.map(node=>node.id));
 assert.equal(order.filter(Boolean)[0],'pending-card','PR39 leads with the explicit eligibility review status');assert(order.indexOf('card-upload-card')>order.indexOf('pending-card'));
 assert((await panel.textContent()).includes('申请版本：2 · 个人资料声明版本：pics-20261229 · 学生证用途声明版本：card-manual-20261229'));
 assert((await panel.textContent()).includes('仅由获授权核验人员人工查阅'));
 assert(!/本机识别|DeepSeek|Gemini/.test(await panel.textContent()));
 assert((await panel.textContent()).includes('不设段位门槛')&&(await panel.textContent()).includes('不要求王者赛宝凭证'));
 // PICS dialog is readable and closes; consent remains an explicit independent checkbox.
 await panel.getByRole('button',{name:'阅读个人资料收集声明（PICS）',exact:true}).click();
 const dialog=page.locator('dialog.rc-pics');
 await dialog.waitFor({state:'visible'});
 const dialogText=await dialog.textContent();
 for(const expected of ['个人资料收集声明','A. 预注册','B. 学生证上传','人工核验时不会提交第三方 AI/OCR','赛事结束时停止查阅并启动删除','删除失败则重试'])assert(dialogText.includes(expected),'missing PICS text '+expected);
 await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 assert.equal(await panel.locator('input[type=checkbox]').isChecked(),false,'closing PICS must not auto-consent');
 const fileInput=panel.locator('input[type=file]');
 const uploadButton=panel.getByRole('button',{name:'上传学生证（申请版本 2）',exact:true});
 const consent=panel.getByLabel(/上传前请确认：/);
 // HEIC and non-image files are rejected clearly on the client without any reserve/upload request.
 await fileInput.setInputFiles({name:'IMG_0001.HEIC',mimeType:'image/heic',buffer:Buffer.from('synthetic-heic-placeholder')});
 await panel.locator('.rc-card-inline').getByText(/暂不支持 HEIC\/HEIF 格式/).waitFor();
 await fileInput.setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('not an image')});
 await panel.locator('.rc-card-inline').getByText(/仅支持 PNG 或 JPEG 图片/).waitFor();
 assert.equal(reserveCalls,0);assert.equal(native.prepare('SELECT count(*) n FROM oa_card_file').get().n,0);
 // Build a large synthetic JPEG (with a fake EXIF segment) entirely inside the browser canvas.
 await page.evaluate(()=>{window.__makeSyntheticJpeg=()=>{const c=document.createElement('canvas');c.width=2200;c.height=1400;const x=c.getContext('2d');const g=x.createLinearGradient(0,0,2200,1400);g.addColorStop(0,'#173a64');g.addColorStop(1,'#f4e4ba');x.fillStyle=g;x.fillRect(0,0,2200,1400);x.fillStyle='#fff';x.font='bold 64px sans-serif';x.fillText('SYNTHETIC STUDENT CARD - NOT REAL',170,240);x.font='40px sans-serif';x.fillText('CHAN TAI MAN 0123456789 2026-09-01 / 2027-06-30',170,360);for(let i=0;i<24;i++){x.fillStyle=i%2?'#173a64':'#c9a24a';x.fillRect(170,440+i*32,1800-(i*37%600),10);}return c.toDataURL('image/jpeg',0.92);};});
 const jpegData=await page.evaluate(()=>window.__makeSyntheticJpeg());
 const jpeg=withExif(Buffer.from(jpegData.split(',')[1],'base64'));
 assert(jpeg.subarray(0,2).equals(Buffer.from([0xFF,0xD8])));
 await fileInput.setInputFiles({name:'photo-with-exif.jpg',mimeType:'image/jpeg',buffer:jpeg});
 await panel.locator('.rc-card-inline').getByText(/图片已在本地处理为 PNG/).waitFor({timeout:20000});
 await consent.check();
 assert.equal(await uploadButton.isDisabled(),false);
 assert.equal(reserveCalls,0,'conversion happens fully on the client before any upload request');
 // A server-side rejection leaves the reserved task pending; the page offers re-submitting pre-registration for a new version.
 failUpload={path:'upload',status:400,message:'synthetic invalid upload'};
 await uploadButton.click();
 await panel.getByText(/上传任务已创建但尚未完成/).waitFor();
 assert.equal(await jump.innerText(),'查看上传进度');
 assert.equal(native.prepare('SELECT state FROM oa_card_file WHERE applicant=? AND application_version=2').get(subject).state,'reserved');
 // Re-submit pre-registration for a new version; rank is optional here (low rank entered for recruitment display only).
 await panel.getByRole('button',{name:'重新提交预注册（新申请版本）',exact:true}).click();
 await page.locator('#application-card form').waitFor();
 assert((await page.locator('#application-card').textContent()).includes('不设段位门槛'));
 assert((await page.locator('#application-card').textContent()).includes('之后在王者赛宝报名须达到钻石及以上'));
 const rankInput=page.getByLabel(/^段位（选填/);
 assert.equal(await rankInput.getAttribute('required'),null);assert.equal(await rankInput.evaluate(el=>el.tagName),'INPUT');
 await page.getByLabel('证件英文姓名').fill('CHAN TAI MAN');
 await page.getByLabel('十位学号').fill('0123456789');
 await page.getByLabel('修业期开始').fill('2026-09-01');
 await page.getByLabel('修业期结束').fill('2027-06-30');
 await page.getByLabel('中文游戏昵称').fill('青雲');
 await page.getByLabel('微信号').fill('demo_player_6');
 assert.equal(await rankInput.isVisible(),false,'optional recruitment details start collapsed');
 await page.locator('#application-card details.rc-heroes summary').click();
 await rankInput.fill('黄金');
 await page.getByLabel(/^首选分路/).selectOption('中路');
 await page.getByLabel(/我已阅读并同意合并个人资料收集声明/).click();
 await page.locator('dialog.rc-pics').getByRole('button',{name:'同意并继续',exact:true}).click();
 await page.getByRole('button',{name:'提交预注册',exact:true}).click();
 await page.getByText('预注册已提交，等待核验。',{exact:true}).waitFor();
 await panel.getByText(/申请版本：3 · 个人资料声明版本：pics-20261229/).waitFor();
 assert.equal(applyCalls,1);assert.equal(storedData.rank,'黄金');assert.equal(hk.version,3);
 // Upload the prepared JPEG→PNG; a transient 503 is retried with the same reserved ticket, then succeeds.
 await fileInput.setInputFiles({name:'photo-with-exif.jpg',mimeType:'image/jpeg',buffer:jpeg});
 await panel.locator('.rc-card-inline').getByText(/图片已在本地处理为 PNG/).waitFor({timeout:20000});
 await panel.getByLabel(/上传前请确认：/).check();
 failUpload={path:'upload',status:503,message:'temporary unavailable'};
 await panel.getByRole('button',{name:'上传学生证（申请版本 3）',exact:true}).click();
 await panel.getByText(/上传未确认成功/).waitFor();
 assert.equal(native.prepare('SELECT state FROM oa_card_file WHERE applicant=? AND application_version=3').get(subject).state,'reserved');
 await panel.getByRole('button',{name:'重试上传',exact:true}).click();
 await page.locator('#rc-status').filter({hasText:'学生证已上传（申请版本 3），等待人工核验。'}).waitFor();
 await panel.getByText('已上传当前申请版本（版本 3），等待人工核验。',{exact:true}).waitFor();
 assert.equal(await jump.getAttribute('href'),'#pending-card');
 assert.equal(await jump.innerText(),'查看审核状态');
 await jump.click();assert.equal(await page.evaluate(()=>document.activeElement.id),'pending-card');
 const row=native.prepare('SELECT id,object_key,state,byte_count,decision FROM oa_card_file WHERE applicant=? AND application_version=3').get(subject);
 assert.equal(row.state,'ready');assert(row.byte_count>0&&row.byte_count<=2*1024*1024);assert.equal(row.decision,null);
 const stored=await bucket.get(row.object_key);
 assert(stored,'synthetic card must be stored in the private R2 bucket');
 assert.equal(stored.size,row.byte_count);
 const bytes=Buffer.from(await stored.arrayBuffer());
 assert(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'stored object must be a real PNG signature');
 for(const marker of ['Exif','SYNTHETIC-EXIF-SECRET'])assert(!bytes.includes(Buffer.from(marker)),'EXIF/metadata must be stripped before storage: '+marker);
 const audits=native.prepare('SELECT action FROM oa_card_audit ORDER BY rowid').all().map(x=>x.action);
 for(const action of ['upload_reserved','upload_started','upload_stored'])assert(audits.includes(action),'missing audit '+action);
 const pageText=await page.locator('body').textContent();
 for(const secret of [subject,row.id,row.object_key])assert(!pageText.includes(secret),'internal identifier leaked: '+secret);
 const priorRead=statusCalls,priorReserve=reserveCalls,priorUpload=uploadCalls;
 statusFaults=2;await page.reload();
 await panel.getByText(/暂时无法读取学生证核验状态/).waitFor();
 assert.equal(statusCalls,priorRead+2,'persistent transport failure stops after one retry');
 assert.equal(await panel.locator('input[type=file]').count(),0,'unknown card state must block upload');
 await panel.getByRole('button',{name:'重新查询',exact:true}).click();
 await panel.getByText('已上传当前申请版本（版本 3），等待人工核验。',{exact:true}).waitFor();
 assert.equal(reserveCalls,priorReserve);assert.equal(uploadCalls,priorUpload);
 assert.equal(await panel.locator('input[type=file]').count(),0);
 await noOverflow();
 native.prepare("UPDATE oa_card_file SET decision='returned',reason_code='date' WHERE id=?").run(row.id);
 await page.reload();
 await panel.getByText('人工核验：已退回（有效期需复核）。请重新提交预注册生成新申请版本，再上传与新版本对应的证件。',{exact:true}).waitFor();
 await page.locator('#lang-toggle').click();
 await panel.getByRole('heading',{name:'Student card upload (manual review)',exact:true}).waitFor();
 await panel.getByText('Manual review: returned (Validity period needs review). Submit pre-registration again to create a new application version, then upload the card matching it.',{exact:true}).waitFor();
 assert.equal(await jump.getAttribute('href'),'#card-upload-card');
 assert.equal(await jump.innerText(),'Review corrections');
 await jump.click();assert.equal(await page.evaluate(()=>document.activeElement.id),'card-upload-card');
 await panel.getByRole('button',{name:'Submit pre-registration again (new version)',exact:true}).click();
 assert.equal(await jump.getAttribute('href'),'#application-card');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'application-card');
 await page.getByRole('heading',{name:'Pre-registration and eligibility review',exact:true}).waitFor();
 assert((await panel.textContent()).includes('Submit the corrected form to create a new application version'));
 // A backend intake closure disables even a returned-card reapply action.
 hk.intake=false;await page.reload();
 await panel.getByRole('button',{name:'Submit pre-registration again (new version)',exact:true}).waitFor();
 assert.equal(await panel.getByRole('button',{name:'Submit pre-registration again (new version)',exact:true}).isDisabled(),true);
 assert.equal(await panel.locator('input[type=file]').count(),0);
 assert.equal(applyCalls,1);
 await noOverflow();
 await page.setViewportSize({width:1280,height:900});await noOverflow();
 assert.deepEqual([...seenOrigins].filter(o=>o!=='null').sort(),[HKUL,MAIN,OA].sort(),'no third-party origin may receive upload or identity data');
 assert.deepEqual(errors,[]);
 console.log('Card upload Edge: PICS dialog and explicit consent, HEIC/text rejection, local JPEG→PNG compression with EXIF removal, optional low rank, server rejection/re-submit, transient retry, Miniflare R2 PNG storage/audit, status reload, returned re-submit, ZH/EN 390/1280 passed');
}finally{globalThis.fetch=realFetch;await browser.close();await mf.dispose();DB.native.close();}

