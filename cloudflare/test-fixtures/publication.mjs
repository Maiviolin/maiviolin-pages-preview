import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// A tiny release with a four-language calendar and no production content.
const build = '2f4cec4b-e481-437b-8af5-477019ef627f';
export const release = {
  buildId: build, renderBuildId: build, packs:['/mai-pub-000.bin'],
  types: ['text/html; charset=utf-8','text/x-component; charset=utf-8','text/javascript','image/jpeg','application/xml','audio/mp4'],
  entries: {}, denied:['/regional-browser/concerts-CoPJMwqk.js'],
};
const parts = [];
let offset = 0;
function add(path, value, type) {
  const body = Buffer.from(value);
  const compressed = [3,5].includes(type) ? 0 : 1;
  const stored = compressed ? gzipSync(body) : body;
  release.entries[path] = [0,offset,stored.length,type,compressed,body.length];
  parts.push(stored);
  offset += stored.length;
}
const script = '/assets/concerts-Abc12345.js';
const rows = [
  {slug:'fixture-public',access:'public',venue:{ja:'Public Hall'}},
  {slug:'fixture-closed',access:'closed',title:{ja:'Closed'},venue:{ja:''},city:{ja:''}},
  {slug:'archive-fixture-closed',access:'closed',venue:{ja:''}},
];
add(script,'export const t = '+JSON.stringify(rows),2);
for (const prefix of ['', '/en','/zh-hant','/de']) {
  const page = prefix + '/concerts';
  add(page, '<html><head><script src="'+script+'"></script></head><body>Public calendar</body></html>',0);
  add(page+'.rsc','0:'+JSON.stringify({__route:'route:'+page,__artifactCompatibility:{schemaVersion:1,deploymentVersion:build}}),1);
}
add('/concerts/fixture-public','<html><head></head><body>Fixture public listing</body></html>',0);
add('/concerts/fixture-picture.jpg',Buffer.from([255,216,...Array.from({length:64},(_,n)=>n),255,217]),3);
add('/sitemap.xml','<urlset><url><loc>https://maiviolin.com/concerts/fixture-public</loc></url></urlset>',4);
export const songPath='/audio/archive/schumann-violin-sonata-1.m4a';
export const audio=Buffer.from('\0\0\0 ftypM4A fixture track, deterministic sample');
release.mediaDigests={[songPath]:createHash('sha256').update(audio).digest('hex')};
add(songPath,audio,5);
export const issuedBytes=Buffer.from([255,216,255,225,...Array.from({length:100},(_,i)=>i),255,217]);
const digest=createHash('sha256').update(issuedBytes).digest('hex');
export const issuedPath='/assets/newsletter/2026/10/issued-fixture-'+digest+'.jpg';
export const issuedMetadata={etag:'"fixture-r2-etag"',lastModified:'Sat, 17 Oct 2026 00:01:03 GMT',disposition:'inline'};
release.newsletterPhotos={[issuedPath]:issuedMetadata};
add(issuedPath,issuedBytes,3);
export const pack = Buffer.concat(parts);
