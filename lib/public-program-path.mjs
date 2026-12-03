// Public visitor routes served by the same renderer as the official site.
export const publishedPrefix = "/_regional/published";
export const officialOrigin = "https://maiviolin.com";
export const fixedOrigin = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
export const trialOrigin = "https://maiviolin-regional-form-test.netlify.app";

const concertPage = /^(?:\/(?:en|de|zh-hant))?(?:\/concerts(?:\/[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?)?)?$/;
const publicPhoto = /^\/assets\/newsletter\/\d{4}\/(?:0[1-9]|1[0-2])\/[a-z0-9][a-z0-9-]{0,47}-[a-f0-9]{64}\.(?:jpg|png|webp)$/;
const browserFile = /^\/assets\/[\w$.-]+-[\w-]{7,}(?:\.[a-f0-9]{10})?\.(?:js|css)$/;
const flyerFile = /^\/concerts\/(?:archive\/(?:previews|originals)\/)?[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,246}\.(?:jpe?g|webp|png|pdf)$/i;

export function publishedKind(path) {
  if (path.includes("..")) return null;
  if (publicPhoto.test(path)) return "photo";
  if (browserFile.test(path)) return "browser";
  if (flyerFile.test(path)) return "flyer";
  if (path === "/sitemap.xml" || path === "/news-feed.xml") return "xml";
  if (["/.rsc", "/index.rsc"].includes(path)) return "rsc";
  const normalized = path.replace(/\/$/, "");
  const isRsc = normalized.endsWith(".rsc");
  const page = isRsc ? normalized.slice(0, -4) : normalized;
  return concertPage.test(page) ? (isRsc ? "rsc" : "page") : null;
}

export function renderPath(path) {
  if (path === "/index.rsc") return "/.rsc";
  return path.replace(/\/$/, "") || "/";
}
