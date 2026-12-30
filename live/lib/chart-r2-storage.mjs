import { createHash } from 'node:crypto';
import {createChartQuotaClient} from './chart-quota.mjs';
import { chartNames, createChartStorage } from './game-chart-storage.mjs';

const PNG = Buffer.from('89504e470d0a1a0a','hex');
const IEND = Buffer.from('0000000049454e44ae426082','hex');
const HEX = /^[a-f0-9]{64}$/;
const MIME = {png:'image/png',webp:'image/webp'};
export const chartImageLimit = 12 * 1024 * 1024;
export const chartManifestLimit = 64 * 1024;
const err=(message,status=503)=>Object.assign(new Error(message),{status});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const etag = digest => '"sha256-'+digest+'"';
export function chartScope(seriesId,gameId) {
  if (![seriesId,gameId].every(v=>typeof v==='string' && v.length>0 && v.length<=256)) throw err('invalid_id',400);
  return 'charts/v2/'+sha(JSON.stringify([seriesId,gameId]));
}
export const chartR2Enabled = env => String(env?.PKC_CHARTS_R2_ENABLED)==='1';
export function matchesEtag(header,expected) {
  if (!header || !expected) return false;
  return String(header).split(',').some(v=>v.trim()==='*' || v.trim().replace(/^W\//,'')===expected);
}
function imageInfo(bytes,format) {
  const b=Buffer.from(bytes);
  if (!MIME[format] || b.length>chartImageLimit || b.length<32) throw err('invalid_image',400);
  let width,height;
  if(format==='png') {
    if(!b.subarray(0,8).equals(PNG) || b.readUInt32BE(8)!==13 || b.toString('ascii',12,16)!=='IHDR'
       || !b.subarray(-12).equals(IEND)) throw err('invalid_png',400);
    width=b.readUInt32BE(16);height=b.readUInt32BE(20);
  } else {
    // Only native lossless VP8L bitstreams produced by the verified offline
    // converter are accepted. No lossy VP8/VP8X variant is silently labelled.
    if(b.toString('ascii',0,4)!=='RIFF'||b.readUInt32LE(4)+8!==b.length||b.toString('ascii',8,12)!=='WEBP'
       ||b.toString('ascii',12,16)!=='VP8L'||b.readUInt32LE(16)<5||20+b.readUInt32LE(16)+(b.readUInt32LE(16)%2)!==b.length||b[20]!==0x2f) throw err('invalid_lossless_webp',400);
    const dim=b.readUInt32LE(21);
    if(dim>>>29) throw err('invalid_lossless_webp',400);
    width=1+(dim&0x3fff);height=1+((dim>>>14)&0x3fff);
  }
  if(!width||!height||width>4096||height>4096||width*height>16777216) throw err('invalid_image_dimensions',400);
  return {sha256:sha(b),bytes:b.length,width,height,contentType:MIME[format]};
}
const keyFor=(scope,name,format,hash)=>scope+'/'+name+'/'+hash+'.'+format;
function validDescriptor(d,format) {
  return Boolean(d && HEX.test(d.sha256||'') && Number.isSafeInteger(d.bytes) && d.bytes>0&&d.bytes<=chartImageLimit
    && Number.isInteger(d.width)&&d.width>0&&d.width<=4096&&Number.isInteger(d.height)&&d.height>0&&d.height<=4096
    && d.width*d.height<=16777216 && d.contentType===MIME[format]);
}
function publicDescriptor(d) {
  return {sha256:d.sha256,bytes:d.bytes,width:d.width,height:d.height,contentType:d.contentType,revision:d.revision,etag:etag(d.sha256),
    ...(d.rgbaSha256 && {rgbaSha256:d.rgbaSha256})};
}
function publicIndex(manifest, source='r2') {
  if(!manifest) return null;
  return {manifestVersion:manifest.manifestVersion,publishedAt:manifest.publishedAt,revision:manifest.revision,
    source, ...(manifest.legacySourceSha256 && {legacySourceSha256:manifest.legacySourceSha256}),
    charts:manifest.charts.map(c=>({name:c.name,png:publicDescriptor(c.png),...(c.webp&&{webp:publicDescriptor(c.webp)})})),
    etag:etag(sha(JSON.stringify(manifest)))};
}
function decodeLegacy(value) {
  if (typeof value!=='string'||!value.length||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)||value.length>Math.ceil(chartImageLimit/3)*4) throw err('legacy_chart_invalid');
  return Buffer.from(value,'base64');
}
function legacyIndex(bundle) {
  if(!bundle) return null;
  const charts=chartNames.filter(name=>typeof bundle.images?.[name]==='string').map(name=>{
    const png={...imageInfo(decodeLegacy(bundle.images[name]),'png'),revision:0};
    return {name,png};
  });
  return publicIndex({manifestVersion:1,publishedAt:bundle.publishedAt??null,revision:0,charts},'legacy');
}
function validateManifest(m,seriesId,gameId,scope) {
  if(!m||m.manifestVersion!==2||m.seriesId!==seriesId||m.gameId!==gameId||!Number.isSafeInteger(m.revision)||m.revision<1
    ||typeof m.publishedAt!=='string'||!Number.isFinite(Date.parse(m.publishedAt))
    ||!Array.isArray(m.charts)||m.charts.length!==chartNames.length
    ||m.charts.some((c,i)=>c.name!==chartNames[i])) throw err('chart_manifest_invalid');
  if(m.legacySourceSha256 && !HEX.test(m.legacySourceSha256)) throw err('chart_manifest_invalid');
  for(const c of m.charts) for(const f of ['png','webp']) {
    const d=c[f];
    if(!d&&f==='webp')continue;
    if(!validDescriptor(d,f)||!Number.isSafeInteger(d.revision)||d.revision<1||d.revision>m.revision
       ||d.key!==keyFor(scope,c.name,f,d.sha256)) throw err('chart_manifest_invalid');
    if(f==='webp' && (!m.legacySourceSha256||!HEX.test(d.rgbaSha256||'')||d.width!==c.png.width||d.height!==c.png.height||d.bytes>=c.png.bytes)) throw err('chart_manifest_invalid');
  }
  return m;
}
function verifyMeta(object,descriptor,format) {
  if(!object||Number(object.size)!==descriptor.bytes||object.customMetadata?.sha256!==descriptor.sha256
    ||object.httpMetadata?.contentType!==MIME[format]) throw err('chart_object_unverified');
  if(object.checksums?.sha256 && Buffer.from(object.checksums.sha256).toString('hex')!==descriptor.sha256) throw err('chart_checksum_mismatch');
}
function sameDescriptor(a,b) {
  return !a&&!b || !!a&&!!b&&['sha256','bytes','width','height','contentType','rgbaSha256'].every(key=>a[key]===b[key]);
}
function sameContent(a,b) {
  if(!a||!b||a.legacySourceSha256!==b.legacySourceSha256)return false;
  return a.charts.every((x,i)=>{
    const y=b.charts[i];
    return x.name===y?.name && sameDescriptor(x.png,y.png) && sameDescriptor(x.webp,y.webp);
  });
}
export function createLiveChartStorage({env={},legacy=createChartStorage({cloud:true,env}),bucket=env.PKC_CHARTS_R2,enabled=chartR2Enabled(env),quota=createChartQuotaClient(env)}={}) {
  const ensure=()=>{if(!enabled)throw err('r2_not_enabled',409);if(!bucket)throw err('chart_storage_unavailable');};
  const scopeOf=(s,g)=>chartScope(s,g);
  async function load(s,g) {
    ensure();const scope=scopeOf(s,g);
    await quota.reserve({classB:1});
    const object=await bucket.get(scope+'/manifest.json');
    if(object===null)return null;
    if(!object||!Number.isFinite(Number(object.size))||Number(object.size)>chartManifestLimit||!object.etag)throw err('chart_manifest_invalid');
    if(typeof object.arrayBuffer!=='function')throw err('chart_manifest_invalid');
    const data=Buffer.from(await object.arrayBuffer());
    if(data.length!==Number(object.size)||!HEX.test(object.customMetadata?.sha256||'')||sha(data)!==object.customMetadata.sha256)throw err('chart_manifest_checksum_mismatch');
    let body;try{body=JSON.parse(data.toString('utf8'));}catch{throw err('chart_manifest_invalid');}
    return {manifest:validateManifest(body,s,g,scope),pointerEtag:object.etag};
  }
  async function index(s,g,{allowLegacy=true}={}) {
    if(enabled)await quota.reserve({calls:1});
    const saved=enabled?await load(s,g):null;
    // Only a missing manifest may fall back. Exceptions, invalid manifests,
    // and missing bound buckets fail closed, never re-read the huge blob.
    if(saved)return publicIndex(saved.manifest);
    return allowLegacy?legacyIndex(await legacy.read(s,g)):null;
  }
  async function image(s,g,name,format='png',{ifNoneMatch,allowLegacy=true}={}) {
    if(!chartNames.includes(name)||!MIME[format])return null;
    if(enabled)await quota.reserve({calls:1});
    const saved=enabled?await load(s,g):null;
    if(saved) {
      const d=saved.manifest.charts.find(c=>c.name===name)?.[format];
      if(!d)return null;
      const meta=publicDescriptor(d);
      if(matchesEtag(ifNoneMatch,meta.etag))return {...meta,notModified:true};
      await quota.reserve({classB:1});
      const obj=await bucket.get(d.key);
      verifyMeta(obj,d,format);
      const bytes=Buffer.from(await obj.arrayBuffer());
      if(bytes.length!==d.bytes||sha(bytes)!==d.sha256)throw err('chart_checksum_mismatch');
      return {...meta,body:bytes};
    }
    if(!allowLegacy||format!=='png')return null;
    const bundle=await legacy.read(s,g), encoded=bundle?.images?.[name];
    if(typeof encoded!=='string')return null;
    const bytes=decodeLegacy(encoded), d={...imageInfo(bytes,'png'),revision:0};
    const meta=publicDescriptor(d);
    return matchesEtag(ifNoneMatch,meta.etag)?{...meta,notModified:true}:{...meta,body:bytes};
  }
  async function stage(s,g,name,format,bytes) {
    ensure();if(!chartNames.includes(name))throw err('invalid_chart_name',400);
    const data=Buffer.from(bytes),desc=imageInfo(data,format),key=keyFor(scopeOf(s,g),name,format,desc.sha256);
    await quota.reserve({calls:1,classB:1});
    const prior=await bucket.head(key);
    if(prior!==null) {verifyMeta(prior,desc,format);return desc;}
    // Conditional immutable upload. R2 verifies SHA-256 of the body before
    // acknowledging; subsequent manifest commits verify metadata.
    await quota.reserve({classA:1,bytes:data.length});
    const stored=await bucket.put(key,data,{onlyIf:new Headers({'If-None-Match':'*'}),sha256:desc.sha256,
      storageClass:'Standard',httpMetadata:{contentType:desc.contentType},customMetadata:{sha256:desc.sha256}});
    if(stored)verifyMeta(stored,desc,format);
    else {await quota.reserve({classB:1});verifyMeta(await bucket.head(key),desc,format);}
    return desc;
  }
  async function commit(s,g,body={}) {
    ensure();await quota.reserve({calls:1});const scope=scopeOf(s,g),previous=await load(s,g), current=previous?.manifest;
    const revision=(current?.revision??0)+1;
    if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||!Array.isArray(body.charts)
      ||body.charts.length!==chartNames.length||new Set(body.charts.map(c=>c?.name)).size!==chartNames.length)throw err('invalid_chart_manifest',400);
    const migration=body.migration;
    if(migration && (!HEX.test(migration.legacySourceSha256||'')||!Number.isFinite(Date.parse(migration.publishedAt)))) throw err('invalid_migration_manifest',400);
    const publishedAt=migration?.publishedAt?new Date(migration.publishedAt).toISOString():new Date().toISOString();
    const charts=[];
    for (const name of chartNames) {
      const incoming=body.charts.find(c=>c?.name===name);
      if(!incoming||!validDescriptor(incoming.png,'png'))throw err('invalid_chart_manifest',400);
      const row={name};
      for(const f of ['png','webp']) {
        const d=incoming[f];
        if(!d&&f==='webp')continue;
        if(!validDescriptor(d,f))throw err('invalid_chart_descriptor',400);
        if(f==='webp'&&(!migration||!HEX.test(d.rgbaSha256||'')||d.width!==incoming.png.width||d.height!==incoming.png.height||d.bytes>=incoming.png.bytes))throw err('unverified_webp',400);
        const key=keyFor(scope,name,f,d.sha256);
        const old=current?.charts.find(x=>x.name===name)?.[f];
        row[f]={sha256:d.sha256,key,bytes:d.bytes,width:d.width,height:d.height,contentType:MIME[f],
          revision:old?.sha256===d.sha256?old.revision:revision,...(f==='webp'&&{rgbaSha256:d.rgbaSha256})};
      }
      charts.push(row);
    }
    const manifest={manifestVersion:2,seriesId:s,gameId:g,publishedAt,revision,
      ...(migration&&{legacySourceSha256:migration.legacySourceSha256}),charts};
    for(const row of charts)for(const f of ['png','webp']){const prior=current?.charts.find(x=>x.name===row.name)?.[f];if(prior&&row[f]?.sha256===prior.sha256&&!sameDescriptor(row[f],prior))throw err('invalid_chart_descriptor',400);}
    if(sameContent(current,manifest))return publicIndex(current);
    if((current?.revision??0)!==body.expectedRevision)throw err('chart_revision_conflict',409);
    // A regular publisher may only submit PNGs. An identical re-push must
    // not strip the owner's original timestamp, source digest or lossless
    // derivatives. Use only the trusted stored manifest, never a client flag.
    if(!migration && current?.legacySourceSha256 &&
       charts.every((row,i)=>sameDescriptor(row.png,current.charts[i].png))) return publicIndex(current);
    // The checksummed existing manifest describes already committed immutable objects.
    // Verify only descriptors not already trusted, after the CAS revision check.
    for(const row of charts)for(const f of ['png','webp']){
      const d=row[f],prior=current?.charts.find(x=>x.name===row.name)?.[f];
      if(d&&!sameDescriptor(d,prior)){await quota.reserve({classB:1});verifyMeta(await bucket.head(d.key),d,f);}
    }
    // No image mutation after this point; the small manifest is the atomic
    // visibility boundary. Failed/raced uploads remain unreachable.
    validateManifest(manifest,s,g,scope);
    const data=Buffer.from(JSON.stringify(manifest));
    if(data.length>chartManifestLimit)throw err('chart_manifest_too_large',400);
    const digest=sha(data);
    await quota.reserve({classA:1,bytes:data.length});
    const stored=await bucket.put(scope+'/manifest.json',data,{onlyIf:previous?{etagMatches:previous.pointerEtag}:new Headers({'If-None-Match':'*'}),
      sha256:digest,storageClass:'Standard',httpMetadata:{contentType:'application/json'},customMetadata:{sha256:digest}});
    if(!stored)throw err('chart_revision_conflict',409);
    return publicIndex(manifest);
  }
  async function write(s,g,bundle) {
    if(!enabled)return legacy.write(s,g,bundle);
    await quota.reserve({calls:1});
    const current=await load(s,g);
    // Compute descriptors before any additional R2 operations, so exact re-pushes
    // are one manifest GET. Explicit stage remains available for object repair.
    const inputs=chartNames.map(name=>{const bytes=decodeLegacy(bundle.images[name]);return {name,bytes,png:imageInfo(bytes,'png')};});
    if(current&&inputs.every((row,i)=>sameDescriptor(row.png,current.manifest.charts[i].png)))return publicIndex(current.manifest);
    const charts=[];
    for(const row of inputs){
      const prior=current?.manifest.charts.find(c=>c.name===row.name)?.png;
      charts.push({name:row.name,png:sameDescriptor(row.png,prior)?row.png:await stage(s,g,row.name,'png',row.bytes)});
    }
    return commit(s,g,{expectedRevision:current?.manifest.revision??0,charts});
  }
  return {enabled,index,image,stage,commit,write};
}
