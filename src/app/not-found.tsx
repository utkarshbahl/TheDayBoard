import type { Metadata } from "next";
import { NotFoundLinks } from "@/components/shell/not-found-links";

export const metadata: Metadata = {
  title: "Page not found",
  description: "This page does not exist on TheDayBoard.",
  robots: { index: false, follow: false },
};

/* Exact legacy 404.html + styles/offline-prompt.css: plain full-width
   page (no centred card, no brand, no Go-home button), kicker with
   dot, page-title clamp, 2-col glass link grid (1-col <=560px). */
export default function NotFound() {
  return (
    <main className="wrap w-full max-w-none pt-14 pb-20">
      <p className="flex items-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted">
        <span aria-hidden className="h-2 w-2 flex-none rounded-full bg-cobalt-badge" />
        THE DAYBOARD · 404
      </p>
      <h1 className="my-2.5 text-[clamp(25.4px,3.95vw,39.5px)] leading-[1.03] font-extrabold tracking-[-0.045em] max-[700px]:text-[clamp(22.6px,7.14vw,30.1px)]">
        This page is not here.
      </h1>
      <p className="leading-[1.6] text-cobalt-muted">It may have moved or been removed. Head back home.</p>
      <NotFoundLinks />
    </main>
  );
}
