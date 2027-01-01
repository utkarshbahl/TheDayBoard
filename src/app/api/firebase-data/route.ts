import { isMissingServerEnvError, requireServerEnv, type ServerEnvName } from "@/lib/env";
import { FIREBASE } from "@/lib/server/constants";
import { errorResponse, jsonResponse, methodNotAllowed, originMatchesHost } from "@/lib/server/http";
import { checkRateLimit } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
// No force-dynamic: legacy sets s-maxage/stale-while-revalidate so
// the CDN can absorb the 15s client polls.

// Firebase data proxy: the apiKeys live ONLY in server env and are
// used ONLY here. The browser receives laundry/grade data, never a
// key. Firestore REST read of the two public docs.
const APPS = {
  laundry: { keyEnv: "FIREBASE_LAUNDRY_API_KEY", path: "laundry/status" },
  grades: { keyEnv: "FIREBASE_GRADES_API_KEY", path: "summaries" },
} as const satisfies Record<string, { keyEnv: ServerEnvName; path: string }>;

type FirebaseApp = keyof typeof APPS;

interface FirestoreField {
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
}

interface FirestoreDoc {
  name?: string;
  updateTime?: string;
  fields?: Record<string, FirestoreField>;
  documents?: FirestoreDoc[];
}

function fieldNumber(field: FirestoreField | undefined): number | null {
  const value = Number(field?.integerValue ?? field?.doubleValue);
  return Number.isFinite(value) ? value : null;
}

async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return methodNotAllowed("GET");
  const limited = await checkRateLimit(request, "firebaseData");
  if (limited) return limited;
  if (!originMatchesHost(request)) return errorResponse("Forbidden", 403);
  const app = new URL(request.url).searchParams.get("app") || "";
  const cfg = APPS[app as FirebaseApp];
  if (!cfg) return errorResponse("Unknown app", 400);
  let apiKey: string;
  try {
    apiKey = requireServerEnv(cfg.keyEnv);
  } catch (error) {
    if (isMissingServerEnvError(error)) return errorResponse("Not configured", 503);
    throw error;
  }
  const url =
    `https://firestore.googleapis.com/v1/projects/${FIREBASE[app as FirebaseApp].projectId}` +
    `/databases/(default)/documents/${cfg.path}?key=${encodeURIComponent(apiKey)}`;
  let upstream: Response;
  try {
    upstream = await fetch(url);
  } catch {
    return errorResponse("Upstream unavailable", 502);
  }
  if (!upstream.ok) return errorResponse("Upstream unavailable", 502);
  const doc = (await upstream.json().catch(() => null)) as FirestoreDoc | null;
  if (!doc) return errorResponse("Upstream unavailable", 502);
  const headers = { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" };
  if (app === "laundry") {
    return jsonResponse(
      { readyThrough: fieldNumber(doc.fields?.readyThrough), updatedAt: doc.updateTime || null },
      200,
      headers,
    );
  }
  const summaries: Record<string, Record<string, number>> = {};
  let updatedAt: string | null = null;
  for (const item of doc.documents || []) {
    const id = String(item.name || "")
      .split("/")
      .pop();
    if (!id) continue;
    const summary: Record<string, number> = {};
    for (const [grade, field] of Object.entries(item.fields || {})) {
      if (grade === "updatedAt") {
        if (field.timestampValue && (!updatedAt || field.timestampValue > updatedAt)) {
          updatedAt = field.timestampValue;
        }
        continue;
      }
      const value = fieldNumber(field);
      if (value !== null) summary[grade] = value;
    }
    summaries[id] = summary;
  }
  return jsonResponse({ summaries, updatedAt }, 200, headers);
}

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
