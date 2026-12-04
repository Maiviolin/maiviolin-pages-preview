// Participant pages and recipient-authorized downloads keep the existing Sites
// runtime. The operator's desk and private file uploads use Sites sign-in directly.
export const reviewPublicOrigin = "https://maiviolin.com";
export const reviewBackendOrigin = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
const pages = ["/performance-review", "/performance-review/terms", "/performance-review/rush",
  "/performance-review/submit", "/performance-review/feedback", "/performance-review/download", "/commercial-transactions"];
for (const prefix of ["/en","/de","/zh-hant"]) {
  for (const path of ["/performance-review","/performance-review/terms","/performance-review/rush","/commercial-transactions"]) pages.push(prefix + path);
}
const reads = new Set([...pages, ...pages.map(path => path + ".rsc"), "/api/performance-review/dropbox", "/api/performance-review/return-file"]);
const posts = new Set(["/api/performance-review/submit", "/api/performance-review/feedback", "/api/performance-review/rush", "/api/performance-review/webhook"]);
export const reviewPaths = [...reads, ...posts];
import { participantPrefix, envelope } from "./participant-transport.mjs";
import { requestDigest } from "./regional-receipts.mjs";

const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive" };
const reject = status => new Response(null, { status, headers: noStore });

function supported(url, method) {
  const path = url.pathname.replace(/\/$/, "");
  return method === "POST" ? posts.has(path) : (method === "GET" || method === "HEAD") && reads.has(path);
}

function participantHeaders(request) {
  const headers = new Headers();
  for (const field of ["accept", "accept-language", "content-type", "rsc", "stripe-signature"]) {
    const value = request.headers.get(field);
    if (value) headers.set(field, value);
  }
  const lang = /(?:^|;\s*)performance-review-language=(ja|en|de|zh-Hant)(?:;|$)/.exec(request.headers.get("cookie") ?? "");
  if (lang) headers.set("cookie", "performance-review-language=" + lang[1]);
  return headers;
}

async function payload(request) {
  if (request.method !== "POST") return new Uint8Array();
  const limit = 256000;
  if (Number(request.headers.get("Content-Length")) > limit || !request.body) throw new RangeError("request_size");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new RangeError("request_size"); }
      chunks.push(value);
    }
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  } finally { reader.releaseLock(); }
}

export function isReviewPreviewRead(url, method) {
  return url.origin === "https://maiviolin-region-test.pages.dev" && (method === "GET" || method === "HEAD")
    && /^(?:\/(?:en|de|zh-hant))?\/(?:performance-review(?:\/(?:terms|rush))?|commercial-transactions)(?:\.rsc)?\/?$/.test(url.pathname);
}

export async function forwardReview(request, issue, transport = fetch) {
  const url = new URL(request.url);
  if ((!isReviewPreviewRead(url, request.method) && ![reviewPublicOrigin, "https://maiviolin-regional-form-test.netlify.app"].includes(url.origin)) || !supported(url, request.method)) return reject(404);
  if (request.method === "POST" && typeof issue !== "function") return reject(503);
  const webhook = url.pathname === "/api/performance-review/webhook";
  if (webhook && url.origin !== reviewPublicOrigin) return reject(404);
  if (request.method === "POST" && (webhook ? !request.headers.get("stripe-signature") : request.headers.get("origin") !== url.origin)) return reject(403);
  let body;
  try { body = await payload(request); } catch { return reject(413); }
  const headers = participantHeaders(request);
  let receipt;
  try {
    const sanitized = new Request(reviewBackendOrigin + url.pathname + url.search, {method:request.method, headers});
    let options = {method:request.method, redirect:"manual", headers, signal:request.signal};
    if (request.method === "POST") {
      receipt = await issue(await requestDigest("review", sanitized, body));
      options = {...options, headers:{"Content-Type":"application/json"}, body:envelope(body,headers,receipt.id)};
    }
    const result = await transport(reviewBackendOrigin + participantPrefix + url.pathname + url.search, options);
    const output = new Headers(noStore);
    for (const field of ["content-type", "content-length", "content-disposition", "retry-after", "cross-origin-resource-policy", "x-content-type-options", "vary"]) {
      if (result.headers.has(field)) output.set(field, result.headers.get(field));
    }
    const location = result.headers.get("Location");
    if (location) {
      const destination = new URL(location, reviewPublicOrigin);
      if (destination.origin === reviewBackendOrigin) destination.host = new URL(reviewPublicOrigin).host;
      if (destination.origin !== reviewPublicOrigin && destination.origin !== "https://www.dropbox.com") return reject(502);
      if (destination.origin === reviewPublicOrigin) destination.host = url.host;
      output.set("Location", destination.href);
    }
    return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers: output });
  } catch { return reject(502); } finally { if (receipt) await receipt.close().catch(() => {}); }
}
