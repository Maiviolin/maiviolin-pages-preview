import { packedAudioDigest, readCompiled } from './release-reader.mjs';
import { byteRange } from './byte-range.mjs';
import { fixedOrigin, isPublishedVisitorPage, officialOrigin, publishedKind, publishedPrefix } from "../lib/public-program-path.mjs";

const minute = 60000;
const freshness = 60 * minute;
const maxObject = 1024 * 1024;
const maxImage = 6 * 1024 * 1024;
const chunkBytes = 192 * 1024;
const maxAudio = 20 * 1024 * 1024;
const audioChunkBytes = 768 * 1024;
const mediaTypes = { jpg:/^image\/jpeg$/i, jpeg:/^image\/jpeg$/i, png:/^image\/png$/i, webp:/^image\/webp$/i, m4a:/^audio\/(?:mp4|x-m4a)$/i };
const initialized = new WeakMap();
const checks = new WeakMap();
const manifests = new WeakMap();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const rootDoc = /^(?:\/(?:en|de|zh-hant))?(?:\/concerts)?$/;
const detailDoc = /^(?:\/(?:en|de|zh-hant))?\/concerts\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const hashAsset = /^\/assets\/[\w$.-]+-[\w-]{7,}(?:\.[a-f0-9]{10})?\.(?:js|css)$/;
const blank = () => ({build:null, ready:false, checkedAt:0, generation:0});
const binding = env => env?.MAI_REGIONAL_PUBLICATION || env?.MAI_PREVIEW_FORMS;
const ddl = [
  'CREATE TABLE IF NOT EXISTS mai_newsletter_check_v1 (path TEXT PRIMARY KEY, observed INTEGER NOT NULL, visible INTEGER NOT NULL, metadata TEXT) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS mai_pub_state_v1 (id INTEGER PRIMARY KEY CHECK(id=1), build TEXT NOT NULL, checked INTEGER NOT NULL, epoch INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS mai_pub_audio_v1 (epoch INTEGER NOT NULL, path TEXT NOT NULL, manifest TEXT NOT NULL, part INTEGER NOT NULL, observed INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(epoch,path,manifest,part)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS mai_pub_image_v1 (epoch INTEGER NOT NULL, path TEXT NOT NULL, part INTEGER NOT NULL, observed INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(epoch,path,part)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS mai_pub_object_v1 (epoch INTEGER NOT NULL, path TEXT NOT NULL, observed INTEGER NOT NULL, body TEXT, headers TEXT, PRIMARY KEY(epoch,path)) WITHOUT ROWID',
];

function schema(db) {
  let call = initialized.get(db);
  if (!call) {
    call = db.batch(ddl.map(sql => db.prepare(sql))).catch(error => {initialized.delete(db); throw error;});
    initialized.set(db, call);
  }
  return call;
}

async function state(db) {
  await schema(db);
  return db.prepare('SELECT build, checked, epoch FROM mai_pub_state_v1 WHERE id=1').first();
}

function current(row, build, now = Date.now()) {
  return row && row.build === build && row.checked > now - freshness && row.checked <= now;
}

function flightModel(wire) {
  const root = /^0:(.*)$/m.exec(wire);
  if (!root) return null;
  try {
    const model=JSON.parse(root[1]);
    return uuid.test(model.__artifactCompatibility?.deploymentVersion || '') ? model : null;
  } catch { return null; }
}

function releaseModel(text) {
  if (typeof text !== 'string' || !text.includes('__artifactCompatibility')) return null;
  if (!/^\s*</.test(text)) return flightModel(text);
  // Read only Vinext's embedded Flight chunks. Visitor-visible prose and
  // metadata can also contain strings that resemble deployment identifiers.
  const chunks=[];
  for (const match of text.matchAll(/self\.__VINEXT_RSC_CHUNKS__\.push\(("(?:\\[\s\S]|[^"\\])*")\)/g)) {
    try { chunks.push(JSON.parse(match[1])); } catch { return null; }
  }
  return flightModel(chunks.join(''));
}

export function releaseBuild(text) {
  return releaseModel(text)?.__artifactCompatibility.deploymentVersion.toLowerCase() || null;
}

async function boundedText(response) {
  if (!response.body || Number(response.headers.get('Content-Length')) > maxObject) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0, result = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) return result + decoder.decode();
      size += value.byteLength;
      if (size > maxObject) { void reader.cancel().catch(()=>{}); return null; }
      result += decoder.decode(value,{stream:true});
    }
  } finally { reader.releaseLock(); }
}

