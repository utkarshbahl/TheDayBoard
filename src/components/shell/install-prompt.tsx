"use client";

// Install prompt: offered only after a few visits, never on first
// load, never again once dismissed or once installed. Chromium
// fires beforeinstallprompt (captured, shown on our terms); iOS
// Safari has no such event, so it gets the Share -> Add to Home
// Screen hint instead. Visit count + dismissal persist in prefs.
import { Download, Share, X } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip-radix";
import { usePrefs } from "@/lib/store/prefs";

export const INSTALL_MIN_VISITS = 3;
const SESSION_VISIT_KEY = "thedayboard-visit-counted-v1";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function shouldShowInstall(input: {
  visits: number;
  dismissed: boolean;
  standalone: boolean;
  hasPrompt: boolean;
  isIos: boolean;
}): boolean {
  if (input.dismissed || input.standalone) return false;
  if (input.visits < INSTALL_MIN_VISITS) return false;
  return input.hasPrompt || input.isIos;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosDevice(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function InstallPrompt() {
  const visits = usePrefs((state) => state.visits);
  const dismissed = usePrefs((state) => state.installDismissed);
  const recordVisit = usePrefs((state) => state.recordVisit);
  const dismissInstall = usePrefs((state) => state.dismissInstall);
  const [promptEvent, setPromptEvent] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [mounted, setMounted] = React.useState(false);
  const [standalone, setStandalone] = React.useState(false);
  const [ios, setIos] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
    setStandalone(isStandalone());
    setIos(isIosDevice());
    // One visit per browser session, not per page view.
    try {
      if (!sessionStorage.getItem(SESSION_VISIT_KEY)) {
        sessionStorage.setItem(SESSION_VISIT_KEY, "1");
        recordVisit();
      }
    } catch {
      /* session storage unavailable: visit simply is not counted */
    }
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [recordVisit]);

  if (!mounted) return null;
  if (
    !shouldShowInstall({
      visits,
      dismissed,
      standalone,
      hasPrompt: promptEvent !== null,
      isIos: ios,
    })
  ) {
    return null;
  }

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    setPromptEvent(null);
    if (choice?.outcome === "dismissed") dismissInstall();
  };

  return (
    <section
      aria-label="Install TheDayBoard"
      className="glass animate-fade fixed backdrop-filter-[var(--glass-blur)] inset-x-0 bottom-[calc(var(--space-3xl)+env(safe-area-inset-bottom))] z-[var(--z-overlay)] mx-auto flex w-[calc(100%-(2*var(--mobile-gutter)))] max-w-[var(--dimension-modal)] items-center gap-3 rounded-[var(--radius)] border border-border px-5 py-3 shadow-depth-overlay motion-reduce:animate-none max900:bottom-[calc(var(--dock-height)+var(--dock-offset)+var(--space-2xl)+env(safe-area-inset-bottom))]"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[length:var(--type-small)] font-extrabold">Install TheDayBoard</span>
        <span className="block text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] text-cobalt-muted">
          {promptEvent
            ? "Add it to your Home Screen for one-tap access and alerts."
            : "Tap Share, then Add to Home Screen, for one-tap access and alerts."}
        </span>
      </span>
      {promptEvent ? (
        <TooltipProvider delayDuration={200} skipDelayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" className="shrink-0" onClick={() => void install()}>
                <Download aria-hidden />
                Install
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Install the app on this device</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <Share aria-hidden className="size-[var(--dimension-icon-lg)] shrink-0 text-cobalt-cta" />
      )}
      <button
        type="button"
        aria-label="Dismiss install prompt"
        onClick={dismissInstall}
        className="grid size-11 shrink-0 place-items-center rounded-full text-cobalt-muted transition-colors hover:bg-cobalt-inner-hover hover:text-cobalt-text"
      >
        <X aria-hidden className="size-4" />
      </button>
    </section>
  );
}
