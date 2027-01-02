"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SITE, UI_CONSTANTS } from "@/lib/config/site";
import { formatIstClock } from "@/lib/data/date-format";
import { useTourEnabled } from "@/lib/data/hooks";
import { useSiteIdentity } from "@/lib/data/site-identity";

const istClock = () => formatIstClock();

/**
 * Flat footer — never a glass box (legacy site-chrome.js): logo +
 * creator credit only (site name hidden), live IST clock, Admin
 * link, LinkedIn button, space-between. <=900px it becomes a
 * two-row grid: logo/credit/clock, then Admin/LinkedIn.
 */
export function SiteFooter() {
  const identity = useSiteIdentity();
  const tourEnabled = useTourEnabled();
  const [clock, setClock] = useState("");
  useEffect(() => {
    setClock(istClock());
    const timer = window.setInterval(() => setClock(istClock()), UI_CONSTANTS.footerClockMs);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <footer className="site-footer wrap mt-auto">
      <div className="mt-[var(--space-6xl)] flex min-h-[var(--dimension-footer)] flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-[var(--hairline)] py-5 max900:grid max900:grid-cols-[var(--grid-bar)] max900:gap-x-3">
        <span className="inline-flex items-center gap-2.5 max900:contents">
          <Image
            src={SITE.logoDark}
            alt=""
            width={36}
            height={36}
            className="logo-dark size-9 shrink-0 rounded-[var(--radius-logo)] max900:col-start-1 max900:row-start-1"
          />
          <Image
            src={SITE.logoLight}
            alt=""
            width={36}
            height={36}
            className="logo-light size-9 shrink-0 rounded-[var(--radius-logo)] max900:col-start-1 max900:row-start-1"
          />
          <span className="text-[length:var(--type-meta)] font-bold whitespace-nowrap text-cobalt-text max900:col-start-2 max900:row-start-1 max900:justify-self-start">
            {identity.credit}
          </span>
        </span>
        <span
          suppressHydrationWarning
          title={clock ? `Current time: ${clock}` : undefined}
          className="text-[length:var(--type-label)] whitespace-nowrap text-cobalt-muted tabular-nums max900:col-start-3 max900:row-start-1 max900:justify-self-end"
        >
          {clock}
        </span>
        {tourEnabled.data !== false ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-full border border-border bg-[image:var(--glass-fill)] px-5 py-2 text-[length:var(--type-label)] font-extrabold whitespace-nowrap text-cobalt-text shadow-depth-control transition-colors hover:border-cobalt-cta hover:text-cobalt-cta max900:col-start-2 max900:row-start-2 max900:justify-self-center"
            onClick={() => {
              if (window.location.pathname === "/") {
                window.dispatchEvent(new CustomEvent("dayboard:replay-tour"));
              } else {
                window.location.assign("/?tour=1");
              }
            }}
          >
            Take the tour
          </button>
        ) : null}
        {SITE.footerLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex min-h-11 items-center rounded-full border border-border bg-[image:var(--glass-fill)] px-5 py-2 text-[length:var(--type-label)] font-extrabold whitespace-nowrap text-cobalt-text shadow-depth-control transition-colors hover:border-cobalt-cta hover:text-cobalt-cta max900:col-start-1 max900:row-start-2 max900:justify-self-start"
          >
            {link.label}
          </Link>
        ))}
        {SITE.socials.map((social) => (
          <a
            key={social.href}
            href={social.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={social.label}
            title={social.title}
            className="grid size-[var(--dimension-avatar)] shrink-0 place-items-center rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] text-cobalt-text shadow-depth-control transition-colors hover:text-cobalt-cta max900:col-start-3 max900:row-start-2 max900:size-11 max900:justify-self-end"
          >
            <span className="sr-only">{social.label}</span>
            <svg viewBox="0 0 24 24" aria-hidden className="size-4 fill-current">
              <path d={social.iconPath} />
            </svg>
          </a>
        ))}
      </div>
    </footer>
  );
}
