"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SITE } from "@/lib/config/site";
import { useSiteIdentity } from "@/lib/data/site-identity";

function istClock(): string {
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(now);
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(now);
  return `${date} \u00b7 ${time} IST`;
}

/**
 * Flat footer — never a glass box (legacy site-chrome.js): logo +
 * creator credit only (site name hidden), live IST clock, Admin
 * link, LinkedIn button, space-between. <=900px it becomes a
 * two-row grid: logo/credit/clock, then Admin/LinkedIn.
 */
export function SiteFooter() {
  const identity = useSiteIdentity();
  const [clock, setClock] = useState("");
  useEffect(() => {
    setClock(istClock());
    const timer = window.setInterval(() => setClock(istClock()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <footer className="site-footer wrap mt-auto">
      <div className="mt-[28px] flex min-h-[82px] flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-[var(--hairline)] py-5 max-[900px]:grid max-[900px]:grid-cols-[auto_minmax(0,1fr)_auto] max-[900px]:gap-x-3">
        <span className="inline-flex items-center gap-2.5 max-[900px]:contents">
          <Image
            src={SITE.logoDark}
            alt=""
            width={36}
            height={36}
            className="logo-dark size-9 shrink-0 rounded-[22%] max-[900px]:col-start-1 max-[900px]:row-start-1"
          />
          <Image
            src={SITE.logoLight}
            alt=""
            width={36}
            height={36}
            className="logo-light size-9 shrink-0 rounded-[22%] max-[900px]:col-start-1 max-[900px]:row-start-1"
          />
          <span className="text-[0.70625rem] font-bold whitespace-nowrap text-cobalt-text max-[900px]:col-start-2 max-[900px]:row-start-1 max-[900px]:justify-self-start">
            {identity.credit}
          </span>
        </span>
        <span
          suppressHydrationWarning
          className="text-[0.675rem] whitespace-nowrap text-cobalt-muted tabular-nums max-[900px]:col-start-3 max-[900px]:row-start-1 max-[900px]:justify-self-end"
        >
          {clock}
        </span>
        {SITE.footerLinks.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="rounded-full px-3 py-2 text-[0.675rem] font-bold whitespace-nowrap text-cobalt-muted transition-colors hover:bg-[var(--glass-fill)] hover:text-cobalt-text max-[900px]:col-start-1 max-[900px]:row-start-2 max-[900px]:justify-self-start"
          >
            {link.label}
          </Link>
        ))}
        {SITE.socials.map((social) => (
          <a
            key={social.href}
            href={social.href}
            target="_blank"
            rel="noreferrer"
            aria-label={social.label}
            title={social.title}
            className="grid size-[30px] shrink-0 place-items-center rounded-[28px] border border-border bg-[var(--glass-fill)] text-cobalt-text shadow-depth-control backdrop-blur-[16px] backdrop-saturate-125 transition-colors hover:text-cobalt-cta max-[900px]:col-start-3 max-[900px]:row-start-2 max-[900px]:justify-self-end"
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
