// A receipt vouches for one exact public request for at most one minute.
// The verification URL never receives the visitor's text, IP, or return-file URL.

export const receiptPath = "/.well-known/mai-request-receipt/";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hexDigest = /^[a-f0-9]{64}$/;
export async function digest(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export async function requestDigest(purpose, request, body, sender = "") {
  const url = new URL(request.url);
  const headers = ["content-type", "stripe-signature", "rsc", "accept-language", "cookie"];
  // Forwarders construct a fresh request with only the participant language cookie.
  const fields = [purpose, request.method, url.pathname + url.search, sender,
    ...headers.map(name => request.headers.get(name) || ""), await digest(body)];
  return digest(JSON.stringify(fields));
}

export async function makeReceipt(store, fingerprint) {
  const id = crypto.randomUUID();
  const written = await store.setJSON(id, {fingerprint, expires:Date.now() + 60_000}, {onlyIfNew:true});
  if (!written.modified) throw Error("Receipt unavailable");
  return {id, close:() => store.delete(id)};
}

export async function consumeReceipt(request, store) {
  const url = new URL(request.url);
  const id = url.pathname.slice(receiptPath.length);
  const reply = status => new Response(null, {status, headers:{"Cache-Control":"private, no-store","X-Robots-Tag":"noindex"}});
  if (request.method !== "POST" || !uuid.test(id) || url.search || (request.headers.has("Content-Length") && request.headers.get("Content-Length") !== "64")) return reply(404);
  const reader = request.body?.getReader();
  if (!reader) return reply(404);
  let supplied = "";
  try {
    while (supplied.length <= 64) {
      const {done,value} = await reader.read();
      if (done) break;
      if (supplied.length + value.length > 64) { await reader.cancel(); return reply(404); }
      supplied += new TextDecoder().decode(value);
    }
  } finally { reader.releaseLock(); }
  if (!hexDigest.test(supplied)) return reply(404);
  const current = await store.getWithMetadata(id, {type:"json", consistency:"strong"});
  if (!current?.data || current.data.expires < Date.now() || current.data.fingerprint !== supplied) return reply(404);
  const spent = await store.setJSON(id, {used:true}, {onlyIfMatch:current.etag});
  return reply(spent.modified ? 204 : 404);
}
