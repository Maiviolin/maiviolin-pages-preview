import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { approvedPublicationDetail, publicationStatus, refreshPublication, releaseBuild, storePublication, readPublication, publicationWithdrawn, notePublicationRemoval } from './publication-store.mjs';

const build1='7b3365f6-2525-4e78-bd03-a53b00294527';
const build2='2d95ac2b-98a6-47fe-8aea-0c2b21d18000';
const origin='https://maiviolin.com';
const site='https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site/_regional/published';
const doc=build=>'0:'+JSON.stringify({__artifactCompatibility:{schemaVersion:1,deploymentVersion:build}});
function official(body,type='text/x-component') {
  return new Response(body,{headers:{'X-Mai-Publication':'live-v1','Content-Type':type}});
}
function database(sqlite=new DatabaseSync(':memory:')) {
  const prepare=(sql,params=[])=>({
    first:()=>sqlite.prepare(sql).get(...params) || null,
    all:()=>({results:sqlite.prepare(sql).all(...params)}),
    run:()=>({meta:{changes:sqlite.prepare(sql).run(...params).changes}}),
    bind:(...params)=>prepare(sql,params),
  });
  return {prepare, batch:stmts=>{
    sqlite.exec('BEGIN');
    try {const results=stmts.map(stmt=>stmt.run()); sqlite.exec('COMMIT'); return Promise.resolve(results);}
    catch(error){sqlite.exec('ROLLBACK'); return Promise.reject(error);}
  }};
}
const sitemap=paths=>'<urlset>'+['/','/concerts',...paths].map(path=>'<url><loc>'+origin+path+'</loc></url>').join('')+'</urlset>';

test('recognizes only a well-formed runtime compatibility deployment version in plain RSC and escaped HTML',()=>{
  assert.equal(releaseBuild(doc(build1)),build1);
  assert.equal(releaseBuild('<script>self.__VINEXT_RSC_CHUNKS__.push('+JSON.stringify(doc(build1))+')</script>'),build1);
  assert.equal(releaseBuild(JSON.stringify({deploymentVersion:build1})),null);
  assert.equal(releaseBuild(doc('invalid')),null);
  assert.equal(releaseBuild('<p>'+doc(build1)+'</p>'),null);
});

