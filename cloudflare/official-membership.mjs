import { standardMembershipForm } from '../data/membership-form.mjs';
import { fixedOrigin } from '../lib/public-program-path.mjs';

const officialHosts = new Set(['maiviolin.com', 'www.maiviolin.com']);
const previews = 'maiviolin-region-test.pages.dev';
const translated = /^\/(?:en|de|zh-hant)\/fan-club(\.rsc)?$/;
const entry = '/fan-club/join';

export async function officialMembership(request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const qa = url.hostname === previews && path === '/fan-club/official';
  if (!qa && !officialHosts.has(url.hostname)) return null;

  const localeAlias = translated.exec(path);
  const join = path === entry || path === entry + '/china' || path === entry + '/payment';
  if (!qa && !localeAlias && !join && path !== '/fan-club' && path !== '/fan-club.rsc') return null;

  const headers = new Headers({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
  if (qa) headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD');
    return new Response(null, {status: 405, headers});
  }

  if (localeAlias || join) {
    const page = '/fan-club' + (localeAlias?.[1] || '');
    // The official page presents both payment choices and the office's contact details.
    const target = join ? page + '#membership' : page;
    const standard = path === entry && !url.searchParams.get('lang')?.startsWith('zh');
    headers.set('Location', standard ? standardMembershipForm : target);
    return new Response(null, {status: 302, headers});
  }

  const component = path.endsWith('.rsc') || request.headers.get('RSC') === '1'
    || request.headers.get('Accept')?.includes('text/x-component') || url.searchParams.has('_rsc');
  const mime = component ? 'text/x-component' : 'text/html';
  try {
    const response = await fetch(fixedOrigin + '/fan-club' + (component ? '.rsc' : ''), {
      method: request.method, headers: {Accept: mime}, redirect: 'manual',
      cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    if (response.status === 200 && response.headers.get('Content-Type')?.split(';')[0].trim() === mime) {
      headers.set('Content-Type', response.headers.get('Content-Type'));
      headers.set('Vary', 'Accept, RSC');
      return new Response(response.body, {headers});
    }
    if (response.body) await response.body.cancel();
  } catch {
    // The test form cannot accept a formal application on behalf of the office.
  }
  return new Response(null, {status: 502, headers});
}
