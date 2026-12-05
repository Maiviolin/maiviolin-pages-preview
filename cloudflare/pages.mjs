import { withRegionalCalendar } from './calendar-links.mjs';
import { regionalPublication } from './regional-publication.mjs';
import { handleIndexing } from './indexing.mjs';
import { livePublic } from './live-public.mjs';
import { officialMembership } from './official-membership.mjs';
import { handleNewsletter } from './newsletter.mjs';
import { handleOfficialContact } from './official-contact.mjs';
import { handleReview } from './review.mjs';
import { handleForm } from './forms.mjs';
import { membershipPage } from './membership-page.mjs';
import { fixedOrigin, publishedKind, publishedPrefix } from '../lib/public-program-path.mjs';

// This is the immutable, previously published version of the regional preview.
// Only public reads go to it. Form data is accepted by the new receiver.
const priorDeployment = 'https://002374cb.maiviolin-region-test.pages.dev';
const publicHeaders = ['Accept', 'Accept-Language', 'Range', 'If-None-Match', 'If-Modified-Since', 'RSC', 'Next-Router-State-Tree', 'Next-Router-Prefetch', 'Next-Url'];
const relayHeaders = { 'X-Mai-Form-Relay': 'gmail-v1', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
const flyerTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
const flyerResponseHeaders = ['Content-Type', 'Content-Length', 'Content-Encoding', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified', 'Content-Disposition', 'Access-Control-Allow-Origin', 'Cross-Origin-Resource-Policy'];

function mark(response) {
  const marked = new Response(response.body, response);
  for (const [name, value] of Object.entries(relayHeaders)) marked.headers.set(name, value);
  return marked;
}

async function serveFlyer(request, path) {
  const type = flyerTypes[path.split('.').pop().toLowerCase()];
  const headers = new Headers();
  for (const name of ['Range', 'If-Range', 'If-None-Match', 'If-Modified-Since']) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }
  // The original Pages deployment serves its bundled flyers first. Use it only
  // when the public renderer cannot confirm the current file or its removal.
  for (const source of [fixedOrigin + publishedPrefix, priorDeployment]) {
    const live = source !== priorDeployment;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let reply;
    try {
      reply = await fetch(source + path, {
        method: request.method, headers, redirect: 'manual', cache: 'no-store', signal: controller.signal,
      });
    } catch {
      continue;
    } finally {
      clearTimeout(timeout);
    }
    const published = !live || reply.headers.get('X-Mai-Publication') === 'live-v1';
    const media = (reply.status === 200 || reply.status === 206)
      && reply.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() === type;
    if (published && (media || [304, 403, 404, 410, 416].includes(reply.status))) {
      const outgoing = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'X-Mai-Content': live ? 'published-live' : 'saved-preview' });
      for (const name of flyerResponseHeaders) {
        if (reply.headers.has(name)) outgoing.set(name, reply.headers.get(name));
      }
      // Do not forward a renderer's HTML error document as a local asset.
      if (!media && reply.status !== 304) {
        for (const name of ['Content-Length', 'Content-Encoding', 'Content-Type', 'Content-Disposition']) outgoing.delete(name);
      }
      if (media && request.method === 'GET') return new Response(reply.body, { status: reply.status, headers: outgoing });
      if (reply.body) await reply.body.cancel();
      return new Response(null, { status: reply.status, headers: outgoing });
    }
    if (reply.body) await reply.body.cancel();
  }
  return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
}

async function dispatch(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const read = request.method === 'GET' || request.method === 'HEAD';
  const publication = await regionalPublication(request,env,ctx);
  if (publication) return mark(publication);
  if (path === '/maiviolin-regional-host.txt') return new Response(null, { status: 404 });
  const newsletter = await handleNewsletter(request);
  if (newsletter) return newsletter;
  const signup = path === '/fan-club/join' || path === '/fan-club/join/china';
  const official = url.origin === 'https://maiviolin.com' || url.origin === 'https://www.maiviolin.com';
  // The custom domain inherits the office workflow already in use on Sites.
  // Set MAI_MEMBERSHIP_MODE=legacy to restore the former entry points.
  const membershipMode = env.MAI_MEMBERSHIP_MODE ?? 'open';
  if (signup && official && membershipMode === 'open') {
    return read ? membershipPage(request, env, {official:true}) : handleForm(request, env, {official:true});
  }
  // Sites continues serving the custom domain until DNS cutover. It validates the
  // visitor Origin before relaying the native form to this separate endpoint.
  if (path === '/fan-club/application') {
    if (url.origin !== 'https://maiviolin-region-test.pages.dev'
        || request.headers.get('X-Mai-Membership-Relay') !== 'site-v1') {
      return new Response(null, {status:404, headers:{'Cache-Control':'no-store'}});
    }
    url.pathname = '/fan-club/join';
    const mapped = new Request(url, request);
    const reply = read ? await membershipPage(mapped,env,{official:true}) : await handleForm(mapped,env,{official:true});
    reply.headers.set('X-Mai-Membership-Relay','office-v1');
    return reply;
  }
  const membership = await officialMembership(request);
  if (membership) return membership;
  const contact = await handleOfficialContact(request, env);
  if (contact) return contact;
  const review = await handleReview(request, env);
  if (review) return review;
  if (!read && !/^https:\/\/(?:[a-z0-9-]+\.)?maiviolin-region-test\.pages\.dev$/.test(url.origin)) {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!read) {
    const handled = await handleForm(request, env);
    return mark(handled || new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } }));
  }
  if (path === '/fan-club/join' || path === '/fan-club/join/china') return mark(await membershipPage(request, env));
  if (path === '/api/contact' || path === '/api/fanclub-requests') return mark(new Response(null, {status:405, headers:{Allow:'POST'}}));
  if (publishedKind(url.pathname) === 'flyer') return mark(await serveFlyer(request, url.pathname));
  const live = await livePublic(request);
  if (live) return mark(live);
  if (/^\/assets\/concerts-[\w-]+\.js$/.test(path)) return mark(new Response(null,{status:404}));
  const upstream = new URL(priorDeployment);
  upstream.pathname = url.pathname;
  upstream.search = url.search;
  const headers = new Headers();
  for (const name of publicHeaders) if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  try {
    const fetched = await fetch(upstream.href, { method: request.method, headers, redirect: 'manual' });
    const response = mark(fetched);
    response.headers.delete('Set-Cookie');
    const location = response.headers.get('Location');
    if (location) {
      const redirect = new URL(location, upstream);
      if (redirect.origin === upstream.origin) response.headers.set('Location', url.origin + redirect.pathname + redirect.search + redirect.hash);
    }
    return response;
  } catch {
    return mark(new Response(null, { status:502, headers:{'Cache-Control':'no-store'} }));
  }
}

export default {
  fetch(request, env, ctx) {
    return withRegionalCalendar(request, () => handleIndexing(request, () => dispatch(request, env, ctx)));
  },
};
