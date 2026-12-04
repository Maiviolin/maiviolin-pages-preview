import assert from "node:assert/strict";
import test from "node:test";
import pages from "./pages.mjs";

const preview = "https://maiviolin-region-test.pages.dev";
const publication = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site/_regional/published";

test("public concert listings use the current publication without forwarding credentials or tracking queries", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, publication + "/concerts");
    assert.equal(options.method, "HEAD");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.get("Authorization"), null);
    assert.equal(options.headers.get("Cookie"), null);
    return new Response(null, { headers: { "Content-Type":"text/html", "X-Mai-Publication":"live-v1", "Set-Cookie":"unused=1" } });
  });
  const response = await pages.fetch(new Request(preview + "/concerts?lang=ja", {
    method:"HEAD", headers:{ Authorization:"test", Cookie:"unused=1" },
  }), {});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("X-Mai-Content"),"published-live");
  assert.equal(response.headers.get("Set-Cookie"),null);
  assert.equal(response.headers.get("X-Mai-Form-Relay"),"gmail-v1");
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

test("the custom domain serves official enrolment by default, with a separate preview and an explicit rollback", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network call"));
  const canonical = "https://maiviolin.com/fan-club/join";
  for (const lang of ["ja", "en", "de", "zh-Hant", "zh-Hans"]) {
    const live = await pages.fetch(new Request(canonical + "?lang=" + lang), {});
    assert.equal(live.status, 200);
    assert.equal(live.headers.get("Content-Language"), lang);
    assert.ok((await live.text()).includes('method="post" action="/fan-club/join?lang=' + lang + '"'));
  }
  const live = await pages.fetch(new Request(canonical), {MAI_MEMBERSHIP_MODE: "open"});
  assert.match(await live.text(), /入会を申し込む/);
  const old = await pages.fetch(new Request(canonical), {MAI_MEMBERSHIP_MODE: "legacy"});
  assert.equal(old.status, 302);
  assert.match(old.headers.get("Location"), /^https:\/\/docs\.google\.com\/forms\//);
  const trial = await pages.fetch(new Request(preview + "/fan-club/join"), {});
  assert.match(await trial.text(), /テスト用/);
  const crossOrigin = await pages.fetch(new Request(canonical, {method: "POST", headers: {Origin: "https://example.org"}}), {});
  assert.equal(crossOrigin.status, 403);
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
