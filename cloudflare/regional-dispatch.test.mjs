import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { visitorPages, visitorMedia } from '../lib/public-program-path.mjs';
import { release, pack, audio, songPath, issuedPath, issuedBytes, issuedMetadata } from './test-fixtures/publication.mjs';

const fixture = 'data:text/javascript,' + encodeURIComponent('export const programRelease = '+JSON.stringify(release));
const hooks = registerHooks({resolve(specifier, context, next) {
  if (specifier === './program-release.mjs') return {url:fixture,shortCircuit:true};
  return next(specifier,context);
}});
const {default:worker} = await import('./pages.mjs');
hooks.deregister();

const preview='https://maiviolin-region-test.pages.dev';
const fixed='https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site';
const publicPrefix='/_regional/published';
const rootDocument=build=>'0:'+JSON.stringify({__artifactCompatibility:{deploymentVersion:build}});
const approved=body=>({headers:{'X-Mai-Publication':'live-v1','Content-Type':body}});
function d1(){
  const sql=new DatabaseSync(':memory:');
  const builder=(query,args=[])=>({
    bind:(...args)=>builder(query,args), first:()=>sql.prepare(query).get(...args)??null,
    run:()=>({meta:{changes:sql.prepare(query).run(...args).changes}}),
    all:()=>({results:sql.prepare(query).all(...args)}),
  });
  return {prepare:builder, batch:stmts=>Promise.resolve(stmts.map(s=>s.run())),sql};
}
async function setup(t,fullPack=false,upstream=null,build=release.buildId) {
  const calls=[],assets=[];
  t.mock.method(globalThis,'fetch',async (input, options)=>{
    const url=new URL(input.url||input);
    calls.push([url.href, options?.method||'GET']);
    if(url.href===fixed+publicPrefix+'/concerts.rsc') return new Response(rootDocument(build),approved('text/x-component'));
    return await upstream?.(url,options) || new Response('Unlisted fixture',{status:404});
  });
  const db=d1();
  const env={MAI_PREVIEW_FORMS:db,ASSETS:{async fetch(input){
    const key=new URL(input.url).pathname;
    assert.ok(release.packs.includes(key),'only packed assets may be read');
    const content=pack;
    const range=/^bytes=(\d+)-(\d+)$/.exec(input.headers.get('Range'));
    assets.push([key,range?.[0]]);
    if (!range) return new Response(content,{headers:fullPack?{}:{'Content-Length':content.length}});
    const [,ss,es]=range, start=Number(ss),end=Number(es);
    if(fullPack)return new Response(content,{headers:{'Content-Length':content.length}});
    return new Response(content.subarray(start,end+1),{status:206,headers:{
      'Content-Range':'bytes '+start+'-'+end+'/'+content.length,
      'Content-Length':end-start+1,
    }});
  }}};
  const get=(path,options={},host=preview)=>worker.fetch(new Request(host+path,options),env);
  const status=await get('/_regional/publication-status');
  assert.equal(status.status,200);
  assert.equal((await status.json()).ready,build===release.buildId);
  return {get,db,calls,assets};
}

