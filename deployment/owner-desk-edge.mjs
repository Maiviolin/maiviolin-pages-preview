import { fixedOrigin, officialOrigin, trialOrigin } from "../lib/public-program-path.mjs";
export default function ownerDesk(request) {
  const url = new URL(request.url);
  if (![officialOrigin, trialOrigin].includes(url.origin)) return;
  if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405});
  return new Response(null,{status:307,headers:{
    Location:fixedOrigin + url.pathname, "Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex",
  }});
}
export const config = {path:["/newsletter-images/admin","/fanclub-requests/admin","/performance-review/admin"]};
