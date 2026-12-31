import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompleteProfile } from "@/components/auth/complete-profile";
import { API_ROUTES } from "@/lib/config/routes";
import { isPublicPath, isRemovedPath, safeNextPath } from "@/lib/supabase/paths";
import {
  BRANCHES,
  completeProfileSchema,
  getBatchYears,
  needsProfileCompletion,
} from "@/lib/supabase/profile";

// Mocked Supabase browser client: records the user_profiles update the
// form performs. No network anywhere in this file.
const { updateEq, updateSelect, fromMock, updateMock } = vi.hoisted(() => ({
  updateEq: vi.fn(),
  updateSelect: vi.fn(),
  fromMock: vi.fn(),
  updateMock: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: vi.fn(async () => ({ from: fromMock })),
  useSupabaseClient: () => null,
}));

function mockProfileUpdate(result: { data: unknown; error: unknown }) {
  updateEq.mockReturnValue({
    select: updateSelect.mockReturnValue({
      maybeSingle: vi.fn(async () => result),
    }),
  });
  fromMock.mockReturnValue({
    update: updateMock.mockReturnValue({ eq: updateEq }),
    upsert: vi.fn(async () => ({ error: null })),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Radix Dialog/Select expect these in jsdom.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

describe("batch/branch schema", () => {
  it("offers the central branch list and batches current year back five", () => {
    expect(BRANCHES).toEqual(["CSE", "CCE", "ECE", "AI", "AI-DS", "MME", "DUAL CSE", "DUAL ECE"]);
    expect(getBatchYears(new Date("2026-12-31"))).toEqual([2026, 2025, 2024, 2023, 2022, 2021]);
  });

  it("accepts a valid batch and branch", () => {
    const year = String(getBatchYears()[0]);
    expect(completeProfileSchema.safeParse({ batch_year: year, branch: "CSE" }).success).toBe(true);
    expect(completeProfileSchema.safeParse({ batch_year: year, branch: "DUAL ECE" }).success).toBe(true);
  });

  it("rejects empty, out-of-range, and unknown values with pick messages", () => {
    const empty = completeProfileSchema.safeParse({ batch_year: "", branch: "" });
    expect(empty.success).toBe(false);
    if (!empty.success) {
      const messages = empty.error.issues.map((issue) => issue.message);
      expect(messages).toContain("Pick your batch.");
      expect(messages).toContain("Pick your branch.");
    }
    expect(completeProfileSchema.safeParse({ batch_year: "1999", branch: "CSE" }).success).toBe(false);
    const year = String(getBatchYears()[0]);
    expect(completeProfileSchema.safeParse({ batch_year: year, branch: "MECH" }).success).toBe(false);
  });

  it("needs completion whenever batch or branch is missing", () => {
    expect(needsProfileCompletion(null)).toBe(true);
    expect(needsProfileCompletion({ batch_year: 2026, branch: null })).toBe(true);
    expect(needsProfileCompletion({ batch_year: null, branch: "CSE" })).toBe(true);
    expect(needsProfileCompletion({ batch_year: 2026, branch: "CSE" })).toBe(false);
  });
});

describe("middleware public paths", () => {
  it("allows only the signed-out routes and static assets", () => {
    for (const path of [
      "/signin",
      "/auth/callback",
      "/api/site-config",
      "/api/app-icon",
      "/offline",
      "/manifest.webmanifest",
      "/sw.js",
      "/robots.txt",
      "/sitemap.xml",
      "/assets/thedayboard-logo-square.svg",
    ]) {
      expect(isPublicPath(path), path).toBe(true);
    }
    for (const path of ["/", "/laundry", "/profile", "/admin", "/api/firebase-data", "/jam"]) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });

  it("404s removed pages and any unregistered API path", () => {
    for (const path of ["/about", "/messages", "/people", "/split", "/api/unknown-endpoint"]) {
      expect(isRemovedPath(path), path).toBe(true);
    }
    for (const path of Object.values(API_ROUTES)) {
      expect(isRemovedPath(path), path).toBe(false);
    }
    expect(isRemovedPath("/laundry")).toBe(false);
  });

  it("sanitises post-sign-in destinations", () => {
    expect(safeNextPath("/laundry?x=1")).toBe("/laundry?x=1");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("/signin")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(undefined)).toBe("/");
  });
});

describe("CompleteProfile form", () => {
  it("shows validation errors and does not save when nothing is picked", async () => {
    const saveProfile = vi.fn(async () => {});
    render(<CompleteProfile open userId="user-1" saveProfile={saveProfile} />);
    expect(screen.getByText("Complete your profile")).toBeTruthy();
    expect(screen.getByText("Pick your batch and branch to enter TheDayBoard.")).toBeTruthy();
    // Non-cancellable: no close button is rendered.
    expect(screen.queryByRole("button", { name: /close/i })).toBeNull();

    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    await waitFor(() => {
      expect(screen.getByText("Pick your batch.")).toBeTruthy();
      expect(screen.getByText("Pick your branch.")).toBeTruthy();
    });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("saves batch_year/branch to user_profiles via Supabase and reports success", async () => {
    mockProfileUpdate({ data: { id: "user-1" }, error: null });
    const onSaved = vi.fn();
    const year = getBatchYears()[0];
    render(
      <CompleteProfile
        open
        userId="user-1"
        initialBatchYear={year}
        initialBranch="AI-DS"
        onSaved={onSaved}
      />,
    );
    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ batch_year: year, branch: "AI-DS" }));
    expect(fromMock).toHaveBeenCalledWith("user_profiles");
    expect(updateMock).toHaveBeenCalledWith({ batch_year: year, branch: "AI-DS" });
    expect(updateEq).toHaveBeenCalledWith("id", "user-1");
  });

  it("keeps the popup open with a visible error when saving fails", async () => {
    mockProfileUpdate({ data: null, error: new Error("boom") });
    const onSaved = vi.fn();
    const year = getBatchYears()[0];
    render(
      <CompleteProfile open userId="user-1" initialBatchYear={year} initialBranch="ECE" onSaved={onSaved} />,
    );
    fireEvent.submit(document.querySelector("form") as HTMLFormElement);
    await waitFor(() => {
      expect(screen.getByText("Could not save. Try again.")).toBeTruthy();
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText("Complete your profile")).toBeTruthy();
  });

  it("does not dismiss on Escape", async () => {
    render(<CompleteProfile open userId="user-1" saveProfile={vi.fn(async () => {})} />);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.getByText("Complete your profile")).toBeTruthy();
    });
  });
});
