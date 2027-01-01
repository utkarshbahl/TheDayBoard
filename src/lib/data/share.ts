"use client";

// Share-sheet / clipboard helper, legacy pattern from script.js,
// mess-menu-runtime.js and bus-runtime.js: navigator.share when
// available, clipboard otherwise; dismissing the sheet (AbortError)
// is not a failure and is not counted as a share.
import { useCallback, useEffect, useRef, useState } from "react";

import { UI_CONSTANTS } from "@/lib/config/site";

export type ShareOutcome = "shared" | "copied" | "aborted" | "failed";

export async function shareOrCopy(title: string, text: string): Promise<ShareOutcome> {
  try {
    const nav = navigator as Navigator & {
      share?: (data: { title: string; text: string }) => Promise<void>;
    };
    if (typeof nav.share === "function") {
      await nav.share({ title, text });
      return "shared";
    }
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return "aborted";
    return "failed";
  }
}

export interface ShareLabels {
  button: string;
  shared: string;
  copied: string;
  failed: string;
}

/** Button label feedback for 2.5s after a share attempt (legacy). */
export function useShareFeedback(labels: ShareLabels) {
  const [label, setLabel] = useState(labels.button);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const share = useCallback(
    async (title: string, text: string, onCounted?: () => void) => {
      const outcome = await shareOrCopy(title, text);
      if (outcome === "aborted") return outcome;
      // Only a real share/copy counts; a failure never does (legacy).
      if (outcome === "shared" || outcome === "copied") onCounted?.();
      setLabel(outcome === "shared" ? labels.shared : outcome === "copied" ? labels.copied : labels.failed);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setLabel(labels.button), UI_CONSTANTS.shareFeedbackMs);
      return outcome;
    },
    [labels],
  );

  return { label, share };
}
