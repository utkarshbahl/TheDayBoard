import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PWA } from "@/lib/config/pwa";
import { ROUTES } from "@/lib/config/routes";
import { SITE } from "@/lib/config/site";
import { STORAGE_KEYS } from "@/lib/data/central-keys";
import type { JamRoom } from "@/lib/data/jam";
import { clearJamPlayerSession, useJamPlayerStore } from "@/lib/store/jam-player";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Jam persistent player lifecycle", () => {
  it("clearJamPlayerSession stops playback and drops the saved room", () => {
    sessionStorage.setItem(STORAGE_KEYS.jamRoom, "123456");
    sessionStorage.setItem(STORAGE_KEYS.jamRoomState, "{}");
    useJamPlayerStore.getState().publishRoom({ code: "123456" } as JamRoom);
    clearJamPlayerSession();
    expect(useJamPlayerStore.getState().room).toBeNull();
    expect(sessionStorage.getItem(STORAGE_KEYS.jamRoom)).toBeNull();
    expect(sessionStorage.getItem(STORAGE_KEYS.jamRoomState)).toBeNull();
  });

  it("handy bar clears the player when the room is gone or disabled", () => {
    const bar = read("src/components/shell/jam-handy-bar.tsx");
    expect(bar).toContain("useJamPlayerStore.getState().clear()");
    expect(bar).toContain("if (!flags.miniPlayer)");
  });

  it("host hides instead of floating at a stale rectangle", () => {
    const host = read("src/components/shell/jam-player-host.tsx");
    expect(host).toContain("if (!next || !prev) return next;");
    expect(host).not.toContain("next ?? prev");
  });

  it("sign-out clears the Jam session (profile and staff)", () => {
    expect(read("src/lib/data/profile.ts")).toContain("clearJamPlayerSession()");
    expect(read("src/lib/data/staff.ts")).toContain("clearJamPlayerSession()");
  });

  it("games hub has no card tilt (removed sitewide)", () => {
    expect(read("src/components/games/games-page.tsx").toLowerCase()).not.toContain("tilt");
  });
});

describe("Google redirect handoff", () => {
  it("cookie name is centralised and set Secure on https", () => {
    const button = read("src/components/auth/google-signin-button.tsx");
    const callback = read("src/app/auth/callback/route.ts");
    expect(button).toContain("STORAGE_KEYS.authNextCookie");
    expect(button).toContain('"; Secure"');
    expect(button).not.toContain("thedayboard-auth-next=");
    expect(callback).toContain("STORAGE_KEYS.authNextCookie");
    expect(callback).not.toContain('"thedayboard-auth-next"');
  });

  it("redirectTo stays the plain origin callback (allowlist-safe)", () => {
    const button = read("src/components/auth/google-signin-button.tsx");
    expect(button).toContain("window.location.origin");
    expect(button).toContain("ROUTES.authCallback");
    expect(button).not.toContain("?next=");
  });
});

describe("Offline / PWA truth", () => {
  it("service worker caches every page the offline page links to", () => {
    expect(PWA.offlinePages).toEqual([
      ROUTES.home,
      ROUTES.mess,
      ROUTES.bus,
      ROUTES.curriculum,
      ROUTES.laundry,
      ROUTES.offline,
    ]);
    const sw = read("src/app/sw.ts");
    expect(sw).toContain("PWA.offlinePages");
    // Cache/push literals live once in the central PWA config; the
    // worker and the sign-out purge must not re-hardcode them.
    expect(sw).not.toContain("thedayboard-pages-");
    expect(sw).not.toContain("fonts.gstatic.com");
    const purge = read("src/lib/purge-caches.ts");
    expect(purge).toContain("PWA.personalCachePrefixes");
    expect(purge).not.toContain("thedayboard-pages-");
    expect(PWA.push.defaultTitle).toBe(SITE.name);
    // Online navigations never serve stale HTML: no network timeout
    // on the pages cache (old page for seconds, then updated).
    expect("networkTimeoutSeconds" in PWA.pagesCache).toBe(false);
    expect(read("src/app/sw.ts")).not.toContain("pagesCache.networkTimeoutSeconds");
  });

  it("PWA updates defer reload while Jam plays or the user composes", () => {
    const pwa = read("src/components/shell/pwa-updates.tsx");
    expect(pwa).toContain("controllerchange");
    expect(pwa).toContain("useJamPlayerStore.getState().room");
    expect(pwa).toContain("Offline · saved data");
  });
});
