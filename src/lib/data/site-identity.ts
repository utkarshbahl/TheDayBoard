"use client";

// Admin Site Identity (site_name / site_credit in site_settings),
// wired live: cached copy paints first, the DB value confirms and
// is broadcast so shell brand/footer (and document title) follow
// an Admin edit without a redeploy. Defaults are the central SITE
// identity; an empty credit stays empty (Admin cleared it).
import { useEffect, useState } from "react";
import { SITE } from "@/lib/config/site";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "./central-keys";

export interface SiteIdentity {
  name: string;
  credit: string;
}

export const DEFAULT_SITE_IDENTITY: SiteIdentity = { name: SITE.name, credit: SITE.credit };
export const SITE_IDENTITY_EVENT = "dayboard:site-identity";

function normalize(raw: unknown): SiteIdentity {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = typeof source.name === "string" && source.name.trim() ? source.name.trim() : SITE.name;
  const credit = typeof source.credit === "string" ? source.credit.trim() : SITE.credit;
  return { name, credit };
}

function cachedIdentity(): SiteIdentity {
  try {
    return normalize(JSON.parse(localStorage.getItem(STORAGE_KEYS.siteIdentityCache) || "null"));
  } catch {
    return DEFAULT_SITE_IDENTITY;
  }
}

let current: SiteIdentity | null = null;

export function applySiteIdentity(identity: SiteIdentity): SiteIdentity {
  const next = normalize(identity);
  current = next;
  try {
    localStorage.setItem(STORAGE_KEYS.siteIdentityCache, JSON.stringify(next));
  } catch {
    /* cache best-effort */
  }
  document.documentElement.dataset.siteName = next.name;
  document.documentElement.dataset.siteCredit = next.credit;
  // Keep the page title's site suffix in step without clobbering
  // the page part ("Laundry | TheDayBoard" -> "Laundry | NewName").
  if (document.title.includes(" | ")) {
    document.title = `${document.title.split(" | ")[0]} | ${next.name}`;
  } else if (document.title === SITE.name || document.title === "") {
    document.title = next.name;
  }
  window.dispatchEvent(new CustomEvent<SiteIdentity>(SITE_IDENTITY_EVENT, { detail: next }));
  return next;
}

export async function loadSiteIdentity(): Promise<SiteIdentity> {
  const supabase = await getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("site_settings")
    .select("key, value")
    .in("key", [SITE_SETTING_KEYS.siteName, SITE_SETTING_KEYS.siteCredit]);
  if (error) throw error;
  const values = Object.fromEntries((data ?? []).map((row) => [row.key, row.value]));
  return applySiteIdentity({
    name: values[SITE_SETTING_KEYS.siteName] ?? SITE.name,
    // Missing row = never edited = central credit; empty string =
    // Admin cleared it on purpose.
    credit: values[SITE_SETTING_KEYS.siteCredit] ?? SITE.credit,
  });
}

/** Live site name/credit for shell brand + footer. */
export function useSiteIdentity(): SiteIdentity {
  const [identity, setIdentity] = useState<SiteIdentity>(DEFAULT_SITE_IDENTITY);
  useEffect(() => {
    setIdentity(current ?? cachedIdentity());
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<SiteIdentity>).detail;
      if (detail) setIdentity(normalize(detail));
    };
    window.addEventListener(SITE_IDENTITY_EVENT, onChange);
    void loadSiteIdentity()
      .then(setIdentity)
      .catch(() => {});
    return () => window.removeEventListener(SITE_IDENTITY_EVENT, onChange);
  }, []);
  return identity;
}

/** Mount once (Providers): apply cached identity, then live value. */
export function SiteIdentitySync() {
  useEffect(() => {
    applySiteIdentity(cachedIdentity());
    void loadSiteIdentity().catch(() => {});
  }, []);
  return null;
}
