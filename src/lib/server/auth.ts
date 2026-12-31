import { envValue } from "@/lib/env";

// Bearer-session verification against Supabase Auth, ported from
// api/push.js getUser() and api/_music-search.js requireUser().
// Roles live in app_metadata.role (server-set only): "admin" and
// "laundry_staff" are the roles the API routes check.

export interface AuthUser {
  id: string;
  email?: string;
  app_metadata?: { role?: string; [key: string]: unknown };
  user_metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export class AuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export function bearerToken(request: Request): string | null {
  return String(request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

// Push semantics: no token -> null (anonymous allowed for some
// actions); a present-but-invalid token throws 401; an auth outage
// throws 503. Callers turn AuthError into the legacy JSON shapes.
export async function getUser(request: Request): Promise<AuthUser | null> {
  const token = bearerToken(request);
  if (!token) return null;
  const response = await fetch(`${envValue("SUPABASE_URL")}/auth/v1/user`, {
    headers: {
      apikey: envValue("SUPABASE_ANON_KEY"),
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new AuthError("Invalid session.", 401);
  }
  if (!response.ok) {
    throw new AuthError("Auth unavailable.", 503);
  }
  return (await response.json()) as AuthUser;
}

// Music-search semantics: any failure (no token, missing env,
// invalid session, upstream error/timeout) -> null, and the route
// answers its single 401 shape.
export async function getOptionalUser(
  request: Request,
  fetchJson: (url: string, options?: RequestInit) => Promise<unknown>,
): Promise<AuthUser | null> {
  const token = bearerToken(request);
  if (!token) return null;
  const anonKey = envValue("SUPABASE_ANON_KEY");
  if (!anonKey) return null;
  const supabaseUrl = envValue("SUPABASE_URL");
  if (!supabaseUrl) return null;
  try {
    const data = (await fetchJson(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    })) as AuthUser | null;
    return data?.id ? data : null;
  } catch {
    return null;
  }
}

export function userRole(user: AuthUser | null | undefined): string | undefined {
  return user?.app_metadata?.role;
}

export function isAdmin(user: AuthUser | null | undefined): boolean {
  return userRole(user) === "admin";
}

export function hasAnyRole(user: AuthUser | null | undefined, roles: readonly string[]): boolean {
  const role = userRole(user);
  return role !== undefined && roles.includes(role);
}
