import { describe, expect, it } from "vitest";
import { SECTIONS } from "@/lib/config/site";
import { CLEARABLE_CACHE_KEYS, SITE_SETTING_KEYS, STORAGE_KEYS } from "@/lib/data/central-keys";
import {
  CUSTOMISATION_OPTIONS,
  normalizeCustomisation,
  normalizeWallpaperTheme,
} from "@/lib/data/customisation";
import { TRAFFIC_PAGE_PATHS } from "@/lib/data/presence";
import { pageAccessDecision, VISIBILITY_KEY_BY_PATH } from "@/lib/supabase/paths";

describe("Admin Page Access decision", () => {
  it("sign-in Required is the fail-closed default", () => {
    expect(pageAccessDecision({ pathname: "/laundry", signedIn: false, visibility: null })).toBe("signin");
    expect(pageAccessDecision({ pathname: "/laundry", signedIn: false, visibility: {} })).toBe("signin");
    expect(pageAccessDecision({ pathname: "/laundry", signedIn: false, visibility: { auth: false } })).toBe(
      "signin",
    );
    expect(pageAccessDecision({ pathname: "/", signedIn: false, visibility: { auth: false } })).toBe(
      "signin",
    );
  });

  it("sign-in Optional only when an Admin explicitly set it", () => {
    expect(pageAccessDecision({ pathname: "/laundry", signedIn: false, visibility: { auth: true } })).toBe(
      "allow",
    );
  });

  it("hidden sections are unavailable on direct URL, signed in or not", () => {
    const visibility = { auth: true, laundry: false };
    expect(pageAccessDecision({ pathname: "/laundry", signedIn: false, visibility })).toBe("unavailable");
    expect(pageAccessDecision({ pathname: "/laundry/", signedIn: true, visibility })).toBe("unavailable");
    expect(pageAccessDecision({ pathname: "/mess-menu", signedIn: true, visibility })).toBe("allow");
    // Home and Admin are never visibility-gated (Admin restores sections).
    expect(pageAccessDecision({ pathname: "/", signedIn: true, visibility })).toBe("allow");
    expect(pageAccessDecision({ pathname: "/admin", signedIn: true, visibility })).toBe("allow");
  });

  it("visibility map stays in step with the central section registry", () => {
    const fromRegistry = Object.fromEntries(
      SECTIONS.filter((s) => s.visibilityKey).map((s) => [s.path, s.visibilityKey]),
    );
    expect(VISIBILITY_KEY_BY_PATH).toEqual(fromRegistry);
  });

  it("traffic paths stay in step with the central section registry", () => {
    expect([...TRAFFIC_PAGE_PATHS].sort()).toEqual(
      SECTIONS.filter((s) => s.trackTraffic)
        .map((s) => s.path)
        .sort(),
    );
  });
});

describe("centralised keys and customisation", () => {
  it("storage keys are unique and clearable caches come from the registry", () => {
    const values = Object.values(STORAGE_KEYS);
    expect(new Set(values).size).toBe(values.length);
    for (const key of CLEARABLE_CACHE_KEYS) expect(values).toContain(key);
  });

  it("site setting keys are unique", () => {
    const values = Object.values(SITE_SETTING_KEYS);
    expect(new Set(values).size).toBe(values.length);
  });

  it("customisation normalisation only keeps known groups/options", () => {
    const normalized = normalizeCustomisation({ accent: "blue", glow: "bogus", nope: "x" });
    expect(normalized.accent).toBe("blue");
    expect(normalized.glow).toBe("default");
    expect("nope" in normalized).toBe(false);
    expect(Object.keys(normalized).sort()).toEqual(Object.keys(CUSTOMISATION_OPTIONS).sort());
    expect(normalizeWallpaperTheme("sage")).toBe("sage");
    expect(normalizeWallpaperTheme("personal")).toBe("doodle");
  });
});
