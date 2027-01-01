import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// GSAP + Three must stay lazy (idle dynamic import, never first load)
// and reduced-motion safe, uniform through the central components.
describe("gsap + three lazy", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

  it("gsap is idle dynamic-imported, uniform headings, reduced motion", () => {
    const src = read("src/components/ui/gsap.tsx");
    expect(src).toContain('import("gsap")');
    expect(src).toContain('import("gsap/ScrollTrigger")');
    expect(src).toContain("requestIdleCallback");
    expect(src).toContain("prefers-reduced-motion");
    expect(src).not.toContain('from "gsap"');
    expect(read("src/components/shell/app-shell.tsx")).toContain("<GsapSitewide />");
  });

  it("three is idle dynamic-imported in the home hero only", () => {
    const src = read("src/components/ui/three-hero.tsx");
    expect(src).toContain('import("three")');
    expect(src).toContain("requestIdleCallback");
    expect(src).toContain("prefers-reduced-motion");
    expect(src).toContain("pointer-events-none");
    expect(src).not.toContain('from "three"');
    expect(read("src/components/home/home-page.tsx")).toContain("<ThreeHero />");
  });
});
