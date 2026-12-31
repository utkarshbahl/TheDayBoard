import type { Metadata } from "next";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { AppShell } from "@/components/shell/app-shell";
import { Card } from "@/components/ui/card";
import { safeNextPath } from "@/lib/supabase/paths";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to TheDayBoard for laundry, mess menu, bus timings, academics, clubs, Jam and more.",
};

const PITCH_POINTS = [
  {
    title: "Laundry, mess & bus",
    body: "Live answers for the three things you check every day, with alerts when your turn is ready.",
  },
  {
    title: "Jam with friends",
    body: "One room, one queue, everyone listening together in sync.",
  },
  {
    title: "Academics, dates & clubs",
    body: "Curriculum, SGPA, holidays, placements and lost & found — all in one place.",
  },
] as const;

const HIGHLIGHTS = [
  { title: "Profile", body: "Custom photo & unique @username" },
  { title: "Sections", body: "Every campus section in one place" },
  { title: "Alerts", body: "Laundry turn & campus alerts" },
] as const;

function errorMessage(error: string | undefined, config: string | undefined): string | null {
  if (config === "unavailable" || error === "config_unavailable") {
    return "Sign-in is not configured on this deployment yet. Try again later.";
  }
  if (error) return "Google sign-in could not be completed. Try again.";
  return null;
}

/**
 * Sign-in page, faithful to v1049 signin.html: pitch left / card right on
 * desktop, card first on mobile, Cobalt glass card, Google-only. No
 * batch/branch fields here — that is the post-sign-in CompleteProfile
 * popup. Authenticated visitors never see this page; middleware sends
 * them to their destination.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; return?: string; error?: string; config?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next ?? params.return);
  const notice = errorMessage(params.error, params.config);

  return (
    <AppShell>
      <main className="wrap grid min-h-[var(--viewport-signin)] items-center gap-12 pt-[var(--space-signin-inset)] pb-16 max900:gap-7 max700:min-h-[var(--viewport-signin-mobile)] max700:pt-5 min901:grid-cols-[var(--grid-signin)]">
        <div className="order-2 w-full min-w-0 max-w-[var(--dimension-content-sm)] max900:max-w-none min901:order-1">
          <h2 className="text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] text-balance break-words">
            Your whole campus day, sorted before you ask.
          </h2>
          <p className="mt-4 text-[length:var(--type-body-lg)] leading-[var(--leading-copy)] text-cobalt-muted">
            Know when your laundry turn comes, what is in the mess right now, and which bus to catch — without
            asking around or digging through group chats.
          </p>
          <ul className="mt-7 grid gap-4">
            {PITCH_POINTS.map((point) => (
              <li key={point.title} className="grid gap-1 border-l-2 border-cobalt-cta pl-4">
                <strong className="text-[length:var(--type-body-sm)]">{point.title}</strong>
                <span className="text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted">
                  {point.body}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 font-bold">Free, takes ten seconds, and your @username is yours from day one.</p>
        </div>

        <Card className="glass order-1 w-full justify-self-end px-[max(var(--corner-clearance),var(--space-4xl))] py-[var(--space-4xl)] min901:order-2">
          <div className="mb-3.5">
            <span className="inline-flex items-center rounded-[var(--radius)] border border-border bg-[var(--glass-fill)] glass-blur px-[var(--space-lg)] py-[var(--space-control-y)] font-mono text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label-sm)] text-cobalt-muted">
              DAYBOARD ACCOUNT
            </span>
          </div>
          <h1 className="text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
            Sign in
          </h1>
          <p className="mt-3 mb-[var(--space-card-inset)] text-[length:var(--type-small)] leading-[var(--leading-copy)] text-cobalt-muted">
            Use your Google account to create your DayBoard identity, and access your campus features.
          </p>

          <div className="mb-[var(--space-card-inset)] grid gap-2 min701:grid-cols-3 min701:gap-[var(--space-md)]">
            {HIGHLIGHTS.map((highlight) => (
              <div
                key={highlight.title}
                className="glass grid gap-1 px-[max(var(--corner-clearance),var(--space-lg))] py-[var(--space-sm)]"
              >
                <strong className="font-mono text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-cta uppercase">
                  {highlight.title}
                </strong>
                <span className="text-[length:var(--type-meta)] leading-[var(--leading-relaxed-sm)] text-cobalt-muted">
                  {highlight.title === "Profile" ? (
                    <>
                      Custom photo &amp; unique <code>@username</code>
                    </>
                  ) : (
                    highlight.body
                  )}
                </span>
              </div>
            ))}
          </div>

          {notice ? (
            <p
              role="alert"
              className="mb-3 rounded-[var(--radius)] border border-danger-border bg-danger-bg px-[var(--space-2xl)] py-[var(--space-lg)] text-[length:var(--type-small)] font-semibold text-cobalt-error"
            >
              {notice}
            </p>
          ) : null}

          <GoogleSignInButton next={next} />
          <p className="mt-3.5 text-center font-mono text-[length:var(--type-label)] text-cobalt-muted">
            Only your basic email and profile are used.
          </p>
        </Card>
      </main>
    </AppShell>
  );
}
