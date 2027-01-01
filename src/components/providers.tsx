"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Analytics } from "@vercel/analytics/next";
import { MotionConfig } from "motion/react";
import * as React from "react";

import { PwaUpdates } from "@/components/shell/pwa-updates";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QUERY_TIMING } from "@/lib/data/central-keys";
import { SitewidePresence } from "@/lib/data/presence";
import { SiteIdentitySync } from "@/lib/data/site-identity";
import { initObservability } from "@/lib/observability";
import { initPrefs } from "@/lib/store/prefs";

/**
 * App providers: TanStack Query (live-feeling defaults — data is fresh
 * for 30s, refetches on window focus), Radix tooltips, prefs sync and
 * opt-in observability (PostHog/Sentry only when their env vars exist).
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: QUERY_TIMING.defaultStaleMs,
            gcTime: QUERY_TIMING.defaultGcMs,
            refetchOnWindowFocus: true,
            retry: 1,
          },
        },
      }),
  );

  React.useEffect(() => {
    const cleanupPrefs = initPrefs();
    void initObservability();
    return cleanupPrefs;
  }, []);

  return (
    <MotionConfig reducedMotion="user">
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200} skipDelayDuration={300}>
        <PwaUpdates />
        <SitewidePresence />
        <SiteIdentitySync />
        <Analytics />
        {children}
      </TooltipProvider>
    </QueryClientProvider>
    </MotionConfig>
  );
}
