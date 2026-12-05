import { fixedOrigin, publishedKind, publishedPrefix } from '../lib/public-program-path.mjs';
import { compiledBuild, matchesOriginRendering, knownPublication, excludedAsset, readCompiled } from './release-reader.mjs';
import { refreshPublication, publicationStatus, readPublication, storePublication, notePublicationRemoval, publicationWithdrawn, approvedPublicationDetail } from './publication-store.mjs';

const statusPath = '/_regional/publication-status';
const previewHost = /^(?:[a-z0-9-]+\.)?maiviolin-region-test\.pages\.dev$/;
const noStore = { 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow, noarchive' };
const error = (status) => new Response(null, {status,headers:noStore});
const recent = state => state?.build && state.checkedAt > Date.now() - 60 * 60 * 1000;
const publishedDocument = kind => ['page','rsc','xml'].includes(kind);

function resourcePath(request, url) {
  let path = url.pathname.replace(/\/$/, '') || '/';
  if (path === '/index.rsc') path = '/.rsc';
  if (publishedKind(path) === 'page' && (url.searchParams.has('_rsc') ||
      request.headers.get('RSC') === '1' || request.headers.get('Accept')?.includes('text/x-component'))) {
    path = path === '/' ? '/.rsc' : path + '.rsc';
  }
  return path;
}

async function warm(env, path, state, request) {
  const kind = publishedKind(path);
  if (!recent(state) || request.headers.get('X-Mai-Expected-Build') !== state.build) return error(409);
  if (!publishedDocument(kind) && kind !== 'browser') return error(404);
  const startedAt = Date.now();
  const cached = await readPublication(env,state.build,path);
  if (cached && (kind === 'browser' || Number(cached.headers.get('X-Mai-Verified-At')) > startedAt - 90_000)) {
    cached.headers.set('X-Mai-Refresh','verified');
    return cached;
  }
  const source = await fetch(fixedOrigin + publishedPrefix + path, {
    headers:kind === 'rsc' ? {'Accept':'text/x-component',RSC:'1'} : {},
    redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(12000),
  });
  if (source.status !== 200 || source.headers.get('X-Mai-Publication') !== 'live-v1') {
    const withdrawn = [403,404,410].includes(source.status) && source.headers.get('X-Mai-Publication') === 'live-v1';
    if (withdrawn) await notePublicationRemoval(env,state.build,path,startedAt,knownPublication(path));
    await source.body?.cancel();
    return error(withdrawn ? source.status : 503);
  }
  if (!await storePublication(env,state.build,path,source.clone(),startedAt)) {
    await source.body?.cancel(); return error(503);
  }
  const headers = new Headers(noStore);
  headers.set('Content-Type',source.headers.get('Content-Type'));
  headers.set('X-Mai-Refresh','stored');
  headers.set('X-Mai-Build',state.build);
  return new Response(source.body,{headers});
}

export async function regionalPublication(request,env,ctx) {
  const url = new URL(request.url);
  // Packed members are accessible only through their current published routes.
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { return error(400); }
  if (/^\/+mai-pub-[a-z0-9-]+\.bin(?:\/|$)/i.test(decoded)) return error(404);
  if (excludedAsset(decoded) || /(?:^|\/)concerts-(?:CoPJMwqk|CijE2Rrs)\.js(?:\/|$)/.test(decoded)) return error(404);
  if (/^\/+_(?:release-pack|regional)(?:\/|$)/i.test(decoded) && url.pathname !== statusPath) return error(404);
  if (url.pathname === statusPath) {
    if (!previewHost.test(url.hostname) || request.method !== 'GET') return error(404);
    const state = await refreshPublication(env,fetch,compiledBuild);
    return Response.json(state,{status:recent(state)?200:503,headers:noStore});
  }
  if (!['GET','HEAD'].includes(request.method) || !(previewHost.test(url.hostname) || url.hostname === 'maiviolin.com')) return null;
  let path = resourcePath(request,url);
  if (excludedAsset(path)) return error(404);
  if (path === '/_vinext/image') {
    const image = url.searchParams.get('url') || '';
    if (knownPublication(image) && /^\/(?:concerts|images)\//.test(image)) path = image;
  }
  const kind = publishedKind(path);
  if (!knownPublication(path) && !publishedDocument(kind) && kind !== 'browser') return null;
  let state = await publicationStatus(env,compiledBuild);
  if (!recent(state)) state = await refreshPublication(env,fetch,compiledBuild);
  else if (ctx && state.checkedAt < Date.now()-300000) ctx.waitUntil(refreshPublication(env,fetch,compiledBuild));
  const embedded = recent(state) && state.build === compiledBuild;
  const refresh = previewHost.test(url.hostname) && request.method === 'GET' && request.headers.get('X-Mai-Refresh') === '1';
  if (embedded) {
    if (refresh && request.headers.get('X-Mai-Expected-Build') !== compiledBuild) return error(409);
    if (knownPublication(path)) {
      if (matchesOriginRendering && refresh && (publishedDocument(kind) || kind === 'browser')) {
        return warm(env,path,state,request);
      }
      if ((publishedDocument(kind) || kind === 'browser') && await publicationWithdrawn(env,compiledBuild,path)) return error(404);
      if (matchesOriginRendering && (publishedDocument(kind) || kind === 'browser')) {
        const latest = await readPublication(env,state.build,path);
        if (latest) return request.method === 'HEAD' ? new Response(null,latest) : latest;
      }
      const response = await readCompiled(request,env,path);
      if (response?.ok && refresh) response.headers.set('X-Mai-Refresh','verified');
      return response || error(503);
    }
    if (publishedDocument(kind)) return error(404);
    return null;
  }
  if (refresh) return warm(env,path,state,request);
  if (recent(state) && (publishedDocument(kind) || kind === 'browser')) {
    if (await publicationWithdrawn(env,state.build,path)) return error(404);
    const saved = await readPublication(env,state.build,path);
    if (saved) return request.method === 'HEAD' ? new Response(null,saved) : saved;
  }
  if (/\/concerts\/[a-z0-9-]+(?:\.rsc)?$/.test(path)) {
    const eligible = recent(state) ? await approvedPublicationDetail(env,state.build,path) : null;
    if (eligible !== true) return error(eligible === false ? 404 : 503);
  }
  // A verified publication must precede serving locally stored documents. If no
  // approved local release is available, the existing live path handles the read.
  return null;
}
