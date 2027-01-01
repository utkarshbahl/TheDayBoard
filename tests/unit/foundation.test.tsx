import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { DOCK_ITEMS, HOME_CARDS, NAV_ITEMS, SECTIONS } from "@/lib/config/site";
import { PREFS_STORAGE_KEY, usePrefs } from "@/lib/store/prefs";

function mockColorScheme(dark: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: dark && query.includes("dark"),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-depth");
  usePrefs.setState({ theme: "dusk", resolvedTheme: "dusk", depth: true });
  mockColorScheme(false);
});

describe("prefs store", () => {
  it("applies theme to html[data-theme] and persists it", () => {
    usePrefs.getState().setTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(usePrefs.getState().resolvedTheme).toBe("light");

    const persisted = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}");
    expect(persisted.state.theme).toBe("light");
  });

  it("toggles between light and dusk", () => {
    usePrefs.getState().setTheme("dusk");
    usePrefs.getState().toggleTheme();
    expect(document.documentElement.dataset.theme).toBe("light");
    usePrefs.getState().toggleTheme();
    expect(document.documentElement.dataset.theme).toBe("dusk");
  });

  it("resolves system theme from the OS scheme", () => {
    mockColorScheme(true);
    usePrefs.getState().setTheme("system");
    expect(document.documentElement.dataset.theme).toBe("dusk");

    mockColorScheme(false);
    usePrefs.getState().sync();
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("depth off sets html[data-depth=off] in either theme", () => {
    usePrefs.getState().setDepth(false);
    expect(document.documentElement.dataset.depth).toBe("off");

    usePrefs.getState().setTheme("light");
    expect(document.documentElement.dataset.depth).toBe("off");

    usePrefs.getState().toggleDepth();
    expect(document.documentElement.dataset.depth).toBe("on");
    const persisted = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? "{}");
    expect(persisted.state.depth).toBe(true);
  });
});

describe("site registry", () => {
  const REMOVED_PATHS = ["/messages", "/people", "/split", "/about", "/study"];

  it("contains no removed sections anywhere", () => {
    const allPaths = [
      ...SECTIONS.map((s) => s.path),
      ...NAV_ITEMS.map((s) => s.path),
      ...DOCK_ITEMS.map((s) => s.path),
      ...HOME_CARDS.map((c) => c.path),
    ];
    for (const removed of REMOVED_PATHS) {
      expect(allPaths).not.toContain(removed);
    }
  });

  it("dock is Home, Coding, Jam, Profile in order", () => {
    expect(DOCK_ITEMS.map((s) => s.label)).toEqual(["Home", "Coding", "Jam", "Profile"]);
    expect(DOCK_ITEMS.map((s) => s.path)).toEqual(["/", "/coding-leaderboard", "/listen", "/profile"]);
  });

  it("top nav has the nine orderable sections and never Sign in", () => {
    expect(NAV_ITEMS.map((s) => s.label)).toEqual([
      "Laundry",
      "Mess",
      "Bus",
      "Academics",
      "Dates",
      "Placements",
      "Clubs",
      "Lost & Found",
      "Games",
    ]);
    expect(NAV_ITEMS.map((s) => s.path)).not.toContain("/signin");
  });

  it("home cards cover every public section except Home, uncapped", () => {
    expect(HOME_CARDS).toHaveLength(12);
    expect(HOME_CARDS.map((c) => c.path)).not.toContain("/");
    expect(HOME_CARDS.every((c) => c.title && c.description)).toBe(true);
  });
});

describe("Button", () => {
  it("renders primary dark grey like everything, hover light blue (2027-01-01)", () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("data-variant", "primary");
    expect(button.className).toContain("glass-frost");
    expect(button.className).toContain("hover:text-[color:var(--button-hover-ink)]");
    expect(button.className).not.toContain("bg-cobalt-cta ");
    expect(button.className).toContain("min-h-[var(--control-height)]");
    expect(button.className).not.toContain("gradient");
  });

  it("renders secondary, ghost and translucent danger variants", () => {
    render(
      <>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Delete</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Secondary" })).toHaveAttribute("data-variant", "secondary");
    expect(screen.getByRole("button", { name: "Ghost" })).toHaveAttribute("data-variant", "ghost");
    const danger = screen.getByRole("button", { name: "Delete" });
    expect(danger).toHaveAttribute("data-variant", "danger");
    // Translucent red surface, never a solid fill.
    expect(danger.className).toContain("bg-danger-bg");
    expect(danger.className).not.toContain("bg-cobalt-error ");
  });

  it("accepts shadcn aliases and sizes, and fires clicks", () => {
    const onClick = vi.fn();
    render(
      <Button variant="destructive" size="lg" onClick={onClick}>
        Remove
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Remove" });
    expect(button).toHaveAttribute("data-variant", "danger");
    expect(button.className).toContain("min-h-[calc(var(--control-height)+var(--space-sm))]");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("renders as a link with asChild", () => {
    render(
      <Button asChild>
        <a href="/laundry">Laundry</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Laundry" });
    expect(link).toHaveAttribute("href", "/laundry");
    expect(link.className).toContain("glass-frost");
  });
});
