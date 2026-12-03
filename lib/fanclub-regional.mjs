// A one-purpose relay for the public, write-only fan-club request box.
export const requestPath = "/api/fanclub-requests";
export const siteOrigin = "https://maiviolin.com";
export const backendOrigin = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";

export async function readFanclubBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16000) {
        await reader.cancel();
        throw new RangeError("request_size");
      }
      chunks.push(value);
    }
    return new Blob(chunks).text();
  } finally { reader.releaseLock(); }
}
