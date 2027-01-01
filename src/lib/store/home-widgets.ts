import { create } from "zustand";
import { persist } from "zustand/middleware";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

/**
 * Personal Home dashboard widgets: which cards show and in what
 * order. Central registry below is the single source of widget ids
 * and labels; defaults are every widget shown in registry order
 * (the current Laundry / Mess / Bus order). Persisted to
 * localStorage only — this is a per-device preference, never
 * synced or counted publicly.
 *
 * Admin section visibility and nav_order still apply on top (see
 * dashboard-cards): a widget the admin hides stays hidden, and
 * until the user actually moves a card (`orderCustomised`), the
 * admin order is the order shown.
 */

export const HOME_WIDGETS_STORAGE_KEY = STORAGE_KEYS.homeWidgets;

export const HOME_WIDGETS = [
  { id: "laundry", label: "Laundry" },
  { id: "mess", label: "Mess" },
  { id: "bus", label: "Bus" },
] as const;

export type HomeWidgetId = (typeof HOME_WIDGETS)[number]["id"];

export const HOME_WIDGET_IDS: readonly HomeWidgetId[] = HOME_WIDGETS.map((widget) => widget.id);

const DEFAULT_ORDER: HomeWidgetId[] = [...HOME_WIDGET_IDS];
const DEFAULT_VISIBILITY: Record<HomeWidgetId, boolean> = {
  laundry: true,
  mess: true,
  bus: true,
};

function isHomeWidgetId(value: unknown): value is HomeWidgetId {
  return HOME_WIDGET_IDS.includes(value as HomeWidgetId);
}

/** Keep known ids once each, in stored order; append any missing. */
function sanitiseOrder(value: unknown): HomeWidgetId[] {
  const seen = new Set<HomeWidgetId>();
  const order: HomeWidgetId[] = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (isHomeWidgetId(id) && !seen.has(id)) {
        seen.add(id);
        order.push(id);
      }
    }
  }
  for (const id of DEFAULT_ORDER) {
    if (!seen.has(id)) order.push(id);
  }
  return order;
}

function sanitiseVisibility(value: unknown): Record<HomeWidgetId, boolean> {
  const visibility = { ...DEFAULT_VISIBILITY };
  if (value && typeof value === "object") {
    for (const id of HOME_WIDGET_IDS) {
      const stored = (value as Record<string, unknown>)[id];
      if (typeof stored === "boolean") visibility[id] = stored;
    }
  }
  return visibility;
}

interface HomeWidgetsState {
  order: HomeWidgetId[];
  visibility: Record<HomeWidgetId, boolean>;
  /** False until the user moves a card; admin nav_order rules until then. */
  orderCustomised: boolean;
  setVisible: (id: HomeWidgetId, visible: boolean) => void;
  /**
   * Move a widget one step within `within` (the widgets currently
   * offered, i.e. admin-visible), starting from `baseOrder` (the
   * full effective order on screen) so the first move materialises
   * exactly what the user sees instead of jumping to defaults.
   */
  move: (
    id: HomeWidgetId,
    direction: "up" | "down",
    baseOrder: readonly HomeWidgetId[],
    within: readonly HomeWidgetId[],
  ) => void;
  reset: () => void;
}

export const useHomeWidgets = create<HomeWidgetsState>()(
  persist(
    (set) => ({
      order: DEFAULT_ORDER,
      visibility: DEFAULT_VISIBILITY,
      orderCustomised: false,
      setVisible: (id, visible) => set((state) => ({ visibility: { ...state.visibility, [id]: visible } })),
      move: (id, direction, baseOrder, within) =>
        set(() => {
          const order = sanitiseOrder(baseOrder);
          const offered = order.filter((entry) => within.includes(entry));
          const index = offered.indexOf(id);
          const neighbour = offered[index + (direction === "up" ? -1 : 1)];
          if (index === -1 || !neighbour) return {};
          const from = order.indexOf(id);
          const to = order.indexOf(neighbour);
          [order[from], order[to]] = [order[to], order[from]];
          return { order, orderCustomised: true };
        }),
      reset: () => set({ order: DEFAULT_ORDER, visibility: DEFAULT_VISIBILITY, orderCustomised: false }),
    }),
    {
      name: HOME_WIDGETS_STORAGE_KEY,
      // Rehydrate after mount (dashboard-cards) so the first client
      // render matches the server's all-shown default order.
      skipHydration: true,
      partialize: (state) => ({
        order: state.order,
        visibility: state.visibility,
        orderCustomised: state.orderCustomised,
      }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<HomeWidgetsState>;
        return {
          ...current,
          order: sanitiseOrder(stored.order),
          visibility: sanitiseVisibility(stored.visibility),
          orderCustomised: stored.orderCustomised === true,
        };
      },
    },
  ),
);