function source(path, transport) {
  return transport(fixedOrigin + publishedPrefix + path, {
    method:'GET', redirect:'manual', signal:AbortSignal.timeout(12000),
    headers:{Accept:path.endsWith('.rsc') ? 'text/x-component' : 'application/xml', 'Cache-Control':'no-cache'},
  });
}

function valid(response, pattern) {
  return response && response.status === 200 && response.headers.get('X-Mai-Publication') === 'live-v1' &&
    pattern.test(response.headers.get('Content-Type')?.split(';')[0].trim() || '');
}

async function checkBuild(transport) {
  const response = await source('/concerts.rsc', transport);
  if (!valid(response,/^text\/x-component$/i)) { void response.body?.cancel().catch(()=>{}); return null; }
  return releaseBuild(await boundedText(response));
}

function statusOf(row, compiledBuild) {
  if (!row) return blank();
  return {build:row.build, ready:current(row, compiledBuild), checkedAt:row.checked, generation:row.epoch};
}

export async function publicationStatus(env, compiledBuild=null) {
  try { return statusOf(await state(binding(env)),compiledBuild); }
  catch { return blank(); }
}

export async function refreshPublication(env, transport=fetch, compiledBuild=null) {
  const db = binding(env);
  if (!db) return blank();
  try {
    const initial = await state(db);
    if (initial && initial.checked > Date.now()-minute) return statusOf(initial,compiledBuild);
    let pending = checks.get(db);
    if (!pending || Date.now()-pending.started >= minute) {
      const started = Date.now();
      pending = {started, promise:(async () => {
        const build = await checkBuild(transport);
        if (!build) return;
        // Observation time is assigned before the outbound read. A late result
        // from an older read must never replace a newer observed release.
        await db.batch([
          db.prepare('INSERT INTO mai_pub_state_v1(id,build,checked,epoch) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET epoch=CASE WHEN build=excluded.build THEN epoch ELSE excluded.epoch END, build=excluded.build, checked=excluded.checked WHERE excluded.checked>checked').bind(build,started,started),
          db.prepare('DELETE FROM mai_pub_audio_v1 WHERE epoch<>(SELECT epoch FROM mai_pub_state_v1 WHERE id=1) OR '+
            '(observed<? AND NOT EXISTS (SELECT 1 FROM mai_pub_object_v1 o WHERE o.epoch=mai_pub_audio_v1.epoch AND o.path=mai_pub_audio_v1.path AND o.body=mai_pub_audio_v1.manifest))').bind(started-freshness),
          db.prepare('DELETE FROM mai_pub_image_v1 WHERE epoch<>(SELECT epoch FROM mai_pub_state_v1 WHERE id=1)'),
          db.prepare('DELETE FROM mai_pub_object_v1 WHERE epoch<>(SELECT epoch FROM mai_pub_state_v1 WHERE id=1)'),
        ]);
      })().catch(()=>{})};
      checks.set(db,pending);
    }
    await pending.promise;
    return statusOf(await state(db),compiledBuild);
  } catch { return blank(); }
}

