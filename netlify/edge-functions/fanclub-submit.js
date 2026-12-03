import { forwardFanclubRequest } from "../../deployment/fanclub-request-edge.mjs";
import { issueReceipt } from "../../deployment/receipts-edge.mjs";
export default (request, context) => forwardFanclubRequest(request, context.ip, issueReceipt);
export const config = {path:"/api/fanclub-requests"};
