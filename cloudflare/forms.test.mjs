import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHmac, createHash, randomUUID } from "node:crypto";
import { handleForm } from "./forms.mjs";

const origin="https://maiviolin-region-test.pages.dev";
function setup(t) {
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  function prepared(sql,args=[]) {
    return {
      bind:(...params)=>prepared(sql,params),
      run:()=>({meta:{changes:db.prepare(sql).run(...args).changes}}),
      first:()=>db.prepare(sql).get(...args),
    };
  }
  const env={MAI_PREVIEW_GMAIL_SECRET:"0123456789abcdef".repeat(4),MAI_PREVIEW_GMAIL_URL:"https://script.google.com/macros/s/offline/exec",MAI_PREVIEW_GMAIL_RECIPIENT:"owner@example.org",
    MAI_PREVIEW_FORMS:{prepare:prepared,batch:stmts=>stmts.map(stmt=>stmt.run())}};
  const calls=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,env.MAI_PREVIEW_GMAIL_URL);
    const {action,timestamp,payload}=JSON.parse(init.body);
    const input=JSON.parse(payload); calls.push(input);
    const digest=createHash("sha256").update(payload).digest("hex");
    const result={v:1,action,id:input.id,digest,state:"sent",retryAfter:0,timestamp};
    return Response.json({result,proof:createHmac("sha256",env.MAI_PREVIEW_GMAIL_SECRET).update("response\n"+JSON.stringify(result)).digest("hex")});
  });
  return {env,calls};
}
function post(path, data, env, overrides={}) {
  const api=path.startsWith("/api/");
  const body=api?JSON.stringify(data):new URLSearchParams(data);
  return handleForm(new Request(origin+path,{method:"POST",body,headers:{
    Origin:origin,"Content-Type":api?"application/json":"application/x-www-form-urlencoded",...overrides,
  }}),env);
}
const membership={receipt:"LOCAL-EXAMPLE-0001",website:"",name:"動作確認用",phonetic:"どうさかくにんよう",email:"test@example.invalid",month:"2",day:"29",payment:"bank",consent:"yes"};
const inquiry={website:"",name:"動作確認用",email:"test@example.invalid",subject:"動作確認用",message:"確認用の本文",language:"ja"};

test("official Japanese contact and English booking receive their original JSON contract",async t=>{
  const {env,calls}=setup(t);
  for(const source of ["contact","booking"]) {
    const id=randomUUID();
    const reply=await post("/api/contact",{...inquiry,id,source,language:source==="booking"?"en":"ja"},env);
    assert.deepEqual(await reply.json(),{ok:true,status:"accepted",receiptId:id});
  }
  assert.deepEqual(calls.map(c=>c.data.source),["お問い合わせ","出演依頼"]);
  assert.deepEqual(calls.map(c=>c.data.language),["日本語","英語"]);
});

test("legacy contact and native membership preserve IDs, localized receipts and no billing",async t=>{
  const {env,calls}=setup(t);
  const legacy=await post("/contact-form.html",{...inquiry,source:"contact",enquiry_type:"その他",receipt:"LOCAL-EXAMPLE-0001","form-name":"maiviolin-enquiries"},env);
  assert.equal(legacy.status,200); assert.match(await legacy.text(),/name="maiviolin-form-received" content="1"/);
  const receipt=await post("/fan-club/join/china?lang=zh-Hant",membership,env);
  const rendered=await receipt.text();
  assert.equal(receipt.status,200); assert.match(rendered,/lang="zh-Hant"/); assert.match(rendered,/不會正式辦理入會或產生費用/);
  assert.doesNotMatch(rendered,/test@example|動作確認用|LOCAL-EXAMPLE/);
  assert.match(rendered,/href="\/fan-club\/join\/china\?lang=zh-Hant"/);
  const duplicate=await post("/fan-club/join/china?lang=zh-Hant",membership,env);
  assert.equal(duplicate.status,200); assert.equal(calls.length,2);
  assert.notEqual(calls[0].id,calls[1].id);
  for(const c of calls) assert.match(c.id,/^[a-f\d]{8}-(?:[a-f\d]{4})-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/);
  assert.equal(calls[1].data.payment,"銀行振込"); assert.equal(calls[1].data.birthday,"2月29日");
  const different=await post("/fan-club/join/china?lang=zh-Hant",{...membership,payment:"card"},env);
  assert.equal(different.status,409); assert.equal(calls.length,2);
});

test("fan-club choices use the public form's Japanese labels",async t=>{
  const {env,calls}=setup(t);
  const answer={id:randomUUID(),website:"",membership:"nonmember",interests:["video","concert","video"],name:"",message:""};
  assert.deepEqual(await (await post("/api/fanclub-requests",answer,env)).json(),{ok:true});
  assert.equal(calls[0].data.membership,"まだ会員ではありません");
  assert.equal(calls[0].data.interests,"少人数のコンサート・交流会、演奏動画・音源");
  assert.equal((await post("/api/fanclub-requests",{...answer,interests:["arbitrary"]},env)).status,400);
});

test("invalid dates, incomplete inputs, oversized/foreign requests and read-only routes never send",async t=>{
  const {env,calls}=setup(t);
  for (const change of [{month:"",day:"12"},{month:"4",day:""},{month:"2",day:"30"},{month:"0"},{month:"4",day:"31"},{phonetic:""},{consent:"no"},{receipt:"short"},{website:"spam"}]) {
    assert.equal((await post("/fan-club/join",{...membership,...change},env)).status,400);
  }
  assert.equal((await post("/fan-club/join",membership,env,{Origin:"https://unknown.example"})).status,403);
  assert.equal((await post("/api/contact",{...inquiry,id:randomUUID(),source:"contact",message:"x".repeat(33000)},env)).status,413);
  assert.equal((await post("/api/contact",{},env,{"Content-Type":"text/plain"})).status,415);
  assert.equal(await handleForm(new Request(origin+"/fan-club/join"),env),null);
  assert.equal(await handleForm(new Request(origin+"/concerts"),env),null);
  assert.equal((await handleForm(new Request(origin+"/api/contact"),env)).status,405);
  assert.equal(calls.length,0);
});

test("all five languages accept an optional birthday and non-Japanese forms accept an omitted pronunciation", async t => {
  const { membershipPage } = await import("./membership-page.mjs");
  const {env,calls}=setup(t);
  for (const lang of ["ja","en","de","zh-Hant","zh-Hans"]) {
    const path="/fan-club/join?lang="+lang;
    const html=await membershipPage(new Request(origin+path),env).text();
    for (const field of ["month","day"]) {
      assert.match(html, new RegExp('<select [^>]*name="'+field+'">'));
    }
    assert.match(html, new RegExp('<html lang="'+lang+'">'));
    assert.equal(/name="phonetic"[^>]*required/.test(html),lang==="ja");
    const response=await post(path,{...membership,phonetic:lang==="ja"?membership.phonetic:"",receipt:randomUUID(),month:"",day:""},env);
    assert.equal(response.status,200);
    assert.equal(calls.at(-1).data.birthday,"");
  }
});
