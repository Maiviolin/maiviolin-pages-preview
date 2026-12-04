import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { notify } from "./notify.mjs";

const secret = "not-a-real-secret-for-local-only-tests";
const url = "https://script.google.com/macros/s/offline-test/exec";
const json = data => Response.json(data);
const mac = input => createHmac("sha256", secret).update(input).digest("hex");
const digest = input => createHash("sha256").update(input).digest("hex");
const form = "maiviolin-enquiries";
const data = { name:"動作確認用", email:"test@example.invalid", message:"テスト。", language:"ja", source:"contact", enquiry_type:"その他" };

function setup(t, hook) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  function statement(sql, args = []) {
    return {
      bind: (...values) => statement(sql, values),
      run: () => ({ meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
      first: () => sqlite.prepare(sql).get(...args),
    };
  }
  const binding = {
    prepare: statement,
    batch(statements) {
      sqlite.exec("BEGIN");
      try { const results = statements.map(s => s.run()); sqlite.exec("COMMIT"); return results; }
      catch (err) { sqlite.exec("ROLLBACK"); throw err; }
    },
  };
  const state = { transmitted:0, calls:[], urls:[], delivered:new Map(), lastReply:null };
  const env = { MAI_PREVIEW_GMAIL_URL:url, MAI_PREVIEW_GMAIL_SECRET:secret, MAI_PREVIEW_GMAIL_RECIPIENT:"owner@example.org", MAI_PREVIEW_FORMS:binding };
  const redirect = "https://script.googleusercontent.com/macros/echo?local=1";
  t.mock.method(globalThis, "fetch", async (target, options) => {
    state.urls.push(target);
    if (target === redirect) {
      assert.equal(options.method, "GET"); assert.equal(options.redirect,"manual"); assert.equal(options.body, undefined);
      if (state.secondRedirect) return Response.redirect("https://example.invalid/rejected",302);
      return json(state.lastReply);
    }
    assert.equal(target, url); assert.equal(options.redirect, "manual");
    const { v, action, payload, timestamp, signature } = JSON.parse(options.body);
    const input = JSON.parse(payload);
    assert.equal(input.recipient, env.MAI_PREVIEW_GMAIL_RECIPIENT);
    assert.equal(signature, mac([ "v1", action, timestamp, payload ].join("\n")));
    assert.equal(v, 1);
    const hash = digest(payload);
    state.calls.push(action);
    let status = state.delivered.has(input.id) ? "sent" : "missing";
    if (action === "send" && status === "missing") {
      state.transmitted++;
      state.delivered.set(input.id, hash); status = "sent";
    }
    const reply = { v, action, id:input.id, digest:hash, state:status, retryAfter:0, timestamp };
    const packet = { result:reply, proof:mac("response\n" + JSON.stringify(reply)) };
    if (hook) {
      const custom = await hook({ action, packet, state, redirect, payload, input, reply });
      if (custom) return custom;
    }
    return json(packet);
  });
  return { env, state, sqlite };
}

test("all four forms get an authenticated receipt through a GET-only ContentService redirect", async t => {
  const { env, state, sqlite } = setup(t, ({ packet, state, redirect }) => {
    state.lastReply=packet; return Response.redirect(redirect, 302);
  });
  for (const [name, fields] of [
    [form,data], [form,{...data, source:"booking"}],
    ["maiviolin-membership-preview", Object.fromEntries(["name","phonetic","email","postal","address","notes","birthday","payment","consent","language"].map(k=>[k,"動作確認用"]))],
    ["maiviolin-requests-preview", {membership:"",interests:"",message:"動作確認用",name:"テスト"}],
  ]) {
    const id = randomUUID();
    assert.deepEqual(await notify(env,name,id,fields),{ ok:true,state:"sent",retryAfter:0 });
    assert.equal(sqlite.prepare("select state from preview_form_notifications_v1 where id=?").get(id).state,"sent");
  }
  assert.equal(state.transmitted,4);
});

test("stable canonical fields, concurrent retries and conflicting ID reuse", async t => {
  const { env, state } = setup(t);
  const id=randomUUID();
  const results=await Promise.all(Array.from({length:15},()=>notify(env,form,id,data)));
  assert.ok(results.some(r=>r.ok)); assert.equal(state.transmitted,1);
  const reordered=Object.fromEntries(Object.entries(data).reverse());
  assert.equal((await notify(env,form,id,reordered)).state,"sent");
  assert.equal((await notify(env,form,id,{...data,name:"other"})).state,"conflict");
  assert.deepEqual(state.calls,["send"]);
});

test("a lost send response is reconciled without re-sending", async t => {
  const { env, state }=setup(t, ({action})=>{ if(action==="send") throw Error("response lost"); });
  assert.equal((await notify(env,form,randomUUID(),data)).state,"sent");
  assert.deepEqual(state.calls,["send","status"]); assert.equal(state.transmitted,1);
});

test("a second redirect is rejected without forwarding the POST or following its new location", async t => {
  const { env,state }=setup(t,({state,redirect})=>{
    state.secondRedirect=true;
    return Response.redirect(redirect,302);
  });
  assert.equal((await notify(env,form,randomUUID(),data)).state,"unknown");
  assert.deepEqual(state.calls,["send","status"]);
  assert.deepEqual(state.urls,[url,"https://script.googleusercontent.com/macros/echo?local=1",url,"https://script.googleusercontent.com/macros/echo?local=1"]);
  assert.equal(state.transmitted,1);
});

test("bad proof or wrong signed ID cannot mark a notification sent; later status can recover", async t => {
  let broken=true;
  const { env,state,sqlite }=setup(t,({packet,action,reply})=>{
    if(!broken) return;
    if(action==="send") return json({...packet,proof:"0".repeat(64)});
    const wrong={...reply,id:randomUUID()};
    return json({result:wrong,proof:mac("response\n"+JSON.stringify(wrong))});
  });
  const id=randomUUID();
  assert.equal((await notify(env,form,id,data)).state,"unknown");
  broken=false; sqlite.prepare("update preview_form_notifications_v1 set next_at=0").run();
  assert.equal((await notify(env,form,id,data)).state,"sent");
  assert.deepEqual(state.calls,["send","status","status"]); assert.equal(state.transmitted,1);
});

test("signed unknown tombstones never start a new send, and signed missing lets a retry recover", async t=>{
  let stage="unknown";
  const { env,state,sqlite }=setup(t,({action,state,packet,reply,input})=>{
    if(stage==="unknown" || (stage==="missing" && action==="status")){
      const stateName=stage;
      const updated={...reply,state:stateName};
      if(stage==="missing") state.delivered.delete(input.id);
      return json({...packet,result:updated,proof:mac("response\n"+JSON.stringify(updated))});
    }
  });
  const id=randomUUID();
  assert.equal((await notify(env,form,id,data)).state,"unknown");
  sqlite.prepare("update preview_form_notifications_v1 set next_at=0").run();
  assert.equal((await notify(env,form,id,data)).state,"unknown");
  assert.deepEqual(state.calls,["send","status"]);
  // This independent receipt simulates a failure before reaching the remote handler.
  const other=randomUUID();
  sqlite.prepare("update preview_form_notifications_v1 set next_at=0").run();
  assert.equal((await notify(env,form,other,data)).state,"unknown");
  state.delivered.delete(other); stage="missing";
  sqlite.prepare("update preview_form_notifications_v1 set next_at=0").run();
  assert.equal((await notify(env,form,other,data)).state,"sent");
  assert.deepEqual(state.calls.slice(-2),["status","send"]);
});

test("invalid data, missing database or private relay configuration never transmits", async t=>{
  const { env,state }=setup(t);
  assert.equal((await notify(env,form,"",data)).state,"invalid");
  assert.equal((await notify(env,form,randomUUID(),{})).state,"invalid");
  assert.equal((await notify({...env,MAI_PREVIEW_FORMS:null},form,randomUUID(),data)).state,"unavailable");
  assert.equal((await notify({...env,MAI_PREVIEW_GMAIL_URL:"https://example.invalid/exec"},form,randomUUID(),data)).state,"unavailable");
  for (const recipient of [undefined, "", "invalid", "owner@example.org,second@example.org", "owner@example.org\nBCC: other@example.org"]) {
    assert.equal((await notify({...env,MAI_PREVIEW_GMAIL_RECIPIENT:recipient},form,randomUUID(),data)).state,"unavailable");
  }
  assert.equal(state.calls.length,0);
});
