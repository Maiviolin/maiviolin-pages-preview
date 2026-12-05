import { register } from 'node:module';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, destination] = process.argv.slice(2);
if (!source || !destination) throw new Error('Usage: node render-public-program.mjs <built-site> <output-dir>');
const src = resolve(source);
const output = resolve(destination);
await mkdir(output, {recursive: true});
const stub = 'data:text/javascript,' + encodeURIComponent('export const env = {};');
register('data:text/javascript,' + encodeURIComponent(
  'export async function resolve(s,c,next){if(s==="cloudflare:workers") return {shortCircuit:true,url:' +
  JSON.stringify(stub) + '};return next(s,c)}'), import.meta.url);
const { default: worker } = await import(pathToFileURL(join(src, 'dist/server/index.js')));
const { fixedOrigin, publishedPrefix, officialOrigin, publishedKind, visitorPages } = await import(pathToFileURL(join(src, 'lib/public-program-path.mjs')));
const origin = fixedOrigin + publishedPrefix;
async function render(path, kind) {
  const response = await worker.fetch(new Request(origin + path), {}, {waitUntil() {}});
  const expected = {html:'text/html', rsc:'text/x-component', xml:'xml'}[kind];
  if (response.status !== 200 || !response.headers.get('content-type')?.includes(expected) ||
      response.headers.get('x-mai-publication') !== 'live-v1') {
    throw new Error('Invalid ' + kind + ' response for ' + path + ': ' + response.status);
  }
  const body = await response.text();
  if (kind === 'html' && !body.includes('</html>')) throw new Error('Incomplete HTML: ' + path);
  if (kind === 'rsc') parseDeployment(body, path);
  return body;
}
function parseDeployment(body, path) {
  const rows = body.split('\n').filter(line => line.startsWith('0:{'));
  if (rows.length !== 1) throw new Error('Invalid RSC model: ' + path);
  const model = JSON.parse(rows[0].slice(2));
  const page = path.slice(0,-4) || '/';
  const meta = model.__artifactCompatibility;
  if (model.__route !== 'route:' + page || meta?.schemaVersion !== 1 ||
      !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(meta.deploymentVersion)) {
    throw new Error('Invalid RSC deployment or route: ' + path);
  }
  return meta.deploymentVersion;
}
const sitemap = await render('/sitemap.xml','xml');
const documents = new Map([['/sitemap.xml', ['sitemap.xml', sitemap]]]);
const pages = new Set(['/','/en','/de','/zh-hant']);
for (const [, loc] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const url = new URL(loc);
  if (url.origin === officialOrigin && !url.search && !url.hash && publishedKind(url.pathname) === 'page') {
    pages.add(url.pathname);
  }
}
if (!['','/en','/de','/zh-hant'].every(lang => pages.has(lang + '/concerts'))) throw Error('Missing concert locales');
for (const path of visitorPages) {
  if (!pages.has(path)) throw Error('Visitor page missing from public sitemap: ' + path);
}
for (const path of pages) {
  const base = path.replace(/^\//, '');
  const rel = base ? base + '/' : '';
  const html = await render(path,'html');
  if (visitorPages.includes(path) && !html.includes('<link rel="canonical" href="' + officialOrigin + path + '"')) {
    throw Error('Unexpected visitor canonical: ' + path);
  }
  documents.set(path, [rel + 'index.html', html]);
  const rsc = (path === '/' ? '/' : path) + '.rsc';
  const model = await render(rsc,'rsc');
  if (!html.includes(parseDeployment(model,rsc))) throw Error('HTML and RSC build mismatch: ' + path);
  documents.set(rsc, [rel + 'index.rsc', model]);
}
documents.set('/news-feed.xml', ['news-feed.xml', await render('/news-feed.xml','xml')]);
const buildIds = new Set();
const manifest = {};
for (const [path,[file,body]] of documents) {
  if (file.endsWith('.rsc')) buildIds.add(parseDeployment(body,path));
  const target = join(output,file);
  await mkdir(dirname(target), {recursive:true});
  await writeFile(target,body);
  manifest[path] = file;
}
if (buildIds.size !== 1) throw Error('Renderer changed during capture');
await writeFile(join(output,'document-map.json'), JSON.stringify(manifest));
console.log(documents.size + ' public documents rendered, build ' + [...buildIds][0]);