test('source freshness, deduplication, positive scope, withdrawal, revision and expiry',async t=>{
  let now=1700000000000;
  t.mock.method(Date,'now',()=>now);
  const env={MAI_PREVIEW_FORMS:database()};
  let build=build1, locations=['/concerts/published'], probes=0, manifests=0;
  const source=async url=>{
    if(url===site+'/concerts.rsc') {probes++; return official(doc(build));}
    if(url===site+'/sitemap.xml') {manifests++;return official(sitemap(locations),'application/xml');}
    throw Error('Unexpected URL: '+url);
  };
  assert.deepEqual(await refreshPublication(env,source,build1),{build:build1,ready:true,checkedAt:now,generation:now});
  assert.equal(await publicationWithdrawn(env,build1,'/concerts'),false);
  assert.equal((await refreshPublication(env,source)).ready,false);
  assert.equal(probes,1);
  assert.equal(await approvedPublicationDetail(env,build1,'/concerts/published'),null);
  now++;
  assert.equal(await storePublication(env,build1,'/concerts',official(doc(build1),'text/html'),now,source),true);
  const saved=await readPublication(env,build1,'/concerts');
  assert.equal(await saved.text(),doc(build1));
  assert.equal(saved.headers.get('X-Mai-Verified-At'),String(now));
  assert.equal(saved.headers.get('X-Mai-Build'),build1);
  assert.equal(await storePublication(env,build1,'/concerts',official(doc(build2),'text/html'),now,source),false);
  assert.equal(await storePublication(env,build1,'/concerts.rsc',new Response(doc(build1)),now,source),false);
  assert.equal(await storePublication(env,build1,'/assets/AdminPageClient-12345678.js',official('private','text/javascript'),now,source),false);
  assert.equal(await storePublication(env,build1,'/api/orders',official(''),now,source),false);
  assert.equal(await storePublication(env,build1,'/concerts/not-listed.rsc',official(doc(build1)),now,source),false);
  assert.equal(await storePublication(env,build1,'/concerts/published.rsc',official(doc(build1)),now,source),true);
  assert.equal(manifests,1);
  assert.equal(await approvedPublicationDetail(env,build1,'/concerts/published.rsc'),true);
  assert.equal(await approvedPublicationDetail(env,build1,'/concerts/not-listed'),false);
  assert.equal(await publicationWithdrawn(env,build1,'/concerts/not-listed.rsc'),true);
  now++;
  assert.equal(await notePublicationRemoval(env,build1,'/concerts/garbage',now),false);
  assert.equal(await notePublicationRemoval(env,build1,'/concerts',now),true);
  assert.equal(await publicationWithdrawn(env,build1,'/concerts.rsc'),true);
  assert.equal(await storePublication(env,build1,'/concerts',official(doc(build1),'text/html'),now,source),false);
  assert.equal(await publicationWithdrawn(env,build1,'/concerts'),true);
  assert.equal(await readPublication(env,build1,'/concerts'),null);
  locations=[];
  now++;
  assert.equal(await storePublication(env,build1,'/sitemap.xml',official(sitemap(locations),'application/xml'),now,source),true);
  assert.equal(await readPublication(env,build1,'/concerts/published.rsc'),null);
  assert.equal(await approvedPublicationDetail(env,build1,'/concerts/published.rsc'),false);
  now+=61000;
  build=build2;
  assert.equal((await refreshPublication(env,source,build1)).ready,false);
  assert.deepEqual(await publicationStatus(env,build2),{build:build2,ready:true,checkedAt:now,generation:now});
  const generation=now;
  now+=61000;
  assert.equal((await refreshPublication(env,source,build2)).generation,generation);
  assert.equal(await readPublication(env,build1,'/sitemap.xml'),null);
  assert.equal(await publicationWithdrawn(env,build1,'/concerts'),true);
  now+=3600001;
  assert.equal((await publicationStatus(env,build2)).ready,false);
  assert.equal(await readPublication(env,build2,'/concerts'),null);
  assert.equal((await refreshPublication(env,async()=>new Response('error',{status:403}),build2)).ready,false);
  now+=61000;
  build=build1;
  const rollback=await refreshPublication(env,source,build1);
  assert.equal(rollback.build,build1);
  assert.ok(rollback.generation>generation);
});

test('a delayed earlier probe cannot undo a newer release across isolates',async t=>{
  let now=1700000000000;
  t.mock.method(Date,'now',()=>now);
  const sqlite=new DatabaseSync(':memory:');
  const old={MAI_PREVIEW_FORMS:database(sqlite)}, recent={MAI_PREVIEW_FORMS:database(sqlite)};
  let notify,unblock;
  const waiting=new Promise(resolve=>{notify=resolve;});
  const delayed=refreshPublication(old,async()=>{notify();return new Promise(resolve=>{unblock=resolve;});});
  await waiting;
  now+=10;
  await refreshPublication(recent,async()=>official(doc(build2)));
  unblock(official(doc(build1)));
  await delayed;
  assert.equal((await publicationStatus(old,build2)).ready,true);
});

test('unavailable D1 or upstream cannot enable a fallback',async()=>{
  assert.deepEqual(await refreshPublication({},async()=>official(doc(build1))),{build:null,ready:false,checkedAt:0,generation:0});
  assert.equal(await publicationWithdrawn({},build1,'/concerts'),true);
  assert.equal(await readPublication({},build1,'/concerts'),null);
});

