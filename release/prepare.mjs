import { installRegionalNavigation } from "../deployment/install-regional-navigation.mjs";
import { preparePublishedPages } from "../deployment/prepare-published-pages.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";

const origin = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
const archive = "release/pages-and-client.tar.xz";
const archiveHash = "bd5aed27ad7d570cbc522af6f848664f82089bb953bf2b96edaa07fb313ca5b3";
const output = "public";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
if (digest(await readFile(archive)) !== archiveHash) throw Error("The public page archive failed its checksum.");
await mkdir(output, { recursive: true });
execFileSync("tar", ["-xJf", archive, "--no-same-owner", "-C", output]);

const manifestData = process.env.MAI_PREVIEW_MEDIA_V119;
if (!manifestData) throw Error("Set the verified media list for the preview project before publishing.");
const media = JSON.parse(gunzipSync(Buffer.from(manifestData, "base64")).toString("utf8"));
if (media.length !== 38) throw Error("The preview media list is incomplete.");
for (const [path, size, sha256] of media) {
  if (!/^(?:assets\/newsletter|fan-club|images)\/[a-zA-Z0-9_./-]+\.(?:jpe?g|webp|pdf|png)$/.test(path) ||
      path.split("/").some(part => !part || part === "." || part === "..") ||
      !Number.isSafeInteger(size) || size < 1 || size > 10 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw Error("An asset in the verified preview media list is invalid.");
  }
}
async function copyMedia([path, size, sha256]) {
  const response = await fetch(new URL("/" + path, origin), {
    redirect: "error", signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error("Could not fetch a verified public asset: HTTP " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== size || digest(bytes) !== sha256) throw Error("An original media file has changed.");
  const outputFile = join(output, path);
  await mkdir(dirname(outputFile), { recursive: true });
  await writeFile(outputFile, bytes);
}
for (let start = 0; start < media.length; start += 4) {
  await Promise.all(media.slice(start, start + 4).map(copyMedia));
}
const formFile = join(output, "contact-form.html");
const form = await readFile(formFile, "utf8");
if (!form.includes('name="maiviolin-enquiries"') || !form.includes('data-netlify="true"')) {
  throw Error("The contact form declaration is missing.");
}
await writeFile(formFile, form.replace('action="/contact-received.html"', 'action="/contact-received"'));
const sitemap = await readFile(join(output, "sitemap.xml"), "utf8");
const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname);
if (pages.length !== 554) throw Error("The public sitemap is incomplete.");
for (const path of pages) await readFile(join(output, path, "index.html"));
await preparePublishedPages(output, pages);
await installRegionalNavigation(output);
console.log("Prepared %d public pages and verified %d additional media files.", pages.length, media.length);
