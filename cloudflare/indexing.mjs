import { fixedOrigin, officialOrigin, publishedKind, publishedPrefix } from '../lib/public-program-path.mjs';
import { revalidatePhoto } from './image-revalidation.mjs';

const exclude = 'noindex, nofollow, noarchive';
const previewRobots = 'User-agent: *\nDisallow: /\n';
const officialRobots = 'User-agent: *\nAllow: /\nDisallow: /api/\n\nUser-agent: OAI-SearchBot\nAllow: /\nDisallow: /api/\n\nSitemap: https://maiviolin.com/sitemap.xml\n';
const publicPage = /^\/(?:$|(?:en|de|zh-hant)\/?$|(?:(?:en|de|zh-hant)\/)?(?:concerts(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|biography|violinist|story|music-video|discography|news|booking|teaching|fan-club|fanclub-contact|fanclub-requests|contact|privacy)$)/;

function setRobots(response, directive) {
  const edited = new Response(response.body, response);
  if (directive) edited.headers.set('X-Robots-Tag', directive);
  else edited.headers.delete('X-Robots-Tag');
  return edited;
}

async function readPublicationXML(path) {
  const res = await fetch(fixedOrigin + publishedPrefix + path, {
    redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store',
  });
  if (res.status !== 200 || res.headers.get('X-Mai-Publication') !== 'live-v1'
      || !/^(?:application\/(?:rss\+|atom\+)?xml|text\/xml)\b/i.test(res.headers.get('Content-Type') || '')) {
    throw Error('Official publication unavailable');
  }
  return res;
}

async function readSitemap() {
  const xml = await (await readPublicationXML('/sitemap.xml')).text();
  const pages = new Map();
  for (const [, raw] of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const target = new URL(raw);
    if (target.origin !== officialOrigin || target.username || target.password || target.search || target.hash) {
      throw Error('Unexpected sitemap location');
    }
    pages.set(target.pathname.replace(/\/$/, '') || '/', null);
  }
  if (!pages.has('/') || !pages.has('/concerts') || !xml.includes('</urlset>')) throw Error('Incomplete sitemap');
  return { pages, xml };
}

// One sitemap and one source-header check per listed page per five minutes,
// shared across concurrent reads within this Worker instance.
let cached;
let expires = 0;
function sitemap() {
  if (!cached || Date.now() >= expires) {
    expires = Date.now() + 300000;
    const pending = readSitemap().catch(error => {
      if (cached === pending) cached = undefined;
      throw error;
    });
    cached = pending;
  }
  return cached;
}

async function originalDirective(path) {
  const response = await fetch(fixedOrigin + path, {
    method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(6000), cache: 'no-store',
  });
  if (response.status !== 200 || !/^text\/html\b/i.test(response.headers.get('Content-Type') || '')) {
    throw Error('Official page metadata unavailable');
  }
  return response.headers.get('X-Robots-Tag');
}

const imagePath = /^\/images\/(?:[\w-]+\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif)$/i;
const mediaPolicies = new Map();

async function readMediaPolicy(path) {
  const source = await fetch(fixedOrigin + path, {
    method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(6000), cache: 'no-store',
  });
  const type = source.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (source.status !== 200 || !(type?.startsWith('image/') || type === 'application/pdf')) {
    throw Error('Public media metadata unavailable');
  }
  return { type, robots: source.headers.get('X-Robots-Tag'), cache: source.headers.get('Cache-Control') };
}

async function mediaIndexing(path, response) {
  if (response.headers.get('X-Mai-Content') === 'saved-preview') return setRobots(response, exclude);
  let entry = mediaPolicies.get(path);
  if (!entry || Date.now() >= entry.expires) {
    if (mediaPolicies.size >= 512) mediaPolicies.delete(mediaPolicies.keys().next().value);
    entry = { expires: Date.now() + 300000, policy: readMediaPolicy(path) };
    mediaPolicies.set(path, entry);
  }
  try {
    const { type, robots, cache } = await entry.policy;
    if (response.status !== 304 && response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== type) {
      return setRobots(response, exclude);
    }
    const result = setRobots(response, robots);
    if (cache) result.headers.set('Cache-Control', cache);
    return result;
  } catch {
    if (mediaPolicies.get(path) === entry) mediaPolicies.delete(path);
    return setRobots(response, exclude);
  }
}

export async function handleIndexing(request, next) {
  const url = new URL(request.url);
  const read = request.method === 'GET' || request.method === 'HEAD';
  if (url.origin === 'https://www.maiviolin.com' && read) {
    url.hostname = 'maiviolin.com';
    return Response.redirect(url, 308);
  }
  const official = url.origin === officialOrigin;
  if (read && url.pathname === '/robots.txt') {
    return new Response(request.method === 'HEAD' ? null : official ? officialRobots : previewRobots, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300',
        ...(official ? {} : { 'X-Robots-Tag': exclude }) },
    });
  }
  const response = await next();
  const regional = ['regional-publication','published-replica'].includes(response.headers.get('X-Mai-Content'));
  if (official && read && (url.pathname === '/sitemap.xml' || url.pathname === '/news-feed.xml')) {
    if (response.status === 200 && /^(?:text\/xml|application\/(?:xml|rss\+xml|atom\+xml))\b/i.test(response.headers.get('Content-Type') || '') &&
        (regional || response.headers.get('X-Mai-Content') === 'published-live')) {
      return setRobots(response,null);
    }
    if (response.status !== 200) return setRobots(response,exclude);
    // A static host can return an HTML page with status 200 for a missing XML
    // file. Recover an authenticated public XML response before indexing it.
    await response.body?.cancel();
    try {
      if (url.pathname === '/sitemap.xml') {
        const { xml } = await sitemap();
        return new Response(request.method === 'HEAD' ? null : xml, {
          headers:{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=300'},
        });
      }
      const feed = await readPublicationXML('/news-feed.xml');
      const headers = {'Content-Type':feed.headers.get('Content-Type'),'Cache-Control':'no-cache'};
      if (request.method === 'HEAD') await feed.body?.cancel();
      return new Response(request.method === 'HEAD' ? null : feed.body,{headers});
    } catch {
      return new Response(null,{status:503,headers:{'Cache-Control':'no-store','Retry-After':'30'}});
    }
  }
  const path = url.pathname.replace(/\/$/, '') || '/';
  const kind = publishedKind(path);
  if (kind==='photo' && response.headers.get('X-Mai-Content')==='issued-newsletter') return setRobots(response,exclude);
  if (official && read && !url.search && [200, 206, 304].includes(response.status)
      && (kind === 'flyer' || kind === 'photo' || imagePath.test(path))) {
    const indexed = await mediaIndexing(path, response);
    return regional ? revalidatePhoto(request, url.pathname, indexed) : indexed;
  }
  if (!official || !read || response.status !== 200 || url.search || request.headers.get('RSC') === '1'
      || !publicPage.test(path) || !/^text\/html\b/i.test(response.headers.get('Content-Type') || '')) {
    return setRobots(response, exclude);
  }
  if (regional && publishedKind(path) === 'page') {
    // Every regional detail is admitted only through the official public sitemap.
    return setRobots(response,response.headers.get('X-Mai-Page-Robots'));
  }
  const upstreamRobots = response.headers.get('X-Robots-Tag');
  if (upstreamRobots && upstreamRobots !== exclude) return response;
  try {
    const { pages } = await sitemap();
    if (pages.has(path)) {
      // The prior Pages deployment supplies a blanket preview noindex.
      // Restore any explicit robots policy from the actual public source.
      if (!pages.get(path)) pages.set(path, originalDirective(path).catch(error => {
        pages.set(path, null);
        throw error;
      }));
      const original = await pages.get(path);
      return setRobots(response, original || response.headers.get('X-Mai-Page-Robots'));
    }
  } catch {
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('Retry-After', '30');
    return new Response(response.body, { status: 503, headers });
  }
  return setRobots(response, exclude);
}
