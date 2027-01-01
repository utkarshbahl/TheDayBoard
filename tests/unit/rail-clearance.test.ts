import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

// Rail (18px offset + 62px wide) must never overlap content at any
// desktop width or customisation container width (980/1160/1360).
// Content edge = centred margin + padding-left, and the formula
// padding = max(32, 98 - margin) keeps that edge at >= 98px.
describe("rail clearance sitewide", () => {
  const css = read("src/app/globals.css");

  it("clears the rail at every desktop width, not only 901-1360px", () => {
    expect(css).toContain(
      "padding-left: max(var(--page-pad), calc(98px - max(0px, (100vw - var(--container)) / 2)))",
    );
    expect(css).not.toMatch(/max-width: 1360px\) \{\s*body \.wrap \{\s*padding-left/);
  });

  it("clears the Jam handy bar on the right the same way", () => {
    expect(css).toContain(
      "padding-right: max(var(--page-pad), calc(98px - max(0px, (100vw - var(--container)) / 2)))",
    );
  });

  it("keeps the container width unlayered so a w-full utility cannot stretch it", () => {
    const unlayered = css.slice(css.lastIndexOf("html body .wrap"));
    expect(unlayered).toContain("width: min(100%, var(--container))");
  });

  it("formula keeps content clear of the rail for all container widths", () => {
    for (const container of [980, 1160, 1360]) {
      for (let vw = 901; vw <= 2560; vw += 37) {
        const margin = Math.max(0, (vw - container) / 2);
        const padding = Math.max(32, 98 - margin);
        expect(margin + padding).toBeGreaterThanOrEqual(98);
        // Centred default gutter returns once margin alone clears.
        if (margin >= 66) expect(padding).toBe(32);
      }
    }
  });
});

describe("profile page frame", () => {
  const profile = read("src/components/profile/profile-page.tsx");

  it("uses the centred wrap, never full-width", () => {
    expect(profile).not.toMatch(/className="wrap[^"]*\bw-full\b/);
  });

  it("has no old Create-your-profile gate; signed-out redirects to sign-in", () => {
    expect(profile).not.toContain("Create your profile");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal source text
    expect(profile).toContain("window.location.replace(`${ROUTES.signin}?next=${ROUTES.profile}`)");
  });
});

describe("persistent Jam player + central routes", () => {
  it("mounts exactly one YouTube player, in the shell host", () => {
    const host = read("src/components/shell/jam-player-host.tsx");
    const page = read("src/components/jam/jam-page.tsx");
    const bar = read("src/components/shell/jam-handy-bar.tsx");
    expect(host).toContain("<YouTubePlayer");
    expect(page).not.toContain("<YouTubePlayer");
    expect(bar).not.toContain("<YouTubePlayer");
    expect(page).toContain("JAM_PLAYER_SLOTS.page");
    expect(bar).toContain("JAM_PLAYER_SLOTS.mini");
  });

  it("keeps route literals only in the central registry", () => {
    const routes = read("src/lib/config/routes.ts");
    expect(routes).toContain('listen: "/listen"');
    for (const file of [
      "src/components/jam/jam-page.tsx",
      "src/components/shell/jam-handy-bar.tsx",
      "src/components/profile/profile-page.tsx",
      "src/lib/data/presence.ts",
    ]) {
      expect(read(file)).not.toMatch(/"\/(listen|signin|profile|laundry|mess-menu)"/);
    }
  });
});