function classify(path) {
  if (typeof path !== 'string' || path.length>256 || /[?#%]/.test(path)) return null;
  const kind = publishedKind(path);
  if (kind === 'visitor-media') return {kind,pattern:mediaTypes[path.split('.').pop()]};
  if (kind === 'xml') return {kind, pattern:/^(?:text\/xml|application\/(?:xml|rss\+xml|atom\+xml))$/i};
  if (kind === 'browser' && hashAsset.test(path) && !/admin|backup|connection-check|stage-test/i.test(path))
    return {kind, pattern:path.endsWith('.js')?/^(?:application|text)\/(?:x-)?javascript$/i:/^text\/css$/i};
  if (kind !== 'page' && kind !== 'rsc') return null;
  const page = path === '/index.rsc' || path==='/.rsc' || path==='/' ? '' : path.replace(/\.rsc$/,'');
  if (!rootDoc.test(page) && !detailDoc.test(page) && !isPublishedVisitorPage(page)) return null;
  return {kind, visitor:isPublishedVisitorPage(page) ? page:null, detail:detailDoc.test(page) ? page:null, pattern:kind==='page'?/^text\/html$/i:/^text\/x-component$/i};
}

function urlsInSitemap(xml) {
  if (typeof xml !== 'string' || !/<urlset\b/.test(xml) || !/<\/urlset>\s*$/.test(xml)) return null;
  const paths = new Set();
  for (const [,raw] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    let url;
    try {url=new URL(raw);} catch {return null;}
    if (url.origin!==officialOrigin || url.search || url.hash || url.username || url.password) return null;
    paths.add(url.pathname);
  }
  return paths.has('/') && paths.has('/concerts') ? paths : null;
}

async function allowedDetails(db,row,transport) {
  let cache=manifests.get(db);
  if (!cache || cache.epoch!==row.epoch || cache.expires <= Date.now()) {
    const promise=(async () => {
      const saved=await db.prepare("SELECT observed,body FROM mai_pub_object_v1 WHERE epoch=? AND path='/sitemap.xml'").bind(row.epoch).first();
      if (saved?.body && saved.observed>Date.now()-minute) return urlsInSitemap(saved.body);
      const start=Date.now();
      const res=await source('/sitemap.xml',transport);
      if (!valid(res,classify('/sitemap.xml').pattern)) {void res.body?.cancel().catch(()=>{}); return null;}
      const xml=await boundedText(res);
      const urls=urlsInSitemap(xml);
      if (!urls || await checkBuild(transport)!==row.build) return null;
      const ok=await put(db,row,'/sitemap.xml',start,xml,outgoingHeaders(res));
      return ok ? urls : null;
    })().catch(()=>null);
    cache={epoch:row.epoch, expires:Date.now()+minute, promise};
    manifests.set(db,cache);
  }
  return cache.promise;
}

function outgoingHeaders(sourceResponse) {
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Mai-Content':'published-replica'};
  for(const name of ['Content-Type','Content-Language','Content-Security-Policy','Referrer-Policy','X-Frame-Options','X-Mai-Page-Robots','X-Robots-Tag']) {
    const value=sourceResponse.headers.get(name);
    if(value) headers[name]=value;
  }
  return JSON.stringify(headers);
}

function otherRepresentation(path) {
  if (path === '/' || path === '/index.rsc') return '/.rsc';
  if (path === '/.rsc') return '/';
  if (path.endsWith('.rsc')) return path.slice(0,-4);
  if (publishedKind(path) === 'page') return path+'.rsc';
  return path;
}

function putStatement(db,row,path,start,body,headers,existingOnly) {
  return db.prepare(
    'INSERT INTO mai_pub_object_v1(epoch,path,observed,body,headers) SELECT epoch,?,?,?,? FROM mai_pub_state_v1 WHERE id=1 AND epoch=? AND build=? AND checked>? AND epoch<=? '+
    'AND (?=0 OR EXISTS (SELECT 1 FROM mai_pub_object_v1 WHERE epoch=? AND path IN (?,?))) '+
    'ON CONFLICT(epoch,path) DO UPDATE SET observed=excluded.observed,body=excluded.body,headers=excluded.headers WHERE excluded.observed>observed OR (excluded.observed=observed AND excluded.body IS NULL)'
  ).bind(path,start,body,headers,row.epoch,row.build,Date.now()-freshness,start,existingOnly?1:0,row.epoch,path,otherRepresentation(path));
}

async function put(db,row,path,start,body,headers,existingOnly=false) {
  if (!Number.isSafeInteger(start) || start > Date.now()) return false;
  const reply=await putStatement(db,row,path,start,body,headers,existingOnly).run();
  return Number(reply.meta?.changes)>0;
}

// D1 rows stay below the per-row ceiling even when an approved portrait is
// replaced with a larger image. Both the manifest and its chunks commit in one
// batch under the same release/observation guard as HTML and Flight.
async function storeImage(db,row,path,response,startedAt,transport) {
  if (!response.body || Number(response.headers.get('Content-Length')) > maxImage ||
      !Number.isSafeInteger(startedAt) || startedAt > Date.now()) return false;
  const reader=response.body.getReader(), parts=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxImage) {void reader.cancel().catch(()=>{}); return false;}
      parts.push(value);
    }
  } finally {reader.releaseLock();}
  if (!size || await checkBuild(transport)!==row.build) return false;
  const bytes=new Uint8Array(size);
  let offset=0;
  for (const part of parts) {bytes.set(part,offset); offset+=part.length;}
  const jpeg=bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
  const webp=String.fromCharCode(...bytes.subarray(0,4))==='RIFF' && String.fromCharCode(...bytes.subarray(8,12))==='WEBP';
  const png=[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
  const signature={jpg:jpeg,jpeg,png,webp};
  if (!signature[path.split('.').pop()]) return false;
  // A unique manifest prevents concurrent writes with the same millisecond from
  // mixing bytes. Only the batch whose manifest won the guarded upsert can write.
  const manifest=JSON.stringify({size,token:crypto.randomUUID()});
  const statements=[putStatement(db,row,path,startedAt,manifest,outgoingHeaders(response),false)];
  const insert=db.prepare('INSERT OR REPLACE INTO mai_pub_image_v1(epoch,path,part,observed,data) '+
    'SELECT epoch,path,?,?,? FROM mai_pub_object_v1 WHERE epoch=? AND path=? AND observed=? AND body=?');
  for (let index=0;index*chunkBytes<size;index++) {
    const part=bytes.subarray(index*chunkBytes,(index+1)*chunkBytes);
    statements.push(insert.bind(index,startedAt,base64(part),row.epoch,path,startedAt,manifest));
  }
  const results=await db.batch(statements);
  return Number(results[0].meta?.changes)>0;
}

