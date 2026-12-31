import type { Metadata } from "next";
import { GoogleSignInButton } from "@/components/auth/google-signin-button";
import { AppShell } from "@/components/shell/app-shell";
import { Card } from "@/components/ui/card";
import { SITE } from "@/lib/config/site";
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
      <main className="wrap grid min-h-[calc(100dvh-180px)] items-center gap-12 pt-[calc(34px*var(--spacing-scale,1))] pb-16 max-[900px]:gap-7 max-[700px]:min-h-[calc(100dvh-150px)] max-[700px]:pt-5 min-[901px]:grid-cols-[minmax(0,1fr)_minmax(0,540px)]">
        <div className="order-2 w-full min-w-0 max-w-[560px] max-[900px]:max-w-none min-[901px]:order-1">
          <h2 className="text-[length:var(--page-title-size)] leading-[1.03] font-extrabold tracking-[-0.045em] text-balance break-words">
            Your whole campus day, sorted before you ask.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Know when your laundry turn comes, what is in the mess right now, and which bus to catch — without
            asking around or digging through group chats.
          </p>
          <ul className="mt-7 grid gap-4">
            {PITCH_POINTS.map((point) => (
              <li key={point.title} className="grid gap-1 border-l-2 border-primary pl-4">
                <strong className="text-[0.88125rem]">{point.title}</strong>
                <span className="text-sm leading-normal text-muted-foreground">{point.body}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 font-bold">Free, takes ten seconds, and your @username is yours from day one.</p>
        </div>

        <Card className="glass order-1 w-full justify-self-end p-[calc(34px*var(--spacing-scale,1))] max-[700px]:px-[calc(18px*var(--spacing-scale,1))] max-[700px]:py-6 min-[901px]:order-2">
          <div className="mb-3.5">
            <span className="inline-flex items-center rounded-[var(--radius)] border border-border bg-[var(--glass-fill)] glass-blur px-[calc(11px*var(--spacing-scale,1))] py-[calc(5px*var(--spacing-scale,1))] font-mono text-[0.5875rem] font-extrabold tracking-[1.2px] text-muted-foreground">
              DAYBOARD ACCOUNT
            </span>
          </div>
          <h1 className="text-[length:var(--card-title-size)] leading-[1.03] font-extrabold tracking-[-0.045em]">Sign in</h1>
          <p className="mt-3 mb-[calc(22px*var(--spacing-scale,1))] text-sm leading-relaxed text-muted-foreground">
            Use your Google account to create your DayBoard identity, and access your campus features.
          </p>

          <div className="mb-[calc(22px*var(--spacing-scale,1))] grid gap-2 min-[701px]:grid-cols-3 min-[701px]:gap-[calc(9px*var(--spacing-scale,1))]">
            {HIGHLIGHTS.map((highlight) => (
              <div key={highlight.title} className="glass grid gap-1 p-3">
                <strong className="font-mono text-[0.5875rem] font-extrabold tracking-[0.7px] text-primary uppercase">
                  {highlight.title}
                </strong>
                <span className="text-[0.705rem] leading-[1.35] text-muted-foreground">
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
              className="mb-3 rounded-[var(--radius)] border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {notice}
            </p>
          ) : null}

          <GoogleSignInButton next={next} />
          <p className="mt-3.5 text-center font-mono text-[0.6875rem] text-muted-foreground">
            Only your basic email and profile are used.
          </p>
        </Card>
      </main>
    </AppShell>
  );
}
