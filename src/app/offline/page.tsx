import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Offline access",
  description: "You are offline. TheDayBoard pages you visited remain available.",
  robots: { index: false, follow: false },
};

/** Pages saved on this device by the service worker (legacy offline.html). */
const SAVED_PAGES = [
  { href: "/mess-menu?offline=1", label: "Mess menu" },
  { href: "/bus-timings?offline=1", label: "Bus timings" },
  { href: "/curriculum?offline=1", label: "Academics" },
  { href: "/laundry?offline=1", label: "Laundry status" },
  { href: "/?offline=1", label: "Home" },
] as const;

/* Exact legacy offline.html + styles/offline-prompt.css: plain
   full-width page (no centred card), kicker with dot, page-title
   clamp, 2-col glass link grid (1-col <=560px), muted note panel. */
export default function OfflinePage() {
  return (
    <main className="wrap w-full max-w-none pt-14 pb-20">
      <p className="mb-[17px] flex items-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted">
        <span aria-hidden className="h-2 w-2 flex-none rounded-full bg-cobalt-badge" />
        THE DAYBOARD · OFFLINE ACCESS
      </p>
      <h1 className="my-2.5 text-[length:var(--page-title-size)] leading-[1.03] font-extrabold tracking-[-0.045em]">
        Campus essentials, saved.
      </h1>
      <p className="leading-[1.6] text-cobalt-muted">
        These pages were saved on this device and can open without a connection.
      </p>
      <nav aria-label="Saved campus pages" className="mt-6 grid grid-cols-2 gap-3 max-[560px]:grid-cols-1">
        {SAVED_PAGES.map((page) => (
          <Link
            key={page.href}
            href={page.href}
            className="glass block p-[18px] font-extrabold text-cobalt-text no-underline transition-[border-color,transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:border-cobalt-cta hover:shadow-depth-hover focus-visible:-translate-y-0.5 focus-visible:border-cobalt-cta focus-visible:shadow-depth-hover"
          >
            {page.label}
          </Link>
        ))}
      </nav>
      <p className="mt-6 rounded-[var(--radius)] bg-cobalt-inner p-3.5 text-[0.73438rem] leading-[1.6] text-cobalt-muted">
        Menus, timetables and academic tools are saved on this device. Laundry status and the embedded
        Google Map require an internet connection to refresh.
      </p>
    </main>
  );
}
