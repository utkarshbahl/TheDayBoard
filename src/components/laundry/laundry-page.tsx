"use client";

// Laundry (legacy laundry.html + script.js + laundry-watcher.js):
// live ready-through token, share ready token, personal token
// watcher with progress, and the turn-alert toggle. Alerts block is
// hidden while loading and once on (legacy); blocked/unavailable
// states are shown honestly and disabled.
import { Bell, Check, Share2 } from "lucide-react";
import { useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  buildLaundryShareText,
  disablePush,
  enablePush,
  formatToken,
  isValidToken,
  MAX_LAUNDRY_TOKEN,
  myTokenStatus,
  PUSH_LABELS,
  RPCS,
  readMyToken,
  recordShare,
  updateLaundryTokenPush,
  useLaundryNotifyEnabled,
  useLaundryShareEnabled,
  useLaundryStatus,
  usePushState,
  useShareFeedback,
  writeMyToken,
} from "@/lib/data";
import { cn } from "@/lib/utils";

function NotifyToggle() {
  const notifyEnabled = useLaundryNotifyEnabled();
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Admin toggle off, still loading, or already on: no block at all.
  if (notifyEnabled.data === false || state === "loading" || state === "on") return null;

  const actionable = state === "off" || state === "paused";
  const detail =
    state === "blocked"
      ? "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app."
      : state === "add-app"
        ? "Add TheDayBoard to your Home Screen, then enable alerts from the installed app."
        : state === "unavailable"
          ? "Alerts are unavailable on this device right now."
          : "Get a push on this device when your token is ready.";

  async function onToggle(checked: boolean) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setState(checked ? await enablePush() : await disablePush());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-4 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-extrabold">
          <Bell className="size-4 text-cobalt-cta" aria-hidden />
          Notify me when ready
        </p>
        <p className="mt-0.5 text-[13px] font-medium text-cobalt-muted">
          {failed ? "Could not change alerts. Try again." : detail}
        </p>
        <p className="mt-0.5 text-xs font-bold text-cobalt-muted">{PUSH_LABELS[state]}</p>
      </div>
      <Switch
        checked={false}
        disabled={!actionable || busy}
        onCheckedChange={(checked) => void onToggle(checked)}
        aria-label="Notify me when my laundry token is ready"
      />
    </div>
  );
}

