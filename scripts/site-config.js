// Single source of truth for site-wide identity and links.
//
// Anything that appears on more than one page (site name, credit line,
// footer links, social profiles, logo) belongs here — never copy it into
// individual HTML pages. Pages render these values through
// scripts/site-chrome.js, and scripts/brand.js may still override the
// name/credit at runtime from the Supabase site_settings table.
export const SITE_CONFIG = {
  name: "TheDayBoard",
  credit: "by Utkarsh & Yuvraj",
  url: typeof window !== "undefined" ? window.location.origin : "",
  // Dome-and-bars logo: dark is primary (favicon/OG/PWA); light swaps
  // in automatically in light theme via scripts/site-shell.js.
  logoDark: "assets/thedayboard-logo-square.svg?v=20261226-groupmealsearchgrouptripstatus726",
  logoLight: "assets/thedayboard-logo-light.svg?v=20261226-groupmealsearchgrouptripstatus726",
  logo: "assets/thedayboard-logo-square.svg?v=20261226-groupmealsearchgrouptripstatus726",
  icon: "assets/thedayboard-logo-square.svg?v=20261226-groupmealsearchgrouptripstatus726",
  footerLogo: "assets/thedayboard-logo-square.svg?v=20261226-groupmealsearchgrouptripstatus726",
  footerLogoLight: "assets/thedayboard-logo-light.svg?v=20261226-groupmealsearchgrouptripstatus726",
  // PWA/home-screen PNG icon. The version query is load-bearing: the
  // unversioned URL was cached immutable for a year on phones, so a new
  // logo at the same URL never showed on fresh installs. Bump the
  // version whenever the artwork changes. Static heads + manifest carry
  // the same versioned URL (absolute to the main domain, so installs
  // from the Cloudflare mirror, which has no /api routes, still work).
  appIconVersion: "20261226-groupmealsearchgrouptripstatus726",
  // Rendered in the footer of every page, in this order.
  footerLinks: [
    { label: "Admin", href: "/admin", className: "admin-access" },
  ],
  socials: [
    {
      label: "Connect with Utkarsh Bahl on LinkedIn",
      title: "Connect on LinkedIn",
      href: "https://www.linkedin.com/in/utkarsh-bahl-a5a3a1321",
      className: "footer-linkedin",
      iconPath:
        "M6.5 8.2H3.3V20h3.2V8.2ZM4.9 3A1.9 1.9 0 1 0 5 6.8 1.9 1.9 0 0 0 4.9 3ZM20.7 20v-6.4c0-3.4-1.8-5-4.3-5-2 0-2.9 1.1-3.4 1.9V8.2H9.8V20H13v-5.8c0-1.5.3-3 2.1-3 1.8 0 1.8 1.7 1.8 3.1V20h3.8Z",
    },
  ],
};
