import { fixedOrigin, officialOrigin } from "../lib/public-program-path.mjs";

import { envelope, participantPrefix } from "../lib/participant-transport.mjs";
import { requestDigest } from "../lib/regional-receipts.mjs";
import { productionReceiptIssuer } from "./review.mjs";

const contactPath = "/api/contact";
const maxBytes = 96 * 1024;
const privateHeaders = {
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
};

function error(status, code) {
  return Response.json({ ok: false, error: code }, { status, headers: privateHeaders });
}

function visitorIp(request) {
  const raw = request.headers.get("CF-Connecting-IP") || "";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) {
    const octets = raw.split(".");
    return octets.every(part => Number(part) <= 255 && String(Number(part)) === part) ? raw : null;
  }
  if (raw.includes(":") && /^[0-9a-f:.]{2,45}$/i.test(raw)) {
    try { return new URL("http://[" + raw + "]/").hostname.slice(1, -1); } catch { return null; }
  }
  return null;
}

async function readContactBody(request) {
  const size = request.headers.get("Content-Length");
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > maxBytes)) throw new RangeError();
  if (!request.body) throw new Error("missing_body");
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw new RangeError(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

export async function forwardOfficialContact(request, issue, transport = fetch) {
  if (request.url !== officialOrigin + contactPath) return error(404, "not_found");
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: "POST" } });
  if (request.headers.get("Origin") !== officialOrigin) return error(403, "origin");
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") return error(415, "content_type");
  const ip = visitorIp(request);
  if (!ip || !issue) return error(503, "unavailable");
  let body;
  try { body = await readContactBody(request); }
  catch (cause) { return error(cause instanceof RangeError ? 413 : 400, "invalid_request"); }
  let receipt;
  try {
    receipt = await issue(await requestDigest("contact", request, body, ip));
    const content = envelope(body, new Headers({ "Content-Type": "application/json" }), receipt.id, ip);
    const upstream = await transport(fixedOrigin + participantPrefix + contactPath, {
      method: "POST", redirect: "error", signal: request.signal,
      headers: { "Content-Type": "application/json" }, body: content,
    });
    if (upstream.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") return error(502, "unavailable");
    const result = await upstream.json();
    if (upstream.ok && !(upstream.status === 202 && result?.ok === true && result.status === "accepted"
      && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(result.receiptId))) return error(502, "unavailable");
    if (!upstream.ok && !(upstream.status >= 400 && result?.ok === false)) return error(502, "unavailable");
    const headers = new Headers(privateHeaders);
    if (upstream.status === 429 && upstream.headers.has("Retry-After")) headers.set("Retry-After", upstream.headers.get("Retry-After"));
    return Response.json(result, { status: upstream.status, headers });
  } catch {
    return error(502, "unavailable");
  } finally {
    if (receipt) await receipt.close().catch(() => {});
  }
}

export function handleOfficialContact(request, env = {}) {
  const url = new URL(request.url);
  if (url.origin !== officialOrigin) return null;
  const path = url.pathname.replace(/\/$/, "");
  const read = request.method === "GET" || request.method === "HEAD";

  if (path === "/contact/admin" && read) {
    const destination = new URL("/contact/admin", fixedOrigin);
    const page = url.searchParams.get("page");
    if (page && /^[1-9]\d{0,6}$/.test(page)) destination.searchParams.set("page", page);
    return new Response(null, { status: 307, headers: { ...privateHeaders, Location: destination.href } });
  }

  if (path === contactPath) return forwardOfficialContact(request, productionReceiptIssuer(request, env));
  if (path === "/contact-form.html") {
    return read ? new Response(null, {status: 302, headers: {...privateHeaders, Location: officialOrigin + "/contact"}})
      : error(405, "method");
  }
  return null;
}
