import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { planReorderMoves } from "@/components/home/dashboard-cards";
import { formatCountdown, istSecondsOfDay, pickNextUp } from "@/components/home/next-up";
import { weatherGreeting } from "@/components/home/weather-bubble";
import { shouldShowInstall } from "@/components/shell/install-prompt";
import { pullState } from "@/components/shell/pull-to-refresh";
import { filterSearchEntries, QuickSearch, visibleSearchEntries } from "@/components/shell/quick-search";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ToastViewport } from "@/components/ui/toast";
import { formatUpdatedAge, offlineUpdatedText } from "@/lib/data/hooks";
import { sanitiseHomeCardSizes, sanitiseTextSize, usePrefs } from "@/lib/store/prefs";
import { pushToast, useToastStore } from "@/lib/store/toast";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  useToastStore.getState().clear();
  usePrefs.setState({
    theme: "dusk",
    resolvedTheme: "dusk",
    depth: true,
    textSize: "normal",
    highContrast: false,
    homeCardSizes: {},
    visits: 0,
    installDismissed: false,
  });
  delete document.documentElement.dataset.contrast;
  delete document.documentElement.dataset.textSize;
});

describe("updated-age helper", () => {
  const now = 1_700_000_000_000;
  it("formats just now / minutes / hours / days", () => {
    expect(formatUpdatedAge(now - 30_000, now)).toBe("updated just now");
    expect(formatUpdatedAge(now - 5 * 60_000, now)).toBe("updated 5 min ago");
    expect(formatUpdatedAge(now - 2 * 3_600_000, now)).toBe("updated 2h ago");
    expect(formatUpdatedAge(now - 3 * 86_400_000, now)).toBe("updated 3d ago");
  });
  it("returns null for placeholder / invalid / future stamps", () => {
    expect(formatUpdatedAge(0, now)).toBeNull();
    expect(formatUpdatedAge(Number.NaN, now)).toBeNull();
    expect(formatUpdatedAge(now + 60_000, now)).toBeNull();
  });
  it("offline line carries the age, or saved-data fallback", () => {
    expect(offlineUpdatedText(now - 5 * 60_000, { online: false, now })).toBe("Offline · updated 5 min ago");
    expect(offlineUpdatedText(0, { online: false, now })).toBe("Offline · saved data");
    expect(offlineUpdatedText(now - 60_000, { online: true, now })).toBe(
      "Couldn't refresh · updated 1 min ago",
    );
  });
});

