// A receipt vouches for one exact public request for at most one minute.
// The verification URL never receives the visitor's text, IP, or return-file URL.

export const receiptPath = "/api/regional-receipts/";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export async function digest(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export async function requestDigest(purpose, request, body, sender = "") {
  const url = new URL(request.url);
  const fields = [purpose, request.method, url.pathname + url.search, sender, await digest(body)];
  return digest(JSON.stringify(fields));
}

export async function makeReceipt(store, fingerprint) {
  const id = crypto.randomUUID();
  const salt = crypto.randomUUID();
  const commitment = await digest(salt + ":" + fingerprint);
  const written = await store.setJSON(id, {commitment, expires:Date.now() + 60_000}, {onlyIfNew:true});
  if (!written.modified) throw Error("Receipt unavailable");
  return {id:id + "." + salt, close:() => store.delete(id)};
}

export async function consumeReceipt(request, store) {
  const url = new URL(request.url);
  const id = url.pathname.slice(receiptPath.length);
  const headers = {"Cache-Control":"private, no-store, max-age=0","X-Robots-Tag":"noindex","Content-Type":"text/plain"};
  const missing = () => new Response(null,{status:404,headers});
  if (request.method !== "GET" || !uuid.test(id) || url.search) return missing();
  const current = await store.getWithMetadata(id, {type:"json", consistency:"strong"});
  if (!current?.data?.commitment || current.data.expires < Date.now()) return missing();
  const spent = await store.setJSON(id, {used:true}, {onlyIfMatch:current.etag});
  return spent.modified ? new Response(current.data.commitment,{headers}) : missing();
}
