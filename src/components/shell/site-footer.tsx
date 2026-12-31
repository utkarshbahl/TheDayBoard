"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SITE } from "@/lib/config/site";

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

/** Flat footer text — never a glass box. Logo, credit, live IST clock,
 * Admin link, LinkedIn icon button (legacy site-chrome.js). */
export function SiteFooter() {
  const [clock, setClock] = useState("");
  useEffect(() => {
    setClock(istClock());
    const timer = window.setInterval(() => setClock(istClock()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <footer className="site-footer wrap mt-auto">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[var(--hairline)] py-5 text-sm text-cobalt-muted">
        <span className="inline-flex items-center gap-2.5">
          <Image src={SITE.logoDark} alt="" width={36} height={36} className="logo-dark size-9 rounded-[22%]" />
          <Image src={SITE.logoLight} alt="" width={36} height={36} className="logo-light size-9 rounded-[22%]" />
          <span className="font-extrabold text-cobalt-text max-[700px]:hidden">{SITE.name}</span>
          <span>{SITE.credit}</span>
          <span suppressHydrationWarning>{clock}</span>
        </span>
        <span className="ml-auto inline-flex items-center gap-5">
          {SITE.footerLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="font-bold whitespace-nowrap outline-none transition-colors hover:text-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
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
              className="glass grid size-[30px] place-items-center rounded-full outline-none transition-colors hover:text-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta max-[700px]:size-11"
            >
              <svg viewBox="0 0 24 24" aria-hidden className="size-4 fill-current">
                <path d={social.iconPath} />
              </svg>
            </a>
          ))}
        </span>
      </div>
    </footer>
  );
}
