import assert from "node:assert/strict";
import test from "node:test";
import { handleNewsletter } from "./newsletter.mjs";
import { fixedOrigin, officialOrigin } from "../lib/public-program-path.mjs";

const preview = "https://maiviolin-region-test.pages.dev";
const upload = "/api/newsletter-images";
const admin = "/newsletter-images/admin";
const auth = "Bearer " + "x".repeat(32);

function uploadRequest(origin, headers = {}) {
  const body = new FormData();
  body.set("file", new Blob(["test"], { type: "image/png" }), "example.png");
  return new Request(origin + upload, { method: "POST", body, headers });
}

test("the original newsletter service handles a Work upload only on the official domain", async t => {
  const url = officialOrigin + "/assets/newsletter/example.webp";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (destination, init) => {
    calls++;
    assert.equal(destination, fixedOrigin + upload);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.get("Authorization"), auth);
    assert.equal(init.headers.has("Cookie"), false);
    assert.equal(init.headers.has("Origin"), false);
    const form = await new Response(init.body, { headers: init.headers }).formData();
    assert.equal(form.get("file").name, "example.png");
    return Response.json({ url }, { status: 201, headers: { Location: url, "Set-Cookie": "private=1" } });
  });
  const granted = await handleNewsletter(uploadRequest(officialOrigin, { Authorization: auth, Cookie: "private=1" }));
  assert.equal(granted.status, 201);
  assert.equal((await granted.json()).url, url);
  assert.equal(granted.headers.get("Location"), url);
  assert.equal(granted.headers.get("Set-Cookie"), null);

  assert.equal((await handleNewsletter(uploadRequest(preview, { Authorization: auth }))).status, 404);
  assert.equal((await handleNewsletter(uploadRequest(officialOrigin))).status, 401);
  assert.equal((await handleNewsletter(uploadRequest(officialOrigin, { Authorization: auth, Origin: preview }))).status, 401);
  assert.equal(calls, 1);
});

test("newsletter admin opens the existing owner page without carrying query, cookie or POST body", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  for (const origin of [preview, officialOrigin]) {
    const response = await handleNewsletter(new Request(origin + admin + "?test=ignored"));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("Location"), fixedOrigin + admin);
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal((await handleNewsletter(new Request(origin + admin, { method: "POST" }))).status, 405);
  }
  assert.equal(handleNewsletter(new Request(officialOrigin + "/concerts")), null);
});
