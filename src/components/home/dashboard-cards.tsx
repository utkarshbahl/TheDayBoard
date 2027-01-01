"use client";

// Answer-biggest dashboard cards (legacy campus dashboard): laundry
// token, next meal, next bus. Coloured 8px dot + xs label, answer
// 18.8px, detail 11.3px unclamped, p16 radius28. Admin nav_order
// reorders the cards and section visibility hides them, exactly as
// legacy applyNavigationOrder / section-visibility did; the user's
// own persisted show/hide + order (lib/store/home-widgets) applies
// on top via the Customise dialog. No full
// menu / next-three-buses section (removed). Refresh failures keep
// the old answer + Retry.
import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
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
import { HOME_WIDGETS, type HomeWidgetId, useHomeWidgets } from "@/lib/store/home-widgets";
import { cn } from "@/lib/utils";
import { refreshStateText, StateLine } from "./state-line";

interface DashboardEntry {
  key: HomeWidgetId;
  path: string;
  visibilityKey: string;
  dotClass: string;
  model: HomeCardModel;
  stateText: string | null;
  onRetry?: () => void;
}

// Legacy initial card copy while the first live read is in flight —
// never flash "Unavailable" before the request has even failed.
function checkingModel(label: string, detail: string, href: string): HomeCardModel {
  return { label, answer: "Checking...", detail, urgent: null, href };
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
        "glass relative flex min-w-0 flex-col rounded-[var(--radius)] p-[var(--card-pad)] transition-[border-color,box-shadow,transform] duration-[var(--motion-fast)] hover:-translate-y-0.5 hover:shadow-depth-hover max700:p-[var(--card-pad-mobile)]",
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

/**
 * Small Customise control + central Dialog (blurred scrim, scroll
 * locked by Radix). Rows are the admin-visible widgets in their
 * effective order; switches and move buttons write the persisted
 * home-widgets store, so Home updates behind the dialog live.
 */
function CustomiseHome({
  effectiveOrder,
  offered,
}: {
  effectiveOrder: HomeWidgetId[];
  offered: HomeWidgetId[];
}) {
  const visibility = useHomeWidgets((state) => state.visibility);
  const setVisible = useHomeWidgets((state) => state.setVisible);
  const move = useHomeWidgets((state) => state.move);
  const reset = useHomeWidgets((state) => state.reset);
  const labelOf = (id: HomeWidgetId) => HOME_WIDGETS.find((widget) => widget.id === id)?.label ?? id;

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="text-[length:var(--type-meta)] text-cobalt-muted"
        >
          <SlidersHorizontal aria-hidden />
          Customise
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Customise Home</DialogTitle>
          <DialogDescription>Choose which cards show on Home and the order they appear in.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {offered.map((id, index) => (
            <li
              key={id}
              className="flex items-center gap-2 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2 shadow-depth-inner"
            >
              <span className="min-w-0 flex-1 truncate font-extrabold">{labelOf(id)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move ${labelOf(id)} up`}
                disabled={index === 0}
                onClick={() => move(id, "up", effectiveOrder, offered)}
              >
                <ChevronUp aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Move ${labelOf(id)} down`}
                disabled={index === offered.length - 1}
                onClick={() => move(id, "down", effectiveOrder, offered)}
              >
                <ChevronDown aria-hidden />
              </Button>
              <Switch
                aria-label={`Show ${labelOf(id)} card`}
                checked={visibility[id]}
                onCheckedChange={(checked) => setVisible(id, checked)}
              />
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" variant="secondary" className="flex-1" onClick={reset}>
            Reset
          </Button>
          <DialogClose asChild>
            <Button type="button" className="flex-1">
              Done
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DashboardCards() {
  const ist = useIstNow();
  const enabled = useHomeDashboardEnabled();
  const laundry = useLaundryStatus();
  const mess = useMessMenu();
  const bus = useBusSchedule();
  const { order, visibility } = useNavConfig();
  const widgetOrder = useHomeWidgets((state) => state.order);
  const widgetVisibility = useHomeWidgets((state) => state.visibility);
  const orderCustomised = useHomeWidgets((state) => state.orderCustomised);
  const [myToken, setMyToken] = useState<number | null>(null);

  useEffect(() => {
    setMyToken(readMyToken());
    // Persisted widget prefs load after mount (skipHydration), so
    // the first paint matches the server's default order.
    void useHomeWidgets.persist.rehydrate();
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
      model: mess.data
        ? mealCard(mess.data, ist)
        : mess.isPending
          ? checkingModel("Next meal", "Loading today's meal", ROUTES.mess)
          : unavailableModel("Next meal", ROUTES.mess),
      stateText: refreshStateText(Boolean(mess.data), mess.isError),
      onRetry: mess.isError ? () => void mess.refetch() : undefined,
    },
    {
      key: "bus",
      path: ROUTES.bus,
      visibilityKey: "bus",
      dotClass: "bg-cobalt-alert",
      model: bus.data
        ? busCard(bus.data, ist)
        : bus.isPending
          ? checkingModel("Next bus", "Loading departures", ROUTES.bus)
          : unavailableModel("Next bus", ROUTES.bus),
      stateText: refreshStateText(Boolean(bus.data), bus.isError),
      onRetry: bus.isError ? () => void bus.refetch() : undefined,
    },
  ];

  // Effective order: admin nav_order until the user moves a card,
  // then their persisted order. Admin section visibility always
  // gates; the user's own show/hide applies on top of it.
  const adminOrdered = applyNavOrder(entries, order);
  const effective = orderCustomised
    ? [...adminOrdered].sort((a, b) => widgetOrder.indexOf(a.key) - widgetOrder.indexOf(b.key))
    : adminOrdered;
  const offered = effective.filter((entry) => isSectionVisible(visibility, entry.visibilityKey));
  // Admin hid every card: nothing to show or customise.
  if (!offered.length) return null;
  const visible = offered.filter((entry) => widgetVisibility[entry.key]);

  return (
    <section aria-labelledby="dashboardTitle" className="mb-8 w-full max700:mb-6">
      <div className="mb-2 flex items-center justify-end">
        <h2 id="dashboardTitle" className="sr-only">
          Today on campus
        </h2>
        <CustomiseHome
          effectiveOrder={effective.map((entry) => entry.key)}
          offered={offered.map((entry) => entry.key)}
        />
      </div>
      {visible.length ? (
        <div className="grid w-full grid-cols-3 gap-4 max700:grid-cols-1 max700:gap-[var(--space-lg)]">
          {visible.map((entry) => (
            <DashboardCard key={entry.key} entry={entry} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