test('public list, approved details, all locales, Flight negotiation, script hydration, calendar and protected details',async t=>{
  const {get,calls}=await setup(t);
  for(const prefix of ['','/en','/zh-hant','/de']) {
    const path=prefix+'/concerts';
    const html=await get(path), text=await html.text();
    assert.equal(html.status,200);
    assert.match(html.headers.get('Content-Type'),/^text\/html/);
    assert.match(html.headers.get('X-Robots-Tag'),/noindex/);
    assert.equal(html.headers.get('X-Mai-Build'),release.buildId);
    for(const headers of [{RSC:'1'},{Accept:'text/x-component'}]) {
      const rsc=await get(path,{headers});
      assert.match(rsc.headers.get('Content-Type'),/^text\/x-component/);
      assert.match(await rsc.text(),/route:/);
    }
    const query=await get(path+'?_rsc=1');
    assert.match(query.headers.get('Content-Type'),/^text\/x-component/);
    const head=await get(path,{method:'HEAD'});assert.equal(await head.text(),'');assert.equal(head.status,200);
    for(const [,script] of text.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:css|js))"/g)){
      assert.equal((await get(script,{method:'HEAD'})).status,200,script);
    }
  }
  const current=await get('/concerts/fixture-public');
  const currentText=await current.text();
  assert.equal(current.status,200);
  assert.match(currentText,/Fixture public listing/);
  const dataPath=Object.keys(release.entries).find(s=>/^\/assets\/concerts-[\w-]+\.js$/.test(s));
  const asset=await get(dataPath);assert.match(asset.headers.get('Content-Type'),/javascript/);
  const module=await import('data:text/javascript;base64,'+Buffer.from(await asset.arrayBuffer()).toString('base64'));
  const closed=module.t.find(row=>row.slug==='fixture-closed');
  assert.equal(closed.access,'closed');assert.equal(closed.venue.ja,'');assert.equal(closed.city.ja,'');
  assert.equal(closed.title.ja,'Closed');
  const archive=module.t.filter(x=>x.slug.startsWith('archive-')&&x.access==='closed');
  assert.equal(archive.length,1);
  for(const item of archive){assert.equal(item.venue.ja,'');assert.equal(item.note,undefined);assert.equal(item.flyers,undefined);}
  for(const path of ['/concerts/fixture-closed','/concerts/fixture-closed.rsc','/concerts/a-removed-publication','/concerts/a-removed-publication.rsc','/%5Frelease-pack/program-00.bin','/_release-pack/program-00.bin','/_regional/published/concerts', '/regional-browser/concerts-CoPJMwqk.js']) {
    assert.equal((await get(path)).status,404,path);
  }
  assert.equal(calls.length,1,'all release reads were served by the packed release');
});

test('media reads reproduce exact bytes with ranged binding or full-pack binding',async t=>{
 for(const fullPack of [false,true])await t.test(fullPack?'full binding':'206 binding',async t=>{
  const {get}=await setup(t,fullPack);
  const path=Object.keys(release.entries).find(s=>s.startsWith('/concerts/')&&s.endsWith('.jpg'));
  const full=await get(path),data=Buffer.from(await full.arrayBuffer());
  assert.equal(full.status,200);assert.match(full.headers.get('Content-Type'),/^image\/jpeg/);
  assert.equal(data[0],0xff);assert.equal(data[1],0xd8);
  const part=await get(path,{headers:{Range:'bytes=7-42'}});
  assert.equal(part.status,206);assert.deepEqual(Buffer.from(await part.arrayBuffer()),data.subarray(7,43));
  assert.equal(part.headers.get('Content-Range'),'bytes 7-42/'+data.length);
  const suffix=await get(path,{headers:{Range:'bytes=-17'}});
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()),data.subarray(-17));
  const invalid=await get(path,{headers:{Range:'bytes='+data.length+'-'}});
  assert.equal(invalid.status,416);assert.equal(invalid.headers.get('Content-Range'),'bytes */'+data.length);
  const head=await get(path,{method:'HEAD'});assert.equal(Number(head.headers.get('Content-Length')),data.length);
  const ifRange=await get(path,{headers:{Range:'bytes=0-4','If-Range':'"old-release"'}});
  assert.equal(ifRange.status,200,'mismatched If-Range needs complete response');
 });
});

test('signup uses native multilingual form without writes; unsupported routes and hosts preserve their own handlers',async t=>{
 const {get,db,calls}=await setup(t);
 const before=db.sql.prepare('SELECT total_changes() AS n').get().n;
 const signup=await get('/fan-club/join?lang=zh-Hans');
 assert.equal(signup.status,200);assert.equal(signup.headers.get('Content-Language'),'zh-Hans');
 assert.match(await signup.text(),/<form/);
 assert.equal(db.sql.prepare('SELECT total_changes() AS n').get().n,before,'a GET signup must not create a member');
 const unknown=await get('/blog/not-a-known-post');
 assert.equal(unknown.status,404);assert.ok(calls.at(-1)[0].endsWith('/blog/not-a-known-post'));
 const other=await get('/concerts',{},'https://unrelated.example');
 assert.notEqual(other.headers.get('X-Mai-Content'),'regional-publication');
 assert.equal((await get('/_regional/publication-status',{},'https://maiviolin.com')).status,404);
 const post=await get('/concerts',{method:'POST'});assert.equal(post.status,405);
});

