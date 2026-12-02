import { createHash } from "node:crypto";

const originSite = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
const previewRobots = "noindex, nofollow, noarchive";
const imageFolders = ["/images/", "/concerts/", "/fan-club/", "/assets/"];
const newsletterPath = /^\/assets\/newsletter\/\d{4}\/(?:0[1-9]|1[0-2])\/[a-z0-9][a-z0-9-]{0,47}-([a-f0-9]{64})\.(jpg|png|webp)$/;
const imageTypes = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

function privateResponse(status, headers = {}) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": previewRobots, ...headers } });
}

// Existing photos are static assets. A later photo can only be read by its
// immutable public path. No credentials, query strings or redirects are forwarded.
async function newNewsletterPhoto(request, pathname, match) {
  let upstream;
  try {
    upstream = await fetch(originSite + pathname, {
      method: "GET", redirect: "manual", signal: AbortSignal.timeout(10000),
      headers: { Accept: imageTypes[match[2]] },
    });
    if (upstream.status === 404) return privateResponse(404);
    const size = Number(upstream.headers.get("content-length"));
    if (upstream.status !== 200 || upstream.headers.get("content-type")?.split(";")[0] !== imageTypes[match[2]] ||
      !Number.isSafeInteger(size) || size <= 0 || size > 10 * 1024 * 1024) return privateResponse(502);
    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (bytes.length !== size || createHash("sha256").update(bytes).digest("hex") !== match[1]) return privateResponse(502);
    return new Response(request.method === "HEAD" ? null : bytes, { headers: {
      "Content-Type": imageTypes[match[2]], "Content-Length": String(size), "Content-Disposition": "inline",
      "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return privateResponse(502);
  } finally {
    if (upstream?.body && !upstream.bodyUsed) await upstream.body.cancel().catch(() => {});
  }
}

export default async function media(request) {
  if (!["GET", "HEAD"].includes(request.method)) return privateResponse(405, { Allow: "GET, HEAD" });
  const url = new URL(request.url);
  if (url.pathname === "/_vinext/image") {
    const source = url.searchParams.get("url");
    if (!source?.startsWith("/") || source.startsWith("//")) return privateResponse(404);
    const image = new URL(source, url);
    if (image.origin !== url.origin || !(image.pathname === "/favicon.svg" || imageFolders.some(prefix => image.pathname.startsWith(prefix))) ||
      !/\.(jpe?g|png|webp|avif|gif|svg)$/i.test(image.pathname)) return privateResponse(404);
    return new Response(null, { status: 307, headers: { Location: image.pathname + image.search } });
  }
  const photo = newsletterPath.exec(url.pathname);
  return photo ? newNewsletterPhoto(request, url.pathname, photo) : privateResponse(404);
}
export const config = { path: ["/assets/newsletter/*", "/_vinext/image"], preferStatic: true };
