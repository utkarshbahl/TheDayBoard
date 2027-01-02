import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { filterSearchEntries, visibleSearchEntries } from "@/components/shell/quick-search";
import { roomCodeFromScan } from "@/components/ui/qr-scanner";

describe("remaining libraries batch", () => {
  it("QR scanner parses room invite URLs and bare codes only", () => {
    expect(roomCodeFromScan("https://www.thedayboard.me/listen?room=123456", 6)).toBe("123456");
    expect(roomCodeFromScan("123456", 6)).toBe("123456");
    expect(roomCodeFromScan("https://example.com/?room=12", 6)).toBeNull();
    expect(roomCodeFromScan("not a room", 6)).toBeNull();
  });

  it("Fuse fuzzy search finds pages despite typos, exact ranking first", () => {
    const entries = visibleSearchEntries({}, null);
    const typo = filterSearchEntries(entries, "laudnry");
    expect(typo.some((entry) => /laundry/i.test(entry.title))).toBe(true);
    const exact = filterSearchEntries(entries, "bus");
    expect(exact[0].title).toMatch(/bus/i);
  });

  it("heavy libraries stay lazy / idle, never on first load", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    // PhotoSwipe + CSS load only on tap.
    expect(read("src/components/ui/photo-gallery.tsx")).toContain('import("photoswipe")');
    // QR scanner library loads only after the Scan tap opens the dialog.
    expect(read("src/components/ui/qr-scanner.tsx")).toContain('import("html5-qrcode")');
    // Tilt idle-imports and is fine-pointer only.
    const enhancements = read("src/components/ui/enhancements.tsx");
    expect(enhancements).toContain('import("vanilla-tilt")');
    expect(enhancements).toContain("(hover: hover) and (pointer: fine)");
    expect(enhancements).toContain("startViewTransition");
    // Cropper is a lazy chunk behind the central dialog.
    expect(read("src/components/ui/image-crop.tsx")).toContain('import("react-easy-crop")');
    // Rough Notation loads when the marked word scrolls into view.
    expect(read("src/components/ui/annotate.tsx")).toContain('import("rough-notation")');
  });

  it("annotation stays anchored to its word (2027-01-02 detached underline)", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    const annotate = read("src/components/ui/annotate.tsx");
    // Rough Notation's SVG is absolutely positioned; the relative
    // wrapper is its containing block, not the page transition.
    expect(annotate).toContain('data-annotate className={cn("relative inline-block"');
    // GSAP must never SplitType an annotated heading: its revert
    // rewrites heading HTML and would wipe/duplicate the SVG.
    expect(read("src/components/ui/gsap.tsx")).toContain('heading.querySelector("[data-annotate]")');
  });

  it("no duplicate systems installed", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies: Record<string, string>;
    };
    for (const duplicate of [
      "embla-carousel-react",
      "aos",
      "react-countup",
      "@number-flow/react",
      "tippy.js",
    ]) {
      expect(pkg.dependencies[duplicate]).toBeUndefined();
    }
    for (const added of [
      "rough-notation",
      "@formkit/auto-animate",
      "photoswipe",
      "react-easy-crop",
      "html5-qrcode",
      "vanilla-tilt",
      "react-masonry-css",
      "fuse.js",
      "input-otp",
      "react-dropzone",
    ]) {
      expect(pkg.dependencies[added]).toBeDefined();
    }
  });
});