test('a newly verified release cannot resurrect old or non-sitemap details; current warm and repeated reads use the same build',async t=>{
 const build='6fd790e1-ad88-4f36-91bc-b64de5109767';
 const known='/concerts/newly-announced';
 const privateDetail='/concerts/not-in-new-sitemap';
 const wire=rootDocument(build);
 const xml='<urlset>'+['/','/concerts',known].map(s=>'<url><loc>https://maiviolin.com'+s+'</loc></url>').join('')+'</urlset>';
 const time=1700000000000;
 let now=time;
 t.mock.method(Date,'now',()=>now);
 const {get,calls}=await setup(t,false,async url=>{
   if(url.pathname===publicPrefix+'/sitemap.xml')return new Response(xml,approved('application/xml'));
   if(url.pathname===publicPrefix+known+'.rsc')return new Response(wire,approved('text/x-component'));
   return new Response('process must deny this simulated unlisted source detail',approved('text/html'));
 },build);
 const options={headers:{'X-Mai-Expected-Build':build,'X-Mai-Refresh':'1'}};
 const probe=await get(privateDetail);
 assert.equal(probe.status,503);
 assert.equal(calls.some(([url])=>url.endsWith(privateDetail)),false);
 const mismatch=await get('/sitemap.xml',{headers:{...options.headers,'X-Mai-Expected-Build':release.buildId}});
 assert.equal(mismatch.status,409);
 now++;
 assert.equal((await get('/sitemap.xml',options)).headers.get('X-Mai-Refresh'),'stored');
 const denied=await get(privateDetail);
 assert.equal(denied.status,404);
 assert.equal(calls.some(([url])=>url.endsWith(privateDetail)),false);
 now++;
 const args=known+'.rsc', first=await get(args,options);
 assert.equal(first.status,200);assert.equal(first.headers.get('X-Mai-Refresh'),'stored');
 assert.equal(await first.text(),wire);
 now++;
 const second=await get(args,options);
 assert.equal(second.headers.get('X-Mai-Refresh'),'verified');
 assert.equal(second.headers.get('X-Mai-Build'),build);
 assert.equal(await (await get(args)).text(),wire);
 assert.equal((await get('/concerts/fixture-public')).status,404,'detail excluded from new sitemap stays unavailable');
});

