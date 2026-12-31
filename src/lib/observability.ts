/**
 * Optional observability: PostHog analytics + Sentry errors.
 * Both are strictly opt-in via public env vars and dynamically imported,
 * so with neither set this module costs nothing and sends nothing.
 *
 *   NEXT_PUBLIC_POSTHOG_KEY   (+ optional NEXT_PUBLIC_POSTHOG_HOST)
 *   NEXT_PUBLIC_SENTRY_DSN
 */

interface PostHogLike {
  init: (key: string, options: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => void;
}

let started = false;
let posthog: PostHogLike | null = null;

export async function initObservability(): Promise<void> {
  if (started || typeof window === "undefined") return;
  started = true;

  const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (posthogKey) {
    try {
      const mod = await import("posthog-js");
      posthog = mod.default as unknown as PostHogLike;
      posthog.init(posthogKey, {
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
        capture_pageview: "history_change",
        person_profiles: "identified_only",
        // No behavioural capture nobody designed: pageviews only
        // until Utkarsh opts into more.
        autocapture: false,
        disable_session_recording: true,
      });
    } catch {
      posthog = null;
    }
  }

  const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (sentryDsn) {
    try {
      const Sentry = await import("@sentry/nextjs");
      Sentry.init({
        dsn: sentryDsn,
        environment: process.env.NODE_ENV,
        tracesSampleRate: 0.1,
      });
    } catch {
      // Sentry is best-effort; never break the app for it.
    }
  }
}

/** No-op unless PostHog was initialised. */
export function captureEvent(event: string, properties?: Record<string, unknown>): void {
  posthog?.capture(event, properties);
}
