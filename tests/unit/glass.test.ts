import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const globals = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const layout = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
const frostGlass = readFileSync(join(process.cwd(), "src/components/ui/liquid-glass.tsx"), "utf8");
const tabs = readFileSync(join(process.cwd(), "src/components/ui/tabs.tsx"), "utf8");

describe("frosted glass translucency", () => {
  it("backdrop blur only on nav/rail + single overlays, never every card (speed, 2027-01-01)", () => {
    // Repeated surfaces (.glass cards, glass-frost pills) carry the
    // fill only: per-card backdrop blur + SVG filter saturated the
    // compositor (very slow, buttons would not press, dark bubble).
    expect(globals).not.toMatch(/^\s*backdrop-filter: var\(--glass-blur\);/m);
    // Plain CSS frost on nav/rail only; liquid-glass SVG filter
    // removed for speed (2027-01-01).
    expect(frostGlass).not.toContain("@creativoma/liquid-glass");
    expect(frostGlass).toContain("backdrop-filter-[var(--glass-blur)]");
    expect(frostGlass).toContain('card: "bg-[image:var(--nav-glass-fill)]"');
    // Gradient fill tokens must use bg-[image:...]: bg-[var(--…-fill)]
    // compiles to background-color:<gradient>, which is invalid and
    // renders transparent (nav/cards lost their fill, 2027-01-01).
    expect(frostGlass).not.toContain("bg-[var(--");
    expect(globals).not.toContain(".glass-nav");
    expect(globals).not.toContain(".glass-rail");
    // -webkit- only inside the @supports fallback, never paired inline.
    const webkit = globals.match(/-webkit-backdrop-filter/g) ?? [];
    expect(webkit.length).toBe(1); // overlay utility group
    expect(globals).toContain("@supports not (backdrop-filter: blur(1px))");
  });

  it("pill frost sits behind the label, active pill solid (2027-01-01)", () => {
    // Fill+blur on ::before with negative z inside an isolated
    // element: text paints in front, sharp. A gradient background
    // on the element covered the active background-colour.
    expect(globals).toContain(".glass-frost::before");
    expect(globals).toContain("z-index: -1;");
    expect(globals).toContain(".pill-active::before");
    // One frost layer only: bar plain, trigger frosted; active
    // trigger uses the background shorthand + hides the frost.
    expect(tabs).not.toContain('"glass-frost inline-flex max-w-full');
    expect(tabs).toContain("data-[state=active]:[background:var(--pill-active-bg)]");
    expect(tabs).toContain("data-[state=active]:before:hidden");
    expect(tabs).not.toContain("data-[state=active]:bg-[var(--pill-active-bg)]");
  });

  it("no bubble inside a bubble: nested fills share the card surface", () => {
    expect(globals).toContain(":is(.glass, .glass-card):not([data-keep-inner])");
    expect(globals).toContain("background-color: transparent;");
    const card = readFileSync(join(process.cwd(), "src/components/ui/card.tsx"), "utf8");
    const dialog = readFileSync(join(process.cwd(), "src/components/ui/dialog.tsx"), "utf8");
    const games = readFileSync(join(process.cwd(), "src/components/games/games-page.tsx"), "utf8");
    expect(card).toContain("glass-card");
    expect(dialog).toContain("glass-card");
    expect(games).toContain("data-keep-inner");
  });

  it("one background colour sitewide: surfaces alias page bg", () => {
    expect(globals.match(/--cobalt-card: var\(--cobalt-bg\);/g)).toHaveLength(2);
    expect(globals.match(/--cobalt-inner: var\(--cobalt-bg\);/g)).toHaveLength(2);
    expect(globals.match(/--cobalt-inner-hover: var\(--cobalt-bg\);/g)).toHaveLength(2);
    // Glass variants are alpha of the same colour, no sky/ink tints.
    expect(globals).not.toContain("var(--brand-sky) 30%");
    expect(globals).not.toContain("var(--brand-ink) 62%");
  });

  it("same frost token cards/nav everywhere (no balanced rule)", () => {
    expect(layout).toContain('data-glass="balanced"');
    expect(globals).not.toContain('html[data-glass="balanced"]');
    expect(globals).toContain("--glass-fill: var(--nav-frosted-fill);");
    expect(globals).toContain("--nav-glass-fill: var(--nav-frosted-fill);");
  });

  it("clear/solid panels translucent, nav/rail frostier (never panel alias)", () => {
    expect(globals).toContain('html[data-glass="clear"]');
    expect(globals).toContain("color-mix(in srgb, var(--cobalt-bg) 62%, transparent)");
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

describe("native dropdowns", () => {
  it("default browser select everywhere, no custom listbox (2027-01-01)", () => {
    const select = readFileSync(join(process.cwd(), "src/components/ui/select.tsx"), "utf8");
    expect(select).toContain("<select");
    expect(select).not.toContain("@radix-ui/react-select");
  });
});

describe("nav pressability", () => {
  it("fixed dock/jam bar never get h-full (full-screen overlay ate nav presses)", () => {
    for (const file of ["src/components/shell/quick-nav.tsx", "src/components/shell/jam-handy-bar.tsx"]) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src, file).not.toMatch(/contentClassName="[^"]*h-full/);
    }
  });
});
