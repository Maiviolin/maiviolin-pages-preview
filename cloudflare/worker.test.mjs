import assert from "node:assert/strict";
import { test } from "node:test";
import { fixedOrigin, publishedPrefix } from "../lib/public-program-path.mjs";
import { handle } from "./worker.mjs";

const trial = "https://preview.example";
const unused = () => { throw new Error("unexpected fetch"); };
const examplePhoto = "/assets/newsletter/2026/09/photo-" + "a".repeat(64) + ".webp";
const missing = { ASSETS: { fetch: () => new Response(null, { status: 404 }) } };

test("public concert and newsletter requests stay on their published paths", async () => {
  for (const path of ["/", "/zh-hant/concerts", examplePhoto]) {
    const page = await handle(new Request(trial + path, { headers: { Cookie: "sample=private" } }), missing, (url, init) => {
      assert.equal(url, fixedOrigin + publishedPrefix + path);
      assert.equal(init.headers.has("Cookie"), false);
      return new Response("original", { headers: { "X-Mai-Publication": "live-v1", "Set-Cookie": "sample=private" } });
    });
    assert.equal(await page.text(), "original");
    assert.equal(page.headers.has("Set-Cookie"), false);
    assert.match(page.headers.get("X-Robots-Tag"), /noindex/);
  }
});

test("an archived newsletter image is served directly at its existing path", async () => {
  const response = await handle(new Request(trial + examplePhoto), {
    ASSETS: { fetch: request => {
      assert.equal(new URL(request.url).pathname, examplePhoto);
      return new Response("sample", { headers: { "Content-Type": "image/webp" } });
    } },
  }, unused);
  assert.equal(await response.text(), "sample");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});

test("contact and booking use the official forms and preserve their rejection and receipt", async () => {
  for (const path of ["/contact", "/zh-hant/booking/", "/de/contact.rsc"]) {
    const response = await handle(new Request(trial + path), missing, (url) => {
      assert.match(url, /^https:\/\/mai-suzuki-violinist\.[^/]+\/(contact|zh-hant\/booking|de\/contact\.rsc)$/);
      return new Response("form", { headers: { "Content-Type": "text/html" } });
    });
    assert.equal(await response.text(), "form");
  }
  for (const status of [200, 400, 503]) {
    const body = JSON.stringify({ ok: status === 200 });
    const reply = await handle(new Request(trial + "/api/contact", {
      method: "POST", headers: { Origin: trial, "Content-Type": "application/json" }, body: "{}",
    }), {}, async (url, init) => {
      assert.equal(url, fixedOrigin + "/api/contact");
      assert.equal(init.headers.Origin, trial);
      assert.equal(await init.body.text(), "{}");
      return new Response(body, { status, headers: { "Content-Type": "application/json" } });
    });
    assert.equal(reply.status, status);
    assert.equal(await reply.text(), body);
  }
});

test("private routes, cross-origin writes and redirects cannot expose a session or a false success", async () => {
  for (const path of ["/contact/admin", "/api/contact/admin", "/newsletter-images/admin", "/api/private-backup", "/_vinext/image?url=https://example.com/photo.jpg"]) {
    assert.equal((await handle(new Request(trial + path), {}, unused)).status, 404);
  }
  assert.equal((await handle(new Request(trial + "/api/contact", { method: "POST" }), {}, unused)).status, 403);
  assert.equal((await handle(new Request(trial + "/api/contact", { method: "POST", headers: { Origin: trial, "Content-Type": "application/json" }, body: "x".repeat(32769) }), {}, unused)).status, 413);
  assert.equal((await handle(new Request(trial + "/concerts"), missing, () => Response.redirect("https://example.com"))).status, 502);
  assert.equal((await handle(new Request(trial + "/concerts"), missing, () => new Response("Sign in"))).status, 502);
});

test("a failed live concert request is identifiable as a saved snapshot; a genuine 404 stays a 404", async () => {
  const env = { ASSETS: { fetch: request => {
    assert.equal(new URL(request.url).pathname, "/en/concerts/index.html");
    return new Response("saved programme", { headers: { "Content-Type": "text/html" } });
  } } };
  const request = new Request(trial + "/en/concerts");
  const saved = await handle(request, env, () => new Response("unavailable", { status: 503 }));
  assert.equal(await saved.text(), "saved programme");
  assert.equal(saved.headers.get("X-Mai-Content"), "saved-preview");
  const deleted = await handle(request, env, () => new Response(null, { status: 404, headers: { "X-Mai-Publication": "live-v1" } }));
  assert.equal(deleted.status, 404);
});
