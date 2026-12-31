import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/shell/brand";
import { Card } from "@/components/ui/card";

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

export default function OfflinePage() {
  return (
    <main className="wrap grid min-h-dvh place-items-center py-10">
      <Card className="w-full max-w-[560px] p-8 max-[700px]:p-6">
        <Brand />
        <p className="mt-8 text-xs font-extrabold tracking-[0.18em] text-cobalt-muted">
          THE DAYBOARD · OFFLINE ACCESS
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Campus essentials, saved.</h1>
        <p className="mt-3 text-sm leading-relaxed text-cobalt-muted">
          These pages were saved on this device and can open without a connection.
        </p>
        <nav aria-label="Saved campus pages" className="mt-6 grid gap-2">
          {SAVED_PAGES.map((page) => (
            <Link
              key={page.href}
              href={page.href}
              className="flex h-11 items-center rounded-full border border-border bg-cobalt-inner px-5 text-sm font-bold text-cobalt-text shadow-depth-inner outline-none transition-colors hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta"
            >
              {page.label}
            </Link>
          ))}
        </nav>
        <p className="mt-6 text-[13px] leading-relaxed text-cobalt-muted">
          Menus, timetables and academic tools are saved on this device. Laundry status and the embedded
          Google Map require an internet connection to refresh.
        </p>
      </Card>
    </main>
  );
}
