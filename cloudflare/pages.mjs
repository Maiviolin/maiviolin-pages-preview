import { handleForm } from './forms.mjs';
import { membershipPage } from './membership-page.mjs';

// This is the immutable, previously published version of the regional preview.
// Only public reads go to it. Form data is accepted by the new receiver.
const priorDeployment = 'https://002374cb.maiviolin-region-test.pages.dev';
const publicHeaders = ['Accept', 'Accept-Language', 'Range', 'If-None-Match', 'If-Modified-Since', 'RSC', 'Next-Router-State-Tree', 'Next-Router-Prefetch', 'Next-Url'];
const relayHeaders = { 'X-Mai-Form-Relay': 'gmail-v1', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

function mark(response) {
  const marked = new Response(response.body, response);
  for (const [name, value] of Object.entries(relayHeaders)) marked.headers.set(name, value);
  return marked;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '') || '/';
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (!read) {
      const handled = await handleForm(request, env);
      return mark(handled || new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } }));
    }
    if (path === '/fan-club/join' || path === '/fan-club/join/china') return mark(await membershipPage(request, env));
    if (path === '/api/contact' || path === '/api/fanclub-requests') return mark(new Response(null, {status:405, headers:{Allow:'POST'}}));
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
  },
};
