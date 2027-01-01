/**
 * Central plain-error wording for public surfaces. Data-layer errors
 * that are already plain sentences pass through; anything carrying
 * internal wording (database, RPC, network internals, stack-ish text)
 * is replaced with the caller's fallback so public copy never leaks
 * backend details. Admin surfaces keep detailed errors on purpose.
 */
const INTERNAL =
  /supabase|postgres|postgrest|\brpc\b|\bsql\b|relation|column|constraint|schema cache|could not find the table|does not exist|violates|duplicate key|jwt|token expired|fetch failed|networkerror|failed to fetch|load failed|syntaxerror|typeerror|referenceerror|undefined is not|cannot read|econn|enotfound|status code \d|http \d{3}|internal server|stack/i;

export function plainError(error: unknown, fallback: string): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message ?? "")
        : "";
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 160 || INTERNAL.test(trimmed)) return fallback;
  return trimmed;
}