export function LaundryPage() {
  const laundry = useLaundryStatus();
  const shareEnabled = useLaundryShareEnabled();
  const readyThrough = laundry.data?.readyThrough ?? null;

  // Legacy reads the saved token synchronously: no "Not set" flash.
  const [myToken, setMyToken] = useState<number | null>(() =>
    typeof window === "undefined" ? null : readMyToken(),
  );
  const [formOpen, setFormOpen] = useState(false);
  const [input, setInput] = useState(() => {
    const saved = typeof window === "undefined" ? null : readMyToken();
    return saved === null ? "" : String(saved);
  });
  const [alertsHint, setAlertsHint] = useState(false);

  const share = useShareFeedback({
    button: "Share laundry status",
    shared: "Shared ✓",
    copied: "Laundry status copied ✓",
    failed: "Could not share",
  });

  const mine = myTokenStatus(myToken, readyThrough);

  function saveToken(event: React.FormEvent) {
    event.preventDefault();
    if (input.trim() === "") return;
    const value = Number(input);
    if (!isValidToken(value)) return;
    writeMyToken(value);
    setMyToken(value);
    setFormOpen(false);
    // Honest hint when no push can arrive on this device.
    void updateLaundryTokenPush(value).then((synced) => setAlertsHint(!synced));
  }

  function clearToken() {
    writeMyToken(null);
    setMyToken(null);
    setInput("");
    setFormOpen(false);
    setAlertsHint(false);
    void updateLaundryTokenPush(null);
  }

  return (
    <section className="wrap flex flex-col gap-5 py-6 sm:py-8">
      <header>
        <p className="flex items-center gap-2 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
          <span className="size-2 rounded-full bg-cobalt-cta" aria-hidden />
          Live collection counter
        </p>
        <h1 className="sr-only">Laundry status</h1>
        <p className="mt-3 text-lg font-semibold text-cobalt-muted">
          Your clothes are ready for collection up to token
        </p>
      </header>

      <Card className="glass" aria-live="polite" aria-busy={laundry.isPending}>
        <CardContent className="flex flex-col items-center gap-1 p-6 text-center sm:p-8">
          <span className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
            Currently ready
          </span>
          <strong className="text-6xl leading-none font-extrabold tracking-tight tabular-nums sm:text-7xl">
            {readyThrough !== null ? formatToken(readyThrough) : "—"}
          </strong>
          <span className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
            Token number
          </span>
          <StateLine
            text={refreshStateText(Boolean(laundry.data), laundry.isError)}
            onRetry={laundry.isError ? () => void laundry.refetch() : undefined}
          />
        </CardContent>
      </Card>

      <p className="flex items-center gap-2 text-[15px] font-medium">
        <Check className="size-5 shrink-0 text-cobalt-cta" aria-hidden />
        {readyThrough !== null ? (
          <span>
            If your token is <b>{formatToken(readyThrough)} or lower</b>, please collect your laundry.
          </span>
        ) : laundry.isError ? (
          <span>
            Live status is <b>temporarily unavailable</b>.
          </span>
        ) : (
          // Still loading: legacy paints no unavailable line yet.
          <span aria-hidden>&nbsp;</span>
        )}
      </p>

      {readyThrough !== null && shareEnabled.data !== false ? (
        <Button
          type="button"
          className="w-full sm:w-auto sm:self-start"
          onClick={() =>
            void share.share(
              "Laundry status",
              buildLaundryShareText(readyThrough, `${window.location.origin}/laundry`),
              () => recordShare(RPCS.recordLaundryShare),
            )
          }
        >
          <Share2 aria-hidden />
          {share.label}
        </Button>
      ) : null}

      <Card className="glass" aria-label="Personal laundry token watcher">
        <CardContent className="flex flex-col gap-4 p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold tracking-tight">My token watcher</h2>
            <Badge variant={mine.state === "ready" ? "default" : "secondary"}>
              {mine.state === "unset"
                ? "Not set"
                : mine.state === "ready"
                  ? `#${formatToken(mine.myToken)} READY`
                  : mine.state === "away"
                    ? `${mine.away} away`
                    : `Token #${formatToken(mine.myToken)}`}
            </Badge>
          </div>

          <Button
            type="button"
            className="w-full"
            aria-expanded={formOpen}
            onClick={() => setFormOpen((open) => !open)}
          >
            {myToken === null ? "Set token reminder" : "Change my token"}
          </Button>
          {formOpen ? (
            <form onSubmit={saveToken} autoComplete="off" className="flex flex-wrap gap-2">
              <Input
                type="number"
                min={0}
                max={MAX_LAUNDRY_TOKEN}
                inputMode="numeric"
                placeholder="Enter your token (e.g. 142)"
                aria-label="Your laundry token number"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                className="min-w-0 flex-1"
                autoFocus
              />
              <Button type="submit" className="h-11">
                Track token
              </Button>
              {myToken !== null ? (
                <Button type="button" variant="secondary" className="h-11" onClick={clearToken}>
                  Clear
                </Button>
              ) : null}
            </form>
          ) : null}

          {mine.state !== "unset" ? (
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-cobalt-inner shadow-depth-inner"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={mine.state === "ready" ? 100 : mine.state === "away" ? mine.progress : 0}
              aria-label="Progress to your token"
            >
              <div
                className={cn("h-full rounded-full bg-cobalt-cta transition-[width] duration-300")}
                style={{
                  width: `${mine.state === "ready" ? 100 : mine.state === "away" ? mine.progress : 0}%`,
                }}
              />
            </div>
          ) : null}

          <p className="text-sm font-medium text-cobalt-muted" aria-live="polite">
            {mine.state === "unset"
              ? "Save your slip token number to see how many tokens away you are."
              : mine.state === "waiting"
                ? "Waiting for live counter..."
                : mine.state === "ready"
                  ? `Token #${formatToken(mine.myToken)} is ready for pickup! (Board at #${formatToken(mine.readyThrough)})`
                  : `Your token #${formatToken(mine.myToken)} is ${mine.away} token${mine.away === 1 ? "" : "s"} away (board at #${formatToken(mine.readyThrough)}).`}
          </p>

          <NotifyToggle />

          {alertsHint && myToken !== null ? (
            <p className="text-sm font-medium text-cobalt-muted">
              Alerts are off on this device, so no push will arrive. Enable alerts on the{" "}
              <a href="/" className="font-bold text-cobalt-cta underline-offset-2 hover:underline">
                home page
              </a>{" "}
              to get notified when your token is ready.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
