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

test("the original contact and booking pages render in each language", async () => {
  for (const path of ["/contact", "/zh-hant/booking/", "/de/contact.rsc"]) {
    const response = await handle(new Request(trial + path), missing, (url) => {
      assert.match(url, /^https:\/\/mai-suzuki-violinist\.[^/]+\/(contact|zh-hant\/booking|de\/contact\.rsc)$/);
      return new Response("form", { headers: { "Content-Type": "text/html" } });
    });
    assert.equal(await response.text(), "form");
  }
});

const enquiry = {
  id: "9969a174-8b72-42f0-ac47-713a46da183c", name: "測試", email: "test@example.org",
  subject: "其他", message: "A & B = 2", source: "contact", language: "zh-Hant", website: "",
};
const formsOrigin = "https://maiviolin-regional-form-test.netlify.app";
const ack = '<meta name="maiviolin-form-received" content="1">';
const html = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html" } });
const post = (data, upstream) => handle(new Request(trial + "/api/contact", {
  method: "POST", headers: { Origin: trial, "Content-Type": "application/json", Cookie: "private=1" }, body: JSON.stringify(data),
}), {}, upstream);

test("contact and booking post only to the test receiver and acknowledge a verified receipt", async () => {
  for (const source of ["contact", "booking"]) {
    const data = { ...enquiry, source };
    const reply = await post(data, (url, init) => {
      assert.equal(url, formsOrigin + "/contact-form.html");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "manual");
      assert.equal(new Headers(init.headers).get("Cookie"), null);
      assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body)), {
        "form-name": "maiviolin-enquiries", receipt: data.id, source, language: data.language,
        name: data.name, email: data.email, enquiry_type: data.subject, message: data.message, website: "",
      });
      return html(ack);
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { ok: true, status: "accepted", receiptId: data.id });
  }
});

test("the receiver can redirect to its own receipt as GET, without forwarding visitor details", async () => {
  let calls = 0;
  const reply = await post(enquiry, (url, init) => {
    calls++;
    if (calls === 1) return Response.redirect(formsOrigin + "/contact-received", 303);
    assert.equal(url, formsOrigin + "/contact-received");
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    return html("<p>Your form submission has been received.</p>");
  });
  assert.equal(calls, 2);
  assert.equal(reply.status, 200);
});

test("invalid enquiries stay local and an unacknowledged or redirected POST never reports success", async () => {
  for (const fields of [{ website: "honeypot" }, { email: "invalid" }, { id: "invalid" }, { source: "private" }, { message: "" }]) {
    assert.equal((await post({ ...enquiry, ...fields }, unused)).status, 400);
  }
  for (const result of [html("form"), html(ack, 503), Response.redirect("https://example.org/contact-received", 303),
    Response.redirect(formsOrigin + "/contact-form", 301), Response.redirect(formsOrigin + "/contact-received", 307)]) {
    let calls = 0;
    assert.equal((await post(enquiry, () => { calls++; return result; })).status, 502);
    assert.equal(calls, 1);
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
