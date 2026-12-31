import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabaseEnvConfig } from "./config";

// Server-side Supabase client bound to the request cookies, acting as the
// signed-in user (anon key + session, RLS applies). The service-role key
// deliberately does not live here.
export async function tryCreateServerSupabase(): Promise<SupabaseClient | null> {
  const config = getSupabaseEnvConfig();
  if (!config) return null;

  const cookieStore = await cookies();
  return createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component render, where cookies are
          // read-only. Middleware refreshes the session cookies, so
          // ignoring the write here is safe (standard @supabase/ssr
          // guidance).
        }
      },
    },
  });
}

/** Like tryCreateServerSupabase, but throws when Supabase is unconfigured. */
export async function createServerSupabase(): Promise<SupabaseClient> {
  const client = await tryCreateServerSupabase();
  if (!client) {
    throw new Error(
      "Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }
  return client;
}
