const formFields = new Map([
  ["maiviolin-enquiries", ["source", "language", "name", "email", "enquiry_type", "message"]],
  ["maiviolin-membership-preview", ["name", "phonetic", "email", "postal", "address", "notes", "birthday", "payment", "consent", "language"]],
  ["maiviolin-requests-preview", ["membership", "interests", "message", "name"]],
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex256 = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const table = "preview_form_notifications_v1";
const create = `CREATE TABLE IF NOT EXISTS ${table} (
  id TEXT PRIMARY KEY NOT NULL, form TEXT NOT NULL, digest TEXT NOT NULL, data_json TEXT NOT NULL,
  state TEXT NOT NULL, lease TEXT, next_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
)`;
const leaseMs = 90000;
const result = (state, retryAfter = 0) => ({ ok: state === "sent", state, retryAfter });
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");

function canonical(form, id, data, recipient) {
  const fields = formFields.get(form);
  if (!fields || typeof id !== "string" || !uuid.test(id) || !data || typeof data !== "object" || Array.isArray(data)) return null;
  const clean = {};
  for (const field of fields) {
    if (!Object.hasOwn(data, field) || typeof data[field] !== "string") return null;
    clean[field] = data[field];
  }
  const payload = JSON.stringify({ id, recipient, form, data: clean });
  return payload.length <= 120000 ? { payload, dataJson: JSON.stringify(clean) } : null;
}

function endpoint(url) {
  try {
    const target = new URL(url);
    if (target.origin === "https://script.google.com" && !target.username && !target.password &&
        !target.search && !target.hash && /^\/macros\/s\/[\w-]+\/exec$/.test(target.pathname)) return target.href;
  } catch { /* An unset or malformed endpoint cannot receive submissions. */ }
  return null;
}

async function requestRelay(context, action) {
  const { url, key, payload, digest, id } = context;
  const timestamp = Date.now();
  const signature = hex(await crypto.subtle.sign("HMAC", key, encoder.encode(["v1", action, timestamp, payload].join("\n"))));
  const signal = AbortSignal.timeout(14000);
  let response = await fetch(url, {
    method: "POST", redirect: "manual", signal,
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ v: 1, action, timestamp, payload, signature }),
  });
  // Apps Script serves ContentService output from a one-use, Google-hosted GET.
  if (response.status === 302 || response.status === 303) {
    const location = response.headers.get("Location");
    const redirected = location && new URL(location, url);
    if (redirected?.origin !== "https://script.googleusercontent.com" || redirected.username || redirected.password) throw Error("invalid_redirect");
    // Workers supports manual redirect handling. A second 3xx is rejected below.
    response = await fetch(redirected.href, { method: "GET", redirect: "manual", signal });
  }
  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) throw Error("unexpected_response");
  const { result: reply, proof } = await response.json();
  if (!reply || typeof proof !== "string" || !hex256.test(proof)) throw Error("missing_proof");
  const proofBytes = Uint8Array.from(proof.match(/../g), pair => Number.parseInt(pair, 16));
  const signed = await crypto.subtle.verify("HMAC", key, proofBytes, encoder.encode("response\n" + JSON.stringify(reply)));
  if (!signed || reply.v !== 1 || reply.action !== action || reply.id !== id || reply.timestamp !== timestamp || reply.digest !== digest ||
      !["sent", "retry", "unknown", "missing", "conflict", "disabled"].includes(reply.state) ||
      !Number.isSafeInteger(reply.retryAfter) || reply.retryAfter < 0) throw Error("invalid_acknowledgement");
  return result(reply.state, reply.retryAfter);
}

async function reconcile(context, previousState) {
  // Every repeat begins with a signed status read. Only a verified missing record
  // permits a send. The receiver serializes sends and records an ID before mail.
  if (previousState !== "new") {
    try {
      const known = await requestRelay(context, "status");
      if (known.state !== "missing") return known;
    } catch { return result("unknown", 15); }
  }
  try {
    const reply = await requestRelay(context, "send");
    return reply.state === "missing" ? result("retry", 15) : reply;
  } catch {
    // The POST may have sent mail even if the response was lost.
    try {
      const known = await requestRelay(context, "status");
      return known.state === "missing" ? result("retry", 15) : known;
    } catch { return result("unknown", 15); }
  }
}

export async function notify(env, form, id, data) {
  const recipient = env.MAI_PREVIEW_GMAIL_RECIPIENT;
  if (typeof recipient !== "string" || recipient.length > 254 || /[\s\x00-\x1f\x7f<>,;]/.test(recipient) ||
      !/^[^@]+@[^@]+\.[^@]+$/.test(recipient)) return result("unavailable", 60);
  const input = canonical(form, id, data, recipient);
  if (!input) return result("invalid");
  const url = endpoint(env.MAI_PREVIEW_GMAIL_URL);
  const secret = env.MAI_PREVIEW_GMAIL_SECRET;
  const binding = env.MAI_PREVIEW_FORMS;
  if (!url || typeof secret !== "string" || secret.length < 32 || !binding) return result("unavailable", 60);
  try {
    const db = binding.withSession ? binding.withSession("first-primary") : binding;
    const now = Date.now();
    const digest = hex(await crypto.subtle.digest("SHA-256", encoder.encode(input.payload)));
    await db.batch([
      db.prepare(create),
      db.prepare(`INSERT INTO ${table} (id,form,digest,data_json,state,created_at,updated_at)
        VALUES (?,?,?,?,'new',?,?) ON CONFLICT(id) DO NOTHING`).bind(id, form, digest, input.dataJson, now, now),
    ]);
    const previous = await db.prepare(`SELECT digest,state,next_at FROM ${table} WHERE id=?`).bind(id).first();
    if (previous.digest !== digest || previous.state === "conflict") return result("conflict");
    if (previous.state === "sent") return result("sent");
    if (previous.next_at > now) {
      return result(previous.state === "unknown" ? "unknown" : "retry", Math.ceil((previous.next_at - now) / 1000));
    }
    const lease = crypto.randomUUID();
    const claimed = await db.prepare(`UPDATE ${table} SET state='sending',lease=?,next_at=?,updated_at=?
      WHERE id=? AND digest=? AND state NOT IN ('sent','conflict') AND next_at<=?`).bind(lease, now + leaseMs, now, id, digest, now).run();
    if (claimed.meta.changes !== 1) return result("retry", 5);
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const response = await reconcile({ url, key, id, payload: input.payload, digest }, previous.state);
    const state = response.state === "disabled" ? "unavailable" : response.state;
    const retryAfter = ["sent", "conflict"].includes(state) ? 0 : Math.max(5, Math.min(response.retryAfter || 15, 86400));
    const completed = Date.now();
    try {
      await db.prepare(`UPDATE ${table} SET state=?,lease=NULL,next_at=?,updated_at=? WHERE id=? AND lease=?`)
        .bind(state, completed + retryAfter * 1000, completed, id, lease).run();
    } catch {
      // The saved input survives. A later visit reconciles the expired lease.
      if (state !== "sent") return result("unknown", 15);
    }
    return result(state, retryAfter);
  } catch { return result("unavailable", 15); }
}
