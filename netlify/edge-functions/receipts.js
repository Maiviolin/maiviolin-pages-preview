import handler from "../../deployment/receipts-edge.mjs";
export default handler;
export const config = {path: ["/.well-known/mai-request-receipt/*"]};
