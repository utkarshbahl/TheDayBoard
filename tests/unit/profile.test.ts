// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  getInitials,
  identityLabel,
  isSafeAvatarUrl,
  normalizeCodeforcesInput,
  profileFormSchema,
} from "@/lib/data/profile";
import { getBatchYears } from "@/lib/supabase/profile";

describe("profile identity", () => {
  it("single label is @username only, never the display name", () => {
    expect(identityLabel({ username: "Arjun.Sharma" })).toBe("@arjun.sharma");
    expect(identityLabel({ username: null })).toBe("Student");
    expect(identityLabel(null)).toBe("Student");
  });

  it("initials fall back name, username, email", () => {
    expect(getInitials("Arjun Sharma", "arjun", "a@b.c")).toBe("AS");
    expect(getInitials("", "arjun.sharma", "a@b.c")).toBe("AS");
    expect(getInitials("", null, "arjun@b.c")).toBe("AR");
  });

  it("avatar URLs are http(s) or inline images only", () => {
    expect(isSafeAvatarUrl("https://example.com/a.png")).toBe(true);
    expect(isSafeAvatarUrl("data:image/webp;base64,AAAA")).toBe(true);
    expect(isSafeAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeAvatarUrl("")).toBe(false);
  });
});

describe("codeforces handle", () => {
  it("accepts a bare handle, a profile link, and empty", () => {
    expect(normalizeCodeforcesInput("tourist")).toEqual({ valid: true, handle: "tourist" });
    expect(normalizeCodeforcesInput("codeforces.com/profile/tourist")).toEqual({
      valid: true,
      handle: "tourist",
    });
    expect(normalizeCodeforcesInput("https://www.codeforces.com/profile/tourist")).toEqual({
      valid: true,
      handle: "tourist",
    });
    expect(normalizeCodeforcesInput("  ")).toEqual({ valid: true, handle: "" });
  });

  it("rejects other hosts, paths and handles with spaces", () => {
    expect(normalizeCodeforcesInput("https://example.com/profile/tourist").valid).toBe(false);
    expect(normalizeCodeforcesInput("codeforces.com/contests").valid).toBe(false);
    expect(normalizeCodeforcesInput("two words").valid).toBe(false);
  });
});

describe("profile form schema", () => {
  const valid = {
    displayName: "  Arjun   Sharma ",
    batchYear: String(getBatchYears()[0]),
    branch: "CSE",
    codeforces: "",
  };

  it("accepts central batch/branch and normalises the name", () => {
    const parsed = profileFormSchema.parse(valid);
    expect(parsed.displayName).toBe("Arjun Sharma");
    expect(parsed.branch).toBe("CSE");
  });

  it("rejects out-of-range batch, unknown branch and bad handle", () => {
    expect(profileFormSchema.safeParse({ ...valid, batchYear: "2000" }).success).toBe(false);
    expect(profileFormSchema.safeParse({ ...valid, branch: "MECH" }).success).toBe(false);
    expect(profileFormSchema.safeParse({ ...valid, displayName: "A" }).success).toBe(false);
    expect(profileFormSchema.safeParse({ ...valid, codeforces: "two words" }).success).toBe(false);
  });
});
