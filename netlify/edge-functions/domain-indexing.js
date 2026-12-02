import policy from "../policy/public-index-policy.json" with { type: "json" };

const indexable = new Set(policy.paths);

export default async function domainIndexing(request, context) {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  const url = new URL(request.url);
  if (url.hostname === "www.maiviolin.com") {
    url.host = "maiviolin.com";
    url.protocol = "https:";
    return Response.redirect(url, 308);
  }
  if (url.hostname !== "maiviolin.com") return;
  if (url.pathname === "/robots.txt") {
    return new Response(request.method === "HEAD" ? null : policy.robots, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  }
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (!indexable.has(path)) return;
  const result = await context.next();
  if (!result.ok) return result;
  const headers = new Headers(result.headers);
  if (headers.get("X-Robots-Tag") === "noindex, nofollow, noarchive") headers.delete("X-Robots-Tag");
  return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, statusText: result.statusText, headers });
}

export const config = { path: "/*", header: { host: "^(www\\.)?maiviolin\\.com$" } };
