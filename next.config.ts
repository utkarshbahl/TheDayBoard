import withSerwistInit from "@serwist/next";
import type { NextConfig } from "next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  // No reloadOnOnline: reconnecting must not reload mid-form/Jam/game.
  reloadOnOnline: false,
  additionalPrecacheEntries: [
    { url: "/offline", revision: null },
    { url: "/mess-menu", revision: null },
    { url: "/bus-timings", revision: null },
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
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "*.supabase.co" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      { protocol: "https", hostname: "i.ytimg.com" },
    ],
  },
};

export default withSerwist(nextConfig);
