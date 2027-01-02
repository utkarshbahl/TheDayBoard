"use client";

/**
 * Emoji Mart picker for Jam reactions — the full emoji set beyond
 * the five quick reactions. Picker + data are dynamic-imported only
 * when "More emoji" is pressed, so Jam first load pays nothing.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";

export function JamEmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const [{ default: Picker }, { default: data }] = await Promise.all([
          import("@emoji-mart/react"),
          import("@emoji-mart/data"),
        ]);
        if (cancelled || !hostRef.current) return;
        const { createRoot } = await import("react-dom/client");
        const root = createRoot(hostRef.current);
        const dark = document.documentElement.dataset.theme !== "light";
        root.render(
          React.createElement(Picker as React.ComponentType<Record<string, unknown>>, {
            data,
            theme: dark ? "dark" : "light",
            previewPosition: "none",
            skinTonePosition: "search",
            onEmojiSelect: (emoji: { native?: string }) => {
              if (emoji.native) onPick(emoji.native);
              setOpen(false);
            },
          }),
        );
        return () => root.unmount();
      } catch {
        /* widget load failure: page stays up */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, onPick]);

  return (
    <span className="relative inline-flex">
      <Button
        type="button"
        variant="secondary"
        size="compact"
        aria-expanded={open}
        aria-label="More emoji reactions"
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden className="text-base leading-none">
          😀
        </span>
        More
      </Button>
      {open ? (
        <span
          ref={hostRef}
          className="absolute bottom-full left-0 z-[var(--z-nav)] mb-2 block max-w-[calc(100vw-2rem)] overflow-hidden rounded-[var(--radius)] border border-border shadow-depth-overlay"
        />
      ) : null}
    </span>
  );
}
