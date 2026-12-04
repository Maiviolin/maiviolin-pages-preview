import assert from "node:assert/strict";
import test from "node:test";
import pages from "./pages.mjs";

const preview = "https://maiviolin-region-test.pages.dev";
const saved = "https://002374cb.maiviolin-region-test.pages.dev";

test("public reads keep their query and cache headers without forwarding account credentials", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, saved + "/concerts?lang=ja");
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.get("If-None-Match"), '"cached"');
    assert.equal(options.headers.get("Authorization"), null);
    assert.equal(options.headers.get("Cookie"), null);
    return new Response(null, { status: 302, headers: { Location: "/concerts/?lang=ja", "Set-Cookie": "unused=1" } });
  });
  const response = await pages.fetch(new Request(preview + "/concerts?lang=ja", {
    method: "HEAD", headers: { "If-None-Match": '"cached"', Authorization: "test", Cookie: "unused=1" },
  }), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("Location"), preview + "/concerts/?lang=ja");
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(response.headers.get("X-Mai-Form-Relay"), "gmail-v1");
});

test("membership pages render locally, keep all languages and issue unique receipts", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("membership pages must be local"));
  for (const [path, language] of [
    ["/fan-club/join", "ja"],
    ["/fan-club/join?lang=zh-Hant", "zh-Hant"],
    ["/fan-club/join/china", "zh-Hans"],
    ["/fan-club/join?lang=unknown", "ja"],
  ]) {
    const request = new Request(preview + path);
    const response = await pages.fetch(request, {});
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Language"), language);
    assert.equal(response.headers.get("Referrer-Policy"), "same-origin");
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.ok(html.includes('method="post" action="/fan-club/join?lang=' + language + '"'));
    const receipt = html.match(/name="receipt" value="([a-f\d-]{36})"/)?.[1];
    assert.ok(receipt);
    assert.ok(!(await (await pages.fetch(request, {})).text()).includes(receipt));
  }
});

test("unrecognised writes and unsupported methods cannot reach the read-only deployment", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network call"));
  for (const [path, method] of [["/concerts", "POST"], ["/api/contact", "GET"], ["/api/fanclub-requests", "HEAD"]]) {
    const response = await pages.fetch(new Request(preview + path, { method }), {});
    assert.equal(response.status, 405);
  }
});

test("office routing requires both the canonical domain and the open setting", async () => {
  const canonical = "https://maiviolin.com/fan-club/join?lang=en";
  const open = {MAI_MEMBERSHIP_MODE:"open"};
  const live = await pages.fetch(new Request(canonical),open);
  assert.equal(live.status,200);
  assert.doesNotMatch(await live.text(),/This is a test form|test submission/i);
  const disabled = await pages.fetch(new Request(canonical),{});
  assert.equal(disabled.status,302);
  const trial = await pages.fetch(new Request(preview+"/fan-club/join?lang=ja"),open);
  assert.match(await trial.text(),/テスト用/);
  const crossOrigin = await pages.fetch(new Request(canonical,{method:"POST",headers:{Origin:"https://example.org"}}),open);
  assert.equal(crossOrigin.status,403);
});

test("Sites relay is separate from preview applications and checks the origin",async () => {
  const url = preview + "/fan-club/application?lang=zh-Hant";
  assert.equal((await pages.fetch(new Request(url),{})).status,404);
  const headers = {"X-Mai-Membership-Relay":"site-v1"};
  const page = await pages.fetch(new Request(url,{headers}),{});
  assert.equal(page.headers.get("X-Mai-Membership-Relay"),"office-v1");
  assert.equal(page.headers.get("Content-Language"),"zh-Hant");
  assert.doesNotMatch(await page.text(),/這是測試表格/);
  const post = await pages.fetch(new Request(url,{method:"POST",headers:{...headers,Origin:"https://example.org"},body:"name=bad"}),{});
  assert.equal(post.status,403);
  assert.equal(post.headers.get("X-Mai-Membership-Relay"),"office-v1");
});
