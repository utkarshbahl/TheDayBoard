import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_COLORS } from "@/lib/store/prefs";

// prefs.ts THEME_COLORS (browser chrome / PWA theme-color) must match
// the --cobalt-bg token for each theme in globals.css.
describe("theme colours", () => {
  it("prefs THEME_COLORS match globals.css --cobalt-bg", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const bgs = [...css.matchAll(/--cobalt-bg:\s*(#[0-9a-fA-F]{6});/g)].map((m) =>
      m[1].toLowerCase(),
    );
    expect(bgs).toContain(THEME_COLORS.light.toLowerCase());
    expect(bgs).toContain(THEME_COLORS.dusk.toLowerCase());
  });
});
