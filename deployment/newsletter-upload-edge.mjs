// This route is installed on the public domain when the original image service
// has been verified. Browsers use the Sites-authenticated owner page directly.
const publicOrigin = "https://maiviolin.com";
const backend = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
const path = "/api/newsletter-images";
const maxBytes = 10 * 1024 * 1024 + 256 * 1024;
const responseHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Type": "application/json; charset=utf-8",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
};

function failure(status, code) {
  return Response.json({ success: false, error: { code } }, { status, headers: responseHeaders });
}

export async function forwardNewsletterUpload(request, transport = fetch) {
  const address = new URL(request.url);
  if (address.origin !== publicOrigin || address.pathname !== path || address.search) return failure(404, "not_found");
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: "POST" } });
  const token = request.headers.get("authorization");
  if (request.headers.has("origin") || !/^Bearer [^\s]{32,}$/.test(token ?? "")) return failure(401, "unauthorized");
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(type)) return failure(415, "invalid_content_type");
  const size = request.headers.get("content-length");
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > maxBytes)) return failure(413, "file_too_large");
  if (!request.body) return failure(400, "missing_file");
  // Only headers required by the original Work uploader are allowed through.
  const headers = new Headers({ Authorization: token, "Content-Type": type });
  if (size !== null) headers.set("Content-Length", size);
  try {
    const upstream = await transport(backend + path, {
      method: "POST", headers, body: request.body, duplex: "half", redirect: "error", signal: request.signal,
    });
    if (!upstream.headers.get("content-type")?.startsWith("application/json")) return failure(502, "backend_unavailable");
    const result = new Headers(responseHeaders);
    for (const name of ["RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset", "Retry-After", "WWW-Authenticate"]) {
      if (upstream.headers.has(name)) result.set(name, upstream.headers.get(name));
    }
    const location = upstream.headers.get("Location");
    if (location?.startsWith(publicOrigin + "/assets/newsletter/")) result.set("Location", location);
    return new Response(upstream.body, { status: upstream.status, headers: result });
  } catch {
    return failure(502, "backend_unavailable");
  }
}

export default request => forwardNewsletterUpload(request);
export const config = { path };