test('the current and following releases can warm unbundled visitor HTML, Flight, client code and exact media',async t=>{
 for(const build of [release.buildId,'6fd790e1-ad88-4f36-91bc-b64de5109767']) await t.test(build,async t=>{
  const wire=path=>'0:'+JSON.stringify({__route:'route:'+path,__artifactCompatibility:{deploymentVersion:build}});
  const html=path=>'<script>self.__VINEXT_RSC_CHUNKS__.push('+JSON.stringify(wire(path))+')</script>';
  const js='/assets/contact-client-abc12345.js', empty='/assets/performance-review-publication-abc12345.js';
  const {get,calls,db,assets}=await setup(t,false,async url=>{
    const path=url.pathname.slice(publicPrefix.length);
    if(visitorPages.includes(path)) return new Response(html(path),approved('text/html'));
    if(path.endsWith('.rsc') && visitorPages.includes(path.slice(0,-4))) return new Response(wire(path.slice(0,-4)),approved('text/x-component'));
    if(path===js || path===empty) return new Response(path===empty ? null : 'export default 7',approved('text/javascript'));
    if(path===songPath) return new Response(audio,approved('audio/mp4'));
    if(visitorMedia.includes(path) && path.endsWith('.png')) return new Response(new Uint8Array([137,80,78,71,13,10,26,10]),approved('image/png'));
    if(visitorMedia.includes(path)){
      const webp=path.endsWith('.webp');
      const bytes=webp ? new TextEncoder().encode('RIFF1234WEBPhello') : new Uint8Array([255,216,255,1,2,3]);
      return new Response(bytes,approved(webp ? 'image/webp' : 'image/jpeg'));
    }
  },build);
  const opts={headers:{'X-Mai-Expected-Build':build,'X-Mai-Refresh':'1'}};
  assert.equal(visitorPages.length,43);
  assert.equal(visitorMedia.length,37);
  for(const path of [...visitorPages.flatMap(p=>[p,p+'.rsc']),...visitorMedia,js,empty]){
    const warm=await get(path,opts);
    assert.equal(warm.status,200,path);
    assert.equal(warm.headers.get('X-Mai-Refresh'),'stored',path);
    await warm.arrayBuffer();
  }
  const before=calls.length;
  const marker=JSON.parse(db.sql.prepare('SELECT body FROM mai_pub_object_v1 WHERE path=?').get(songPath).body);
  assert.equal(marker.packed,release.mediaDigests[songPath]);
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM mai_pub_audio_v1').get().n,0,'identical checked bytes reuse the pack across builds');
  const seek=await get(songPath,{headers:{Range:'bytes=5-17'}});
  assert.equal(seek.status,206);
  assert.equal(seek.headers.get('X-Mai-Build'),build);
  assert.match(assets.at(-1)[1],/^bytes=/);
  assert.deepEqual(Buffer.from(await seek.arrayBuffer()),audio.subarray(5,18));
  for(const path of visitorPages) {
    const res=await get(path+'?subject=music');
    assert.equal(await res.text(),html(path));
    assert.equal((await get(path+'?_rsc=1')).headers.get('Content-Type'),'text/x-component');
    const head=await get(path,{method:'HEAD'});
    assert.equal(head.headers.get('X-Mai-Build'),build);
    assert.equal(head.body,null);
    for(const method of ['GET','HEAD']) {
      const query='?utm_source=printed%20QR&lang=de&tag=1&tag=2';
      const redirect=await get(path+'/'+query,{method});
      assert.equal(redirect.status,308,path);
      assert.equal(redirect.headers.get('Location'),path+query);
      assert.equal(redirect.body,null);
    }
  }
  for(const prefix of ['', '/en', '/de', '/zh-hant']) {
    const landing=prefix+'/violinist';
    const qr=await get(landing+'/?utm_source=qr#introduction-next');
    assert.equal(qr.headers.get('Location'),landing+'?utm_source=qr');
    assert.equal(await (await get(qr.headers.get('Location'))).text(),html(landing));
    for(const destination of ['/contact','/booking','/biography','/story#my-story','/music-video','/discography']) {
      const path=prefix+destination;
      assert.equal(await (await get(path)).text(),html(path.split('#')[0]));
    }
  }
  const album=await get('/images/album-les-ailes.jpeg',{headers:{Range:'bytes=0-2'}});
  assert.equal(album.status,206);
  assert.equal(album.headers.get('Content-Type'),'image/jpeg');
  assert.deepEqual(new Uint8Array(await album.arrayBuffer()),new Uint8Array([255,216,255]));
  const poster='/fan-club/bank-transfer.jpg';
  const img=await get('/_vinext/image?url='+encodeURIComponent(poster)+'&w=1600&q=75');
  assert.equal(img.headers.get('Content-Type'),'image/jpeg');
  assert.equal((await get(poster,{headers:{Range:'bytes=2-3'}})).status,206);
  assert.equal(await (await get(js)).text(),'export default 7');
  assert.equal(await (await get(empty)).text(),'');
  assert.equal(before,calls.length,'no origin request for warmed visitor routes and dependencies');
  for(const prefix of ['/en','/de','/zh-hant']) {
    for(const page of ['/fanclub-contact','/fanclub-requests']) {
      assert.equal((await get(prefix+page)).status,404);
      assert.equal((await get(prefix+page+'.rsc')).status,404);
    }
  }
  const join=await get('/fan-club/join?lang=zh-Hant');
  assert.match(await join.text(),/<form/);
  const alias=await get('/de/fan-club',{},'https://maiviolin.com');
  assert.equal(alias.status,302);assert.equal(alias.headers.get('Location'),'/fan-club');
 });
});

