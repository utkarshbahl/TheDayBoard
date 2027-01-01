import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

// Central env registry (port of api/_env.js). Every variable is
// optional at build time so preview builds without some secrets
// still compile; routes that need a variable fail loud at request
// time via requireServerEnv()/hasServerEnv() with the legacy
// 500/503 JSON shapes. No defaults or fallback literals anywhere.
//
// Values are trimmed and unquoted (legacy envValue semantics) so a
// paste with stray quotes in the Vercel dashboard still works.
function cleanEnvValue(value: string | undefined): string | undefined {
  let cleaned = String(value ?? "").trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned || undefined;
}

const optionalEnvString = z.string().optional().transform(cleanEnvValue);

export const SERVER_ENV_NAMES = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "YOUTUBE_API_KEY",
  "FIREBASE_LAUNDRY_API_KEY",
  "FIREBASE_GRADES_API_KEY",
  "DATABASE_URL",
  "SENTRY_DSN",
] as const;

export type ServerEnvName = (typeof SERVER_ENV_NAMES)[number];

export const env = createEnv({
  server: {
    SUPABASE_URL: optionalEnvString,
    SUPABASE_ANON_KEY: optionalEnvString,
    SUPABASE_SERVICE_ROLE_KEY: optionalEnvString,
    VAPID_PUBLIC_KEY: optionalEnvString,
    VAPID_PRIVATE_KEY: optionalEnvString,
    VAPID_SUBJECT: optionalEnvString,
    YOUTUBE_API_KEY: optionalEnvString,
    FIREBASE_LAUNDRY_API_KEY: optionalEnvString,
    FIREBASE_GRADES_API_KEY: optionalEnvString,
    DATABASE_URL: optionalEnvString,
    SENTRY_DSN: optionalEnvString,
  },
  client: {
    NEXT_PUBLIC_SENTRY_DSN: optionalEnvString,
    NEXT_PUBLIC_POSTHOG_KEY: optionalEnvString,
    NEXT_PUBLIC_POSTHOG_HOST: optionalEnvString,
    NEXT_PUBLIC_SUPABASE_URL: optionalEnvString,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalEnvString,
    // Public VAPID key may also be inlined for the push client;
    // /api/site-config remains the legacy source.
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: optionalEnvString,
  },
  runtimeEnv: {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
    YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY,
    FIREBASE_LAUNDRY_API_KEY: process.env.FIREBASE_LAUNDRY_API_KEY,
    FIREBASE_GRADES_API_KEY: process.env.FIREBASE_GRADES_API_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    SENTRY_DSN: process.env.SENTRY_DSN,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  },
  emptyStringAsUndefined: true,
  skipValidation: Boolean(process.env.SKIP_ENV_VALIDATION),
});

// Live read with legacy trim/unquote semantics. Handlers use this
// (not the import-time `env` snapshot) so a missing variable fails
// loud per-request exactly like api/_env.js did. Names only in
// errors/logs — never values.
export function envValue(name: ServerEnvName): string {
  return cleanEnvValue(process.env[name]) ?? "";
}

export function hasServerEnv(name: ServerEnvName): boolean {
  return envValue(name).length > 0;
}

export class MissingServerEnvError extends Error {
  readonly code = "not_configured";
  readonly status = 503;
  readonly envName: ServerEnvName;

  constructor(envName: ServerEnvName) {
    super(`Missing required server environment variable: ${envName}`);
    this.name = "MissingServerEnvError";
    this.envName = envName;
  }
}

export function requireServerEnv(name: ServerEnvName): string {
  const value = envValue(name);
  if (!value) throw new MissingServerEnvError(name);
  return value;
}

export function isMissingServerEnvError(error: unknown): error is MissingServerEnvError {
  return error instanceof MissingServerEnvError;
}

// Presence + shape check without ever logging a value (port of
// api/_env.js envProblems, used by the YouTube search route).
export function envProblems(names: readonly ServerEnvName[]): {
  missing: ServerEnvName[];
  malformed: ServerEnvName[];
} {
  const missing: ServerEnvName[] = [];
  const malformed: ServerEnvName[] = [];
  for (const name of names) {
    const value = envValue(name);
    if (!value) missing.push(name);
    else if (/\s/.test(value) || value.length < 8) malformed.push(name);
  }
  return { missing, malformed };
}