function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary='';
  for (let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}

function decodeBase64(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const binary=atob(encoded), bytes=new Uint8Array(binary.length);
  for (let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
  return bytes;
}

async function storeAudio(db,row,path,response,startedAt,transport) {
  const declared=Number(response.headers.get('Content-Length'));
  if (!response.body || !Number.isSafeInteger(declared) || declared<0 || declared>maxAudio ||
      !Number.isSafeInteger(startedAt) || startedAt>Date.now()) return false;
  const buffer=new Uint8Array(declared || maxAudio), reader=response.body.getReader();
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      if (size+value.length>buffer.length) {void reader.cancel().catch(()=>{}); return false;}
      buffer.set(value,size); size+=value.length;
    }
  } finally {reader.releaseLock();}
  const bytes=buffer.subarray(0,size);
  if (size<16 || declared && declared!==size || String.fromCharCode(...bytes.subarray(4,8))!=='ftyp' ||
      await checkBuild(transport)!==row.build) return false;
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  const headers=outgoingHeaders(response);
  if (digest===packedAudioDigest(path)) return put(db,row,path,startedAt,JSON.stringify({size,packed:digest}),headers);
  // Changed recordings may be larger than a single D1 batch. Their chunks remain
  // invisible until the release-guarded manifest is committed following every write.
  const manifest=JSON.stringify({size,sha256:digest,token:crypto.randomUUID()});
  const insert=db.prepare('INSERT OR IGNORE INTO mai_pub_audio_v1(epoch,path,manifest,part,observed,data) '+
    'SELECT epoch,?,?,?,?,? FROM mai_pub_state_v1 WHERE id=1 AND build=? AND epoch=? AND checked>?');
  for (let at=0;at<size;at+=audioChunkBytes) {
    await insert.bind(path,manifest,at/audioChunkBytes,startedAt,base64(bytes.subarray(at,at+audioChunkBytes)),
      row.build,row.epoch,Date.now()-freshness).run();
  }
  const ready=await db.prepare('SELECT count(*) AS n FROM mai_pub_audio_v1 WHERE epoch=? AND path=? AND manifest=?')
    .bind(row.epoch,path,manifest).first();
  return Number(ready.n)===Math.ceil(size/audioChunkBytes) && await put(db,row,path,startedAt,manifest,headers);
}

export async function storePublication(env, build, path, response, startedAt=Date.now(), transport=fetch) {
  try {
    const spec=classify(path), db=binding(env);
    if (!spec || !valid(response,spec.pattern)) return false;
    const row=await state(db);
    if (!current(row,build) || startedAt<row.epoch) return false;
    if (spec.detail && (!((await allowedDetails(db,row,transport))?.has(spec.detail)) ||
        /(?:^|[\s,])noindex\b/i.test(response.headers.get('X-Mai-Page-Robots')||''))) return false;
    if (spec.kind==='visitor-media' && path.endsWith('.m4a')) return await storeAudio(db,row,path,response,startedAt,transport);
    if (spec.kind==='visitor-media') return await storeImage(db,row,path,response,startedAt,transport);
    const body=spec.kind==='browser' && !response.body && Number(response.headers.get('Content-Length'))===0 ? '' : await boundedText(response);
    if (body===null) return false;
    if (spec.kind==='page' || spec.kind==='rsc') {
      const model=releaseModel(body);
      if (model?.__artifactCompatibility.deploymentVersion.toLowerCase()!==build ||
          spec.visitor && model.__route!=='route:'+spec.visitor) return false;
    } else {
      if (path==='/sitemap.xml' && !urlsInSitemap(body)) return false;
      if (await checkBuild(transport)!==build) return false;
    }
    return await put(db,row,path,startedAt,body,outgoingHeaders(response));
  } catch {return false;}
  finally {
    // The caller retains the other branch of a cloned fetch. Releasing this one
    // also lets the caller cancel a rejected response without waiting on its tee.
    if (response?.body && !response.body.locked) void response.body.cancel().catch(()=>{});
  }
}

