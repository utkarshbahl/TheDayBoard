"use client";

// Answer-biggest dashboard cards (legacy campus dashboard): laundry
// token, next meal, next bus. Coloured 8px dot + xs label, answer
// 18.8px, detail 11.3px unclamped, p16 radius28. Admin nav_order
// reorders the cards and section visibility hides them, exactly as
// legacy applyNavigationOrder / section-visibility did. No full
// menu / next-three-buses section (removed). Refresh failures keep
// the old answer + Retry.
import Link from "next/link";
import { useEffect, useState } from "react";
import { ROUTES } from "@/lib/config/routes";
import {
  busCard,
  type HomeCardModel,
  laundryCard,
  mealCard,
  readMyToken,
  useBusSchedule,
  useHomeDashboardEnabled,
  useIstNow,
  useLaundryStatus,
  useMessMenu,
} from "@/lib/data";
import { applyNavOrder, isSectionVisible, useNavConfig } from "@/lib/data/nav-config";
import { cn } from "@/lib/utils";
import { refreshStateText, StateLine } from "./state-line";

interface DashboardEntry {
  key: string;
  path: string;
  visibilityKey: string;
  dotClass: string;
  model: HomeCardModel;
  stateText: string | null;
  onRetry?: () => void;
}

function unavailableModel(label: string, href: string): HomeCardModel {
  return {
    label,
    answer: "Unavailable",
    detail:
      typeof navigator !== "undefined" && !navigator.onLine
        ? "Connect to refresh live status."
        : "Open this page to check again.",
    urgent: null,
    href,
  };
}

function DashboardCard({ entry }: { entry: DashboardEntry }) {
  const { model } = entry;
  return (
    <article
      className={cn(
        "glass relative flex min-w-0 flex-col rounded-[var(--radius)] p-4 transition duration-[var(--motion-fast)] hover:-translate-y-0.5 hover:shadow-depth-hover",
        model.urgent && "border-danger-border",
      )}
    >
      <Link
        href={model.href}
        aria-label={`Open ${model.label}`}
        className="absolute inset-0 rounded-[var(--radius)]"
      />
      <span className="inline-flex items-center gap-2 text-[length:var(--type-dashboard-label)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", entry.dotClass)} />
        {model.label}
      </span>
      <span className="max700:grid max700:grid-cols-2 max700:items-baseline max700:gap-3">
        <strong
          suppressHydrationWarning
          className="mt-2 block text-[length:var(--type-heading-sm)] max700:mt-[var(--space-2xs)] max700:text-[length:var(--type-body-lg)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] break-words"
        >
          {model.answer}
        </strong>
        <span
          suppressHydrationWarning
          className="mt-1.5 block pr-5 text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] break-words text-cobalt-muted max700:mt-0 max700:text-right"
        >
          {model.detail}
        </span>
      </span>
      {model.urgent ? (
        <span className="mt-2 text-[length:var(--type-meta)] font-extrabold text-cobalt-error">
          {model.urgent}
        </span>
      ) : null}
      <StateLine text={entry.stateText} onRetry={entry.onRetry} />
    </article>
  );
}

/**
 * Legacy #dashboardStatus in the hero meta line: shown when a live
 * card failed to load, or for the offline copy. Query hooks dedupe
 * with DashboardCards, so this costs no extra requests.
 */
export function DashboardStatus() {
  const laundry = useLaundryStatus();
  const mess = useMessMenu();
  const bus = useBusSchedule();
  const [offlineCopy, setOfflineCopy] = useState(false);
  useEffect(() => {
    setOfflineCopy(new URL(window.location.href).searchParams.get("offline") === "1");
  }, []);

  const failed = laundry.isError || mess.isError || bus.isError;
  const text = failed
    ? "Some live details are unavailable. Open a card to try again."
    : offlineCopy
      ? "Offline copy: menus and timetables may be out of date."
      : "";
  if (!text) return null;
  return (
    <p role="status" aria-live="polite" className="text-[length:var(--type-meta)] text-cobalt-muted">
      {text}
    </p>
  );
}

export function DashboardCards() {
  const ist = useIstNow();
  const enabled = useHomeDashboardEnabled();
  const laundry = useLaundryStatus();
  const mess = useMessMenu();
  const bus = useBusSchedule();
  const { order, visibility } = useNavConfig();
  const [myToken, setMyToken] = useState<number | null>(null);

  useEffect(() => {
    setMyToken(readMyToken());
  }, []);

  // Admin can hide the whole dashboard (legacy home_dashboard_enabled).
  if (enabled.data === false) return null;

  const laundryModel = laundryCard(laundry.data?.readyThrough ?? null, myToken);
  const entries: DashboardEntry[] = [
    {
      key: "laundry",
      path: ROUTES.laundry,
      visibilityKey: "laundry",
      dotClass: "bg-cobalt-cta",
      model:
        laundry.isPending && !laundry.data
          ? { ...laundryModel, answer: "—", detail: "Checking the live counter…" }
          : laundryModel,
      stateText: refreshStateText(Boolean(laundry.data), laundry.isError),
      onRetry: laundry.isError ? () => void laundry.refetch() : undefined,
    },
    {
      key: "mess",
      path: ROUTES.mess,
      visibilityKey: "mess",
      dotClass: "bg-cobalt-success",
      model: mess.data ? mealCard(mess.data, ist) : unavailableModel("Next meal", ROUTES.mess),
      stateText: refreshStateText(Boolean(mess.data), mess.isError),
      onRetry: mess.isError ? () => void mess.refetch() : undefined,
    },
    {
      key: "bus",
      path: ROUTES.bus,
      visibilityKey: "bus",
      dotClass: "bg-cobalt-alert",
      model: bus.data ? busCard(bus.data, ist) : unavailableModel("Next bus", ROUTES.bus),
      stateText: refreshStateText(Boolean(bus.data), bus.isError),
      onRetry: bus.isError ? () => void bus.refetch() : undefined,
    },
  ];

  const visible = applyNavOrder(
    entries.filter((entry) => isSectionVisible(visibility, entry.visibilityKey)),
    order,
  );
  if (!visible.length) return null;

  return (
    <section aria-labelledby="dashboardTitle" className="mb-8 w-full max700:mb-6">
      <h2 id="dashboardTitle" className="sr-only">
        Today on campus
      </h2>
      <div className="grid w-full grid-cols-3 gap-4 max700:grid-cols-1 max700:gap-[var(--space-lg)]">
        {visible.map((entry) => (
          <DashboardCard key={entry.key} entry={entry} />
        ))}
      </div>
    </section>
  );
}