test('issued images retain canonical email semantics, bounded checking, and cross-release withdrawal', async t=>{
  let now=1700000000000, mode='valid', available=true;
  t.mock.method(Date,'now',()=>now);
  const {get,calls,db}=await setup(t,false,async (url,opts)=>{
    assert.equal(url.pathname,publicPrefix+issuedPath,'only the explicitly issued public object may be checked');
    const method=opts?.method || 'GET';
    if (!available) throw Error('source temporarily unavailable');
    const headers={'X-Mai-Publication':'live-v1','Content-Type':'image/jpeg','Content-Length':String(issuedBytes.length),
      ETag:issuedMetadata.etag,'Last-Modified':issuedMetadata.lastModified,'Content-Disposition':'inline'};
    if (mode==='withdrawn') return new Response(null,{status:410,headers});
    if (mode==='unmarked') return new Response(null,{status:404});
    if (mode==='head-blocked' && method==='HEAD') return new Response(null,{status:503,headers});
    return new Response(method==='HEAD' ? null : mode==='corrupt'?Buffer.alloc(issuedBytes.length):issuedBytes,{headers});
  });
  const options={headers:{'X-Mai-Expected-Build':release.buildId,'X-Mai-Refresh':'1'}};
  mode='corrupt';
  assert.equal((await get(issuedPath,options)).status,503,'wrong full-file SHA must not acknowledge refresh');
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM mai_newsletter_check_v1').get().n,0);
  mode='valid';
  const warm=await get(issuedPath,options);
  assert.equal(warm.headers.get('X-Mai-Refresh'),'verified');assert.equal(warm.headers.get('X-Mai-Build'),release.buildId);
  assert.deepEqual(Buffer.from(await warm.arrayBuffer()),issuedBytes);
  const checked=calls.length;available=false;
  for(const host of [preview,'https://maiviolin.com']) {
    const head=await get(issuedPath,{method:'HEAD'},host);
    assert.equal(head.status,200);assert.equal(head.body,null);
    for(const [name,value] of Object.entries({'content-type':'image/jpeg','content-length':String(issuedBytes.length),
      'cache-control':'public, max-age=31536000, immutable','etag':issuedMetadata.etag,'last-modified':issuedMetadata.lastModified,
      'access-control-allow-origin':'*','cross-origin-resource-policy':'cross-origin','x-content-type-options':'nosniff'})) {
      assert.equal(head.headers.get(name),value,name);
    }
    assert.match(head.headers.get('X-Robots-Tag'),/noindex/);
    for(const method of ['GET','HEAD']) {
      const conditional=await get(issuedPath,{method,headers:{'If-None-Match':'W/'+issuedMetadata.etag}},host);
      assert.equal(conditional.status,304);assert.equal(conditional.body,null);
    }
    assert.equal((await get(issuedPath,{headers:{'If-Modified-Since':issuedMetadata.lastModified}},host)).status,304);
    const seek=await get(issuedPath,{headers:{Range:'bytes=3-18','If-Range':issuedMetadata.etag}},host);
    assert.equal(seek.status,206);assert.equal(seek.headers.get('Content-Range'),'bytes 3-18/'+issuedBytes.length);
    assert.deepEqual(Buffer.from(await seek.arrayBuffer()),issuedBytes.subarray(3,19));
    assert.equal((await get(issuedPath,{headers:{Range:'bytes=2000000-'}},host)).status,416);
    assert.equal((await get(issuedPath,{headers:{Range:'bytes=3-18','If-Range':'"different"'}},host)).status,200);
  }
  assert.equal(calls.length,checked,'replay must survive a regional origin outage, including official indexing');
  now+=3600001;
  assert.equal((await get(issuedPath)).status,503,'expired per-image attestations cannot authorize stale media');
  available=true; mode='head-blocked';
  assert.deepEqual(Buffer.from(await (await get(issuedPath)).arrayBuffer()),issuedBytes);
  assert.equal(calls.at(-1)[1],'GET','non-authoritative HEAD failures can recover by full hash-checked GET');
  mode='unmarked'; now++;
  assert.equal((await get(issuedPath,{...options,method:'HEAD'})).status,503);
  assert.equal((await get(issuedPath)).status,200,'unmarked failure must not record a removal');
  mode='withdrawn';now++;
  const removed=await get(issuedPath,{...options,method:'HEAD'});
  assert.equal(removed.status,404);assert.equal(removed.headers.get('X-Mai-Refresh'),'withdrawn');
  assert.equal(removed.headers.get('X-Mai-Build'),release.buildId);
  const oldCount=calls.length;
  db.sql.prepare('UPDATE mai_pub_state_v1 SET build=?,epoch=?').run('7b3365f6-2525-4e78-bd03-a53b00294527',now);
  available=false;
  assert.equal((await get(issuedPath)).status,404);assert.equal(calls.length,oldCount);
  assert.equal((await get(issuedPath,options)).status,409,'a stale scheduled job cannot attest a newer build');
});
