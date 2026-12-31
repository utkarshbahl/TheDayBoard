"use client";

// Home alerts button (legacy mountPushNotifications on home): hidden
// while loading and once alerts are on — only actionable states show.
import { Bell, BellOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { disablePush, enablePush, PUSH_LABELS, usePushState } from "@/lib/data";

export function AlertsButton() {
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (state === "loading" || state === "on") return null;

  const disabled = busy || state === "blocked" || state === "unavailable" || state === "add-app";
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
      variant="secondary"
      size="sm"
      disabled={disabled}
      aria-pressed={false}
      aria-label="Manage push notifications"
      title={
        state === "add-app"
          ? "Add TheDayBoard to your Home Screen, then enable alerts from the installed app."
          : state === "blocked"
            ? "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app."
            : "Enable push notifications on this device."
      }
      onClick={() => void onClick()}
    >
      {state === "blocked" ? <BellOff aria-hidden /> : <Bell aria-hidden />}
      {label}
    </Button>
  );
}
