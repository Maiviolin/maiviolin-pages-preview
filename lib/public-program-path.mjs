// Public visitor routes served by the same renderer as the official site.
export const publishedPrefix = "/_regional/published";
export const officialOrigin = "https://maiviolin.com";
export const fixedOrigin = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
export const trialOrigin = "https://maiviolin-regional-form-test.netlify.app";

export const visitorPages = [
  ...["", "/en", "/de", "/zh-hant"].flatMap(prefix =>
    ["biography", "booking", "contact", "privacy", "news", "music-video", "story", "violinist", "teaching", "discography"].map(page => prefix + "/" + page)),
  "/fan-club", "/fanclub-contact", "/fanclub-requests",
];
export const visitorMedia = [
  "/images/mai-suzuki-portrait.jpg",
  "/images/mai-suzuki-profile-2024-1200.webp",
  "/images/teaching-yukiko-shibuya.jpg",
  "/images/album-les-ailes.jpeg",
  "/images/album-mai-favorite.jpg",
  ...["tgs-live", "1894-visions", "kirin-classical-cover", "marteau-caprices", "in-a-different-way"]
    .map(cover => "/images/archive/recordings/" + cover + ".jpg"),
  "/images/story-performance-shoichi-yabuta.jpg",
  "/images/fan-club-yukiko-shibuya.jpg",
  "/images/mai-suzuki-profile-2024-720.webp",
  "/fan-club/bank-transfer.jpg",
  ...Array.from({length:9}, (_,i) => "/images/archive/gallery/0" + (i+1) + ".jpg"),
  "/audio/archive/schumann-violin-sonata-1.m4a",
  "/images/mai-suzuki-outdoor.jpg",
  "/images/story-europe-anna-futter.jpg",
  "/images/mai-suzuki-performing.jpg",
  "/images/story-grand-amati-yukiko-shibuya.jpg",
  "/images/archive/press/shizuoka-2016.jpg",
  "/images/archive/press/yamagata-2016.png",
  "/images/archive/press/slobodna-dalmacija-2015.jpg",
  "/images/archive/press/klassika-2015.png",
  ...["7288-1fVvvk", "SH9SAgHBpoc", "Kyis65UIrtU", "8ZVxCM4zEm8", "42iaoT8z680",
    "FJkUlSGY0jE", "sBaBhDqnSzw", "12uJb-MCzEE", "Nio4LNXfThI", "o8iFSi8_9oE"]
    .map(id => "/images/video/" + id + ".jpg"),
];
export const isPublishedVisitorPage = path => visitorPages.includes(path);
export const isPublishedVisitorMedia = path => visitorMedia.includes(path);

const concertPage = /^(?:\/(?:en|de|zh-hant))?(?:\/concerts(?:\/[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?)?)?$/;
const publicPhoto = /^\/assets\/newsletter\/\d{4}\/(?:0[1-9]|1[0-2])\/[a-z0-9][a-z0-9-]{0,47}-[a-f0-9]{64}\.(?:jpg|png|webp)$/;
const browserFile = /^\/assets\/[\w$.-]+-[\w-]{7,}(?:\.[a-f0-9]{10})?\.(?:js|css)$/;
const flyerFile = /^\/concerts\/(?:archive\/(?:previews|originals)\/)?[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,246}\.(?:jpe?g|webp|png|pdf)$/i;

export function publishedKind(path, includeVisitor=true) {
  if (path.includes("..")) return null;
  if (includeVisitor && isPublishedVisitorMedia(path)) return "visitor-media";
  if (publicPhoto.test(path)) return "photo";
  if (browserFile.test(path)) return "browser";
  if (flyerFile.test(path)) return "flyer";
  if (path === "/sitemap.xml" || path === "/news-feed.xml") return "xml";
  if (["/.rsc", "/index.rsc"].includes(path)) return "rsc";
  const normalized = path.replace(/\/$/, "");
  const isRsc = normalized.endsWith(".rsc");
  const page = isRsc ? normalized.slice(0, -4) : normalized;
  return (concertPage.test(page) || includeVisitor && isPublishedVisitorPage(page)) ? (isRsc ? "rsc" : "page") : null;
}

export function renderPath(path) {
  if (path === "/index.rsc") return "/.rsc";
  return path.replace(/\/$/, "") || "/";
}
