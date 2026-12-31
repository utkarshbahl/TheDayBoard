import Image from "next/image";
import Link from "next/link";

import { SITE } from "@/lib/config/site";

/** Flat footer text — never a glass box. Credit + Admin + LinkedIn. */
export function SiteFooter() {
  return (
    <footer className="site-footer wrap mt-auto">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-[var(--hairline)] py-6 text-sm text-cobalt-muted">
        <span className="inline-flex items-center gap-2.5">
          <Image src={SITE.logoDark} alt="" width={26} height={26} className="logo-dark size-[26px]" />
          <Image src={SITE.logoLight} alt="" width={26} height={26} className="logo-light size-[26px]" />
          <span className="font-extrabold text-cobalt-text">{SITE.name}</span>
          <span>{SITE.credit}</span>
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
              className="font-bold whitespace-nowrap outline-none transition-colors hover:text-cobalt-cta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
            >
              LinkedIn
            </a>
          ))}
        </span>
      </div>
    </footer>
  );
}
