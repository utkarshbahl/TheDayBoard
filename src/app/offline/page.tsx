import type { Metadata } from "next";
import Link from "next/link";
import { ROUTES } from "@/lib/config/routes";

export const metadata: Metadata = {
  title: "Offline access",
  description: "You are offline. TheDayBoard pages you visited remain available.",
  robots: { index: false, follow: false },
};

/** Pages saved on this device by the service worker (legacy offline.html). */
const SAVED_PAGES = [
  { href: `${ROUTES.mess}?offline=1`, label: "Mess menu" },
  { href: `${ROUTES.bus}?offline=1`, label: "Bus timings" },
  { href: `${ROUTES.curriculum}?offline=1`, label: "Academics" },
  { href: `${ROUTES.laundry}?offline=1`, label: "Laundry status" },
  { href: `${ROUTES.home}?offline=1`, label: "Home" },
] as const;

/* Exact legacy offline.html + styles/offline-prompt.css: plain
   full-width page (no centred card), kicker with dot, page-title
   clamp, 2-col glass link grid (1-col <=560px), muted note panel. */
export default function OfflinePage() {
  return (
    <main className="wrap w-full max-w-none pt-14 pb-20">
      <p className="mb-[var(--space-3xl)] flex items-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted">
        <span aria-hidden className="h-2 w-2 flex-none rounded-full bg-cobalt-badge" />
        THE DAYBOARD · OFFLINE ACCESS
      </p>
      <h1 className="my-2.5 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
        Campus essentials, saved.
      </h1>
      <p className="leading-[var(--leading-copy-lg)] text-cobalt-muted">
        These pages were saved on this device and can open without a connection.
      </p>
      <nav aria-label="Saved campus pages" className="mt-6 grid grid-cols-2 gap-3 max560:grid-cols-1">
        {SAVED_PAGES.map((page) => (
          <Link
            key={page.href}
            href={page.href}
            className="glass block p-[var(--space-3xl)] font-extrabold text-cobalt-text no-underline transition-[border-color,box-shadow] duration-[var(--motion-fast)] hover:border-cobalt-cta hover:shadow-depth-hover focus-visible:border-cobalt-cta focus-visible:shadow-depth-hover"
          >
            {page.label}
          </Link>
        ))}
      </nav>
      <p className="mt-6 rounded-[var(--radius)] bg-cobalt-inner p-3.5 text-[length:var(--type-meta)] leading-[var(--leading-copy-lg)] text-cobalt-muted">
        Menus, timetables and academic tools are saved on this device. Laundry status and the embedded Google
        Map require an internet connection to refresh.
      </p>
    </main>
  );
}
