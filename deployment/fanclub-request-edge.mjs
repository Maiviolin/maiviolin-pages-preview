import { backendOrigin, readFanclubBody, requestPath, siteOrigin } from "../lib/fanclub-regional.mjs";

import { participantPrefix, envelope } from "../lib/participant-transport.mjs";
import { digest, requestDigest } from "../lib/regional-receipts.mjs";

const responseHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Mai-Submission-Stage":"regional" };
const error = (code, status) => Response.json({ ok: false, error: code }, { status, headers: responseHeaders });

export async function forwardFanclubRequest(request, ip, issue, transport = fetch) {
  const origin = new URL(request.url).origin;
  if (![siteOrigin, "https://maiviolin-regional-form-test.netlify.app"].includes(origin) || request.url !== origin + requestPath) return error("not_found", 404);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: "POST" } });
  if (request.headers.get("Origin") !== origin) return error("origin", 403);
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) return error("invalid_request", 415);
  if (typeof issue !== "function" || !ip) return error("unavailable", 503);
  if (Number(request.headers.get("Content-Length")) > 16000) return error("invalid_request", 413);
  let raw;
  try { raw = await readFanclubBody(request); }
  catch { return error("invalid_request", 413); }
  if (!raw) return error("invalid_request", 400);
  let receipt;
  try {
    const sender = await digest("fanclub-rate:" + Math.floor(Date.now() / 86400000) + ":" + ip);
    const headers = new Headers({"Content-Type":"application/json", Origin:siteOrigin, "X-Mai-Rate":sender});
    const target = new Request(backendOrigin + requestPath, {method:"POST", headers, body:raw});
    receipt = await issue(await requestDigest("fanclub", target, raw, sender));
    const wrapped = envelope(new TextEncoder().encode(raw), headers, receipt.id, sender);
    const result = await transport(backendOrigin + participantPrefix + requestPath, {method:"POST", redirect:"error",
      signal:request.signal, headers:{"Content-Type":"application/json"}, body:wrapped});
    if (!result.headers.get("Content-Type")?.startsWith("application/json")) return error("unavailable", 502);
    return new Response(result.body, { status: result.status, headers: { ...responseHeaders, "X-Mai-Submission-Stage":"official", "Content-Type": "application/json" } });
  } catch {
    return error("unavailable", 502);
  } finally {
    if (receipt) await receipt.close().catch(() => {});
  }
}
