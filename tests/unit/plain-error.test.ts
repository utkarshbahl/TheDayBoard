import { describe, expect, it } from "vitest";
import { plainError } from "@/lib/data/plain-error";

describe("plainError", () => {
  it("passes plain sentences through", () => {
    expect(plainError(new Error("That room is full."), "Fallback.")).toBe("That room is full.");
    expect(plainError({ message: "Try again in a minute." }, "Fallback.")).toBe("Try again in a minute.");
  });

  it("hides internal wording behind the fallback", () => {
    for (const raw of [
      "duplicate key value violates unique constraint",
      "Failed to fetch",
      "JWT expired",
      'relation "jam_rooms" does not exist',
      "PostgREST error: column code does not exist",
    ]) {
      expect(plainError(new Error(raw), "Fallback.")).toBe("Fallback.");
    }
  });

  it("falls back on empty or non-error values", () => {
    expect(plainError(null, "Fallback.")).toBe("Fallback.");
    expect(plainError(new Error("  "), "Fallback.")).toBe("Fallback.");
    expect(plainError("boom", "Fallback.")).toBe("Fallback.");
  });
});
