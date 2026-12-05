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
