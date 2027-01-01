import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Lenis + SplitType + Swiper must stay lazy (idle/open dynamic import,
// never first load), uniform through central components, and
// reduced-motion safe.
describe("lenis + split-type + swiper lazy", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

  it("lenis is idle dynamic-imported sitewide, touch native, lock-aware", () => {
    const src = read("src/components/ui/lenis.tsx");
    expect(src).toContain('import("lenis")');
    expect(src).toContain("requestIdleCallback");
    expect(src).toContain("prefers-reduced-motion");
    expect(src).toContain("syncTouch: false");
    expect(src).toContain("data-scroll-locked");
    expect(src).not.toContain('from "lenis"');
    expect(read("src/components/shell/app-shell.tsx")).toContain("<SmoothScroll />");
  });

  it("split-type splits h1 letters inside central gsap and reverts", () => {
    const src = read("src/components/ui/gsap.tsx");
    expect(src).toContain('import("split-type")');
    expect(src).toContain('types: "words,chars"');
    expect(src).toContain("split.revert()");
    expect(src).not.toContain('from "split-type"');
  });

  it("swiper is a central controlled carousel, lazy in mess weekly", () => {
    const src = read("src/components/ui/swiper.tsx");
    expect(src).toContain('import("swiper")');
    expect(src).toContain("prefers-reduced-motion");
    expect(src).toContain("onIndexChange");
    const mess = read("src/components/mess/mess-page.tsx");
    expect(mess).toContain('import("@/components/ui/swiper")');
    expect(mess).toContain("<SwipeCarousel");
    expect(mess).not.toContain("onTouchStart");
  });
});
