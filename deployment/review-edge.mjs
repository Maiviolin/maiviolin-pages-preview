import { forwardReview } from "../lib/review-regional.mjs";

import { issueReceipt } from "./receipts-edge.mjs";
export default async function serveReview(request) {
  const response = await forwardReview(request, issueReceipt);
  if (request.method !== "GET" || !response.headers.get("Content-Type")?.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  const html = (await response.text()).replace(/<head(?:\s[^>]*)?>/i, match => match + '<script src="/regional-navigation-v1.js"></script>');
  return new Response(html, {status:response.status, headers});
}
// The handler further restricts these paths to the public participant routes.
// Admin pages and their APIs are excluded from this public entry point.
export const config = {
  path: ["/performance-review", "/performance-review.rsc", "/performance-review/*", "/api/performance-review/*", "/commercial-transactions", "/commercial-transactions.rsc", "/en/performance-review", "/en/performance-review.rsc", "/en/performance-review/*", "/en/commercial-transactions", "/en/commercial-transactions.rsc", "/zh-hant/performance-review", "/zh-hant/performance-review.rsc", "/zh-hant/performance-review/*", "/zh-hant/commercial-transactions", "/zh-hant/commercial-transactions.rsc", "/de/performance-review", "/de/performance-review.rsc", "/de/performance-review/*", "/de/commercial-transactions", "/de/commercial-transactions.rsc"],
  excludedPath: ["/performance-review/admin", "/performance-review/admin/*", "/api/performance-review/admin", "/api/performance-review/admin/*"],
};
