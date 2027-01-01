import withSerwistInit from "@serwist/next";
import type { NextConfig } from "next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  // No reloadOnOnline: reconnecting must not reload mid-form/Jam/game.
  reloadOnOnline: false,
  // Precache ONLY public URLs. Login-gated pages (/mess-menu,
  // /bus-timings, /) must never be precached: the precache fetch
  // follows the middleware redirect to /signin and would store
  // sign-in HTML under the gated URL (or fail install). They are
  // runtime-cached after a real signed-in navigation instead, and
  // the SW refuses to cache redirected responses (src/app/sw.ts).
  additionalPrecacheEntries: [
    { url: "/offline", revision: null },
    { url: "/manifest.webmanifest", revision: null },
    { url: "/assets/thedayboard-logo-square.svg", revision: null },
    { url: "/assets/thedayboard-logo-light.svg", revision: null },
    { url: "/assets/thedayboard-logo-pill.svg", revision: null },
    { url: "/assets/wallpaper-doodle-light.svg", revision: null },
    { url: "/assets/wallpaper-doodle-dark.svg", revision: null },
  ],
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  compress: true,
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "motion",
      "date-fns",
      "@tanstack/react-query",
      "@tanstack/react-table",
      "@tanstack/react-virtual",
      "@supabase/supabase-js",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "zustand",
    ],
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "*.supabase.co" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      { protocol: "https", hostname: "i.ytimg.com" },
    ],
  },
};

export default withSerwist(nextConfig);
