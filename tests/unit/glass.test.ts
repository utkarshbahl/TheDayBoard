import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const globals = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");

describe("frosted glass translucency", () => {
  it("keeps standard backdrop-filter (LightningCSS strips it if paired with -webkit-)", () => {
    expect(globals).toContain("backdrop-filter: var(--glass-blur);");
    expect(globals).toContain("backdrop-filter: var(--nav-glass-blur);");
    // -webkit- only inside the @supports fallback, never paired inline.
    const webkit = globals.match(/-webkit-backdrop-filter/g) ?? [];
    expect(webkit.length).toBe(2); // panel group (incl. rail) + nav
    expect(globals).toContain("@supports not (backdrop-filter: blur(1px))");
    expect(globals).toContain(".glass-rail,\n  .glass-blur,");
  });

  it("balanced = solid cobalt-card exact legacy (no balanced rule)", () => {
    expect(layout).toContain('data-glass="balanced"');
    expect(globals).not.toContain('html[data-glass="balanced"]');
    expect(globals).toContain("--glass-fill: var(--cobalt-card);");
    expect(globals).toContain("--nav-glass-fill: var(--nav-frosted-fill);");
  });

  it("clear/solid panels translucent, nav/rail frostier (never panel alias)", () => {
    expect(globals).toContain('html[data-glass="clear"]');
    expect(globals).toContain("var(--brand-sky) 30%");
    expect(globals).toContain("--rail-glass-fill: var(--nav-frosted-fill);");
    expect(globals).toContain("--nav-glass-fill: var(--nav-frosted-fill);");
    expect(globals).not.toContain("--nav-glass-fill: var(--glass-fill);");
  });

  it("DB combo clear+frost+heavy: frost blur wins last (live cascade)", () => {
    const heavy = globals.indexOf('html[data-blur="heavy"]');
    const frost = globals.indexOf('html[data-glassstyle="frost"]');
    expect(heavy).toBeGreaterThan(-1);
    expect(frost).toBeGreaterThan(heavy);
    expect(globals).toContain("--glass-blur: blur(10px) saturate(1.2);");
  });
});
