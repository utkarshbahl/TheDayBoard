// Sentry server init, env-gated: without SENTRY_DSN this is a no-op and
// no Sentry code is loaded. No account/signup is created by this wiring.
export async function register() {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    tracesSampleRate: 0.1,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  });
}

export const onRequestError = async (...args: unknown[]) => {
  if (!process.env.SENTRY_DSN) return;
  const Sentry = await import("@sentry/nextjs");
  // @ts-expect-error forwarded Next.js request-error args
  Sentry.captureRequestError(...args);
};
