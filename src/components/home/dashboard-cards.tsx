"use client";

import dynamic from "next/dynamic";

// dnd-kit loads only when Customise opens, not with Home.
const SortableList = dynamic(() => import("@/components/ui/sortable-list").then((m) => m.SortableList), {
  ssr: false,
}) as typeof import("@/components/ui/sortable-list").SortableList;

// Vaul drawer loads only when Customise is first opened.
const Drawer = dynamic(() => import("@/components/ui/drawer").then((m) => m.Drawer), { ssr: false });
const DrawerContent = dynamic(() => import("@/components/ui/drawer").then((m) => m.DrawerContent), {
  ssr: false,
});
const DrawerTitle = dynamic(() => import("@/components/ui/drawer").then((m) => m.DrawerTitle), {
  ssr: false,
});
const DrawerDescription = dynamic(() => import("@/components/ui/drawer").then((m) => m.DrawerDescription), {
  ssr: false,
});
const DrawerClose = dynamic(() => import("@/components/ui/drawer").then((m) => m.DrawerClose), {
  ssr: false,
});

// Answer-biggest dashboard cards (legacy campus dashboard): laundry
// token, next meal, next bus. Coloured 8px dot + xs label, answer
// 18.8px, detail 11.3px unclamped, p16 radius28. Admin nav_order
// reorders the cards and section visibility hides them, exactly as
// legacy applyNavigationOrder / section-visibility did; the user's
// own persisted show/hide + order (lib/store/home-widgets) applies
// on top via the Customise dialog. No full
// menu / next-three-buses section (removed). Refresh failures keep
// the old answer + Retry.
import { ChevronDown, ChevronUp, GripVertical, LayoutGrid, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CardSkeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ROUTES } from "@/lib/config/routes";
import {
  busCard,
  type HomeCardModel,
  laundryCard,
  mealCard,
  offlineUpdatedText,
  readMyToken,
  useBusSchedule,
  useHomeDashboardEnabled,
  useIstNow,
  useLaundryStatus,
  useMessMenu,
} from "@/lib/data";
import { applyNavOrder, isSectionVisible, useNavConfig } from "@/lib/data/nav-config";
import { HOME_WIDGETS, type HomeWidgetId, useHomeWidgets } from "@/lib/store/home-widgets";
import { usePrefs } from "@/lib/store/prefs";
import { pushToast } from "@/lib/store/toast";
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
  /** First load in flight with nothing cached: show the skeleton. */
  pending?: boolean;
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

