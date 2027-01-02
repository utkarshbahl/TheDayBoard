"use client";

// Central client-error reporter feeding Admin > Recent errors
// (record_client_error RPC). The legacy site reported uncaught
// errors; the Next migration never re-wired the reporter, so the
// Admin list only showed pre-rebuild rows (2026-12-31 / 2027-01-01)
// while "Errors today" read 0. This restores reporting with guards:
// - identical kind+page+message reported once per tab session
// - hard cap per session so a render loop cannot spam the table
// - known-benign noise ignored (ResizeObserver, aborted fetches)
// - invalid/expired session tokens are cleaned up locally instead
//   of being reported: a stale JWT is a sign-out, not an error
// Message/page/source only — no user content, matching the RPC.

import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const RECORD_CLIENT_ERROR_RPC = "record_client_error";
const MAX_REPORTS_PER_SESSION = 10;

const reported = new Set<string>();
let installed = false;
let sessionCleaned = false;

function errorText(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function isStaleSessionError(text: string): boolean {
  return /InvalidJWTToken|invalid.*jwt|jwt.*expired|token.*expired|refresh_token_not_found/i.test(text);
}

function isBenign(text: string): boolean {
  return /ResizeObserver loop|AbortError|The user aborted|ChunkLoadError|Loading chunk/i.test(text);
}

/** Drop a broken local session once so the gate sends a clean sign-in. */
function cleanStaleSession(): void {
  if (sessionCleaned) return;
  sessionCleaned = true;
  void getSupabaseBrowserClient()
    .then((supabase) => supabase.auth.signOut({ scope: "local" }))
    .catch(() => {
      // Best effort: the proxy also clears stale auth cookies.
    });
}

function report(kind: "error" | "rejection", value: unknown, source: string): void {
  const message = errorText(value).trim().slice(0, 500);
  if (!message) return;
  if (isStaleSessionError(message)) {
    cleanStaleSession();
    return;
  }
  if (isBenign(message)) return;
  const page = window.location.pathname || "/";
  const key = `${kind}|${page}|${message}`;
  if (reported.has(key) || reported.size >= MAX_REPORTS_PER_SESSION) return;
  reported.add(key);
  void getSupabaseBrowserClient()
    .then((supabase) =>
      supabase.rpc(RECORD_CLIENT_ERROR_RPC, {
        p_kind: kind,
        p_message: message,
        p_page: page,
        p_source: source.slice(0, 300),
      }),
    )
    .catch(() => {
      // Reporting must never break the page it reports on.
    });
}

/** Install once from Providers; returns the cleanup. */
export function installClientErrorReporter(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  installed = true;

  const onError = (event: ErrorEvent) => {
    const stack =
      event.error instanceof Error && event.error.stack
        ? (event.error.stack.split("\n")[1]?.trim() ?? "")
        : "";
    report("error", event.error ?? event.message, stack || event.filename || "");
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const stack =
      event.reason instanceof Error && event.reason.stack
        ? (event.reason.stack.split("\n")[1]?.trim() ?? "")
        : "";
    report("rejection", event.reason, stack);
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    installed = false;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/** Plain-English Admin label for a stored error row. */
export function clientErrorLabel(message: string): string {
  if (isStaleSessionError(message)) return "Expired or invalid sign-in session";
  const uncaught = message.match(/^Uncaught Error:\s*(.+)$/);
  const body = (uncaught?.[1] ?? message).trim();
  // Minified one/two-letter messages carry no meaning; they come from
  // old builds whose source maps are gone.
  if (/^[A-Za-z]{1,3}$/.test(body)) return "Page error from an old build (details unavailable)";
  return message;
}

export function clientErrorKindLabel(kind: string): string {
  return kind === "rejection" ? "Background error" : "Page error";
}
