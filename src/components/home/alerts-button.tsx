"use client";

// Home alerts button (legacy mountPushNotifications on home): hidden
// while loading and once alerts are on — only actionable states show.
// Primary CTA pill, h38 pad 8/16, text only (no icon).
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { disablePush, enablePush, PUSH_LABELS, usePushState } from "@/lib/data";

export function AlertsButton() {
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (state === "loading" || state === "on" || state === "unsupported") return null;

  const disabled =
    busy || state === "blocked" || state === "unavailable" || state === "add-app" || state === "admin-off";
  const label = failed ? "Try again" : PUSH_LABELS[state];

  async function onClick() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setState(state === "paused" ? await disablePush() : await enablePush());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="primary"
      disabled={disabled}
      aria-pressed={false}
      aria-label="Manage push notifications"
      className="min-h-[var(--control-height)] px-[var(--button-pad-x)] py-[var(--button-pad-y)] text-[length:var(--type-small)]"
      title={
        state === "add-app"
          ? "Add TheDayBoard to your Home Screen, then enable alerts from the installed app."
          : state === "blocked"
            ? "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app."
            : "Enable push notifications on this device."
      }
      onClick={() => void onClick()}
    >
      {label}
    </Button>
  );
}
