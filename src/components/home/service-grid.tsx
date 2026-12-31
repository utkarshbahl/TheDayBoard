"use client";

// Service cards grid from the central registry (HOME_CARDS) plus the
// pinned "Your shortcuts" row (legacy home-search.js: star to pin,
// max 5, same localStorage key so pins survive the migration).
import { Star } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { HOME_CARDS } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data";
import { cn } from "@/lib/utils";

const PINNED_MAX = 5; // legacy LIMITS.pinnedServicesMax

function readPinned(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.pinnedServices) || "[]");
    return Array.isArray(stored) ? stored.filter((path): path is string => typeof path === "string") : [];
  } catch {
    return [];
  }
}

export function ServiceGrid() {
  const [pinned, setPinned] = useState<string[]>([]);

  useEffect(() => {
    setPinned(readPinned());
  }, []);

  function togglePin(path: string) {
    setPinned((current) => {
      const next = current.includes(path)
        ? current.filter((item) => item !== path)
        : [...current, path].slice(-PINNED_MAX);
      try {
        localStorage.setItem(STORAGE_KEYS.pinnedServices, JSON.stringify(next));
      } catch {
        // Best-effort.
      }
      return next;
    });
  }

  function clearPinned() {
    setPinned([]);
    try {
      localStorage.setItem(STORAGE_KEYS.pinnedServices, "[]");
    } catch {
      // Best-effort.
    }
  }

  const pinnedCards = pinned
    .map((path) => HOME_CARDS.find((card) => card.path === path))
    .filter((card) => card !== undefined);

  return (
    <>
      {pinnedCards.length > 0 ? (
        <section aria-label="Your shortcuts" className="w-full">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              Your shortcuts
            </p>
            <button
              type="button"
              onClick={clearPinned}
              className="text-xs font-bold text-cobalt-muted hover:text-cobalt-text"
            >
              Clear all
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {pinnedCards.map((card) => (
              <Link
                key={card.path}
                href={card.path}
                className="glass inline-flex items-center gap-2 px-4 py-2 text-sm font-bold transition-shadow duration-150 hover:shadow-depth-hover"
              >
                <card.icon className="size-4 text-cobalt-cta" aria-hidden />
                {card.title}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <nav aria-label="Pages" className="grid w-full grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {HOME_CARDS.map((card) => {
          const isPinned = pinned.includes(card.path);
          return (
            <div
              key={card.id}
              className="glass relative min-w-0 transition-shadow duration-150 hover:shadow-depth-hover"
            >
              <Link href={card.path} className="flex h-full flex-col gap-1 p-4 pr-11 sm:p-5 sm:pr-12">
                <card.icon className="mb-1 size-5 text-cobalt-cta" aria-hidden />
                <strong className="text-[15px] leading-tight font-extrabold tracking-tight">
                  {card.title}
                </strong>
                <small className="text-[13px] leading-snug font-medium text-cobalt-muted">
                  {card.description}
                </small>
              </Link>
              <button
                type="button"
                onClick={() => togglePin(card.path)}
                aria-pressed={isPinned}
                aria-label={isPinned ? `Unpin ${card.title}` : `Pin ${card.title}`}
                className={cn(
                  "absolute top-3 right-3 flex size-8 items-center justify-center rounded-full transition-colors",
                  isPinned
                    ? "text-cobalt-cta"
                    : "text-cobalt-muted/60 hover:bg-cobalt-inner-hover hover:text-cobalt-text",
                )}
              >
                <Star className="size-4" fill={isPinned ? "currentColor" : "none"} aria-hidden />
              </button>
            </div>
          );
        })}
      </nav>
    </>
  );
}
