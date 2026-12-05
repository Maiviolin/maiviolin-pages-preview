import { fixedOrigin, isPublishedVisitorMedia, isPublishedVisitorPage, publishedKind, publishedPrefix } from '../lib/public-program-path.mjs';
import { issuedNewsletter } from './issued-newsletter.mjs';
import { issuedPhoto, compiledBuild, matchesOriginRendering, knownPublication, excludedAsset, readCompiled } from './release-reader.mjs';
import { refreshPublication, publicationStatus, readPublication, storePublication, notePublicationRemoval, publicationWithdrawn, approvedPublicationDetail } from './publication-store.mjs';

const statusPath = '/_regional/publication-status';
const previewHost = /^(?:[a-z0-9-]+\.)?maiviolin-region-test\.pages\.dev$/;
const noStore = { 'Cache-Control':'no-store', 'X-Robots-Tag':'noindex, nofollow, noarchive' };
const error = (status) => new Response(null, {status,headers:noStore});
const recent = state => state?.build && state.checkedAt > Date.now() - 60 * 60 * 1000;
const publishedDocument = kind => ['page','rsc','xml'].includes(kind);
const storedKind = kind => publishedDocument(kind) || kind === 'browser' || kind === 'visitor-media';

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
  if (!storedKind(kind)) return error(404);
  const startedAt = Date.now();
  const cached = await readPublication(env,state.build,path);
  if (cached && (kind === 'browser' || kind === 'visitor-media' || Number(cached.headers.get('X-Mai-Verified-At')) > startedAt - 90_000)) {
    cached.headers.set('X-Mai-Refresh','verified');
    return cached;
  }
  let source;
  try {
    source = await fetch(fixedOrigin + publishedPrefix + path, {
      headers:kind === 'rsc' ? {'Accept':'text/x-component',RSC:'1'} : {},
      redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(path.endsWith('.m4a') ? 45000 : 12000),
    });
  } catch {return error(503);}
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
  // Vinext chooses language links from the browser pathname. Canonicalize the
  // printed QR and other approved visitor paths before the client hydrates.
  const canonical = url.pathname.endsWith('/') && url.pathname.slice(0,-1);
  if (canonical && isPublishedVisitorPage(canonical)) {
    return new Response(null,{status:308,headers:{Location:canonical+url.search,'Cache-Control':'no-store'}});
  }
  let path = resourcePath(request,url);
  if (excludedAsset(path) || /^\/(?:en|de|zh-hant)\/fanclub-(?:contact|requests)(?:\.rsc)?$/.test(path)) return error(404);
  if (path === '/_vinext/image') {
    const image = url.searchParams.get('url') || '';
    if (isPublishedVisitorMedia(image) && !image.endsWith('.m4a') || knownPublication(image) && /^\/(?:concerts|images)\//.test(image)) path = image;
  }
  const kind = publishedKind(path);
  if (kind==='photo') {
    if (path!==url.pathname || !issuedPhoto(path)) return null;
    const verify=previewHost.test(url.hostname) && request.headers.get('X-Mai-Refresh')==='1';
    let state=await publicationStatus(env,compiledBuild);
    if (verify && !recent(state)) state=await refreshPublication(env,fetch,compiledBuild);
    return issuedNewsletter(request,env,path,recent(state)?state.build:null,verify);
  }
  if (!knownPublication(path) && !storedKind(kind)) return null;
  let state = await publicationStatus(env,compiledBuild);
  if (!recent(state)) state = await refreshPublication(env,fetch,compiledBuild);
  else if (ctx && state.checkedAt < Date.now()-300000) ctx.waitUntil(refreshPublication(env,fetch,compiledBuild));
  const embedded = recent(state) && state.build === compiledBuild;
  const refresh = previewHost.test(url.hostname) && request.method === 'GET' && request.headers.get('X-Mai-Refresh') === '1';
  if (embedded) {
    if (refresh && request.headers.get('X-Mai-Expected-Build') !== compiledBuild) return error(409);
    if (knownPublication(path)) {
      if (matchesOriginRendering && refresh && storedKind(kind)) {
        return warm(env,path,state,request);
      }
      if (storedKind(kind) && await publicationWithdrawn(env,compiledBuild,path)) return error(404);
      if (matchesOriginRendering && storedKind(kind)) {
        const latest = await readPublication(env,state.build,path,request);
        if (latest) return latest;
      }
      const response = await readCompiled(request,env,path);
      if (response?.ok && refresh) response.headers.set('X-Mai-Refresh','verified');
      return response || error(503);
    }
    if (publishedDocument(kind) && !isPublishedVisitorPage(path.replace(/\.rsc$/,''))) return error(404);
  }
  if (refresh) return warm(env,path,state,request);
  if (recent(state) && storedKind(kind)) {
    if (await publicationWithdrawn(env,state.build,path)) return error(404);
    const saved = await readPublication(env,state.build,path,request);
    if (saved) return saved;
  }
  if (/\/concerts\/[a-z0-9-]+(?:\.rsc)?$/.test(path)) {
    const eligible = recent(state) ? await approvedPublicationDetail(env,state.build,path) : null;
    if (eligible !== true) return error(eligible === false ? 404 : 503);
  }
  // A verified publication must precede serving locally stored documents. If no
  // approved local release is available, the existing live path handles the read.
  return null;
}
