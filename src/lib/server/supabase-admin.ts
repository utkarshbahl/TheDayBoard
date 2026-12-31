import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { envValue, requireServerEnv } from "@/lib/env";
import { PUSH } from "./constants";

// Server-only Supabase access. Never import this from client code:
// it reads SUPABASE_SERVICE_ROLE_KEY. The client is created lazily
// so builds/previews without the key still compile and only routes
// that actually need the database fail loud (legacy behaviour).

let cachedClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createClient(
      requireServerEnv("SUPABASE_URL"),
      requireServerEnv("SUPABASE_SERVICE_ROLE_KEY"),
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }
  return cachedClient;
}

export function databaseConfigured(): boolean {
  return Boolean(envValue("SUPABASE_SERVICE_ROLE_KEY"));
}

// Raw PostgREST access, ported faithfully from api/push.js db().
// The push route relies on exact PostgREST semantics (merge-
// duplicates upsert on endpoint, or= filters for atomic laundry
// claims, Range paging past the row cap, return=representation),
// so it keeps using REST paths instead of the query builder.
export async function supabaseRest<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const serviceRoleKey = requireServerEnv("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(`${requireServerEnv("SUPABASE_URL")}/rest/v1/${path}`, {
    signal: AbortSignal.timeout(10000),
    ...options,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      // Internal callers always pass a plain header record.
      ...((options.headers as Record<string, string> | undefined) || {}),
    },
  });
  const text = await response.text();
  let data: { message?: string } | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.message || `Supabase request failed (${response.status}).`);
  }
  return data as T;
}

// Fetch every row of a query, paging past the PostgREST row cap.
// `path` must carry a stable order for paging to be exact.
export async function supabaseRestAll<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PUSH.pageSize) {
    const page = await supabaseRest<T[]>(path, {
      headers: { Range: `${offset}-${offset + PUSH.pageSize - 1}`, "Range-Unit": "items" },
    });
    if (!Array.isArray(page) || !page.length) break;
    rows.push(...page);
    if (page.length < PUSH.pageSize) break;
  }
  return rows;
}
