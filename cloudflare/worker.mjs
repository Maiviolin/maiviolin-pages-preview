import { fixedOrigin, publishedKind, publishedPrefix } from "../lib/public-program-path.mjs";

// Only the public pages and media needed for the regional trial can reach the origin.
const publicPage = /^(?:\/(?:en|de|zh-hant))?\/(?:biography|violinist|contact|booking|privacy)(?:\.rsc)?$/;
const publicImage = /^\/images\/(?:[\w-]+\/)*[\w.-]+\.(?:jpe?g|png|webp|avif)$/i;
const observedHeaders = ["Content-Type", "Content-Disposition", "Cache-Control", "ETag", "Last-Modified", "Access-Control-Allow-Origin", "Cross-Origin-Resource-Policy", "X-Content-Type-Options", "Content-Language"];
const previewHeaders = { "X-Mai-Preview": "cloudflare-regional-v1", "X-Robots-Tag": "noindex, nofollow, noarchive", "Cache-Control": "no-store" };
const trialFormsOrigin = "https://maiviolin-regional-form-test.netlify.app";
const receiptId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function empty(status) {
  return new Response(null, { status, headers: previewHeaders });
}

function validEnquiry(data) {
  if (!data || !["contact", "booking"].includes(data.source) || !["ja", "en", "de", "zh-Hant"].includes(data.language)) return false;
  if (!["id", "name", "email", "subject", "message"].every(key => typeof data[key] === "string" && data[key].trim())) return false;
  return receiptId.test(data.id) && data.website === "" && data.name.length <= (data.source === "contact" ? 120 : 300)
    && data.email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(data.email) && data.subject.length <= 300
    && (data.source === "booking" || data.message.length <= 5000);
}

async function deliverTrialEnquiry(data, upstream) {
  const form = new URLSearchParams({
    "form-name": "maiviolin-enquiries", receipt: data.id, source: data.source, language: data.language,
    name: data.name, email: data.email, enquiry_type: data.subject, message: data.message, website: "",
  });
  const signal = AbortSignal.timeout(20000);
  let reply = await upstream(trialFormsOrigin + "/contact-form.html", {
    method: "POST", redirect: "manual", signal,
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "Accept": "text/html" },
    body: form.toString(),
  });
  if ([301, 302, 303].includes(reply.status)) {
    const location = reply.headers.get("Location");
    if (!location) return false;
    const receipt = new URL(location, trialFormsOrigin);
    if (receipt.origin !== trialFormsOrigin || !/^\/contact-received(?:\.html|\/)?$/.test(receipt.pathname) || receipt.search || receipt.hash) return false;
    reply = await upstream(receipt.href, { method: "GET", redirect: "error", signal });
  }
  if (!reply.ok || !reply.headers.get("Content-Type")?.includes("text/html")) return false;
  const html = await reply.text();
  return /<meta\s+name=["']maiviolin-form-received["']\s+content=["']1["']/i.test(html)
    || />\s*Your form submission has been received\b[^<]*</i.test(html);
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
  let data;
  try { data = await new Response(new Blob(parts)).json(); } catch { return empty(400); }
  if (!validEnquiry(data)) return empty(400);
  try {
    if (await deliverTrialEnquiry(data, upstream)) {
      return Response.json({ ok: true, status: "accepted", receiptId: data.id }, { headers: previewHeaders });
    }
  } catch { /* An unconfirmed delivery must leave the form available to the visitor. */ }
  return empty(502);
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
      && (publicPage.test(path) || publishedKind(path,false) === "page")) {
    path = path === "/" ? "/.rsc" : path + ".rsc";
  }
  const kind = publishedKind(path,false);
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
