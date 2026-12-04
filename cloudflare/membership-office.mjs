import { standardMembershipForm } from "../data/membership-form.mjs";
import { digest } from "../lib/regional-receipts.mjs";

const formUrl = new URL(standardMembershipForm);
formUrl.pathname = formUrl.pathname.replace(/\/viewform$/, "/formResponse");
formUrl.search = "";

const paymentChoices = new Map([
  ["クレジットカード", "クレジットカード（年額10,000円・解約するまで毎年自動更新）"],
  ["銀行振込", "銀行振込"],
]);
const consentChoice = "会員規約と個人情報の取り扱いを確認し、同意します。";
const receipts = "membership_office_receipts_v1";
const create = `CREATE TABLE IF NOT EXISTS ${receipts} (
  id TEXT PRIMARY KEY NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL
)`;
const recentWindow = 30 * 60 * 1000;

function answers(data) {
  const payment = paymentChoices.get(data.payment);
  if (!payment || data.consent !== "同意する") throw new Error("Invalid choice");
  const fields = new URLSearchParams({
    "entry.243148312": data.name,
    // The office's original form requires this column in all languages.
    "entry.894646765": data.phonetic || "未記入（任意）",
    "entry.1710888856": data.email,
    "entry.1514529067": data.postal,
    "entry.629298746": data.address,
    "entry.750508695": data.notes,
    "entry.444419248": payment,
    "entry.1165611636": consentChoice,
  });
  if (data.birthday) {
    const parts = /^(\d{1,2})月(\d{1,2})日$/.exec(data.birthday);
    if (!parts) throw new Error("Invalid birthday");
    fields.set("entry.1554440674_month", parts[1]);
    fields.set("entry.1554440674_day", parts[2]);
  }
  return fields;
}

function result(state) {
  return {ok: state === "sent", state};
}

async function forward(fields, id, language, transport) {
  // This reference lets the office look up a submission if the acknowledgement is lost.
  const note = [fields.get("entry.750508695"), `サイト受付（${language}） ${id}`].filter(Boolean).join("\n\n");
  fields.set("entry.750508695", note);
  const response = await transport(formUrl.href, {
    method: "POST", body: fields, redirect: "manual", signal: AbortSignal.timeout(15000),
    headers: {Accept: "text/html", "Accept-Language": "ja"},
  });
  if (response.status !== 200 || !response.headers.get("Content-Type")?.includes("text/html")) {
    await response.body?.cancel();
    return "unknown";
  }
  const page = await response.text();
  // Google also returns HTML on validation failures. Confirm only the dedicated
  // response-confirmation element and exclude a redisplayed submission form.
  const confirmation = /<div\b[^>]*\bclass=["'][^"']*\b(?:vHW8K|freebirdFormviewerViewResponseConfirmationMessage)\b[^"']*["'][^>]*>/i;
  return confirmation.test(page) && !/<form\b[^>]*\baction=["'][^"']*\/formResponse/i.test(page) ? "sent" : "unknown";
}

// The caller validates and normalizes fields, checks Origin and controls which
// host/mode may submit to the real office. No Google URL is sent to the visitor.
export async function submitOfficeMembership(env, id, data, transport = fetch) {
  const binding = env.MAI_MEMBERSHIP_RECEIPTS || env.MAI_PREVIEW_FORMS;
  if (!binding) return result("unavailable");
  if (!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(id)) return result("invalid");
  let fields;
  try { fields = answers(data); } catch { return result("invalid"); }
  let claimed = false;
  try {
    const db = binding.withSession ? binding.withSession("first-primary") : binding;
    const fingerprint = await digest(JSON.stringify([fields.toString(), data.language]));
    const now = Date.now();
    // The claim commits before the outbound POST. A second request, including
    // an immediate refresh with a newly generated receipt, cannot race it.
    const [, , insert] = await db.batch([
      db.prepare(create),
      db.prepare(`CREATE INDEX IF NOT EXISTS membership_office_digest_v1 ON ${receipts}(digest,created_at)`),
      db.prepare(`INSERT INTO ${receipts} (id,digest,state,created_at)
        SELECT ?,?,'pending',? WHERE NOT EXISTS
        (SELECT 1 FROM ${receipts} WHERE digest=? AND (created_at>=? OR state='pending'))
        ON CONFLICT(id) DO NOTHING`).bind(id, fingerprint, now, fingerprint, now - recentWindow),
    ]);
    if (insert.meta.changes !== 1) {
      const prior = await db.prepare(`SELECT id,digest,state FROM ${receipts}
        WHERE id=? OR digest=? ORDER BY (id=?) DESC, created_at DESC LIMIT 1`)
        .bind(id, fingerprint, id).first();
      if (!prior) return result("unavailable");
      if (prior.digest !== fingerprint) return result("conflict");
      return result(prior.state === "sent" ? "sent" : "unknown");
    }
    claimed = true;
    const state = await forward(fields, id, data.language, transport);
    if (state === "sent") {
      await db.prepare(`UPDATE ${receipts} SET state='sent' WHERE id=? AND digest=?`).bind(id, fingerprint).run();
    }
    // A pending receipt is deliberately never retried automatically. If the
    // remote commit succeeded but its reply was lost, the office can reconcile by ID.
    return result(state);
  } catch {
    return result(claimed ? "unknown" : "unavailable");
  }
}
