# Cloudflare regional preview

## Pages preview used by the four forms

The Pages project `maiviolin-region-test` serves the regional preview. Its Worker receives contact enquiries, booking enquiries, fan-club feedback, and trial membership applications. Each submission uses a signed Google Apps Script request and a D1 receipt to track delivery. Membership submissions on the preview are test records and do not initiate billing.

Concert flyers in `/concerts/` are read from the official site's published endpoint on each request so replacements keep their original URL. A temporary source failure can fall back to the earlier Pages deployment. Published deletions are respected. Public pages, concert updates, photos, and other read-only responses are served through that earlier deployment at `https://002374cb.maiviolin-region-test.pages.dev`. **Retain that deployment while this routing is in use.** The Worker generates the Japanese, Traditional Chinese, and Simplified Chinese membership form locally with a fresh receipt for every page load.

Prepare the Pages Worker and run its offline tests from the repository root with Node.js 24 and Python 3.

```sh
node --test cloudflare/*.test.mjs
python3 cloudflare/prepare.py --pages
```

Upload the contents of `cloudflare/generated-pages` to the Pages project. The directory contains the bundled `_worker.js`, the route manifest, and a 404 page. Set the following bindings in the target deployment environment.

| Binding | Configuration |
| --- | --- |
| `MAI_PREVIEW_FORMS` | D1 database for preview receipts and notification state |
| `MAI_PREVIEW_GMAIL_URL` | Deployed Apps Script web app URL |
| `MAI_PREVIEW_GMAIL_RECIPIENT` | Mailbox configured as the fixed notification recipient in that script |
| `MAI_PREVIEW_GMAIL_SECRET` | Encrypted secret matching the signing key in the dedicated Apps Script project |

The preview uses its own Pages hostname. The custom domain and DNS are managed separately. The preview path `/fan-club/official` shows the current official membership information. The separate `/fan-club/join` on Pages is the trial form.

When serving `maiviolin.com`, the Worker routes contact, booking, fan-club feedback and performance review requests to the existing Sites backend. One-time receipts use a separate table in the bound D1 database (`MAI_REGIONAL_RECEIPTS` or the existing `MAI_PREVIEW_FORMS`). The Sites backend resolves receipt callbacks at the canonical domain. The original owner login protects administrative actions. Work image uploads retain their canonical URL and existing authentication. Public review information is available on the preview; the official site controls the Stripe mode and the links it displays.

## Original standalone Workers connectivity trial

The standalone Wrangler configuration tests the public home, biography, concert list, contact and booking pages in four languages, together with a saved newsletter image. The contact and booking forms in this older trial forward to the Netlify test project. The Pages Worker above handles the four migrated forms separately.

```sh
python3 cloudflare/prepare.py
node --test cloudflare/worker.test.mjs
npx wrangler deploy --config cloudflare/wrangler.jsonc --dry-run
```

The standalone trial uses a Workers subdomain and declares no custom domain or DNS routes. Responses carry `X-Mai-Preview: cloudflare-regional-v1`. The `X-Mai-Content` header distinguishes current published content from the saved preview.
