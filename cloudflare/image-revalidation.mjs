import { digest } from '../lib/regional-receipts.mjs';

const photos = new Set([
  ...[960, 1600, 2560].map(width => '/images/mai-suzuki-hero-' + width + '.webp'),
  ...[720, 1200, 1800].map(width => '/images/mai-suzuki-profile-2024-' + width + '.webp'),
  ...['FJkUlSGY0jE', 'sBaBhDqnSzw', '12uJb-MCzEE', 'Nio4LNXfThI', 'o8iFSi8_9oE']
    .map(id => '/images/video/' + id + '.jpg'),
  '/images/teaching-yukiko-shibuya.jpg',
]);

// Called after the normal publication, withdrawal and indexing decisions on
// the canonical domain. Only the verified regional readers supply these bodies.
export async function revalidatePhoto(request, path, response) {
  if (!photos.has(path) || request.method !== 'GET' || response.status !== 200 || !response.body
      || request.headers.has('Range') || request.headers.has('If-Range') || request.headers.has('If-Match')
      || request.headers.has('If-Unmodified-Since') || request.headers.has('Authorization')
      || response.headers.has('Set-Cookie') || response.headers.has('Content-Range')
      || response.headers.has('Content-Encoding')) return response;
  const type = path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  const size = Number(response.headers.get('Content-Length'));
  if (response.headers.get('Content-Type') !== type || !Number.isSafeInteger(size)
      || size <= 0 || size > 2 * 1024 * 1024) return response;

  const body = await response.arrayBuffer();
  if (body.byteLength !== size) return new Response(body, response);
  const headers = new Headers(response.headers);
  const tag = '"sha256-' + await digest(body) + '"';
  headers.set('ETag', tag);
  headers.set('Cache-Control', 'private, no-cache, must-revalidate');
  const condition = request.headers.get('If-None-Match')?.trim();
  // An opaque ETag may contain a comma. A wildcard is valid only by itself.
  const matches = condition === '*' || condition?.match(/(?:W\/)?"[^"]*"/g)
    ?.some(candidate => candidate === tag || candidate === 'W/' + tag);
  if (matches) {
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status: 200, headers });
}
