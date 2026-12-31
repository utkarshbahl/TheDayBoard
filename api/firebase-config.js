import { checkRateLimit } from "./_rate-limit.js";
import { envValue } from "./_env.js";

// Firebase web apiKeys live in Vercel env, never in code (GitHub secret
// scanning flagged them in the bundle). The browser still receives the
// key at runtime, so both keys must stay restricted in Google Cloud
// (HTTP referrer + API limits) and be rotated: old values are in git
// history. Same-origin only.
const ENV_KEYS = {
  laundry: "FIREBASE_LAUNDRY_API_KEY",
  grades: "FIREBASE_GRADES_API_KEY",
};

export default function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "firebaseConfig")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const envKey = ENV_KEYS[String(request.query?.app || "")];
  if (!envKey) return response.status(400).json({ error: "Unknown app" });
  const apiKey = envValue(envKey);
  if (!apiKey) return response.status(503).json({ error: "Not configured" });
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(200).json({ apiKey });
}
