import { forwardNewsletterUpload } from "../deployment/newsletter-upload-edge.mjs";
import { fixedOrigin, officialOrigin } from "../lib/public-program-path.mjs";

const adminPath = "/newsletter-images/admin";
const previewHost = /^(?:[a-z0-9-]+\.)?maiviolin-region-test\.pages\.dev$/;

export function handleNewsletter(request) {
  const address = new URL(request.url);
  if (address.pathname === "/api/newsletter-images") return forwardNewsletterUpload(request);
  if (address.pathname !== adminPath && address.pathname !== adminPath + "/") return null;

  const headers = {
    "Cache-Control": "private, no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
  };
  if (address.origin !== officialOrigin && !(address.protocol === "https:" && previewHost.test(address.host))) {
    return new Response(null, { status: 404, headers });
  }
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  // Owner sign-in and uploads from the browser stay on the original Site.
  return new Response(null, { status: 307, headers: { ...headers, Location: fixedOrigin + adminPath } });
}