export async function notePublicationRemoval(env, build, path, startedAt=Date.now(), knownBundled=false) {
  try {
    if (!classify(path)) return false;
    const db=binding(env), row=await state(db);
    if (!current(row,build)) return false;
    return await put(db,row,path,startedAt,null,null,!knownBundled);
  } catch {return false;}
}

async function lookup(env,build,path,includeBody) {
  if (!uuid.test(build || '') || !classify(path)) return null;
  const db=binding(env);
  await schema(db);
  const detail=classify(path).detail;
  // A removed sitemap entry applies to both HTML and RSC, even if an old
  // representation still has a positive row in the current generation.
  return db.prepare(
    (includeBody ? "SELECT o.body, o.headers, o.observed, " : "SELECT ") +
    "(o.observed IS NOT NULL AND o.body IS NULL OR sib.observed IS NOT NULL AND sib.body IS NULL AND sib.observed>=COALESCE(o.observed,0)) AS removed, (?<>'' AND sm.observed IS NOT NULL AND instr(COALESCE(sm.body,''),?)=0) AS unlisted "+
    "FROM mai_pub_state_v1 st LEFT JOIN mai_pub_object_v1 o ON st.epoch=o.epoch AND o.path=? "+
    "LEFT JOIN mai_pub_object_v1 sib ON st.epoch=sib.epoch AND sib.path=? "+
    "LEFT JOIN mai_pub_object_v1 sm ON st.epoch=sm.epoch AND sm.path='/sitemap.xml' "+
    "WHERE st.id=1 AND st.build=? AND st.checked>?"
  ).bind(detail||'', detail ? '<loc>'+officialOrigin+detail+'</loc>' : '',path,otherRepresentation(path),build,Date.now()-freshness).first();
}

// An unknown sitemap is distinct from confirmation that a detail was removed.
// A caller may wait for discovery on unknown and send 404 only for an exclusion.
export async function approvedPublicationDetail(env,build,path) {
  const detail = classify(path)?.detail;
  if (!detail || !uuid.test(build || '')) return null;
  try {
    const db = binding(env);
    await schema(db);
    const result = await db.prepare(
      "SELECT instr(sm.body,?)>0 AS eligible FROM mai_pub_state_v1 st JOIN mai_pub_object_v1 sm ON st.epoch=sm.epoch "+
      "WHERE st.id=1 AND st.build=? AND st.checked>? AND sm.path='/sitemap.xml' AND sm.body IS NOT NULL"
    ).bind('<loc>'+officialOrigin+detail+'</loc>',build,Date.now()-freshness).first();
    return result ? !!result.eligible : null;
  } catch {return null;}
}

export async function publicationWithdrawn(env, build, path) {
  try {const row=await lookup(env,build,path,false);return !row || !!row.unlisted || !!row.removed;}
  catch {return true;}
}

export async function readPublication(env, build, path, request) {
  try {
    const row=await lookup(env,build,path,true);
    if (!row || row.unlisted || row.removed || row.body===null) return null;
    const headers=new Headers(JSON.parse(row.headers));
    headers.set('X-Mai-Verified-At',String(row.observed));
    headers.set('X-Mai-Build',build);
    if (publishedKind(path)==='visitor-media') return await readMedia(env,build,path,row,headers,request);
    return new Response(request?.method==='HEAD' ? null : row.body,{headers});
  } catch {return null;}
}

