// Carry submitted bytes and the single-use receipt together across both hosting platforms.
export const participantPrefix = "/_regional/participant";
export function envelope(body, headers, receipt, sender = "") {
  const chunks = [];
  for (let i=0; i<body.length; i+=8192) chunks.push(String.fromCharCode(...body.subarray(i, i+8192)));
  const fields = {};
  for (const key of ["content-type","stripe-signature","cookie","rsc","accept-language"]) {
    if (headers.has(key)) fields[key] = headers.get(key);
  }
  return JSON.stringify({receipt, sender, headers:fields, bytes:btoa(chunks.join(""))});
}
