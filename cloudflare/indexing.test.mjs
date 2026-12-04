import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fixedOrigin, officialOrigin, publishedPrefix } from '../lib/public-program-path.mjs';

const block = 'noindex, nofollow, noarchive';
const preview = 'https://maiviolin-region-test.pages.dev';
const html = () => new Response('<link rel="canonical" href="https://maiviolin.com/concerts">', {
  headers: { 'Content-Type': 'text/html', 'X-Robots-Tag': block },
});
const xml = '<urlset><url><loc>https://maiviolin.com</loc></url><url><loc>https://maiviolin.com/concerts</loc></url></urlset>';
const xmlResponse = (body = xml) => new Response(body, {
  headers: { 'Content-Type': 'application/xml', 'X-Mai-Publication': 'live-v1' },
});
const skipNext = () => assert.fail('Request should terminate within indexing handler');

test('canonical hostname alone serves official robots; www redirects only site reads', async () => {
  const { handleIndexing } = await import('./indexing.mjs');
  const req = (host, path, init) => handleIndexing(new Request(host + path, init), skipNext);
  const result = await req(officialOrigin, '/robots.txt');
  assert.equal(await result.text(), await readFile(new URL('../deployment/production-robots.txt', import.meta.url), 'utf8'));
  assert.equal(await (await req(preview, '/robots.txt')).text(), 'User-agent: *\nDisallow: /\n');
  const head = await req(preview, '/robots.txt', { method: 'HEAD' });
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('X-Robots-Tag'), block);
  const dest = await req('https://www.maiviolin.com', '/en/concerts?year=2027');
  assert.equal(dest.status, 308);
  assert.equal(dest.headers.get('Location'), officialOrigin + '/en/concerts?year=2027');
});

test('private pages, all preview domains, errors, queries, and non-HTML remain excluded without policy fetches', async t => {
  const { handleIndexing } = await import('./indexing.mjs');
  t.mock.method(globalThis, 'fetch', skipNext);
  for (const url of [preview + '/concerts', 'https://maiviolin.com.example.org/concerts',
    officialOrigin + '/api/contact', officialOrigin + '/review/result', officialOrigin + '/concerts?_rsc=1']) {
    assert.equal((await handleIndexing(new Request(url), html)).headers.get('X-Robots-Tag'), block);
  }
  const r = await handleIndexing(new Request(officialOrigin + '/concerts'), () => new Response(null, { status: 404 }));
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('X-Robots-Tag'), block);
});

test('official public pages use the current sitemap and original directives, preserving canonical links and sharing metadata reads', async t => {
  const { handleIndexing } = await import('./indexing.mjs?test=source');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url);
    if (url === fixedOrigin + publishedPrefix + '/sitemap.xml') return xmlResponse();
    assert.equal(init.method, 'HEAD');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers, undefined);
    return new Response(null, { headers: { 'Content-Type': 'text/html', ...(url.endsWith('/concerts') ? {} : { 'X-Robots-Tag': 'noindex' }) } });
  });
  const req = path => handleIndexing(new Request(officialOrigin + path), html);
  const [one, two] = await Promise.all([req('/concerts'), req('/concerts')]);
  for (const response of [one, two]) {
    assert.equal(response.headers.has('X-Robots-Tag'), false);
    assert.match(await response.text(), /canonical.*https:\/\/maiviolin.com\/concerts/);
  }
  assert.equal((await req('/')).headers.get('X-Robots-Tag'), 'noindex');
  assert.equal((await req('/concerts/unpublished')).headers.get('X-Robots-Tag'), block);
  assert.equal(await (await req('/sitemap.xml')).text(), xml);
  assert.equal(calls.length, 3);
});

test('invalid sitemap is not published and a temporary failure does not remove official pages from search', async t => {
  const { handleIndexing } = await import('./indexing.mjs?test=unavailable');
  t.mock.method(globalThis, 'fetch', async () => xmlResponse(xml.replaceAll('https://maiviolin.com', preview)));
  for (const path of ['/sitemap.xml', '/concerts']) {
    const response = await handleIndexing(new Request(officialOrigin + path), html);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  }
});

test('on the canonical domain flyers and photos inherit the original search and cache settings; preview stays excluded', async t => {
  const { handleIndexing } = await import('./indexing.mjs?test=media');
  const flyer = '/concerts/example.jpg';
  const portrait = '/images/portrait.jpg';
  const photo = '/assets/newsletter/2026/09/example-' + 'a'.repeat(64) + '.webp';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url);
    assert.equal(init.method, 'HEAD');
    const isPhoto = url.endsWith('.webp');
    return new Response(null, { headers: { 'Content-Type': isPhoto ? 'image/webp' : 'image/jpeg',
      'Cache-Control': isPhoto ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
      ...(isPhoto ? { 'X-Robots-Tag': block } : {}) } });
  });
  for (const path of [flyer, portrait, photo]) {
    const render = () => new Response(null, { headers: {
      'X-Robots-Tag': block, 'Content-Type': path === photo ? 'image/webp' : 'image/jpeg', 'Cache-Control': 'no-store',
    } });
    const r = await handleIndexing(new Request(officialOrigin + path), render);
    assert.equal(r.headers.get('X-Robots-Tag'), path === photo ? block : null);
    assert.match(r.headers.get('Cache-Control'), path === photo ? /immutable/ : /must-revalidate/);
    const testSite = await handleIndexing(new Request(preview + path), render);
    assert.equal(testSite.headers.get('X-Robots-Tag'), block);
  }
  assert.deepEqual(calls, [flyer, portrait, photo].map(path => fixedOrigin + path));
});