async function readMedia(env,build,path,row,headers,request) {
  const {size,packed}=JSON.parse(row.body), audio=path.endsWith('.m4a'), db=binding(env);
  if (!Number.isSafeInteger(size) || size<=0 || size>(audio ? maxAudio : maxImage)) return null;
  if (audio && packed) {
    if (packed!==packedAudioDigest(path)) return null;
    const file=await readCompiled(request || new Request(fixedOrigin+path),env,path);
    if (!file || file.status>=500) return null;
    for (const [key,value] of headers) file.headers.set(key,value);
    return file;
  }
  headers.set('Accept-Ranges','bytes');
  const range=request && !request.headers.has('If-Range') && request.headers.get('Range');
  const span=byteRange(range,size);
  if (!span) {
    headers.set('Content-Range','bytes */'+size);
    return new Response(null,{status:416,headers});
  }
  const [start,end]=span, length=end-start+1;
  if (range) headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
  headers.set('Content-Length',String(length));
  const init={status:range?206:200,headers};
  if (request?.method==='HEAD') return new Response(null,init);
  if (audio) return new Response(audioStream(db,build,path,row.body,size,start,end),init);
  const first=Math.floor(start/chunkBytes), last=Math.floor(end/chunkBytes);
  const {results}=await db.prepare(
    'SELECT i.part,i.data FROM mai_pub_state_v1 s JOIN mai_pub_object_v1 o ON o.epoch=s.epoch '+
    'JOIN mai_pub_image_v1 i ON i.epoch=o.epoch AND i.path=o.path AND i.observed=o.observed '+
    'WHERE s.id=1 AND s.build=? AND s.checked>? AND o.path=? AND o.body=? AND i.part BETWEEN ? AND ? ORDER BY i.part'
  ).bind(build,Date.now()-freshness,path,row.body,first,last).all();
  if (results.length!==last-first+1) return null;
  const output=new Uint8Array(length);
  for (const {part,data} of results) {
    const bytes=decodeBase64(data), partStart=part*chunkBytes;
    if (bytes.length!==Math.min(chunkBytes,size-partStart)) return null;
    output.set(bytes.subarray(Math.max(0,start-partStart),end+1-partStart),Math.max(0,partStart-start));
  }
  return new Response(output,init);
}

// A seek normally reads one chunk. Full playback streams a few chunks per
// query, bounded in memory regardless of the total recording size.
function audioStream(db,build,path,manifest,size,start,end) {
  let next=Math.floor(start/audioChunkBytes);
  const last=Math.floor(end/audioChunkBytes);
  return new ReadableStream({async pull(controller) {
    const through=Math.min(last,next+2);
    const {results}=await db.prepare(
      'SELECT a.part,a.data FROM mai_pub_state_v1 s JOIN mai_pub_object_v1 o ON o.epoch=s.epoch '+
      'JOIN mai_pub_audio_v1 a ON a.epoch=o.epoch AND a.path=o.path AND a.manifest=o.body '+
      'WHERE s.id=1 AND s.build=? AND s.checked>? AND o.path=? AND o.body=? AND a.part BETWEEN ? AND ? ORDER BY a.part'
    ).bind(build,Date.now()-freshness,path,manifest,next,through).all();
    if (results.length!==through-next+1) throw Error('Recording was replaced or withdrawn');
    for (const {part,data} of results) {
      const bytes=decodeBase64(data), from=part*audioChunkBytes;
      if (part!==next || bytes.length!==Math.min(audioChunkBytes,size-from)) throw Error('Incomplete recording');
      controller.enqueue(bytes.subarray(Math.max(0,start-from),end+1-from));
      next++;
    }
    if (next>last) controller.close();
  }});
}

// Newsletter objects have content-addressed names and an independent publication
// lifecycle. A change of the website build must not clear their revocations.
export async function newsletterCheck(env,path) {
  const db=binding(env);
  await schema(db);
  return db.prepare('SELECT observed,visible,metadata FROM mai_newsletter_check_v1 WHERE path=?').bind(path).first();
}

export async function recordNewsletterCheck(env,path,observed,metadata) {
  const db=binding(env);
  await schema(db);
  await db.prepare('INSERT INTO mai_newsletter_check_v1(path,observed,visible,metadata) VALUES(?,?,?,?) '+
    'ON CONFLICT(path) DO UPDATE SET observed=excluded.observed,visible=excluded.visible,metadata=excluded.metadata '+
    'WHERE excluded.observed>observed OR (excluded.observed=observed AND excluded.visible=0)')
    .bind(path,observed,metadata?1:0,metadata ? JSON.stringify(metadata) : null).run();
  return newsletterCheck(env,path);
}
