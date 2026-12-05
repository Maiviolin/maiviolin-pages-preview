import { fixedOrigin, officialOrigin, publishedKind, publishedPrefix } from "../lib/public-program-path.mjs";

// These pages are safe to render without a session. Transactional and admin
// routes have their own handlers in pages.mjs and are never fetched here.
const visitorPage = /^(?:\/(?:en|de|zh-hant))?\/(?:biography|violinist|story|news|music-video|discography|contact|booking|teaching|privacy)$/;
const clubPage = /^\/(?:fan-club|fanclub-requests|fanclub-contact)$/;
const picture = /^\/images\/(?:[\w-]+\/)*[\w-][\w.-]*\.(?:jpe?g|png|webp|avif)$/i;
const audio = /^\/audio\/(?:[\w-]+\/)*[\w-][\w.-]*\.m4a$/i;
const clubAsset = /^\/fan-club\/(?:officers-2024\.png|bank-transfer\.jpg|guide\.pdf|membership-application\.pdf)$/;
const forwarded = ["Content-Type", "Content-Language", "Content-Disposition", "Content-Range", "Accept-Ranges",
  "Last-Modified", "ETag", "Cache-Control", "Vary", "Referrer-Policy", "Content-Security-Policy", "X-Frame-Options",
  "X-Mai-Page-Robots", "X-Robots-Tag", "Access-Control-Allow-Origin", "Cross-Origin-Resource-Policy"];
const validators = ["If-None-Match", "If-Modified-Since", "Range", "If-Range"];
const mime = {
  page: /^text\/html$/i, rsc: /^text\/x-component$/i,
  xml: /^(?:application\/(?:rss\+|atom\+)?xml|text\/xml)$/i,
  js: /^(?:application|text)\/(?:x-)?javascript$/i, css: /^text\/css$/i,
  photo: /^image\/(?:jpeg|png|webp|avif)$/i, icon: /^image\/svg\+xml$/i,
  audio: /^(?:audio\/(?:mp4|x-m4a|m4a)|video\/mp4)$/i, pdf: /^application\/pdf$/i,
};

function isRsc(request, url) {
  return url.searchParams.has("_rsc") || request.headers.get("RSC") === "1" ||
    (request.headers.get("Accept") || "").includes("text/x-component");
}

function targetFor(request, url) {
  let path = url.pathname.replace(/\/$/, "") || "/";
  if (path.includes("..") || path.includes("%") || path.includes("//")) return null;
  const page = path.endsWith(".rsc") ? path.slice(0, -4) : path;
  const plain = visitorPage.test(page) || clubPage.test(page);
  if ((plain || publishedKind(path) === "page") && !path.endsWith(".rsc") && isRsc(request,url)) {
    path = path === "/" ? "/.rsc" : path + ".rsc";
  }
  const published = publishedKind(path);
  if (published && published !== "flyer") {
    const type = published === "browser" ? (path.endsWith(".css") ? "css" : "js")
      : published === "visitor-media" ? (path.endsWith(".m4a") ? "audio" : "photo") : published;
    return { path: publishedPrefix + path, type, published:true };
  }
  if (plain) return { path, type: path.endsWith(".rsc") ? "rsc" : "page" };
  if (picture.test(path)) return { path, type:"photo" };
  if (clubAsset.test(path)) return { path, type: path.endsWith(".pdf") ? "pdf" : "photo" };
  if (audio.test(path)) return { path, type:"audio" };
  if (path === "/favicon.svg") return { path, type:"icon" };
  if (path === "/_vinext/image") {
    const source = url.searchParams.get("url") || "";
    const width = url.searchParams.get("w") || "";
    const quality = url.searchParams.get("q") || "75";
    if (source.includes("..") || !(picture.test(source) || publishedKind(source) === "visitor-media" && !source.endsWith(".m4a") || publishedKind(source) === "flyer" && !source.endsWith(".pdf"))
      || !/^[1-9]\d{0,3}$/.test(width) || !/^(?:[1-9]\d?|100)$/.test(quality)) return null;
    return { path: path + "?" + new URLSearchParams({url:source,w:width,q:quality}), type:"photo" };
  }
  return null;
}

function unavailable() {
  return new Response(null,{status:503,headers:{"Cache-Control":"no-store","Retry-After":"30"}});
}

