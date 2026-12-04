import assert from "node:assert/strict";
import test from "node:test";
import { fixedOrigin, publishedPrefix } from "../lib/public-program-path.mjs";
import pages from "./pages.mjs";

const preview = "https://maiviolin-region-test.pages.dev";
const saved = "https://002374cb.maiviolin-region-test.pages.dev";
const path = "/concerts/fanclub-concert-2026-10-11-front.jpeg";
const published = fixedOrigin + publishedPrefix;

function flyer(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "image/jpeg", "X-Mai-Publication": "live-v1", ...headers },
  });
}

test("a flyer replaced at its original URL serves the new bytes without a preview rebuild", async t => {
  let version = "first";
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    reads.push({ url: String(url), init });
    return flyer(version, 200, {
      ETag: '"' + version + '"', "Set-Cookie": "origin-cookie=1", "Cache-Control": "public, max-age=31536000, immutable",
    });
  });
  const request = new Request(preview + path + "?from=calendar", {
    headers: { Cookie: "visitor=private", Authorization: "private" },
  });
  for (const replacement of ["first", "second"]) {
    version = replacement;
    const response = await pages.fetch(request, {});
    assert.equal(response.status, 200);
    assert.equal(await response.text(), replacement);
    assert.equal(response.headers.get("ETag"), '"' + replacement + '"');
    assert.equal(response.headers.get("Set-Cookie"), null);
    assert.equal(response.headers.get("X-Mai-Content"), "published-live");
    assert.match(response.headers.get("Cache-Control"), /no-store/);
  }
  assert.deepEqual(reads.map(call => call.url), [published + path, published + path]);
  for (const { init } of reads) {
    assert.notEqual(init.redirect, "follow");
    assert.equal(new Headers(init.headers).get("Cookie"), null);
    assert.equal(new Headers(init.headers).get("Authorization"), null);
  }
});

test("PDF flyer HEAD revalidation and partial reads preserve their HTTP semantics", async t => {
  const pdf = "/concerts/archive/originals/program.pdf";
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    reads.push({ url: String(url), method: init.method, headers: new Headers(init.headers) });
    if (init.method === "HEAD") return flyer(null, 304, { ETag: '"pdf"' });
    return flyer("PDF", 206, {
      "Content-Type": "application/pdf", "Accept-Ranges": "bytes", "Content-Range": "bytes 0-2/500", ETag: '"pdf"',
    });
  });
  const head = await pages.fetch(new Request(preview + pdf, {
    method: "HEAD", headers: { "If-None-Match": '"pdf"' },
  }), {});
  assert.equal(head.status, 304);
  assert.equal(await head.text(), "");
  assert.equal(head.headers.get("ETag"), '"pdf"');
  const partial = await pages.fetch(new Request(preview + pdf, {
    headers: { Range: "bytes=0-2", "If-Range": '"pdf"' },
  }), {});
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("Content-Range"), "bytes 0-2/500");
  assert.equal(await partial.text(), "PDF");
  assert.deepEqual(reads.map(read => read.url), [published + pdf, published + pdf]);
  assert.equal(reads[0].headers.get("If-None-Match"), '"pdf"');
  assert.equal(reads[1].headers.get("Range"), "bytes=0-2");
  assert.equal(reads[1].headers.get("If-Range"), '"pdf"');
});

test("removing a published flyer cannot resurrect its archived copy", async t => {
  let status;
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    if (String(url) === saved + path) return flyer("old flyer");
    return flyer(null, status, { "Content-Type": "text/plain" });
  });
  for (status of [404, 410]) {
    const response = await pages.fetch(new Request(preview + path), {});
    assert.equal(response.status, status);
    assert.equal(response.headers.get("X-Mai-Content"), "published-live");
  }
  assert.deepEqual(urls, [published + path, published + path]);
});

test("a temporary publishing failure uses the saved flyer and checks the origin again on recovery", async t => {
  let offline = true;
  const urls = [];
  t.mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    if (String(url) === saved + path) return flyer("saved copy");
    return offline ? new Response(null, { status: 503 }) : flyer("recovery");
  });
  const request = new Request(preview + path);
  const during = await pages.fetch(request, {});
  assert.equal(await during.text(), "saved copy");
  assert.equal(during.headers.get("X-Mai-Content"), "saved-preview");
  assert.match(during.headers.get("Cache-Control"), /no-store/);
  offline = false;
  const after = await pages.fetch(request, {});
  assert.equal(await after.text(), "recovery");
  assert.equal(after.headers.get("X-Mai-Content"), "published-live");
  assert.deepEqual(urls, [published + path, saved + path, published + path]);
});

test("a redirected or unverified document cannot be served as a flyer", async t => {
  const urls = [];
  let redirect = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    urls.push([String(url), init.redirect]);
    if (String(url) === saved + path) return Response.redirect("https://example.org/sign-in");
    if (redirect) return Response.redirect("https://example.org/sign-in");
    return flyer("<html>Sign in</html>", 200, { "Content-Type": "text/html" });
  });
  for (redirect of [false, true]) {
    const response = await pages.fetch(new Request(preview + path), {});
    assert.ok(response.status >= 400);
    assert.equal(response.headers.get("Location"), null);
    assert.doesNotMatch(await response.text(), /Sign in/);
  }
  assert.deepEqual(urls.map(([url]) => url), [published + path, saved + path, published + path, saved + path]);
  assert.ok(urls.every(([, policy]) => ["error", "manual"].includes(policy)));
});
