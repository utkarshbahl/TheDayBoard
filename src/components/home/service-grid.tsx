"use client";

// Home service grid + pinned shortcuts (legacy index.html,
// home-search.js, nav.js installHomeCards/applyNavigationOrder).
// The grid is individual section cards (3/2/1 columns) — no icons, no
// star/pin buttons. Admin nav_order reorders the rows and section
// visibility hides them. Pins survive from the legacy
// dayboard-pinned-services key and may reference dashboard cards
// (laundry/mess/bus) as well as service rows; Clear all is the
// only pin control, as on the legacy site.
import Link from "next/link";
import { useEffect, useState } from "react";
import { ROUTES } from "@/lib/config/routes";
import { HOME_CARDS } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data";
import { applyNavOrder, isSectionVisible, useNavConfig } from "@/lib/data/nav-config";
import { pushToast } from "@/lib/store/toast";

interface Shortcut {
  path: string;
  title: string;
  visibilityKey?: string;
}

// Dashboard-card pins resolve even if the service row is renamed.
const DASHBOARD_SHORTCUTS: Shortcut[] = [
  { path: ROUTES.laundry, title: "Laundry token", visibilityKey: "laundry" },
  { path: ROUTES.mess, title: "Next meal", visibilityKey: "mess" },
  { path: ROUTES.bus, title: "Next bus", visibilityKey: "bus" },
];

function readPinned(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.pinnedServices) || "[]");
    return Array.isArray(stored) ? stored.filter((path): path is string => typeof path === "string") : [];
  } catch {
    return [];
  }
}

export function ServiceGrid() {
  const { order, visibility } = useNavConfig();
  const [pinned, setPinned] = useState<string[]>([]);

  useEffect(() => {
    setPinned(readPinned());
  }, []);

  function clearPinned() {
    const previous = pinned;
    setPinned([]);
    try {
      localStorage.setItem(STORAGE_KEYS.pinnedServices, "[]");
    } catch {
      // Best-effort.
    }
    pushToast({
      title: "Shortcuts cleared",
      action: {
        label: "Undo",
        onClick: () => {
          setPinned(previous);
          try {
            localStorage.setItem(STORAGE_KEYS.pinnedServices, JSON.stringify(previous));
          } catch {
            // Best-effort.
          }
        },
      },
    });
  }

  const shortcuts = pinned
    .map(
      (path) =>
        HOME_CARDS.find((card) => card.path === path) ??
        DASHBOARD_SHORTCUTS.find((card) => card.path === path),
    )
    .filter((card): card is Shortcut => card !== undefined)
    .filter((card) => isSectionVisible(visibility, card.visibilityKey));

  const cards = applyNavOrder(
    HOME_CARDS.filter((card) => isSectionVisible(visibility, card.visibilityKey)),
    order,
  );

  return (
    <>
      {shortcuts.length > 0 ? (
        <section
          aria-label="Your shortcuts"
          className="glass mb-6 w-full rounded-[var(--radius)] px-5 py-[var(--space-3xl)]"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
              Your shortcuts
            </p>
            <button
              type="button"
              onClick={clearPinned}
              className="inline-flex min-h-[var(--control-height)] items-center rounded-full border border-border bg-[image:var(--glass-fill)] px-[var(--space-2xl)] py-[var(--space-sm)] text-[length:var(--type-meta)] leading-none font-bold text-cobalt-muted transition-colors hover:border-cobalt-cta hover:text-cobalt-text"
            >
              Clear all
            </button>
          </div>
          <div className="mt-3 grid grid-cols-[var(--grid-service)] gap-[var(--space-md)]">
            {shortcuts.map((card) => (
              <Link
                key={card.path}
                href={card.path}
                className="flex min-h-[var(--control-height)] items-center rounded-[var(--radius)] border border-border bg-[image:var(--glass-fill)] px-[max(var(--corner-clearance),var(--space-xl))] py-[var(--space-sm)] text-[length:var(--type-small)] font-extrabold text-cobalt-text shadow-depth-inner transition-colors hover:border-cobalt-cta hover:text-cobalt-cta"
              >
                {card.title}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <nav
        aria-label="Pages"
        className="mt-2 grid w-full grid-cols-1 gap-[var(--card-gap)] min701:grid-cols-2 min1001:grid-cols-3"
      >
        {cards.map((card) => (
          <Link
            key={card.id}
            href={card.path}
            className="glass group flex min-w-0 flex-col justify-center gap-1 rounded-[var(--radius)] p-[var(--card-pad)] shadow-depth transition-[border-color,box-shadow,transform] duration-[var(--motion-fast)] hover:-translate-y-0.5 hover:border-cobalt-cta hover:shadow-depth-hover active:translate-y-0 max700:p-[var(--card-pad-mobile)]"
          >
            <strong className="text-[length:var(--type-body-lg)] leading-[var(--leading-snug)] font-extrabold tracking-[length:var(--tracking-tight)] break-words transition-colors duration-[var(--motion-fast)] group-hover:text-cobalt-cta group-focus-visible:text-cobalt-cta">
              {card.title}
            </strong>
            <small className="text-[length:var(--type-meta)] leading-[var(--leading-relaxed)] break-words text-cobalt-muted">
              {card.description}
            </small>
          </Link>
        ))}
      </nav>
    </>
  );
}
