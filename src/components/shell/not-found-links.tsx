"use client";

import Link from "next/link";

import { PUBLIC_SECTIONS } from "@/lib/config/site";
import { useNavConfig } from "@/lib/data/nav-config";

/** 404 page links: Admin-hidden sections stay hidden here too
 * (same section-visibility source as nav/home/dashboard). */
export function NotFoundLinks() {
  const { visibility } = useNavConfig();
  const sections = PUBLIC_SECTIONS.filter(
    (section) => !section.visibilityKey || visibility[section.visibilityKey] !== false,
  );
  return (
    <nav aria-label="All pages" className="mt-6 grid grid-cols-2 gap-3 max560:grid-cols-1">
      {sections.map((section) => (
        <Link
          key={section.id}
          href={section.path}
          className="glass backdrop-filter-[var(--glass-blur)] block p-[var(--space-3xl)] font-extrabold text-cobalt-text no-underline transition-[border-color,transform,box-shadow] duration-[var(--motion-fast)] hover:-translate-y-0.5 hover:border-cobalt-cta focus-visible:-translate-y-0.5 focus-visible:border-cobalt-cta"
        >
          {section.homeCard?.title ?? section.title}
        </Link>
      ))}
    </nav>
  );
}
