// The Sites backend validates and processes the original participant request.
// Only the custom domain issues or verifies receipts. Pages previews can show
// the public catalogue, terms and legal information without accepting orders.
import { forwardReview, isReviewPreviewRead, reviewPaths, reviewPublicOrigin, reviewBackendOrigin } from "../lib/review-regional.mjs";
import { consumeReceipt, makeReceipt, receiptPath } from "../lib/regional-receipts.mjs";

import { forwardFanclubRequest } from "../deployment/fanclub-request-edge.mjs";
import { requestPath as fanclubRequestPath } from "../lib/fanclub-regional.mjs";

const allRoutes = new Set(reviewPaths);
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };
const reject = (status) => new Response(null, {status, headers});
const table = "regional_participant_receipts_v1";

async function receiptStore(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${table}
    (id TEXT PRIMARY KEY, commitment TEXT NOT NULL, expires INTEGER NOT NULL)`).run();
  return {
    async setJSON(id, data, condition) {
      if (condition.onlyIfNew) {
        await db.prepare(`DELETE FROM ${table} WHERE expires < ?`).bind(Date.now()).run();
        const result = await db.prepare(`INSERT OR IGNORE INTO ${table} (id,commitment,expires) VALUES (?,?,?)`)
          .bind(id, data.commitment, data.expires).run();
        return {modified:result.meta.changes === 1};
      }
      // Atomically spend the matching commitment so concurrent callbacks cannot both succeed.
      const result = await db.prepare(`DELETE FROM ${table} WHERE id=? AND commitment=? AND expires>=?`)
        .bind(id, condition.onlyIfMatch, Date.now()).run();
      return {modified:result.meta.changes === 1};
    },
    async getWithMetadata(id) {
      const row = await db.prepare(`SELECT commitment,expires FROM ${table} WHERE id=?`).bind(id).first();
      return row && {data:row, etag:row.commitment};
    },
    delete: async id => db.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id).run(),
  };
}

export function productionReceiptIssuer(request, env) {
  if (new URL(request.url).origin !== reviewPublicOrigin) return undefined;
  const db = env.MAI_REGIONAL_RECEIPTS || env.MAI_PREVIEW_FORMS;
  return db ? async fingerprint => makeReceipt(await receiptStore(db), fingerprint) : undefined;
}

export async function handleReview(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  const verifying = url.pathname.startsWith(receiptPath);

  const production = url.origin === reviewPublicOrigin;
  const read = request.method === "GET" || request.method === "HEAD";
  if (/^\/(?:api\/)?(?:performance-review|fanclub-requests)\/admin(?:\.rsc|\/|$)/.test(path)) {
    if (production && ["/performance-review/admin", "/fanclub-requests/admin"].includes(path)) {
      return read ? new Response(null, {status:307, headers:{...headers, Location:reviewBackendOrigin + path}}) : reject(405);
    }
    return reject(404);
  }
  const fanclub = production && path === fanclubRequestPath;
  if (!verifying && !fanclub && !allRoutes.has(path)) return null;
  if (!production && !isReviewPreviewRead(url, request.method)) return reject(404);
  if (verifying) {
    const db = env.MAI_REGIONAL_RECEIPTS || env.MAI_PREVIEW_FORMS;
    if (!db) return reject(503);
    try { return await consumeReceipt(request, await receiptStore(db)); }
    catch { return reject(503); }
  }
  if (!read && request.method !== "POST") return reject(405);
  // Don't accept slash aliases of signed POST routes: the origin signs the exact path.
  if (!read && path !== url.pathname) return reject(404);
  const issue = productionReceiptIssuer(request, env);
  if (fanclub) return forwardFanclubRequest(request, request.headers.get("CF-Connecting-IP"), issue);
  return forwardReview(request, issue);
}
