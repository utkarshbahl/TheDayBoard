// JSON/error response helpers matching the legacy api/ shapes.
// Legacy Vercel handlers used res.status(n).json(body), which sends
// Content-Type: application/json; charset=utf-8. Cache headers are
// per-route in legacy (some routes set none), so callers pass them
// explicitly instead of a blanket default changing contracts.

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers,
    },
  });
}

export function errorResponse(error: string, status: number, headers: Record<string, string> = {}): Response {
  return jsonResponse({ error }, status, headers);
}

// Legacy wording differs by route ("Method not allowed" vs
// "Method not allowed."), so the message is a parameter.
export function methodNotAllowed(
  allow: string,
  message = "Method not allowed",
  headers: Record<string, string> = {},
): Response {
  return errorResponse(message, 405, { Allow: allow, ...headers });
}

// Origin-vs-Host check used by site-config/firebase-data/
// codeforces-stats. A missing Origin header passes (non-browser
// clients); an unparseable or cross-host Origin fails.
export function originMatchesHost(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

// Stricter check used by push/youtube-search: originMatchesHost
// plus Sec-Fetch-Site must be same-origin/none when present.
export function isSameOrigin(request: Request): boolean {
  if (!originMatchesHost(request)) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}
