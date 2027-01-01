"use client";

// Home "Next up" card: the single soonest thing (next meal, meal
// closing, or next bus) with a live per-second countdown, derived
// from the same existing models as the dashboard cards
// (nextMeal / nextBuses). Admin section visibility gates each
// candidate exactly like the dashboard; if both are hidden or no
// data has landed yet, the card shows a skeleton / nothing rather
// than inventing a time.
import Link from "next/link";
import { useEffect, useState } from "react";
import { CardSkeleton } from "@/components/ui/skeleton";
import { Spotlight } from "@/components/ui/spotlight";
import { ROUTES } from "@/lib/config/routes";
import {
  formatTime12,
  nextBuses,
  nextMeal,
  useBusSchedule,
  useHomeDashboardEnabled,
  useIstNow,
  useMessMenu,
} from "@/lib/data";
import { isSectionVisible, useNavConfig } from "@/lib/data/nav-config";
import { cn } from "@/lib/utils";

export interface NextUpCandidate {
  kind: "meal" | "bus";
  /** e.g. "Lunch starts" / "Lunch closes" / "Bus to …" */
  title: string;
  detail: string;
  href: string;
  /** IST minute-of-day the countdown targets (may exceed 1440). */
  targetMinute: number;
  /** Whole minutes away at derivation time, for picking the soonest. */
  waitMinutes: number;
}

/** Soonest candidate wins; ties keep the earlier-listed (meal first). */
export function pickNextUp(candidates: readonly NextUpCandidate[]): NextUpCandidate | null {
  let best: NextUpCandidate | null = null;
  for (const candidate of candidates) {
    if (!best || candidate.waitMinutes < best.waitMinutes) best = candidate;
  }
  return best;
}

/** "now" / "in 45s" / "in 12m 05s" / "in 1h 05m" for a live countdown. */
export function formatCountdown(totalSeconds: number): string {
  if (totalSeconds <= 0) return "now";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `in ${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `in ${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `in ${seconds}s`;
}

/** Seconds since IST midnight (IST is a fixed UTC+5:30, no DST). */
export function istSecondsOfDay(date: Date = new Date()): number {
  const istMs = date.getTime() + (5 * 60 + 30) * 60_000;
  const ist = new Date(istMs);
  return ist.getUTCHours() * 3600 + ist.getUTCMinutes() * 60 + ist.getUTCSeconds();
}

function useNowSeconds(): number {
  const [seconds, setSeconds] = useState(() => istSecondsOfDay());
  useEffect(() => {
    setSeconds(istSecondsOfDay());
    const timer = setInterval(() => {
      if (!document.hidden) setSeconds(istSecondsOfDay());
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds;
}

export function NextUpCard() {
  const ist = useIstNow();
  const nowSeconds = useNowSeconds();
  const enabled = useHomeDashboardEnabled();
  const mess = useMessMenu();
  const bus = useBusSchedule();
  const { visibility } = useNavConfig();

  if (enabled.data === false) return null;
  const messVisible = isSectionVisible(visibility, "mess");
  const busVisible = isSectionVisible(visibility, "bus");
  if (!messVisible && !busVisible) return null;

  const candidates: NextUpCandidate[] = [];
  if (messVisible && mess.data) {
    const meal = nextMeal(mess.data.timings, ist);
    if (meal.isCurrent) {
      const wait = meal.closesIn ?? 0;
      candidates.push({
        kind: "meal",
        title: `${meal.name} closes`,
        detail: `Serving till ${formatTime12(meal.end)}`,
        href: ROUTES.mess,
        targetMinute: ist.minuteOfDay + wait,
        waitMinutes: wait,
      });
    } else {
      const wait = meal.waitMinutes ?? 0;
      candidates.push({
        kind: "meal",
        title: `${meal.name} starts`,
        detail: `${formatTime12(meal.start)}${meal.dayOffset ? " · tomorrow" : ""}`,
        href: ROUTES.mess,
        targetMinute: ist.minuteOfDay + wait,
        waitMinutes: wait,
      });
    }
  }
  if (busVisible && bus.data) {
    const [next] = nextBuses(bus.data, ist, 1, "fromCampus");
    if (next) {
      candidates.push({
        kind: "bus",
        title: `Bus to ${next.to}`,
        detail: `${formatTime12(next.time)}${next.dayOffset ? " · tomorrow" : ""}`,
        href: ROUTES.bus,
        targetMinute: ist.minuteOfDay + next.waitMinutes,
        waitMinutes: next.waitMinutes,
      });
    }
  }

  const next = pickNextUp(candidates);
  const loading = !next && ((messVisible && mess.isPending) || (busVisible && bus.isPending));
  if (!next && !loading) return null;

  const countdown = next ? formatCountdown(next.targetMinute * 60 - nowSeconds) : null;

  return (
    <section aria-labelledby="nextUpTitle" className="mb-4 w-full max700:mb-3">
      <Spotlight>
        <article
          className={cn(
            "glass relative flex min-w-0 flex-col rounded-[var(--radius)] p-[var(--card-pad)] shadow-depth transition-[border-color,box-shadow,transform] duration-[var(--motion-fast)] max700:p-[var(--card-pad-mobile)]",
            next && "hover:-translate-y-0.5 hover:shadow-depth-hover motion-reduce:transform-none",
          )}
        >
          {next ? (
            <Link
              href={next.href}
              aria-label={`Next up: ${next.title} ${countdown}. Open ${next.kind === "meal" ? "Mess menu" : "Bus timings"}`}
              className="absolute inset-0 rounded-[var(--radius)]"
            />
          ) : null}
          <span className="inline-flex items-center gap-2 text-[length:var(--type-dashboard-label)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
            <span id="nextUpTitle">Next up</span>
          </span>
          {next ? (
            <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <strong
                suppressHydrationWarning
                className="text-[length:var(--type-heading-sm)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] break-words"
              >
                {next.title}{" "}
                <span className="text-cobalt-cta tabular-nums" aria-hidden>
                  {countdown}
                </span>
              </strong>
              <span
                suppressHydrationWarning
                className="text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] text-cobalt-muted"
              >
                {next.detail}
              </span>
            </span>
          ) : (
            <span role="status" aria-label="Loading what is next">
              <CardSkeleton className="mt-2" />
            </span>
          )}
        </article>
      </Spotlight>
    </section>
  );
}
