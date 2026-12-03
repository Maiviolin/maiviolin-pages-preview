import { fixedOrigin, officialOrigin, publishedKind, publishedPrefix, trialOrigin } from "../lib/public-program-path.mjs";

const navigation = '<script src="/regional-navigation-v1.js"></script>';
const unavailable = () => new Response("公演情報を取得できませんでした。少し時間をおいて再読み込みしてください。", {
  status:503, headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","Retry-After":"30","X-Robots-Tag":"noindex"},
});

export async function serveLiveProgram(request, context, transport = fetch) {
  const url = new URL(request.url);
  if (![officialOrigin, trialOrigin].includes(url.origin)) return;
  const kind = publishedKind(url.pathname);
  if (!kind || !["GET", "HEAD"].includes(request.method)) return;
  const local = async () => context.next();
  if (kind === "browser") {
    const asset = await local();
    if (asset.ok && /javascript|text\/css/i.test(asset.headers.get("Content-Type") || "")) return asset;
  }
  let result;
  try {
    result = await transport(fixedOrigin + publishedPrefix + url.pathname, {
      method: request.method, redirect:"error", signal:AbortSignal.timeout(15000),
    });
  } catch { return kind === "photo" ? local() : unavailable(); }
  if (result.headers.get("X-Mai-Publication") !== "live-v1" || result.status >= 500) {
    return kind === "photo" ? local() : unavailable();
  }
  if (result.status >= 300 && result.status < 400) return unavailable();
  const headers = new Headers();
  for (const field of ["Content-Type","Content-Disposition","Cache-Control","ETag","Last-Modified","Access-Control-Allow-Origin","Cross-Origin-Resource-Policy","X-Content-Type-Options"]) {
    if (result.headers.has(field)) headers.set(field, result.headers.get(field));
  }
  const originalRobots = result.headers.get("X-Mai-Page-Robots");
  if (url.origin === trialOrigin || !result.ok) headers.set("X-Robots-Tag","noindex, nofollow, noarchive");
  else if (originalRobots) headers.set("X-Robots-Tag", originalRobots);
  headers.set("X-Mai-Publication","live-v1");
  if (!["browser","photo"].includes(kind) || !result.ok) headers.set("Cache-Control","no-store");
  if (kind === "browser" && result.ok && !/javascript|text\/css/i.test(headers.get("Content-Type") || "")) return unavailable();
  if (request.method === "HEAD") return new Response(null,{status:result.status,headers});
  if (kind === "page" && result.headers.get("Content-Type")?.includes("text/html")) {
    const html = (await result.text()).replace(/<head(?:\s[^>]*)?>/i, match => match + navigation);
    return new Response(html,{status:result.status,headers});
  }
  return new Response(result.body,{status:result.status,headers});
}
export default serveLiveProgram;
export const config = {path: ["/", "/.rsc", "/index.rsc", "/assets/*", "/sitemap.xml", "/news-feed.xml", "/concerts", "/concerts.rsc", "/concerts/*", "/en", "/en/", "/en.rsc", "/en/concerts", "/en/concerts.rsc", "/en/concerts/*", "/zh-hant", "/zh-hant/", "/zh-hant.rsc", "/zh-hant/concerts", "/zh-hant/concerts.rsc", "/zh-hant/concerts/*", "/de", "/de/", "/de.rsc", "/de/concerts", "/de/concerts.rsc", "/de/concerts/*"]};
