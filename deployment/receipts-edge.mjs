import { getDeployStore } from "@netlify/blobs";
import { consumeReceipt, makeReceipt } from "../lib/regional-receipts.mjs";
import { trialOrigin } from "../lib/public-program-path.mjs";
// Only this published deploy can issue receipts in its own store.
// The only remotely callable operation consumes an already-issued receipt.
const records = () => getDeployStore({name:"mai-relay-receipts", consistency:"strong"});
export const issueReceipt = fingerprint => makeReceipt(records(), fingerprint);
export default request => new URL(request.url).origin === trialOrigin
  ? consumeReceipt(request, records()) : new Response(null, {status:404});
export const config = {path:"/.well-known/mai-request-receipt/*"};
