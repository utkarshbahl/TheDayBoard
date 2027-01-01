// Firebase data proxy: the apiKeys live ONLY in Vercel env and are
// used ONLY here, server-side. The browser receives laundry/grade
// data, never a key. Firestore REST read of the two public docs.
import { checkRateLimit } from "./_rate-limit.js";
import { envValue } from "./_env.js";
import { FIREBASE } from "../scripts/config.js";

const APPS = {
  laundry: { keyEnv: "FIREBASE_LAUNDRY_API_KEY", path: "laundry/status" },
  grades: { keyEnv: "FIREBASE_GRADES_API_KEY", path: "summaries" },
};
function fieldNumber(field) {
  const value = Number(field?.integerValue ?? field?.doubleValue);
  return Number.isFinite(value) ? value : null;
}
export default async function handler(request, response) {
  if (request.method !== "GET") { response.setHeader("Allow", "GET"); return response.status(405).json({ error: "Method not allowed" }); }
  if (!checkRateLimit(request, response, "firebaseData")) return;
  const origin = request.headers.origin;
  if (origin) { try { if (new URL(origin).host !== request.headers.host) return response.status(403).json({ error: "Forbidden" }); } catch { return response.status(403).json({ error: "Forbidden" }); } }
  const app = String(request.query?.app || "");
  const cfg = APPS[app];
  if (!cfg) return response.status(400).json({ error: "Unknown app" });
  const apiKey = envValue(cfg.keyEnv);
  if (!apiKey) return response.status(503).json({ error: "Not configured" });
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE[app].projectId}/databases/(default)/documents/${cfg.path}?key=${encodeURIComponent(apiKey)}`;
  let upstream;
  try { upstream = await fetch(url); } catch { return response.status(502).json({ error: "Upstream unavailable" }); }
  if (!upstream.ok) return response.status(502).json({ error: "Upstream unavailable" });
  const doc = await upstream.json().catch(() => null);
  if (!doc) return response.status(502).json({ error: "Upstream unavailable" });
  response.setHeader("Cache-Control", "public, s-maxage=10, stale-while-revalidate=30");
  if (app === "laundry") {
    return response.status(200).json({ readyThrough: fieldNumber(doc.fields?.readyThrough), updatedAt: doc.updateTime || null });
  }
  const summaries = {};
  let updatedAt = null;
  for (const item of doc.documents || []) {
    const id = String(item.name || "").split("/").pop();
    if (!id) continue;
    const summary = {};
    for (const [grade, field] of Object.entries(item.fields || {})) {
      if (grade === "updatedAt") {
        if (field.timestampValue && (!updatedAt || field.timestampValue > updatedAt)) updatedAt = field.timestampValue;
        continue;
      }
      const value = fieldNumber(field);
      if (value !== null) summary[grade] = value;
    }
    summaries[id] = summary;
  }
  return response.status(200).json({ summaries, updatedAt });
}
