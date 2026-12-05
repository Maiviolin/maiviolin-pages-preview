import { fixedOrigin,publishedPrefix } from '../lib/public-program-path.mjs';
import { byteRange } from './byte-range.mjs';
import { issuedPhoto,readCompiled } from './release-reader.mjs';
import { newsletterCheck,recordNewsletterCheck } from './publication-store.mjs';

const hour=3600000;
const noStore={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow, noarchive'};
const fail=status=>new Response(null,{status,headers:noStore});
const fresh=row=>row && row.observed<=Date.now() && row.observed>Date.now()-hour;
const marked=response=>response.headers.get('X-Mai-Publication')==='live-v1';

function objectHeaders(response) {
  return {etag:response.headers.get('ETag'),lastModified:response.headers.get('Last-Modified'),
    disposition:response.headers.get('Content-Disposition') || 'inline'};
}

function validHeaders(response,asset) {
  const type=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const length=response.headers.get('Content-Length');
  return type===asset.mime && (length===null || Number(length)===asset.size);
}

async function checkedBytes(response,asset,digest) {
  if (!response.body || !Number.isSafeInteger(asset.size) || asset.size<1 || asset.size>8*1024*1024) return null;
  const bytes=new Uint8Array(asset.size), reader=response.body.getReader();
  let used=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      if (used+value.length>bytes.length) {void reader.cancel().catch(()=>{}); return null;}
      bytes.set(value,used); used+=value.length;
    }
  } finally {reader.releaseLock();}
  if (used!==bytes.length) return null;
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
  return hash===digest ? bytes : null;
}

async function origin(path,method) {
  return fetch(fixedOrigin+publishedPrefix+path,{method,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)});
}

// The issuance manifest was produced from the full marked response and its
// SHA-256. A matching strong validator on a marked HEAD reconfirms that object.
async function observe(path,asset,digest,previous,needBytes) {
  const pinned=previous?.etag || asset.etag;
  let method=needBytes || !pinned ? 'GET' : 'HEAD';
  for (;;) {
    let source;
    try {source=await origin(path,method);} catch (error) {
      if (method==='GET') throw error;
      method='GET'; continue;
    }
    try {
      if (marked(source) && [403,404,410].includes(source.status)) return {removed:true};
      if (!marked(source) || source.status!==200 || !validHeaders(source,asset)) {
        if (method==='GET') return null;
        method='GET'; continue;
      }
      const metadata=objectHeaders(source);
      if (method==='GET') {
        const bytes=await checkedBytes(source,asset,digest);
        return bytes ? {metadata,bytes} : null;
      }
      if (/^"[^"]+"$/.test(pinned) && metadata.etag===pinned &&
          source.headers.get('Content-Length')===String(asset.size)) return {metadata};
      method='GET';
    } finally {if (source.body && !source.body.locked) void source.body.cancel().catch(()=>{});}
  }
}

function unmodified(request,metadata) {
  const tags=request.headers.get('If-None-Match');
  if (tags!==null) return tags.split(',').some(raw=>{
    const tag=raw.trim();
    return tag==='*' || metadata.etag && tag.replace(/^W\//,'')===metadata.etag.replace(/^W\//,'');
  });
  return Date.parse(metadata.lastModified)<=Date.parse(request.headers.get('If-Modified-Since'));
}

function rangeFor(request,metadata) {
  const guard=request.headers.get('If-Range');
  if (guard && !(guard===metadata.etag && !guard.startsWith('W/') || Date.parse(metadata.lastModified)<=Date.parse(guard))) return null;
  return request.headers.get('Range');
}

export async function issuedNewsletter(request,env,path,build,refresh) {
  const asset=issuedPhoto(path), digest=/-([a-f0-9]{64})\.(?:jpg|webp|png)$/.exec(path)?.[1];
  if (!asset || !digest) return fail(404);
  if (refresh && (!build || request.headers.get('X-Mai-Expected-Build')!==build)) return fail(409);
  let row,sourceBytes;
  try {row=await newsletterCheck(env,path);} catch {if (refresh) return fail(503);}
  const withdrawn=()=>{
    const res=fail(404);
    if (refresh) {res.headers.set('X-Mai-Refresh','withdrawn');res.headers.set('X-Mai-Build',build);}
    return res;
  };
  if (!refresh && row && !row.visible) return withdrawn();
  let metadata=row?.visible ? JSON.parse(row.metadata) : null;
  if (refresh || !fresh(row)) {
    const started=Date.now();
    let check;
    try {check=await observe(path,asset,digest,metadata,refresh && request.method==='GET');} catch {}
    if (!check) return fail(503);
    try {
      row=await recordNewsletterCheck(env,path,started,check.metadata);
    } catch {
      // A live read can still return a directly verified public object while
      // the store is unavailable. A collector may acknowledge only durable state.
      if (refresh) return fail(503);
      if (check.removed) return withdrawn();
      row={visible:1,observed:started,metadata:JSON.stringify(check.metadata)};
    }
    if (!row?.visible) return withdrawn();
    if (!fresh(row) || refresh && row.observed<started) return fail(503);
    metadata=JSON.parse(row.metadata);
    sourceBytes=check.bytes;
  }
  const headers=new Headers({'Content-Type':asset.mime,'Content-Length':String(asset.size),'Accept-Ranges':'bytes',
    'Cache-Control':'public, max-age=31536000, immutable','CDN-Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin','X-Robots-Tag':noStore['X-Robots-Tag'],
    'X-Mai-Content':'issued-newsletter','Content-Disposition':metadata.disposition || 'inline'});
  if (build) headers.set('X-Mai-Build',build);
  if (metadata.etag) headers.set('ETag',metadata.etag);
  if (metadata.lastModified) headers.set('Last-Modified',metadata.lastModified);
  if (refresh) {
    headers.set('X-Mai-Refresh','verified');
    headers.set('Cache-Control','no-store');
  }
  if (unmodified(request,metadata)) return new Response(null,{status:304,headers});
  const range=rangeFor(request,metadata), span=byteRange(range,asset.size);
  if (!span) {
    headers.set('Content-Range','bytes */'+asset.size);headers.delete('Content-Length');
    return new Response(null,{status:416,headers});
  }
  const [first,last]=span, status=range?206:200;
  if (range) headers.set('Content-Range','bytes '+first+'-'+last+'/'+asset.size);
  headers.set('Content-Length',String(last-first+1));
  if (request.method==='HEAD') return new Response(null,{status,headers});
  if (!sourceBytes) {
    try {
      const packed=await readCompiled(new Request(request.url),env,path);
      if (packed?.status===200) sourceBytes=await checkedBytes(packed,asset,digest);
    } catch {}
    if (!sourceBytes) {
      const started=Date.now();
      let check;
      try {check=await observe(path,asset,digest,metadata,true);} catch {}
      if (check?.removed) {
        try {await recordNewsletterCheck(env,path,started,null);} catch {}
        return withdrawn();
      }
      if (!check?.bytes) return fail(503);
      sourceBytes=check.bytes;
    }
  }
  return new Response(sourceBytes.subarray(first,last+1),{status,headers});
}
