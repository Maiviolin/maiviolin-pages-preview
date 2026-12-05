import { byteRange } from './byte-range.mjs';
import { programRelease } from './program-release.mjs';

export const compiledBuild = programRelease.buildId;
export const matchesOriginRendering = programRelease.renderBuildId === compiledBuild;
export function issuedPhoto(path) {
  const metadata=programRelease.newsletterPhotos?.[path], member=programRelease.entries[path];
  if (!metadata || !member || member[4]) return null;
  return {...metadata,size:member[5],mime:programRelease.types[member[3]]};
}
export const packedAudioDigest = path => programRelease.mediaDigests?.[path];
export const knownPublication = path => Object.hasOwn(programRelease.entries, path);
export const excludedAsset = path => programRelease.denied?.includes(path);
const baseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'X-Mai-Content': 'regional-publication', 'X-Mai-Build': compiledBuild };

export async function readCompiled(request, env, path) {
  if (!knownPublication(path) || !env.ASSETS) return null;
  const [pack, offset, length, type, gzip, size] = programRelease.entries[path];
  const headers = new Headers(baseHeaders);
  headers.set('Content-Type', programRelease.types[type]);
  const range = !gzip && !request.headers.has('If-Range') && request.headers.get('Range');
  const bytes = byteRange(range, size);
  if (!bytes) {
    headers.set('Content-Range', 'bytes */' + size);
    return new Response(null, {status:416, headers});
  }
  if (!gzip) headers.set('Accept-Ranges', 'bytes');
  const [from, to] = bytes;
  headers.set('Content-Length', String(to - from + 1));
  if (range) headers.set('Content-Range', 'bytes ' + from + '-' + to + '/' + size);
  const status = range ? 206 : 200;
  if (request.method === 'HEAD') return new Response(null, {status, headers});
  const start = offset + (gzip ? 0 : from);
  const end = offset + (gzip ? length - 1 : to);
  const address = new URL(programRelease.packs[pack], request.url);
  // For a media seek, an asset binding may return either the slice or the full pack.
  // Slice offsets are pack coordinates, independent of the visitor's media URL.
  const seek = !gzip && range && path.endsWith('.m4a');
  const part = await env.ASSETS.fetch(new Request(address, {redirect:'manual',
    headers:seek ? {Range:'bytes='+start+'-'+end} : {}}));
  if (seek && part.status===206 && !/^text\/html/i.test(part.headers.get('Content-Type') || '')) {
    const bounds = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(part.headers.get('Content-Range') || '');
    if (bounds && Number(bounds[1])===start && Number(bounds[2])===end && Number(bounds[3])>end) {
      const body=await part.arrayBuffer();
      if (body.byteLength===end-start+1) return new Response(body,{status,headers});
    }
  }
  if (part.status === 200 && !/^text\/html/i.test(part.headers.get('Content-Type') || '')) {
    // The asset binding may stream files without Content-Length. Validate the actual bytes.
    const whole = await part.arrayBuffer();
    if (start >= 0 && end < whole.byteLength && whole.byteLength <= 25 * 1024 * 1024) {
      const body = new Blob([whole.slice(start, end + 1)]).stream();
      return new Response(gzip ? body.pipeThrough(new DecompressionStream('gzip')) : body,{status,headers});
    }
  } else await part.body?.cancel();
  return new Response(null,{status:503,headers:{'Cache-Control':'no-store','Retry-After':'30',
    'X-Mai-Asset-Status':String(part.status)}});
}
