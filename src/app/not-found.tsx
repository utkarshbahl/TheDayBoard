import type { Metadata } from "next";
import { NotFoundLinks } from "@/components/shell/not-found-links";

export const metadata: Metadata = {
  title: "Page not found",
  description: "This page does not exist on TheDayBoard.",
  robots: { index: false, follow: false },
};

/* Legacy 404.html copy + styles/offline-prompt.css look: plain
   full-width page (no centred card, no brand), kicker with dot,
   page-title clamp. The registry link grid below is the only
   navigation on this shell-less page (legacy had none). */
export default function NotFound() {
  return (
    <main className="wrap w-full max-w-none pt-14 pb-20">
      <p className="flex items-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted">
        <span aria-hidden className="h-2 w-2 flex-none rounded-full bg-cobalt-badge" />
        THE DAYBOARD · 404
      </p>
      <h1 className="my-2.5 text-[length:var(--type-page-fluid)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)] max700:text-[length:var(--type-page-fluid-mobile)]">
        This page is not here.
      </h1>
      <p className="leading-[var(--leading-copy-lg)] text-cobalt-muted">
        It may have moved or been removed. Head back home.
      </p>
      <NotFoundLinks />
    </main>
  );
}
