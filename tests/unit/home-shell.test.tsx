import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceGrid } from "@/components/home/service-grid";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { TopBar } from "@/components/shell/top-bar";
import {
  applyNavOrder,
  normalizeNavOrder,
  parseNavOrder,
  parseVisibilityRows,
  visibilityRows,
} from "@/lib/data/nav-config";
import { resolveGreetingName } from "@/lib/data/profile-identity";
import { weatherGlyph } from "@/lib/data/weather";
import { usePrefs } from "@/lib/store/prefs";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/data/profile-identity", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/data/profile-identity")>();
  return {
    ...original,
    useProfileIdentity: () => ({
      firstName: "Utkarsh",
      avatarUrl: "",
      initials: "UB",
      label: "Utkarsh Bahl (@utkarsh)",
      username: "utkarsh",
      email: "utkarsh@example.com",
    }),
  };
});

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme-enabled");
  usePrefs.setState({ theme: "dusk", resolvedTheme: "dusk", depth: true });
});

describe("nav order + visibility caches (legacy formats)", () => {
  it("parses the legacy comma nav_order and the JSON form", () => {
    expect(parseNavOrder("curriculum,laundry,/mess-menu.html")).toEqual([
      "/curriculum",
      "/laundry",
      "/mess-menu",
    ]);
    expect(parseNavOrder('["/bus-timings","/games"]')).toEqual(["/bus-timings", "/games"]);
    expect(parseNavOrder(null)).toEqual([]);
  });

  it("visibility is a legacy row array, round-tripped", () => {
    const rows = [
      { section_key: "games", is_public: false },
      { section_key: "laundry", is_public: true },
    ];
    expect(parseVisibilityRows(rows)).toEqual({ games: false, laundry: true });
    expect(visibilityRows({ games: false })).toEqual([{ section_key: "games", is_public: false }]);
    // Short-lived object cache still reads.
    expect(parseVisibilityRows({ games: false })).toEqual({ games: false });
  });

  it("applyNavOrder appends ordered entries after unorderable ones (legacy)", () => {
    const cards = ["/laundry", "/coding-leaderboard", "/listen", "/profile", "/games"].map((path) => ({
      path,
    }));
    expect(applyNavOrder(cards, ["/games", "/laundry"]).map((c) => c.path)).toEqual([
      "/coding-leaderboard",
      "/listen",
      "/profile",
      "/games",
      "/laundry",
    ]);
    expect(applyNavOrder(cards, []).map((c) => c.path)).toEqual(cards.map((c) => c.path));
  });

  it("normalizeNavOrder puts saved paths first, missing ones in default order (legacy)", () => {
    // Screenshot order is a full Admin customisation; a partial one
    // must not push unlisted sections ahead of the listed ones.
    expect(normalizeNavOrder(["/games", "/laundry"])).toEqual([
      "/games",
      "/laundry",
      "/mess-menu",
      "/bus-timings",
      "/curriculum",
      "/dates",
      "/placements",
      "/clubs",
      "/lost-found",
    ]);
    // Unknown/non-nav paths drop out; duplicates collapse.
    expect(normalizeNavOrder(["/coding-leaderboard", "/games", "/games"])[0]).toBe("/games");
    expect(normalizeNavOrder([])).toEqual([
      "/laundry",
      "/mess-menu",
      "/bus-timings",
      "/curriculum",
      "/dates",
      "/placements",
      "/clubs",
      "/lost-found",
      "/games",
    ]);
  });
});

describe("greeting fallback + weather glyphs", () => {
  it("display_name -> cached -> metadata -> @username -> email prefix", () => {
    const base = {
      displayName: "Display Name",
      cachedName: "Cached Name",
      metadataName: "Meta Name",
      username: "handle",
      email: "someone@example.com",
    };
    expect(resolveGreetingName(base)).toBe("Display Name");
    expect(resolveGreetingName({ ...base, displayName: "" })).toBe("Cached Name");
    expect(resolveGreetingName({ ...base, displayName: "", cachedName: "" })).toBe("Meta Name");
    expect(resolveGreetingName({ ...base, displayName: "", cachedName: "", metadataName: "" })).toBe(
      "@handle",
    );
    expect(resolveGreetingName({ email: "someone@example.com" })).toBe("someone");
    expect(resolveGreetingName({})).toBe("there");
  });

  it("uses legacy glyph icons", () => {
    expect(weatherGlyph(0)).toBe("○");
    expect(weatherGlyph(1)).toBe("◐");
    expect(weatherGlyph(2)).toBe("◑");
    expect(weatherGlyph(3)).toBe("●");
    expect(weatherGlyph(45)).toBe("≋");
    expect(weatherGlyph(999)).toBe("◌");
  });
});

describe("theme toggle", () => {
  it("moon/sun icon + nav-case label, hidden when theme_enabled=false", async () => {
    const { rerender } = render(<ThemeToggle />);
    const toggle = await screen.findByRole("button", { name: "Toggle theme" });
    expect(toggle).toHaveTextContent("Dark");
    expect(toggle.querySelector("svg")).not.toBeNull();
    expect(toggle.querySelector(".nav-case")).toHaveTextContent("Dark");
    document.documentElement.dataset.themeEnabled = "false";
    rerender(<ThemeToggle key="off" />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Toggle theme" })).toBeNull());
  });
});

describe("top bar", () => {
  it("profile before theme, campus pill opens the two-column menu, hidden sections absent", async () => {
    localStorage.setItem(
      "dayboard-section-visibility-v1",
      JSON.stringify([{ section_key: "games", is_public: false }]),
    );
    render(<TopBar />);
    const profile = await screen.findByRole("link", {
      name: "Profile for Utkarsh Bahl (@utkarsh)",
    });
    expect(profile).toHaveAttribute("title", "Edit profile (Utkarsh Bahl (@utkarsh))");
    const theme = screen.getByRole("button", { name: "Toggle theme" });
    expect(profile.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Games/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Campus menu" }));
    expect(screen.getByText("Menu")).toBeInTheDocument();
    // Scroll lock must sit on <html>, never body: body overflow
    // hidden un-sticks the sticky nav bar (it disappeared).
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).not.toBe("hidden");
    // Desktop link + menu row.
    expect(screen.getAllByRole("link", { name: /Laundry/ }).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: "Campus menu" }));
    expect(document.documentElement.style.overflow).toBe("");
  });
});

describe("service grid", () => {
  it("section cards grid, no pin/star buttons, shortcuts from legacy pins incl. dashboard cards", async () => {
    localStorage.setItem("dayboard-pinned-services", JSON.stringify(["/laundry", "/games"]));
    render(<ServiceGrid />);
    expect(await screen.findByText("Your shortcuts")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear all" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pin/i })).toBeNull();
    const panel = screen.getByRole("navigation", { name: "Pages" });
    expect(panel.className).toContain("gap-[var(--card-gap)]");
    expect(panel.className).toContain("min1001:grid-cols-3");
  });
});
