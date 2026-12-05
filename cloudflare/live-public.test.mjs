import assert from "node:assert/strict";
import test from "node:test";
import { livePublic } from "./live-public.mjs";
import { fixedOrigin, publishedKind, publishedPrefix } from "../lib/public-program-path.mjs";

const preview = "https://maiviolin-region-test.pages.dev";
const make = (path,init) => new Request(preview + path,init);
const published = (body,type,status=200) => new Response(body,{status,headers:{"Content-Type":type,"X-Mai-Publication":"live-v1"}});

test("all official site locales read the current concert renderer and JS/CSS for that version",async () => {
  for (const prefix of ["","/en","/de","/zh-hant"]) {
    const local = prefix + "/concerts/new-event";
    const res = await livePublic(make(local+"?utm_source=visitor",{headers:{RSC:"1",Cookie:"private"}}),async (url,options) => {
      assert.equal(url,fixedOrigin+publishedPrefix+local+".rsc");
      assert.equal(options.headers.get("RSC"),"1");
      assert.equal(options.headers.get("Cookie"),null);
      return published("component","text/x-component");
    });
    assert.equal(await res.text(),"component");
    assert.equal(res.headers.get("Cache-Control"),"no-store");
  }
  const css="/assets/page-AbCDe123.css";
  const result=await livePublic(make(css),async url=>{
    assert.equal(url,fixedOrigin+publishedPrefix+css);
    return published("body{color:rose}","text/css");
  });
  assert.equal(await result.text(),"body{color:rose}");
});

test("design, images, documents and accepted optimizer paths are read from the original site",async () => {
  for (const [path,type] of [["/en/biography","text/html"],["/de/discography","text/html"],["/zh-hant/story.rsc","text/x-component"],
    ["/images/profile.webp","image/webp"],["/fan-club/bank-transfer.jpg","image/jpeg"],
    ["/fan-club/guide.pdf","application/pdf"],["/audio/archive/concert.m4a","audio/mp4"],
    ["/_vinext/image?url=%2Fimages%2Fportrait.jpg&w=640&q=75","image/webp"]]) {
    const r=await livePublic(make(path),async (url,options)=>{
      const mirrored=["page","rsc","visitor-media"].includes(publishedKind(path));
      assert.equal(url,fixedOrigin+(mirrored ? publishedPrefix : "")+path);
      assert.equal(options.redirect,"manual");
      return new Response("current",{headers:{"X-Mai-Publication":"live-v1","Content-Type":type,"Cache-Control":"public, max-age=31536000","Set-Cookie":"sensitive"}});
    });
    assert.equal(await r.text(),"current");
    assert.equal(r.headers.get("X-Mai-Content"),"published-live");
    assert.equal(r.headers.get("Cache-Control"),"no-store");
    assert.equal(r.headers.get("Set-Cookie"),null);
  }
});

test("never fetch private paths or accept unverified publication data and redirects",async () => {
  const never = () => assert.fail("unexpected upstream request");
  for (const path of ["/_regional/participant/admin","/contact/admin","/api/contact","/newsletter-images/admin","/private/photo.jpg",
    "/_vinext/image?url=%2Faudio%2Farchive%2Fschumann-violin-sonata-1.m4a&w=500&q=75",
    "/_vinext/image?url=https%3A%2F%2Fother.example%2Fprivate&w=600&q=80","/_vinext/image?url=%2Fimages%2F..%2Fprivate.jpg&w=600"])
    assert.equal(await livePublic(make(path),never),null);
  assert.equal(await livePublic(make("/concerts",{method:"POST"}),never),null);
  const request=make("/concerts/new-event");
  assert.equal((await livePublic(request,async()=>new Response("stale",{headers:{"Content-Type":"text/html"}}))).status,503);
  for (const target of ["https://example.org/biography","/api/contact/admin","/concerts/new-event/"]) {
    const res=await livePublic(request,async()=>new Response(null,{status:302,headers:{"X-Mai-Publication":"live-v1",Location:target}}));
    assert.equal(res.status,503);
    assert.equal(res.headers.get("Location"),null);
  }
  const redir=await livePublic(request,async()=>new Response(null,{status:301,headers:{"X-Mai-Publication":"live-v1",Location:"https://maiviolin.com/concerts"}}));
  assert.equal(redir.headers.get("Location"),"/concerts");
});

test("deleted events stay deleted, network failures are visible, old immutable bundles may fall back",async()=>{
  const request=make("/concerts/withdrawn");
  const removed=await livePublic(request,async()=>published("not found","text/html",404));
  assert.equal(removed.status,404);
  assert.equal(await removed.text(),"not found");
  const unavailable=await livePublic(request,async()=>{throw Error("timeout");});
  assert.equal(unavailable.status,503);
  assert.ok(unavailable.headers.has("Retry-After"));
  assert.equal(await livePublic(make("/assets/page-old123456.js"),async()=>published(null,"text/html",404)),null);
});

test("range requests and HEAD do not turn the trusted public audio into an HTML response",async()=>{
  const path="/audio/archive/concert.m4a";
  const res=await livePublic(make(path,{headers:{Range:"bytes=0-2"}}),async(url,opts)=>{
    assert.equal(opts.headers.get("Range"),"bytes=0-2");
    return new Response("abc",{status:206,headers:{"Content-Type":"audio/mp4","Content-Range":"bytes 0-2/100"}});
  });
  assert.equal(res.status,206);
  assert.equal(res.headers.get("Content-Range"),"bytes 0-2/100");
  assert.equal(await res.text(),"abc");
  const head=await livePublic(make(path,{method:"HEAD"}),async()=>new Response(null,{headers:{"Content-Type":"audio/mp4"}}));
  assert.equal(head.status,200);
  assert.equal(head.body,null);
  assert.equal((await livePublic(make(path),async()=>new Response("Error",{headers:{"Content-Type":"text/html"}}))).status,503);
});

test("visitor-page chunks omitted from the concert bundle can use their live public asset URL",async()=>{
  for (const path of ["/assets/page-abcdefg.css","/assets/contact-client-AbCd12345.js"]) {
    const fetched=[];
    const r=await livePublic(make(path),async url=>{
      fetched.push(url);
      if (url.includes(publishedPrefix)) return published(null,"text/html",404);
      return new Response("current",{headers:{"Content-Type":path.endsWith(".css") ? "text/css":"text/javascript"}});
    });
    assert.deepEqual(fetched,[fixedOrigin+publishedPrefix+path,fixedOrigin+path]);
    assert.equal(await r.text(),"current");
  }
  const admin="/assets/AdminPageClient-abcdefg.js";
  assert.equal(await livePublic(make(admin),async url=>{
    assert.equal(url,fixedOrigin+publishedPrefix+admin);
    return published(null,"text/html",404);
  }),null);
});
