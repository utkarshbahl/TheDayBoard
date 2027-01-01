import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Sitewide animation goes through the central Motion system only:
// LazyMotion (small bundle), reduced-motion respected, page
// transitions in the shell. No ad-hoc full motion imports elsewhere.
describe("central motion", () => {
  it("motion.tsx uses LazyMotion + reducedMotion user", () => {
    const src = readFileSync(join(process.cwd(), "src/components/ui/motion.tsx"), "utf8");
    expect(src).toContain("LazyMotion");
    expect(src).toContain("domAnimation");
    expect(src).toContain('reducedMotion="user"');
    expect(src).toContain("PageTransition");
  });

  it("app shell wraps pages in MotionProvider + PageTransition", () => {
    const src = readFileSync(join(process.cwd(), "src/components/shell/app-shell.tsx"), "utf8");
    expect(src).toContain("<MotionProvider>");
    expect(src).toContain("<PageTransition");
  });
});
