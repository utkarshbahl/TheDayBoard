// Browser-safe Supabase config resolution, shared by the browser client,
// the server client, and middleware.
//
// Preferred source is the public env pair (inlined into the browser bundle
// by Next, read from the process env on the server / in middleware):
//   NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY
// The legacy server-only names (SUPABASE_URL / SUPABASE_ANON_KEY, the pair
// api/site-config.js serves) are accepted as a fallback everywhere except
// the browser bundle, where they are simply undefined. The service-role key
// is never read here.
import { API_ROUTES } from "@/lib/config/routes";
export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
}

function clean(value: string | undefined): string | undefined {
  // Trim + unquote, matching legacy envValue semantics (api/_env.js) so a
  // quoted paste in the Vercel dashboard still works.
  let cleaned = value?.trim() ?? "";
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned || undefined;
}

/** Synchronous config from env, or null when this deployment has none. */
export function getSupabaseEnvConfig(): SupabasePublicConfig | null {
  const url = clean(process.env.NEXT_PUBLIC_SUPABASE_URL) ?? clean(process.env.SUPABASE_URL);
  const anonKey = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ?? clean(process.env.SUPABASE_ANON_KEY);
  return url && anonKey ? { url, anonKey } : null;
}

export function hasSupabaseConfig(): boolean {
  return getSupabaseEnvConfig() !== null;
}

/**
 * Legacy /api/site-config contract (api/site-config.js): GET returns
 * { supabaseUrl, supabaseAnonKey, vapidPublicKey, vapidSubject } or 503
 * { error: "Not configured" }. Only the Supabase pair is read here.
 */
export async function fetchSupabaseSiteConfig(): Promise<SupabasePublicConfig> {
  const response = await fetch(API_ROUTES.siteConfig);
  if (!response.ok) throw new Error("Site config unavailable");
  const cfg = (await response.json()) as {
    supabaseUrl?: unknown;
    supabaseAnonKey?: unknown;
  };
  if (typeof cfg.supabaseUrl !== "string" || typeof cfg.supabaseAnonKey !== "string") {
    throw new Error("Site config unavailable");
  }
  return { url: cfg.supabaseUrl, anonKey: cfg.supabaseAnonKey };
}
