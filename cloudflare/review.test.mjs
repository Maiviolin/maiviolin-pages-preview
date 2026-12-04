import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { digest, receiptPath, requestDigest } from "../lib/regional-receipts.mjs";
import { reviewBackendOrigin as origin, reviewPublicOrigin as official } from "../lib/review-regional.mjs";
import { handleReview } from "./review.mjs";

const preview = "https://maiviolin-region-test.pages.dev";

test("the preview renders public review information through Sites and excludes participant operations", async t => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, origin + "/_regional/participant/zh-hant/performance-review/terms");
    assert.equal(init.headers.get("cookie"), "performance-review-language=zh-Hant");
    assert.equal(init.headers.get("authorization"), null);
    return new Response("terms", {headers: {"Set-Cookie":"private=value", "Content-Type":"text/html"}});
  });
  const req = new Request(preview + "/zh-hant/performance-review/terms", {headers:{
    Cookie:"auth=x; performance-review-language=zh-Hant", Authorization:"unrelated"
  }});
  const response = await handleReview(req, {});
  assert.equal(await response.text(), "terms");
  assert.equal(response.headers.get("set-cookie"), null);
  for (const path of ["/performance-review/submit", "/api/performance-review/dropbox?token=dummy", receiptPath + crypto.randomUUID()]) {
    assert.equal((await handleReview(new Request(preview + path), {})).status, 404);
  }
  assert.equal((await handleReview(new Request(preview + "/api/performance-review/submit", {method:"POST"}), {})).status,404);
});

test("the production review relay validates sender and requires its production receipt database", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected origin call"));
  const post = (path,headers) => new Request(official + path, {method:"POST",headers,body:"{}"});
  assert.equal((await handleReview(post("/api/performance-review/webhook", {}), {})).status,503);
  const env = {MAI_REGIONAL_RECEIPTS:{}};
  assert.equal((await handleReview(post("/api/performance-review/webhook", {}), env)).status,403);
  assert.equal((await handleReview(post("/api/performance-review/webhook/", {}), env)).status,404);
  assert.equal((await handleReview(post("/api/performance-review/submit", {Origin:"https://example.org"}), env)).status,403);
});

test("the unchanged Stripe payload and its signature reach the origin with a single-use receipt", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const stmt = (sql, args = []) => ({
    bind: (...values) => stmt(sql, values),
    run: () => ({meta:{changes:db.prepare(sql).run(...args).changes}}),
    first: () => db.prepare(sql).get(...args),
  });
  const env = {MAI_REGIONAL_RECEIPTS:{prepare:sql => stmt(sql)}};
  const raw = '{ "event": "mock" }\n';
  const path = "/api/performance-review/webhook";
  const signature = "fixture-signature";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, origin + "/_regional/participant" + path);
    const packet = JSON.parse(init.body);
    assert.equal(atob(packet.bytes), raw);
    assert.equal(packet.headers["stripe-signature"], signature);
    assert.equal(packet.headers["authorization"], undefined);
    const [id, salt] = packet.receipt.split(".");
    const callback = new Request(official + receiptPath + id);
    const [a,b] = await Promise.all([handleReview(callback,env), handleReview(callback,env)]);
    assert.deepEqual([a.status,b.status].sort(),[200,404]);
    const fingerprint = await requestDigest("review",new Request(origin+path,{method:"POST"}),new TextEncoder().encode(raw));
    assert.equal(await (a.status === 200 ? a : b).text(), await digest(salt+":"+fingerprint));
    return new Response(null,{status:204});
  });
  const response = await handleReview(new Request(official + path, {method:"POST",headers:{
    "Stripe-Signature":signature, "Content-Type":"application/json",Authorization:"unrelated"
  },body:raw}),env);
  assert.equal(response.status,204);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM regional_participant_receipts_v1").get().n,0);
});

test("owner pages use Sites sign-in directly and privileged API requests are never relayed", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("owner route fetched from the proxy"));
  for (const path of ["/performance-review/admin", "/fanclub-requests/admin"]) {
    const res = await handleReview(new Request(official + path + "?code=omit"), {});
    assert.equal(res.status,307);
    assert.equal(res.headers.get("Location"),origin+path);
    assert.equal((await handleReview(new Request(preview + path), {})).status,404);
    assert.equal((await handleReview(new Request(official + "/api" + path + "/return-files"), {})).status,404);
  }
});

test("fan-club suggestions on the custom domain enter the official receipt flow only", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected write"));
  const path = "/api/fanclub-requests";
  const req = (host, headers={}) => new Request(host + path, {method:"POST",headers:{
    "Content-Type":"application/json",Origin:host,...headers
  },body:"{}"});
  assert.equal(await handleReview(req(preview), {}),null);
  assert.equal((await handleReview(req(official), {MAI_PREVIEW_FORMS:{}})).status,503);
  assert.equal((await handleReview(req(official, {"CF-Connecting-IP":"192.0.2.1",Origin:preview}), {})).status,403);
  assert.equal((await handleReview(new Request(official + path), {})).status,405);
});
