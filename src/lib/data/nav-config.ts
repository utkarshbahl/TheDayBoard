"use client";

// Live top-nav order + section visibility (legacy site-navigation.js +
// section-visibility.js): Admin nav_order setting reorders the bar
// (live site shows Academics first), site_section_visibility hides
// sections. Cached copies paint first, then live values confirm.
import { useEffect, useState } from "react";
import { NAV_ITEMS, type Section } from "@/lib/config/site";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const NAV_ORDER_CACHE = "dayboard-nav-order-v1";
const VISIBILITY_CACHE = "dayboard-section-visibility-v1";

function orderItems(paths: string[]): Section[] {
  const byPath = new Map(NAV_ITEMS.map((item) => [item.path, item]));
  const ordered = paths
    .map((path) => byPath.get(path))
    .filter((item): item is Section => item !== undefined);
  const rest = NAV_ITEMS.filter((item) => !paths.includes(item.path));
  return [...ordered, ...rest];
}

function parseOrder(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((p): p is string => typeof p === "string");
  } catch {
    /* comma list below */
  }
  return value
    .split(",")
    .map((item) => `/${item.trim().replace(/^\//, "").replace(/\.html$/, "")}`)
    .filter((path) => path.length > 1);
}

function cachedItems(): Section[] {
  try {
    const order = parseOrder(localStorage.getItem(NAV_ORDER_CACHE));
    const visibility = JSON.parse(localStorage.getItem(VISIBILITY_CACHE) || "null") as Record<
      string,
      boolean
    > | null;
    return orderItems(order).filter(
      (item) => !item.visibilityKey || visibility?.[item.visibilityKey] !== false,
    );
  } catch {
    return [...NAV_ITEMS];
  }
}

export function useNavItems(): Section[] {
  const [items, setItems] = useState<Section[]>([...NAV_ITEMS]);
  useEffect(() => {
    setItems(cachedItems());
    let cancelled = false;
    (async () => {
      try {
        const supabase = await getSupabaseBrowserClient();
        const [orderResult, visibilityResult] = await Promise.all([
          supabase.from("site_settings").select("value").eq("key", "nav_order").maybeSingle(),
          supabase.from("site_section_visibility").select("section_key, is_public"),
        ]);
        if (cancelled) return;
        const order = parseOrder(
          typeof orderResult.data?.value === "string" ? orderResult.data.value : null,
        );
        const visibility = new Map<string, boolean>(
          (visibilityResult.data ?? []).map((row) => [row.section_key, row.is_public]),
        );
        try {
          localStorage.setItem(NAV_ORDER_CACHE, JSON.stringify(order));
          localStorage.setItem(VISIBILITY_CACHE, JSON.stringify(Object.fromEntries(visibility)));
        } catch {
          /* cache best-effort */
        }
        setItems(
          orderItems(order).filter(
            (item) => !item.visibilityKey || visibility.get(item.visibilityKey) !== false,
          ),
        );
      } catch {
        /* cached/default order stays */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return items;
}