function DashboardCard({ entry, wide }: { entry: DashboardEntry; wide?: boolean }) {
  const { model } = entry;
  return (
    <article
      className={cn(
        "glass relative flex min-w-0 flex-col rounded-[var(--radius)] p-[var(--card-pad)] transition-[border-color,box-shadow,transform] duration-[var(--motion-fast)] hover:-translate-y-0.5 hover:shadow-depth-hover motion-reduce:transform-none max700:p-[var(--card-pad-mobile)]",
        // Resized cards span two columns where the grid has room.
        wide && "min701:col-span-2",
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
      {entry.pending ? (
        <span role="status" aria-label={`Loading ${model.label}`}>
          <CardSkeleton className="mt-2" />
        </span>
      ) : (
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
      )}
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
  // Re-render on the live tick so the "updated X ago" age stays honest.
  useIstNow();
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOfflineCopy(new URL(window.location.href).searchParams.get("offline") === "1");
    setOnline(navigator.onLine);
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const failed = laundry.isError || mess.isError || bus.isError;
  // Oldest real update among the cards: the honest age of what is
  // on screen when live refresh is not getting through.
  const updatedAt = Math.min(
    ...[laundry.dataUpdatedAt, mess.dataUpdatedAt, bus.dataUpdatedAt].filter((at) => at > 0),
    Number.POSITIVE_INFINITY,
  );
  const text =
    !online || offlineCopy
      ? `${offlineUpdatedText(Number.isFinite(updatedAt) ? updatedAt : 0, { online: false })} · menus and timetables may be out of date.`
      : failed
        ? `${offlineUpdatedText(Number.isFinite(updatedAt) ? updatedAt : 0, { online: true })} · some live details are unavailable. Open a card to try again.`
        : "";
  if (!text) return null;
  return (
    <p role="status" aria-live="polite" className="text-[length:var(--type-meta)] text-cobalt-muted">
      {text}
    </p>
  );
}

/**
 * Plan the one-step move() calls that turn `current` into `target`
 * (both full effective orders; only `within` widgets are offered).
 * The home-widgets store exposes move/reset only, so drag reorder
 * is expressed as the same neighbour swaps the keyboard buttons
 * make — one persisted order, no second source of truth.
 */
export function planReorderMoves(
  current: readonly HomeWidgetId[],
  target: readonly HomeWidgetId[],
  within: readonly HomeWidgetId[],
): { id: HomeWidgetId; direction: "up" | "down"; baseOrder: HomeWidgetId[] }[] {
  const working = [...current];
  const steps: { id: HomeWidgetId; direction: "up" | "down"; baseOrder: HomeWidgetId[] }[] = [];
  const offeredTarget = target.filter((id) => within.includes(id));
  for (let index = 0; index < offeredTarget.length; index += 1) {
    const id = offeredTarget[index];
    let offered = working.filter((entry) => within.includes(entry));
    while (offered.indexOf(id) > index) {
      steps.push({ id, direction: "up", baseOrder: [...working] });
      const from = working.indexOf(id);
      const neighbour = offered[offered.indexOf(id) - 1];
      const to = working.indexOf(neighbour);
      [working[from], working[to]] = [working[to], working[from]];
      offered = working.filter((entry) => within.includes(entry));
    }
  }
  return steps;
}

/**
 * Small Customise control + Vaul drawer (drag-to-dismiss bottom
 * sheet, blurred scrim; Vaul chunk loads on first open only). Rows are the
 * admin-visible widgets in their effective order: drag handle
 * (dnd-kit via the central SortableList), keyboard move buttons,
 * wide/normal resize and show/hide switches all write the
 * persisted stores, so Home updates behind the dialog live.
 * Hiding or resetting offers Undo via toast.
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
  const sizes = usePrefs((state) => state.homeCardSizes);
  const setHomeCardSize = usePrefs((state) => state.setHomeCardSize);
  const resetHomeCardSizes = usePrefs((state) => state.resetHomeCardSizes);
  const [open, setOpen] = useState(false);
  const labelOf = (id: HomeWidgetId) => HOME_WIDGETS.find((widget) => widget.id === id)?.label ?? id;

  const applyOrder = (target: HomeWidgetId[]) => {
    for (const step of planReorderMoves(effectiveOrder, target, offered)) {
      move(step.id, step.direction, step.baseOrder, offered);
    }
  };

  const onToggleVisible = (id: HomeWidgetId, visible: boolean) => {
    setVisible(id, visible);
    if (!visible) {
      pushToast({
        title: `${labelOf(id)} card hidden`,
        action: { label: "Undo", onClick: () => setVisible(id, true) },
      });
    }
  };

  const onReset = () => {
    const previousOrder = [...effectiveOrder];
    const previousVisibility = { ...visibility };
    const previousSizes = { ...sizes };
    reset();
    resetHomeCardSizes();
    pushToast({
      title: "Home cards reset",
      action: {
        label: "Undo",
        onClick: () => {
          for (const id of offered) setVisible(id, previousVisibility[id]);
          for (const [id, size] of Object.entries(previousSizes)) setHomeCardSize(id, size);
          // Re-apply the previous order from the reset default.
          const current = useHomeWidgets.getState().order;
          for (const step of planReorderMoves(current, previousOrder, offered)) {
            move(step.id, step.direction, step.baseOrder, offered);
          }
        },
      },
    });
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="compact"
        className="text-[length:var(--type-meta)] text-cobalt-muted"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal aria-hidden />
        Customise
      </Button>
      {open ? (
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent>
            <div className="flex flex-col gap-1.5 text-left">
              <DrawerTitle className="text-lg leading-tight font-extrabold tracking-tight">
                Customise Home
              </DrawerTitle>
              <DrawerDescription className="text-sm text-muted-foreground">
                Drag cards into order, make one wide, or choose which cards show on Home.
              </DrawerDescription>
            </div>
            <SortableList
              items={offered.map((id) => ({ id }))}
              onReorder={(next) => applyOrder(next.map((item) => item.id))}
              className="flex flex-col gap-2"
            >
              {(item, index, row) => {
                const id = item.id;
                const wide = sizes[id] === "wide";
                return (
                  <li
                    ref={row.ref as React.Ref<HTMLLIElement>}
                    style={row.style}
                    className={cn(
                      "flex items-center gap-2 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-2 shadow-depth-inner",
                      row.isDragging && "border-cobalt-cta shadow-depth-raised",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`Drag to reorder ${labelOf(id)}`}
                      {...row.handleProps}
                      className="grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-full text-cobalt-muted transition-colors hover:text-cobalt-text active:cursor-grabbing"
                    >
                      <GripVertical aria-hidden className="size-[var(--dimension-icon-md)]" />
                    </button>
                    <span className="min-w-0 flex-1 truncate font-extrabold">{labelOf(id)}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="compact"
                      aria-label={
                        wide ? `Make ${labelOf(id)} card normal width` : `Make ${labelOf(id)} card wide`
                      }
                      aria-pressed={wide}
                      className={cn(
                        "text-[length:var(--type-meta)]",
                        wide ? "text-cobalt-cta" : "text-cobalt-muted",
                      )}
                      onClick={() => setHomeCardSize(id, wide ? "normal" : "wide")}
                    >
                      Wide
                    </Button>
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
                      onCheckedChange={(checked) => onToggleVisible(id, checked)}
                    />
                  </li>
                );
              }}
            </SortableList>
            <div className="flex flex-col-reverse gap-2 compact:flex-row compact:justify-end">
              <Button type="button" variant="secondary" className="flex-1" onClick={onReset}>
                Reset
              </Button>
              <DrawerClose asChild>
                <Button type="button" className="flex-1">
                  Done
                </Button>
              </DrawerClose>
            </div>
          </DrawerContent>
        </Drawer>
      ) : null}
    </>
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
  const setVisible = useHomeWidgets((state) => state.setVisible);
  const cardSizes = usePrefs((state) => state.homeCardSizes);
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
      pending: laundry.isPending && !laundry.data,
      stateText: laundry.isError
        ? offlineUpdatedText(laundry.dataUpdatedAt, {
            online: typeof navigator === "undefined" || navigator.onLine,
          })
        : refreshStateText(Boolean(laundry.data), laundry.isError),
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
      pending: mess.isPending && !mess.data,
      stateText: mess.isError
        ? offlineUpdatedText(mess.dataUpdatedAt, {
            online: typeof navigator === "undefined" || navigator.onLine,
          })
        : refreshStateText(Boolean(mess.data), mess.isError),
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
      pending: bus.isPending && !bus.data,
      stateText: bus.isError
        ? offlineUpdatedText(bus.dataUpdatedAt, {
            online: typeof navigator === "undefined" || navigator.onLine,
          })
        : refreshStateText(Boolean(bus.data), bus.isError),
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
        <div className="grid w-full grid-flow-dense grid-cols-3 gap-4 max700:grid-cols-1 max700:gap-[var(--space-lg)]">
          {visible.map((entry) => (
            <DashboardCard key={entry.key} entry={entry} wide={cardSizes[entry.key] === "wide"} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={LayoutGrid}
          title="All Home cards are hidden"
          description="Laundry, Mess and Bus cards are switched off. Show them again, or pick just the ones you want in Customise."
          action={
            <Button
              type="button"
              onClick={() => {
                for (const entry of offered) setVisible(entry.key, true);
              }}
            >
              Show all cards
            </Button>
          }
        />
      )}
    </section>
  );
}
