"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { fetchSupabaseSiteConfig, getSupabaseEnvConfig } from "./config";

// One browser client for the whole app. Config comes from the
// NEXT_PUBLIC_ env pair when set; otherwise it is fetched once from
// /api/site-config (the legacy contract) and the promise is cached.
// A failed fetch clears the cache so a later call can retry, matching
// siteConfig() in legacy scripts/config.js.
//
// createBrowserClient persists the session in cookies (not localStorage
// like the legacy CDN client), which is what lets middleware verify the
// user server-side. Existing legacy localStorage sessions do not carry
// over; those users sign in once more after the migration ships.
let clientPromise: Promise<SupabaseClient> | null = null;

export function getSupabaseBrowserClient(): Promise<SupabaseClient> {
  clientPromise ??= (async () => {
    const config = getSupabaseEnvConfig() ?? (await fetchSupabaseSiteConfig());
    return createBrowserClient(config.url, config.anonKey);
  })().catch((error: unknown) => {
    clientPromise = null;
    throw error instanceof Error ? error : new Error("Site config unavailable");
  });
  return clientPromise;
}

/** Convenience hook: null until the client resolves (or if config fails). */
export function useSupabaseClient(): SupabaseClient | null {
  const [client, setClient] = useState<SupabaseClient | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSupabaseBrowserClient()
      .then((resolved) => {
        if (!cancelled) setClient(resolved);
      })
      .catch(() => {
        // Config unavailable: stay null; the sign-in page surfaces the error.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return client;
}
