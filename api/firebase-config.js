// Retired: folded into /api/site-config. Kept as a thin shim only so
// any cached old bundle still calling it keeps working.
import siteConfig from "./site-config.js";
import { envValue } from "./_env.js";
export default function handler(request, response) {
  const app = String(request.query?.app || "");
  if (app !== "laundry" && app !== "grades")
    return response.status(400).json({ error: "Unknown app" });
  const apiKey = envValue(app === "laundry" ? "FIREBASE_LAUNDRY_API_KEY" : "FIREBASE_GRADES_API_KEY");
  if (!apiKey) return response.status(503).json({ error: "Not configured" });
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(200).json({ apiKey });
}
