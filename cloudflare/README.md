# Cloudflare regional preview

## Pages preview used by the four forms

The Pages project `maiviolin-region-test` serves the regional preview. Its Worker receives contact enquiries, booking enquiries, fan-club feedback, and trial membership applications. Each submission uses a signed Google Apps Script request and a D1 receipt to track delivery. Membership submissions on the preview are test records and do not initiate billing.

The Worker serves verified home, concert, biography, contact, booking, privacy, fan-club, news, story, music/video, violinist, discography and teaching pages with their browser assets, photos, album covers and public audio. A D1 snapshot of the public sitemap controls access to concert details when a newer release appears. Other public routes continue to use the earlier Pages deployment where needed.

Run the offline tests with Node.js 24. The tests use synthetic events and an in-memory database.

```sh
node --test cloudflare/*.test.mjs
```

To build a new release, run the renderer against the approved official Site build, then run the packer with the verified source commit and published build UUID. The renderer reads the public sitemap and renders all translated concert details, the four home pages, the visitor information pages listed by the Worker, and the XML feeds. The packer selects their referenced assets. Use the same denied legacy asset paths as the current manifest. When a local rendering has a different UUID, `release-tools/reseal-public-program.py` verifies the official browser files, visitor media, audio byte ranges, visitor pages, and live RSC models before aligning it with the published release.

```sh
node cloudflare/release-tools/render-public-program.mjs "$OFFICIAL_SITE" "$RENDERED_DOCS"
python3 cloudflare/release-tools/pack-public-program.py \
    --site "$OFFICIAL_SITE" --documents "$RENDERED_DOCS" \
    --output "$PUBLICATION_DIR" --source-commit "$SOURCE_COMMIT" --live-build-id "$BUILD_ID" \
    --deny /assets/concerts-CoPJMwqk.js --deny /regional-browser/concerts-CoPJMwqk.js \
    --deny /_regional/published/assets/concerts-CoPJMwqk.js \
    --deny /assets/concerts-CijE2Rrs.js --deny /regional-browser/concerts-CijE2Rrs.js \
    --deny /_regional/published/assets/concerts-CijE2Rrs.js
```

Keep the generated manifest with its matching Worker revision. Build the Pages upload from the matching release directory, which contains the manifest and the flat `mai-pub-*.bin` files.

```sh
cp "$PUBLICATION_DIR/program-release.mjs" cloudflare/program-release.mjs
python3 cloudflare/prepare.py --pages --publication-dir "$PUBLICATION_DIR"
```

Upload the contents of `cloudflare/generated-pages` to the existing Pages project. The directory includes the Worker, routing manifest, 404 page, and binary packs. Set the following bindings in the target deployment environment.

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

### Issued newsletter photographs

The regional package includes only the 18 content-addressed image URLs already published in the Vol. 95 mailing. The release builder checks the full image from the marked public Sites endpoint against the SHA-256 in its filename. Normal visitors receive the original MIME type, conditional request validators, cross-origin access and immutable browser cache policy. Email clients or browsers may retain an image they already downloaded.

A per-image check expires after one hour, independently of the website build. Every scheduled heartbeat rechecks the exact issued paths. A marked removal takes effect on the edge as soon as observed and survives a website update. A failed verification cannot extend the deadline. Unavailable or expired information requires a new successful origin check before serving the regional copy.

Future authenticated uploads continue to use the existing uploader and public URLs. To add regional coverage after an issue is sent, confirm that each URL appears in its public issue, add those exact paths to the regional packaging and scheduled check lists, and build and verify a new package. For a clean base pack, run `python3 cloudflare/release-tools/pack-issued-newsletter.py --base-dir BASE --output NEW` after verifying the ordinary site release. The reviewed list is `cloudflare/release-tools/issued-newsletter-paths.txt`. Copy the extended manifest into `cloudflare/program-release.mjs` and build Pages with `--publication-dir NEW`. Confirm a successful full refresh, then test the image by GET, HEAD and a conditional request on the fixed Pages URL. No upload inventory or unsent image list is published.
