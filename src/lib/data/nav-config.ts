"use client";

// Live top-nav order + section visibility (legacy site-navigation.js +
// section-visibility.js + nav.js applyNavigationOrder): the Admin
// nav_order setting reorders the top bar, the home service grid and
// the dashboard cards; site_section_visibility hides sections in all
// three. Cached copies paint first, then live values confirm.
//
// Cache formats are the exact legacy ones so a device that ran the
// old site keeps its caches: nav order is a comma list under
// dayboard-nav-order-v1, visibility is a row array
// [{section_key, is_public}] under dayboard-section-visibility-v1.
import { useEffect, useState } from "react";
import { NAV_ITEMS, type Section } from "@/lib/config/site";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "./central-keys";

export const NAV_ORDER_CACHE_KEY = STORAGE_KEYS.navOrder;
export const SECTION_VISIBILITY_CACHE_KEY = STORAGE_KEYS.sectionVisibility;

export interface SectionVisibilityRow {
  section_key: string;
  is_public: boolean;
}

export interface NavConfig {
  /** Top-bar items: Admin order applied, hidden sections removed. */
  items: Section[];
  /** Admin nav_order paths, legacy-normalized (empty = default order). */
  order: string[];
  /** section_key -> is_public (absent key = public). */
  visibility: Record<string, boolean>;
}

/**
 * Legacy applyNavigationOrder semantics: entries named in the order
 * are appended in that sequence, so anything not orderable (Coding,
 * Jam, Profile on the home grid) keeps its registry place in front.
 * With no order saved, the registry order stands untouched.
 */
export function applyNavOrder<T extends { path: string }>(entries: readonly T[], order: string[]): T[] {
  if (!order.length) return [...entries];
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const ordered = order.map((path) => byPath.get(path)).filter((entry): entry is T => entry !== undefined);
  const orderedPaths = new Set(ordered.map((entry) => entry.path));
  const rest = entries.filter((entry) => !orderedPaths.has(entry.path));
  return [...rest, ...ordered];
}

export function parseNavOrder(value: string | null | undefined): string[] {
  if (!value) return [];
  let parts: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) parts = parsed;
  } catch {
    /* legacy comma list below */
  }
  if (!parts.length) parts = value.split(",");
  const paths = parts
    .filter((part): part is string => typeof part === "string")
    .map(
      (part) =>
        `/${part
          .trim()
          .replace(/^\/+/, "")
          .replace(/\.html$/, "")}`,
    )
    .filter((path) => path.length > 1);
  return [...new Set(paths)];
}

/** Visibility cache/DB rows -> map. Tolerates the short-lived object
 * cache format on read; writes always use the legacy row array. */
export function parseVisibilityRows(value: unknown): Record<string, boolean> {
  const visibility: Record<string, boolean> = {};
  if (Array.isArray(value)) {
    for (const row of value as Partial<SectionVisibilityRow>[]) {
      if (row && typeof row.section_key === "string" && typeof row.is_public === "boolean") {
        visibility[row.section_key] = row.is_public;
      }
    }
  } else if (value && typeof value === "object") {
    for (const [key, isPublic] of Object.entries(value as Record<string, unknown>)) {
      if (typeof isPublic === "boolean") visibility[key] = isPublic;
    }
  }
  return visibility;
}

export function visibilityRows(visibility: Record<string, boolean>): SectionVisibilityRow[] {
  return Object.entries(visibility).map(([section_key, is_public]) => ({
    section_key,
    is_public,
  }));
}

export function isSectionVisible(
  visibility: Record<string, boolean>,
  visibilityKey: string | undefined,
): boolean {
  return !visibilityKey || visibility[visibilityKey] !== false;
}

/**
 * Legacy normalizeNavigationOrder: saved entries that are real nav
 * paths come first in saved sequence, then every missing nav path
 * is appended in default registry order. A partial Admin order
 * therefore never pushes the unlisted sections in front of the
 * listed ones, and unknown paths (Coding/Jam/Profile) are dropped.
 */
export function normalizeNavOrder(order: string[]): string[] {
  const navPaths = NAV_ITEMS.map((item) => item.path);
  const saved = order.filter((path, index) => navPaths.includes(path) && order.indexOf(path) === index);
  return [...saved, ...navPaths.filter((path) => !saved.includes(path))];
}

function configFrom(order: string[], visibility: Record<string, boolean>): NavConfig {
  // No custom order: registry default stands (Laundry, Mess, Bus,
  // Academics, Dates, Placements, Clubs, Lost & Found, Games).
  const normalized = order.length ? normalizeNavOrder(order) : order;
  const items = applyNavOrder(NAV_ITEMS, normalized).filter((item) =>
    isSectionVisible(visibility, item.visibilityKey),
  );
  // A corrupt/stale hidden list must never blank the whole nav bar
  // (legacy site-navigation.js guard).
  return { items: items.length ? items : [...NAV_ITEMS], order: normalized, visibility };
}

function cachedConfig(): NavConfig {
  try {
    const order = parseNavOrder(localStorage.getItem(NAV_ORDER_CACHE_KEY));
    const visibility = parseVisibilityRows(
      JSON.parse(localStorage.getItem(SECTION_VISIBILITY_CACHE_KEY) || "null"),
    );
    return configFrom(order, visibility);
  } catch {
    return configFrom([], {});
  }
}

export function useNavConfig(): NavConfig {
  const [config, setConfig] = useState<NavConfig>(() => configFrom([], {}));
  useEffect(() => {
    setConfig(cachedConfig());
    let cancelled = false;
    (async () => {
      try {
        const supabase = await getSupabaseBrowserClient();
        const [orderResult, visibilityResult] = await Promise.all([
          supabase.from("site_settings").select("value").eq("key", SITE_SETTING_KEYS.navOrder).maybeSingle(),
          supabase.from("site_section_visibility").select("section_key, is_public"),
        ]);
        if (cancelled) return;
        const order = parseNavOrder(
          typeof orderResult.data?.value === "string" ? orderResult.data.value : null,
        );
        const visibility = parseVisibilityRows(visibilityResult.data ?? []);
        try {
          localStorage.setItem(NAV_ORDER_CACHE_KEY, order.join(","));
          localStorage.setItem(SECTION_VISIBILITY_CACHE_KEY, JSON.stringify(visibilityRows(visibility)));
        } catch {
          /* cache best-effort */
        }
        setConfig(configFrom(order, visibility));
      } catch {
        /* cached/default order stays */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return config;
}

export function useNavItems(): Section[] {
  return useNavConfig().items;
}
