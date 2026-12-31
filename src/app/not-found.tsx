import type { Metadata } from "next";
import Link from "next/link";

import { Brand } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PUBLIC_SECTIONS } from "@/lib/config/site";

export const metadata: Metadata = {
  title: "Page not found",
  description: "This page does not exist on TheDayBoard.",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="wrap grid min-h-dvh place-items-center py-10">
      <Card className="w-full max-w-[560px] p-8 max-[700px]:p-6">
        <Brand />
        <p className="mt-8 text-xs font-extrabold tracking-[0.18em] text-cobalt-muted">THE DAYBOARD · 404</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">This page is not here.</h1>
        <p className="mt-3 text-sm leading-relaxed text-cobalt-muted">
          It may have moved or been removed. Head back home.
        </p>
        <Button asChild className="mt-6 w-full">
          <Link href="/">Go home</Link>
        </Button>
        <nav aria-label="All pages" className="mt-6 flex flex-wrap gap-2">
          {PUBLIC_SECTIONS.filter((s) => s.id !== "home").map((section) => (
            <Link
              key={section.id}
              href={section.path}
              className="rounded-full border border-border bg-cobalt-inner px-3.5 py-2 text-[13px] font-bold text-cobalt-text outline-none transition-colors hover:bg-cobalt-inner-hover focus-visible:outline-2 focus-visible:outline-cobalt-cta"
            >
              {section.homeCard?.title ?? section.title}
            </Link>
          ))}
        </nav>
      </Card>
    </main>
  );
}
