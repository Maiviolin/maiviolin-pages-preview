import assert from "node:assert/strict";
import test from "node:test";
import { fixedOrigin, officialOrigin } from "../lib/public-program-path.mjs";
import { requestDigest } from "../lib/regional-receipts.mjs";
import { forwardOfficialContact, handleOfficialContact } from "./official-contact.mjs";

const url = officialOrigin + "/api/contact";
const id = "34b86d90-bc38-4e3c-83e4-e22d68e83bb6";
const body = JSON.stringify({ id, source: "booking", subject: "Concert", message: "演奏依頼" });
function form(headers = {}, target = url) {
  return new Request(target, { method: "POST", body, headers: {
    Origin: officialOrigin, "Content-Type": "application/json", "CF-Connecting-IP": "2001:0db8::1", ...headers,
  }});
}

test("a canonical booking forwards only its original body and trusted client IP with a single-use receipt", async () => {
  const request = form({ Cookie: "private=1", "X-Forwarded-For": "192.0.2.77" });
  const expected = await requestDigest("contact", request, new TextEncoder().encode(body), "2001:db8::1");
  let closed = 0;
  const issue = async fingerprint => {
    assert.equal(fingerprint, expected);
    return { id: "receipt.salt", close: async () => { closed++; } };
  };
  const response = await forwardOfficialContact(request, issue, async (endpoint, init) => {
    assert.equal(endpoint, fixedOrigin + "/_regional/participant/api/contact");
    assert.equal(init.redirect, "error");
    const wrapped = JSON.parse(init.body);
    assert.equal(new TextDecoder().decode(Buffer.from(wrapped.bytes,"base64")), body);
    assert.equal(wrapped.sender, "2001:db8::1");
    assert.equal(wrapped.receipt, "receipt.salt");
    assert.deepEqual(wrapped.headers, { "content-type": "application/json" });
    return Response.json({ok:true,status:"accepted",receiptId:id}, {status:202, headers:{"Set-Cookie":"private=1"}});
  });
  assert.equal(response.status, 202);
  assert.equal((await response.json()).receiptId, id);
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(closed, 1);
});

test("a trial form, missing origin, oversized body or untrusted sender cannot issue a receipt", async () => {
  const never = async () => { throw new Error("unexpected dispatch"); };
  for (const [req, expected] of [
    [form({}, url + "?other=1"),404], [form({ Origin: "https://other.example" }),403],
    [form({ "CF-Connecting-IP":"invalid", "X-Forwarded-For":"192.0.2.1" }),503],
    [form({ "Content-Length":"999999" }),413], [form({"Content-Type":"text/plain"}),415],
  ]) assert.equal((await forwardOfficialContact(req, never, never)).status, expected);
  assert.equal(handleOfficialContact(form({}, "https://maiviolin-region-test.pages.dev/api/contact")), null);
  assert.equal((await handleOfficialContact(form())).status, 503);
  assert.equal((await handleOfficialContact(new Request(url))).status,405);
  assert.equal((await handleOfficialContact(new Request(officialOrigin + "/contact-form.html"))).headers.get("Location"), officialOrigin + "/contact");
});

test("only a verified direct acceptance is displayed as success and rate limits are preserved", async () => {
  const issue = async () => ({id:"receipt",close:async()=>{}});
  const fake = await forwardOfficialContact(form(),issue,async()=>Response.json({ok:true}));
  assert.equal(fake.status,502);
  const limited = await forwardOfficialContact(form(),issue,async()=>Response.json({ok:false,error:"too_many"},{status:429,headers:{"Retry-After":"3600"}}));
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get("Retry-After"),"3600");
});

test("owner contact records open at Sites with only their page number", () => {
  const response = handleOfficialContact(new Request(officialOrigin + "/contact/admin?page=2&unused=discard"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), fixedOrigin + "/contact/admin?page=2");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
});
