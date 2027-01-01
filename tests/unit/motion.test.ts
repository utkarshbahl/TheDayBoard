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
    expect(src).toContain("AnimatedNumber");
    expect(src).toContain("ListItem");
    expect(src).toContain("useReducedMotion");
  });

  it("app shell wraps pages in MotionProvider + PageTransition", () => {
    const src = readFileSync(join(process.cwd(), "src/components/shell/app-shell.tsx"), "utf8");
    expect(src).toContain("<MotionProvider>");
    expect(src).toContain("<PageTransition");
  });
});

describe("lazy libraries", () => {
  it("vaul/sonner/cmdk/lottie/upstash are wired lazy or env-gated", () => {
    const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
    expect(read("src/components/home/dashboard-cards.tsx")).toContain('import("@/components/ui/drawer")');
    expect(read("src/components/providers.tsx")).toContain('import("@/components/ui/toast")');
    expect(read("src/components/shell/quick-search.tsx")).toContain('from "cmdk"');
    expect(read("src/components/ui/lottie.tsx")).toContain('import("lottie-react")');
    expect(read("src/lib/server/rate-limit.ts")).toContain('import("@upstash/ratelimit")');
    expect(read("src/lib/server/rate-limit.ts")).toContain("UPSTASH_REDIS_REST_URL");
    expect(read("src/components/ui/spotlight.tsx")).toContain("Spotlight");
  });
});
