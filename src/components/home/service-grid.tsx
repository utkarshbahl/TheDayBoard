"use client";

// Home service grid + pinned shortcuts (legacy index.html,
// home-search.js, nav.js installHomeCards/applyNavigationOrder).
// The grid is ONE glass panel of borderless rows — no icons, no
// star/pin buttons. Admin nav_order reorders the rows and section
// visibility hides them. Pins survive from the legacy
// dayboard-pinned-services key and may reference dashboard cards
// (laundry/mess/bus) as well as service rows; Clear all is the
// only pin control, as on the legacy site.
import Link from "next/link";
import { useEffect, useState } from "react";
import { HOME_CARDS } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data";
import { applyNavOrder, isSectionVisible, useNavConfig } from "@/lib/data/nav-config";

interface Shortcut {
  path: string;
  title: string;
  visibilityKey?: string;
}

// Dashboard-card pins resolve even if the service row is renamed.
const DASHBOARD_SHORTCUTS: Shortcut[] = [
  { path: "/laundry", title: "Laundry token", visibilityKey: "laundry" },
  { path: "/mess-menu", title: "Next meal", visibilityKey: "mess" },
  { path: "/bus-timings", title: "Next bus", visibilityKey: "bus" },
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
    setPinned([]);
    try {
      localStorage.setItem(STORAGE_KEYS.pinnedServices, "[]");
    } catch {
      // Best-effort.
    }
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
        <section aria-label="Your shortcuts" className="glass mb-6 w-full rounded-[var(--radius)] px-5 py-[calc(18px*var(--spacing-scale,1))]">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-cobalt-badge" />
              Your shortcuts
            </p>
            <button
              type="button"
              onClick={clearPinned}
              className="rounded-full border border-border bg-[var(--glass-fill)] px-[calc(11px*var(--spacing-scale,1))] py-[calc(5px*var(--spacing-scale,1))] text-[0.64375rem] leading-none font-bold text-cobalt-muted transition-colors hover:border-cobalt-cta hover:text-cobalt-text"
            >
              Clear all
            </button>
          </div>
          <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-[calc(10px*var(--spacing-scale,1))]">
            {shortcuts.map((card) => (
              <Link
                key={card.path}
                href={card.path}
                className="block rounded-[var(--radius)] border border-border bg-[var(--glass-fill)] px-[calc(14px*var(--spacing-scale,1))] py-3 text-[0.7625rem] font-extrabold text-cobalt-text shadow-depth-inner transition-colors hover:border-cobalt-cta hover:text-cobalt-cta"
              >
                {card.title}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <nav
        aria-label="Pages"
        className="glass service-grid-panel mt-2 grid w-full grid-cols-2 gap-x-8 gap-y-0 rounded-[var(--radius)] px-[var(--corner-clearance)] py-2 max-[700px]:grid-cols-1 max-[700px]:py-1"
      >
        {cards.map((card) => (
          <Link
            key={card.id}
            href={card.path}
            className="group flex min-w-0 flex-col justify-center gap-1 border-b border-[var(--hairline)] px-0 py-4"
          >
            <strong className="text-[1rem] leading-[1.15] font-extrabold tracking-[-0.7px] break-words transition-colors duration-150 group-hover:text-cobalt-cta group-focus-visible:text-cobalt-cta">
              {card.title}
            </strong>
            <small className="text-[0.70625rem] leading-[1.4] font-medium break-words text-cobalt-muted">
              {card.description}
            </small>
          </Link>
        ))}
      </nav>
    </>
  );
}
