import { checkRateLimit } from "./_rate-limit.js";
import { envValue } from "./_env.js";
// Single central browser-safe config from env only. Never returns
// SUPABASE_SERVICE_ROLE_KEY or VAPID_PRIVATE_KEY. Same-origin only.
export default function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "firebaseConfig")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const cfg = {
    supabaseUrl: envValue("SUPABASE_URL"),
    supabaseAnonKey: envValue("SUPABASE_ANON_KEY"),
    vapidPublicKey: envValue("VAPID_PUBLIC_KEY"),
    vapidSubject: envValue("VAPID_SUBJECT"),
    firebase: {
      laundry: { apiKey: envValue("FIREBASE_LAUNDRY_API_KEY") },
      grades: { apiKey: envValue("FIREBASE_GRADES_API_KEY") },
    },
  };
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !cfg.vapidPublicKey || !cfg.vapidSubject
      || !cfg.firebase.laundry.apiKey || !cfg.firebase.grades.apiKey)
    return response.status(503).json({ error: "Not configured" });
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(200).json(cfg);
}
