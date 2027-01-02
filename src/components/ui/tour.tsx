"use client";

/**
 * Driver.js guided tour: highlights the real Home surfaces once for
 * new users (seen state persisted per device), replayable any time
 * from the footer "Take the tour" button. Driver.js + its CSS are
 * dynamic-imported only when the tour actually starts, so first
 * load pays nothing. Admin toggle: tour_enabled.
 */
import { usePathname } from "next/navigation";
import * as React from "react";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import { useTourEnabled } from "@/lib/data/hooks";

export const TOUR_REPLAY_EVENT = "dayboard:replay-tour";

const STEPS = [
  {
    selector: "header nav",
    title: "Your campus, one bar",
    description:
      "Jump between Mess, Bus, Jam, Games and everything else from here. Ctrl/Cmd+K searches it all.",
  },
  {
    selector: "[data-tour='next-up']",
    title: "Next up",
    description: "Your next meal, bus and class-day essentials, worked out live for right now.",
  },
  {
    selector: "[data-tour='dashboard']",
    title: "Today at a glance",
    description: "Meal, bus and laundry status cards. They refresh in place — no need to reload.",
  },
  {
    selector: "[data-tour='services']",
    title: "Everything else",
    description: "Clubs, Dates, Lost & Found, Placements and more live in this grid.",
  },
] as const;

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.tourSeen) === "1";
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(STORAGE_KEYS.tourSeen, "1");
  } catch {
    // Best-effort.
  }
}

async function startTour(): Promise<void> {
  const [{ driver }] = await Promise.all([import("driver.js"), import("driver.js/dist/driver.css"), import("./tour.css")]);
  const steps = STEPS.filter((step) => document.querySelector(step.selector)).map((step) => ({
    element: step.selector,
    popover: { title: step.title, description: step.description },
  }));
  if (!steps.length) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  driver({
    steps,
    animate: !reduced,
    showProgress: true,
    allowClose: true,
    overlayOpacity: 0.55,
    popoverClass: "dayboard-tour",
    nextBtnText: "Next",
    prevBtnText: "Back",
    doneBtnText: "Done",
    onDestroyed: markSeen,
  }).drive();
}

export function GuidedTour() {
  const pathname = usePathname();
  const enabled = useTourEnabled();
  const startedRef = React.useRef(false);

  // Replay from the footer, on any page that has the targets (Home).
  React.useEffect(() => {
    const onReplay = () => void startTour();
    window.addEventListener(TOUR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(TOUR_REPLAY_EVENT, onReplay);
  }, []);

  // First visit to Home only, once per device, after the page settles.
  React.useEffect(() => {
    if (pathname !== "/" || enabled.data === false || startedRef.current) return;
    const replay = new URLSearchParams(window.location.search).get("tour") === "1";
    if (tourSeen() && !replay) return;
    startedRef.current = true;
    const timer = window.setTimeout(() => void startTour(), 1600);
    return () => window.clearTimeout(timer);
  }, [pathname, enabled.data]);

  return null;
}