test('verified visitor images preserve multichunk bytes, ranges, version guards and removals',async t=>{
  const path='/images/mai-suzuki-portrait.jpg', env={MAI_PREVIEW_FORMS:database()};
  const now=Date.now(); t.mock.method(Date,'now',()=>now);
  const probe=async()=>official(doc(build1));
  await refreshPublication(env,probe);
  const bytes=Uint8Array.from({length:520000},(_,i)=>i%239);
  bytes.set([255,216,255]);
  assert.equal(await storePublication(env,build1,path,official(bytes,'image/webp'),now,probe),false);
  assert.equal(await storePublication(env,build1,path,official('not an image','image/jpeg'),now,probe),false);
  assert.equal(await storePublication(env,build1,path,official(bytes,'image/jpeg'),now,async()=>official(doc(build2))),false);
  assert.equal(await storePublication(env,build1,path,official(bytes,'image/jpeg'),now,probe),true);
  const saved=await readPublication(env,build1,path);
  assert.equal(saved.headers.get('Content-Length'),String(bytes.length));
  assert.deepEqual(new Uint8Array(await saved.arrayBuffer()),bytes);
  const request=(method,range)=>new Request(origin+path,{method,headers:range ? {Range:range}:{}});
  const range=await readPublication(env,build1,path,request('GET','bytes=193000-395000'));
  assert.equal(range.status,206);
  assert.deepEqual(new Uint8Array(await range.arrayBuffer()),bytes.slice(193000,395001));
  const head=await readPublication(env,build1,path,request('HEAD'));
  assert.equal(head.body,null);
  assert.equal((await readPublication(env,build1,path,request('GET','bytes=520000-'))).status,416);
  assert.equal(await storePublication(env,build1,path,official(new Uint8Array([255,216,255,0]),'image/jpeg'),now,probe),false);
  assert.deepEqual(new Uint8Array(await (await readPublication(env,build1,path)).arrayBuffer()),bytes);
  assert.equal(await storePublication(env,build1,'/images/private-portrait.jpg',official(bytes,'image/jpeg'),now,probe),false);
  assert.equal(await notePublicationRemoval(env,build1,path,now),true);
  assert.equal(await readPublication(env,build1,path),null);
});

test('a changed first-party recording streams full playback and multiple Safari ranges; interruption never commits partial media',async t=>{
 const sqlite=new DatabaseSync(':memory:'), env={MAI_PREVIEW_FORMS:database(sqlite)};
 let now=1700000000000; t.mock.method(Date,'now',()=>now);
 const path='/audio/archive/schumann-violin-sonata-1.m4a', probe=async()=>official(doc(build1));
 await refreshPublication(env,probe);
 const bytes=new Uint8Array(3*1024*1024+991);
 bytes.set(new TextEncoder().encode('1234ftypM4A '));
 for(let i=16;i<bytes.length;i++)bytes[i]=i%251;
 assert.equal(await storePublication(env,build1,path,official('short','audio/mp4'),now,probe),false);
 assert.equal(await storePublication(env,build1,path,official(bytes,'image/jpeg'),now,probe),false);
 assert.equal(await storePublication(env,build1,path,official(bytes,'audio/mp4'),now,probe),true);
 const read=(range,method='GET')=>readPublication(env,build1,path,new Request(origin+path,{method,headers:range ? {Range:range} : {}}));
 assert.deepEqual(new Uint8Array(await (await read(null)).arrayBuffer()),bytes);
 for(const [range,start,end] of [['bytes=0-1',0,2],['bytes=775000-796000',775000,796001],['bytes=-63',bytes.length-63,bytes.length]]){
   const res=await read(range); assert.equal(res.status,206);
   assert.equal(res.headers.get('Content-Range'),'bytes '+start+'-'+(end-1)+'/'+bytes.length);
   assert.deepEqual(new Uint8Array(await res.arrayBuffer()),bytes.slice(start,end));
 }
 assert.equal((await read(null,'HEAD')).body,null);
 assert.equal((await read('bytes='+bytes.length+'-')).status,416);
 now++; sqlite.exec("CREATE TRIGGER interrupt_write BEFORE INSERT ON mai_pub_audio_v1 WHEN NEW.part=1 BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
 const edited=new Uint8Array(bytes); edited[20]++;
 assert.equal(await storePublication(env,build1,path,official(edited,'audio/mp4'),now,probe),false);
 assert.deepEqual(new Uint8Array(await (await read('bytes=18-22')).arrayBuffer()),bytes.slice(18,23));
 now++; sqlite.exec('DROP TRIGGER interrupt_write');
 assert.equal(await storePublication(env,build1,path,official(edited,'audio/mp4'),now,probe),true);
 assert.deepEqual(new Uint8Array(await (await read('bytes=18-22')).arrayBuffer()),edited.slice(18,23));
 now++;
 assert.equal(await notePublicationRemoval(env,build1,path,now),true);
 assert.equal(await read(null),null);
});