describe("quick search entries", () => {
  it("hides admin-hidden sections and gates Admin/Staff by role", () => {
    const titles = visibleSearchEntries({ games: false }, null).map((entry) => entry.title);
    expect(titles).not.toContain("Games");
    expect(titles).not.toContain("Admin console");
    expect(titles).not.toContain("Staff Desk");
    expect(visibleSearchEntries({}, "admin").map((e) => e.title)).toContain("Admin console");
    const staff = visibleSearchEntries({}, "laundry_staff").map((e) => e.title);
    expect(staff).toContain("Staff Desk");
    expect(staff).not.toContain("Admin console");
  });
  it("ranks title prefix above subtitle matches", () => {
    const entries = visibleSearchEntries({}, null);
    const results = filterSearchEntries(entries, "bus");
    expect(results[0].title).toMatch(/bus/i);
    expect(filterSearchEntries(entries, "zzzz")).toEqual([]);
    expect(filterSearchEntries(entries, "")).toEqual(entries);
  });
  it("Ctrl+K opens, typing filters, Enter navigates", async () => {
    render(<QuickSearch />);
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const input = await screen.findByPlaceholderText("Search pages…");
    fireEvent.change(input, { target: { value: "mess" } });
    expect(screen.getByRole("option", { name: /Mess/ })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/mess-menu");
  });
  it("button opens and empty state shows for no matches", async () => {
    render(<QuickSearch />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const input = await screen.findByPlaceholderText("Search pages…");
    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });
});

describe("next-up countdown", () => {
  it("formats live countdowns", () => {
    expect(formatCountdown(0)).toBe("now");
    expect(formatCountdown(-5)).toBe("now");
    expect(formatCountdown(45)).toBe("in 45s");
    expect(formatCountdown(12 * 60 + 5)).toBe("in 12m 05s");
    expect(formatCountdown(3600 + 5 * 60)).toBe("in 1h 05m");
  });
  it("picks the soonest candidate", () => {
    const meal = {
      kind: "meal" as const,
      title: "Lunch starts",
      detail: "",
      href: "/mess-menu",
      targetMinute: 800,
      waitMinutes: 40,
    };
    const bus = {
      kind: "bus" as const,
      title: "Bus",
      detail: "",
      href: "/bus-timings",
      targetMinute: 770,
      waitMinutes: 10,
    };
    expect(pickNextUp([meal, bus])?.kind).toBe("bus");
    expect(pickNextUp([])).toBeNull();
  });
  it("IST seconds-of-day uses the fixed +5:30 offset", () => {
    // 00:00 UTC = 05:30 IST.
    expect(istSecondsOfDay(new Date("2027-01-01T00:00:00Z"))).toBe(5 * 3600 + 30 * 60);
  });
});

describe("weather greeting", () => {
  const base = { temp: 24, feels: 24, humidity: 40, wind: 5, code: 0, label: "Clear" };
  it("falls back to the legacy line without weather", () => {
    expect(weatherGreeting(9, null)).toBe("Everything on campus, right now.");
  });
  it("combines daypart, condition and temperature", () => {
    expect(weatherGreeting(9, base)).toBe("Good morning — clear and 24°C on campus.");
    expect(weatherGreeting(20, { ...base, code: 61, label: "Light rain" })).toContain("umbrella");
    expect(weatherGreeting(14, { ...base, temp: 41 })).toContain("hydrated");
  });
});

describe("home card reorder planning", () => {
  it("expresses a drag reorder as neighbour swaps", () => {
    const steps = planReorderMoves(
      ["laundry", "mess", "bus"],
      ["bus", "laundry", "mess"],
      ["laundry", "mess", "bus"],
    );
    expect(steps.map((s) => s.id)).toEqual(["bus", "bus"]);
    expect(steps.every((s) => s.direction === "up")).toBe(true);
  });
  it("no moves when order already matches", () => {
    expect(planReorderMoves(["mess", "bus"], ["mess", "bus"], ["mess", "bus"])).toEqual([]);
  });
});

describe("install prompt gate", () => {
  it("waits for a few visits and respects dismissal/standalone", () => {
    const base = { visits: 3, dismissed: false, standalone: false, hasPrompt: true, isIos: false };
    expect(shouldShowInstall(base)).toBe(true);
    expect(shouldShowInstall({ ...base, visits: 2 })).toBe(false);
    expect(shouldShowInstall({ ...base, dismissed: true })).toBe(false);
    expect(shouldShowInstall({ ...base, standalone: true })).toBe(false);
    expect(shouldShowInstall({ ...base, hasPrompt: false })).toBe(false);
    expect(shouldShowInstall({ ...base, hasPrompt: false, isIos: true })).toBe(true);
  });
});

describe("pull-to-refresh state", () => {
  it("applies resistance and a release threshold", () => {
    expect(pullState(0)).toEqual({ distance: 0, ready: false });
    expect(pullState(100).ready).toBe(false);
    expect(pullState(200).ready).toBe(true);
    expect(pullState(10_000).distance).toBeLessThanOrEqual(120);
  });
});

describe("toasts with undo", () => {
  it("action runs and dismisses; auto-dismisses after duration", async () => {
    const onUndo = vi.fn();
    render(<ToastViewport />);
    act(() => {
      pushToast({ title: "Card hidden", action: { label: "Undo", onClick: onUndo } });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledOnce();
    // Sonner exit animation keeps the node briefly (jsdom never fires
    // animationend); the store dismissal is the contract.
    expect(useToastStore.getState().toasts).toEqual([]);

    vi.useFakeTimers();
    try {
      act(() => {
        pushToast({ title: "Saved", durationMs: 1000 });
      });
      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(screen.getByText("Saved")).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(useToastStore.getState().toasts).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("accessibility prefs", () => {
  it("text size and contrast apply to <html>", () => {
    usePrefs.getState().setTextSize("large");
    expect(document.documentElement.dataset.textSize).toBe("large");
    usePrefs.getState().setHighContrast(true);
    expect(document.documentElement.dataset.contrast).toBe("high");
    usePrefs.getState().setHighContrast(false);
    expect(document.documentElement.dataset.contrast).toBeUndefined();
  });
  it("sanitisers drop invalid stored values", () => {
    expect(sanitiseTextSize("huge")).toBe("normal");
    expect(sanitiseTextSize("xlarge")).toBe("xlarge");
    expect(sanitiseHomeCardSizes({ mess: "wide", bus: "tall", x: 1 })).toEqual({ mess: "wide" });
    expect(sanitiseHomeCardSizes(null)).toEqual({});
  });
});

describe("central skeleton / empty state / bottom-sheet dialog", () => {
  it("skeleton is decorative and motion-safe", () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    const el = container.firstElementChild;
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el?.className).toContain("motion-reduce:animate-none");
  });
  it("empty state renders title, description and action", () => {
    render(
      <EmptyState
        title="Nothing here"
        description="Try again later."
        action={<button type="button">Retry</button>}
      />,
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
  it("dialog content is a bottom sheet on phones", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Sheet</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const content = screen.getByRole("dialog");
    expect(content.className).toContain("max700:bottom-0");
    expect(content.className).toContain("max700:rounded-b-none");
    expect(content.className).toContain("max700:w-full");
  });
});
