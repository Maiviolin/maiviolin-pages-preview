import assert from 'node:assert/strict';
import test from 'node:test';
import { officialMembership } from './official-membership.mjs';
import { standardMembershipForm } from '../data/membership-form.mjs';
import { fixedOrigin } from '../lib/public-program-path.mjs';

const live = 'https://maiviolin.com';
const preview = 'https://maiviolin-region-test.pages.dev';
test('public fan club pages use the official enrolment and payment instructions', async t => {
  const reads = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    reads.push([url, init]);
    const component = url.endsWith('.rsc');
    return new Response('published', {headers: {'Content-Type': component ? 'text/x-component' : 'text/html', 'Set-Cookie':'ignore=yes'}});
  });
  for (const [link, path] of [[live + '/fan-club', '/fan-club'], [live + '/fan-club.rsc','/fan-club.rsc'], [preview + '/fan-club/official','/fan-club']]) {
    const response = await officialMembership(new Request(link, {headers: {Cookie:'session=private'}}));
    assert.equal(await response.text(), 'published');
    assert.equal(response.headers.has('Set-Cookie'), false);
    assert.equal(response.headers.has('X-Robots-Tag'), link.startsWith(preview));
    const [url, init] = reads.at(-1);
    assert.equal(url, fixedOrigin + path);
    assert.equal(new Headers(init.headers).has('Cookie'), false);
    assert.equal(init.redirect, 'manual');
  }
});

test('former form aliases preserve the official method and never forward submissions', async () => {
  const aliases = [
    ['/fan-club/join', standardMembershipForm], ['/fan-club/join?lang=zh-Hant','/fan-club#membership'],
    ['/fan-club/join/china','/fan-club#membership'], ['/fan-club/join/payment','/fan-club#membership'],
    ['/en/fan-club','/fan-club'], ['/de/fan-club','/fan-club'], ['/zh-hant/fan-club','/fan-club'],
  ];
  for (const [path, target] of aliases) {
    const resp = await officialMembership(new Request(live + path));
    assert.equal(resp.status, 302);
    assert.equal(resp.headers.get('Location'), target);
    assert.equal((await officialMembership(new Request(live + path, {method:'POST',body:'receipt=old'}))).status, 405);
  }
  assert.equal(await officialMembership(new Request(preview + '/fan-club/join')), null);
  assert.equal(await officialMembership(new Request(live + '/fanclub-requests')), null);
});

test('an unavailable formal landing never falls back to test enrolment', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.redirect(live + '/fan-club'));
  assert.equal((await officialMembership(new Request(live + '/fan-club'))).status, 502);
});
