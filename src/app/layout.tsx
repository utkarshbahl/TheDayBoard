import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import Script from "next/script";
import type { ReactNode } from "react";

import { ProfileGate } from "@/components/auth/profile-gate";
import { Providers } from "@/components/providers";
import { SITE } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { PREFS_STORAGE_KEY, THEME_COLORS } from "@/lib/store/prefs";

import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: SITE.name,
    template: `%s | ${SITE.name}`,
  },
  description: SITE.description,
  applicationName: SITE.name,
  manifest: SITE.manifest,
  icons: {
    icon: [{ url: SITE.logoDark, type: "image/svg+xml" }],
    apple: [{ url: SITE.logoDark, type: "image/svg+xml" }],
  },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: SITE.name,
    description: SITE.description,
    url: SITE.url,
    images: [{ url: SITE.logoDark, alt: `${SITE.name} logo` }],
  },
  twitter: {
    card: "summary",
    title: SITE.name,
    description: SITE.description,
    images: [SITE.logoDark],
  },
  appleWebApp: {
    capable: true,
    title: SITE.name,
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dusk },
  ],
};

/**
 * No-flash prefs bootstrap: reads localStorage `thedayboard-prefs`
 * (zustand persist shape) before first paint and sets data-theme /
 * data-depth, falling back to the legacy `lnmiit-theme` key and then
 * the legacy default dusk — never light-then-flip.
 * Keep in sync with src/lib/store/prefs.ts.
 */
const NO_FLASH_SCRIPT = `(function(){try{var theme="dusk",depth="on",wallpaper="doodle";var raw=localStorage.getItem("${PREFS_STORAGE_KEY}");if(raw){var s=(JSON.parse(raw)||{}).state||{};if(s.theme==="light"||s.theme==="dusk")theme=s.theme;else if(s.theme==="system")theme=window.matchMedia("(prefers-color-scheme: dark)").matches?"dusk":"light";if(s.depth===false)depth="off";}else{var legacy=localStorage.getItem("${STORAGE_KEYS.theme}");if(legacy==="light"||legacy==="dusk")theme=legacy;}var cachedWallpaper=localStorage.getItem("${STORAGE_KEYS.wallpaper}");if(["doodle","plain","sky","sage","blush"].indexOf(cachedWallpaper)>=0)wallpaper=cachedWallpaper;var root=document.documentElement;try{if(localStorage.getItem("${STORAGE_KEYS.themeEnabled}")==="false"){root.dataset.themeEnabled="false";theme="light";}}catch(e3){}root.dataset.theme=theme;root.dataset.depth=depth;root.dataset.wallpaper=wallpaper;try{var cust=JSON.parse(localStorage.getItem("${STORAGE_KEYS.customisation}")||"null");if(cust){for(var k in cust){if(typeof cust[k]==="string")root.dataset[k]=cust[k];}if(cust.depth==="off"||cust.depth==="on")root.dataset.depth=cust.depth;}}catch(e2){}root.style.backgroundColor=theme==="dusk"?"${THEME_COLORS.dusk}":"${THEME_COLORS.light}";root.style.colorScheme=theme==="dusk"?"dark":"light";}catch(e){document.documentElement.dataset.theme="dusk";document.documentElement.dataset.depth="on";document.documentElement.dataset.wallpaper="doodle";}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dusk" data-depth="on" suppressHydrationWarning className={manrope.variable}>
      <body className="font-sans antialiased">
        <Script id="thedayboard-prefs-bootstrap" strategy="beforeInteractive">
          {NO_FLASH_SCRIPT}
        </Script>
        <Providers>
          {children}
          <ProfileGate />
        </Providers>
      </body>
    </html>
  );
}
