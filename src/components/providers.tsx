"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Analytics } from "@vercel/analytics/next";
import dynamic from "next/dynamic";
import * as React from "react";
import { PwaUpdates } from "@/components/shell/pwa-updates";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QUERY_TIMING } from "@/lib/data/central-keys";
import { SitewidePresence } from "@/lib/data/presence";
import { SiteIdentitySync } from "@/lib/data/site-identity";
import { initObservability } from "@/lib/observability";
import { initPrefs } from "@/lib/store/prefs";
import { useToastStore } from "@/lib/store/toast";

// Sonner toast viewport loads only when the first toast fires.
const ToastViewport = dynamic(() => import("@/components/ui/toast").then((m) => m.ToastViewport), {
  ssr: false,
});

/**
 * App providers: TanStack Query (live-feeling defaults — data is fresh
 * for 30s, refetches on window focus), Radix tooltips, prefs sync and
 * opt-in observability (PostHog/Sentry only when their env vars exist).
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const hasToasts = useToastStore((state) => state.toasts.length > 0);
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
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200} skipDelayDuration={300}>
        <PwaUpdates />
        <SitewidePresence />
        <SiteIdentitySync />
        <Analytics />
        {children}
        {hasToasts ? <ToastViewport /> : null}
      </TooltipProvider>
    </QueryClientProvider>
  );
}