export async function livePublic(request, transport = fetch) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  const target = targetFor(request,url);
  if (!target) return null;
  const {type} = target;
  const versioned = type === "js" || type === "css";
  const document = type === "page" || type === "rsc" || type === "xml";
  const headers = new Headers();
  if (type === "rsc") {
    headers.set("Accept","text/x-component");
    headers.set("RSC","1");
  } else if (type === "page") headers.set("Accept","text/html");
  else {
    for (const name of validators) if (request.headers.has(name)) headers.set(name,request.headers.get(name));
    if (target.path.startsWith("/_vinext/image?") && request.headers.has("Accept")) headers.set("Accept",request.headers.get("Accept"));
  }

  // The native site checks the canonical regional marker before redirecting a
  // visitor. Pages returns 404 for that marker, so its own origin reads cannot
  // loop after the domain moves. Refuse all unexpected upstream redirects.
  let reply;
  try {
    const options = { method:request.method, headers, redirect:"manual", cache:"no-store", signal:AbortSignal.timeout(12000) };
    reply = await transport(fixedOrigin + target.path,options);
    // The published mirror includes concert bundles. The release also serves
    // visitor-page chunks, contact-client and legacy-site under /assets.
    // Admin and connection-test bundles use separate names and are excluded.
    if (versioned && reply.status === 404 && reply.headers.get("X-Mai-Publication") === "live-v1" &&
        /^\/assets\/(?:page|contact-client|legacy-site)-[\w-]{7,}(?:\.[a-f\d]{10})?\.(?:css|js)$/.test(url.pathname)) {
      await reply.body?.cancel();
      reply = await transport(fixedOrigin + url.pathname,options);
      target.published = false;
    }
  } catch {
    // Old open tabs may still need a content-hashed bundle from the previous release.
    return versioned ? null : unavailable();
  }
  if (target.published && reply.headers.get("X-Mai-Publication") !== "live-v1") {
    await reply.body?.cancel();
    return versioned ? null : unavailable();
  }
  const location = reply.headers.get("Location");
  if ([301,302,307,308].includes(reply.status) && location) {
    let to;
    try { to = new URL(location, fixedOrigin + target.path); } catch {}
    await reply.body?.cancel();
    if (to && [fixedOrigin,officialOrigin].includes(to.origin) && !to.search && !to.hash &&
        to.pathname.replace(/\/$/,"") !== url.pathname.replace(/\/$/,"") &&
        targetFor(new Request("https://maiviolin.com/"),to)?.type === "page") {
      return new Response(null,{status:reply.status,headers:{Location:to.pathname,"Cache-Control":"no-store"}});
    }
    return unavailable();
  }
  if ([403,404,410,416].includes(reply.status)) {
    if (versioned && reply.status === 404) {
      await reply.body?.cancel();
      return null;
    }
    // Render the source site's own public not-found page for navigation.
    const showPage = type === "page" && reply.status === 404 && /^text\/html\b/i.test(reply.headers.get("Content-Type") || "");
    if (!showPage || request.method === "HEAD") await reply.body?.cancel();
    const errorHeaders = new Headers({"Cache-Control":"no-store","X-Mai-Content":"published-live"});
    if (showPage) errorHeaders.set("Content-Type",reply.headers.get("Content-Type"));
    if (reply.status === 416 && reply.headers.has("Content-Range")) errorHeaders.set("Content-Range",reply.headers.get("Content-Range"));
    return new Response(showPage && request.method === "GET" ? reply.body : null,{status:reply.status,headers:errorHeaders});
  }

  const contentType = (reply.headers.get("Content-Type") || "").split(";")[0].trim();
  const bodyless = reply.status === 304 && !document;
  if (!bodyless && (!(reply.status === 200 || reply.status === 206 && !document) || !mime[type].test(contentType))) {
    await reply.body?.cancel();
    return versioned ? null : unavailable();
  }
  const output = new Headers({"X-Mai-Content":"published-live","X-Content-Type-Options":"nosniff"});
  for (const name of forwarded) if (reply.headers.has(name)) output.set(name,reply.headers.get(name));
  if (document || type === "photo" && publishedKind(url.pathname) === "visitor-media" || (!versioned && !target.published)) output.set("Cache-Control","no-store");
  return new Response(bodyless || request.method === "HEAD" ? null : reply.body,{status:reply.status,headers:output});
}
