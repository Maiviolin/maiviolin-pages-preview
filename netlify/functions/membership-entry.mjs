import { chineseMembershipForm, regionalMembershipPath, standardMembershipForm } from "../../data/membership-form.mjs";

// Route to the existing official application form without collecting any member data.
export default function membershipEntry(request, context) {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  if (path !== regionalMembershipPath && path !== regionalMembershipPath + "/china") {
    return new Response(null, { status: 404, headers });
  }
  const inMainlandChina = context.geo?.country?.code === "CN";
  const location = inMainlandChina || path.endsWith("/china") ? chineseMembershipForm : standardMembershipForm;
  return new Response(null, { status: 302, headers: { ...headers, Location: location } });
}

export const config = { path: ["/fan-club/join", "/fan-club/join/china"] };
