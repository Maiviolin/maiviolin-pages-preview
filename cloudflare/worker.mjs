import { fixedOrigin, publishedKind, publishedPrefix } from "../lib/public-program-path.mjs";

// Only the public pages and media needed for the regional trial can reach the origin.
const publicPage = /^(?:\/(?:en|de|zh-hant))?\/(?:biography|violinist|contact|booking|privacy)(?:\.rsc)?$/;
const publicImage = /^\/images\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp|avif)$/i;
const observedHeaders = ["Content-Type", "Content-Disposition", "Cache-Control", "ETag", "Last-Modified", "Access-Control-Allow-Origin", "Cross-Origin-Resource-Policy", "X-Content-Type-Options", "Content-Language"];
const previewHeaders = { "X-Mai-Preview": "cloudflare-regional-v1", "X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "no-store" };

function empty(status) {
  return new Response(null, { status, headers: previewHeaders });
}

async function contact(request, upstream) {
  const url = new URL(request.url);
  if (request.method !== "POST") return empty(405);
  if (request.headers.get("Origin") !== url.origin) return empty(403);
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return empty(415);
  const reader = request.body?.getReader();
  if (!reader) return empty(400);
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32768) {
        await reader.cancel();
        return empty(413);
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size) return empty(400);
  // Preserve the caller's origin. The official handler owns field validation,
  // delivery and the success receipt. No account cookies or credentials are forwarded.
  const response = await upstream(fixedOrigin + "/api/contact", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(25000),
    headers: { "Origin": url.origin, "Content-Type": "application/json", "Accept": "application/json" },
    body: new Blob(parts),
  });
  if (!response.headers.get("Content-Type")?.includes("application/json")) return empty(502);
  return new Response(response.body, { status: response.status, headers: { ...previewHeaders, "Content-Type": "application/json" } });
}

function publicResponse(source, method) {
  const headers = new Headers(previewHeaders);
  for (const name of observedHeaders) {
    if (source.headers.has(name)) headers.set(name, source.headers.get(name));
  }
  if (!source.ok || /text\/html|text\/x-component/.test(headers.get("Content-Type") || "")) headers.set("Cache-Control", "no-store");
  return new Response(method === "HEAD" ? null : source.body, { status: source.status, headers });
}

async function savedResource(env, request, path, kind) {
  const stored = new URL(request.url);
  const file = path === "/.rsc" ? "/index.rsc" : path;
  stored.pathname = kind === "page" || (publicPage.test(file) && !file.endsWith(".rsc")) ? file.replace(/\/$/, "") + "/index.html" : file;
  stored.search = "";
  const saved = await env.ASSETS.fetch(new Request(stored, { method: request.method }));
  if (saved.status !== 200) return null;
  const result = publicResponse(saved, request.method);
  result.headers.set("X-Mai-Content", "saved-preview");
  if (file.endsWith(".rsc")) result.headers.set("Content-Type", "text/x-component; charset=utf-8");
  if (kind === "photo") {
    if (!result.headers.get("Content-Type")?.startsWith("image/")) return null;
    result.headers.set("Content-Disposition", "inline");
    result.headers.set("Access-Control-Allow-Origin", "*");
    result.headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  }
  return result;
}

export async function handle(request, env, upstream = fetch) {
  const url = new URL(request.url);
  let path = url.pathname.replace(/\/$/, "") || "/";
  if (path.includes("..") || path.includes("//") || path.includes("%")) return empty(404);
  if (path === "/api/contact") return contact(request, upstream);
  if (!["GET", "HEAD"].includes(request.method)) return empty(405);
  if (path === "/robots.txt") {
    return new Response(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", { headers: { ...previewHeaders, "Content-Type": "text/plain; charset=UTF-8" } });
  }
  if (path === "/regional-check.txt") {
    return new Response(request.method === "HEAD" ? null : "maiviolin-cloudflare-regional-v1\n", { headers: { ...previewHeaders, "Content-Type": "text/plain; charset=UTF-8" } });
  }
  if (path === "/_vinext/image") {
    const original = url.searchParams.get("url") || "";
    if (!publicImage.test(original) || original.includes("..")) return empty(404);
    path = original;
  }
  if (!path.endsWith(".rsc") && (url.searchParams.has("_rsc") || request.headers.get("RSC") === "1")
      && (publicPage.test(path) || publishedKind(path) === "page")) {
    path = path === "/" ? "/.rsc" : path + ".rsc";
  }
  const kind = publishedKind(path);
  let originPath;
  const headers = new Headers();
  if (kind) {
    originPath = publishedPrefix + path;
  } else if (publicPage.test(path) || publicImage.test(path) || path === "/favicon.svg") {
    originPath = path;
    if (path.endsWith(".rsc")) {
      headers.set("Accept", "text/x-component");
      headers.set("RSC", "1");
    }
  } else {
    return empty(404);
  }
  const live = ["page", "rsc", "xml"].includes(kind);
  if (!live) {
    const saved = await savedResource(env, request, path, kind);
    if (saved) return saved;
  }
  try {
    const result = await upstream(fixedOrigin + originPath, {
      method: request.method, headers, redirect: "manual", signal: AbortSignal.timeout(6500),
    });
    if ((result.status < 300 || result.status === 404) && (!kind || result.headers.get("X-Mai-Publication") === "live-v1")) {
      const response = publicResponse(result, request.method);
      response.headers.set("X-Mai-Content", "published-live");
      return response;
    }
  } catch { /* A trial can still display the identified snapshot. */ }
  return (live && await savedResource(env, request, path, kind)) || empty(502);
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch { return empty(502); }
  },
};
