# Cloudflare regional preview

This preview tests the public home, biography, concert list, contact and booking pages in Japanese, English, Traditional Chinese and German. It also serves an existing newsletter image at its original path. Search engines are asked to leave the preview out of their results.

Run these commands from the repository root to prepare and check the preview.

```sh
python3 cloudflare/prepare.py
node --test cloudflare/worker.test.mjs
npx wrangler deploy --config cloudflare/wrangler.jsonc --dry-run
```

The configuration publishes to a Workers subdomain. It includes no custom domain or DNS routes. A logged-in owner can use the same deploy command without `--dry-run` to publish the preview to their account. For a temporary preview, Cloudflare requires acceptance of its temporary account terms.

Responses carry `X-Mai-Preview: cloudflare-regional-v1`. The `X-Mai-Content` header identifies the current published version or the saved preview copy. The original contact and booking screens submit through the Worker to the `maiviolin-enquiries` form on the regional Netlify test project. The Worker checks its acknowledgement before returning a receipt. Only a test message received in the designated inbox confirms end-to-end notification delivery. Membership and payment workflows are outside this connectivity trial.

For a separate review hostname on Cloudflare Pages, run `python3 cloudflare/prepare.py --pages`. The output in `cloudflare/generated-pages` includes the same visitor pages, newsletter assets and form receiver in a bundled Pages Worker. Preview it locally with `npx wrangler pages dev cloudflare/generated-pages --compatibility-date 2026-12-01`. To use a custom subdomain, first associate it with the Pages project, then add the CNAME for that subdomain at its DNS provider.
