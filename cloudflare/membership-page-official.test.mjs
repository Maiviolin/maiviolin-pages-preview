import test from "node:test";
import assert from "node:assert/strict";
import { membershipPage, membershipResult } from "./membership-page.mjs";

for (const lang of ["ja", "en", "de", "zh-Hant", "zh-Hans"]) {
  test(lang + " formal form, preview isolation and payment guidance", async () => {
    const request = new Request("https://maiviolin.com/fan-club/join?lang=" + lang);
    const official = membershipPage(request, {}, {official:true});
    assert.equal(official.headers.get("Content-Language"), lang);
    const html = await official.text();
    const preview = await membershipPage(request, {}).text();
    assert.notEqual(html.match(/<button type="submit">(.*?)<\/button>/)[1], preview.match(/<button type="submit">(.*?)<\/button>/)[1]);
    assert.match(html, new RegExp('action="/fan-club/join\\?lang=' + lang + '"'));
    assert.equal(/name="phonetic"[^>]*\brequired\b/.test(html), lang === "ja");
    for (const [payment, target] of [["bank", "/fan-club#bank-transfer"], ["card", "https://buy.stripe.com/3cI5kDbIp25u7dI6uLg3600"]]) {
      const response = membershipResult(lang, "accepted", payment);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Content-Language"), lang);
      const receipt = await response.text();
      assert(receipt.includes('href="' + target + '"'));
      assert(receipt.includes('name="maiviolin-form-received"'));
    }
    for (const state of ["uncertain", "invalid", "unavailable", "limited"]) {
      const response = membershipResult(lang, state, "card");
      assert(response.status >= 400);
      const receipt = await response.text();
      assert(!receipt.includes("buy.stripe.com"));
      assert(!receipt.includes('name="maiviolin-form-received"'));
      if (state === "uncertain") assert(receipt.includes("mailto:"));
    }
  });
}
