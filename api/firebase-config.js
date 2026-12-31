// Retired: Firebase keys are server-only now (api/firebase-data.js
// proxies the data). This route must never return a key again.
export default function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(410).json({ error: "Gone" });
}
