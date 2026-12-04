import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { submitOfficeMembership } from "./membership-office.mjs";

function database(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  function statement(sql, args = []) {
    return {
      bind: (...values) => statement(sql, values),
      run: () => ({meta: db.prepare(sql).run(...args)}),
      first: () => db.prepare(sql).get(...args),
    };
  }
  return {
    prepare: statement,
    batch(queries) {
      db.exec("BEGIN");
      try {
        const rows = queries.map(q => q.run());
        db.exec("COMMIT");
        return rows;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

const sample = {
  name: "移行テスト", phonetic: "", email: "qa@example.test", postal: "", address: "",
  notes: "入会不要", birthday: "3月4日", payment: "銀行振込", consent: "同意する", language: "繁体字中国語",
};

function html(body) {
  return new Response(body, {headers: {"Content-Type": "text/html; charset=utf-8"}});
}

test("official office answers and payment choice are encoded for the existing form", async t => {
  const env = {MAI_PREVIEW_FORMS: database(t)};
  for (const [i, payment] of ["銀行振込", "クレジットカード"].entries()) {
    const id = crypto.randomUUID();
    const transport = async (url, options) => {
      assert.match(url, /^https:\/\/docs.google.com\/forms\/d\/e\/[\w-]+\/formResponse$/);
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "manual");
      const f = options.body;
      assert.equal(f.get("entry.243148312"), sample.name);
      assert.equal(f.get("entry.894646765"), "未記入（任意）");
      assert.equal(f.get("entry.1710888856"), sample.email);
      assert.equal(f.get("entry.1554440674_month"), "3");
      assert.equal(f.get("entry.1554440674_day"), "4");
      assert.ok(f.get("entry.750508695").includes(id));
      assert.ok(f.get("entry.750508695").includes(sample.notes));
      assert.equal(f.get("entry.444419248"), i ? "クレジットカード（年額10,000円・解約するまで毎年自動更新）" : "銀行振込");
      assert.equal(f.get("entry.1165611636"), "会員規約と個人情報の取り扱いを確認し、同意します。");
      return html('<div class="vHW8K">受信しました</div>');
    };
    assert.equal((await submitOfficeMembership(env, id, {...sample, payment}, transport)).state, "sent");
  }
});

test("a concurrent or repeated submission including a refreshed form performs one outbound POST", async t => {
  const env = {MAI_PREVIEW_FORMS: database(t)};
  const id = crypto.randomUUID();
  let resolve, markStarted, calls = 0;
  const started = new Promise(r => { markStarted = r; });
  const wait = new Promise(r => { resolve = r; });
  async function transport() {
    calls++;
    markStarted();
    await wait;
    return html('<div class="freebirdFormviewerViewResponseConfirmationMessage">OK</div>');
  }
  const sending = submitOfficeMembership(env, id, sample, transport);
  await started;
  assert.equal((await submitOfficeMembership(env, crypto.randomUUID(), sample, transport)).state, "unknown");
  resolve();
  assert.equal((await sending).state, "sent");
  assert.equal((await submitOfficeMembership(env, id, sample, transport)).state, "sent");
  assert.equal((await submitOfficeMembership(env, id, {...sample, name:"別の申込"}, transport)).state, "conflict");
  assert.equal(calls, 1);
});

test("ambiguous remote responses persist for reconciliation and cannot trigger a blind retry", async t => {
  const responses = [
    () => html('<form action="/formResponse"><div class="vHW8K"></div></form>'),
    () => html('<p>Bad answer</p>'),
    () => new Response(null, {status: 302, headers: {Location:"https://example.org"}}),
    () => { throw Error("connection lost after remote commit"); },
  ];
  for (const respond of responses) {
    const env = {MAI_PREVIEW_FORMS: database(t)};
    let calls = 0;
    const transport = () => { calls++; return respond(); };
    const id = crypto.randomUUID();
    assert.equal((await submitOfficeMembership(env,id,sample,transport)).state,"unknown");
    assert.equal((await submitOfficeMembership(env,id,sample,transport)).state,"unknown");
    assert.equal(calls,1);
  }
});

test("missing receipt storage and invalid consent cannot reach Google", async t => {
  const transport = () => assert.fail("unexpected post");
  const id = crypto.randomUUID();
  assert.equal((await submitOfficeMembership({},id,sample,transport)).state, "unavailable");
  const env = {MAI_PREVIEW_FORMS:database(t)};
  assert.equal((await submitOfficeMembership(env,id,{...sample,consent:""},transport)).state,"invalid");
});
