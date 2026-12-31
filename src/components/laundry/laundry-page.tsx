"use client";

// Laundry (legacy laundry.html + script.js + laundry-watcher.js):
// centred hero, token card and watcher both max-650px centred,
// plain accent share text in a centred row, personal token watcher
// with sky progress + knob, and the centred plain notify block.
// Alerts block is hidden while loading and once on (legacy);
// blocked/unavailable states are shown honestly and disabled, and
// the admin-paused state keeps the switch checked so turning it
// off unsubscribes this device (legacy push-notifications.js).
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  buildLaundryShareText,
  disablePush,
  enablePush,
  formatToken,
  hasLivePushSubscription,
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

  // Admin toggle off, still loading, already on, or push unsupported
  // on this device (legacy removes the control): no block at all.
  if (notifyEnabled.data === false || state === "loading" || state === "on" || state === "unsupported") {
    return null;
  }

  // Paused = a live subscription the admin has paused: the switch
  // stays checked and turning it off unsubscribes this device.
  const checked = state === "paused";
  const actionable = state === "off" || state === "paused";
  const detail =
    state === "blocked"
      ? "Notifications are blocked for TheDayBoard. Allow them in your browser or device settings, then reopen the app."
      : state === "add-app"
        ? "Add TheDayBoard to your Home Screen, then enable alerts from the installed app."
        : state === "unavailable"
          ? "Alerts are unavailable on this device right now."
          : state === "paused"
            ? "The administrator paused push. Tap to turn off notifications on this device."
            : state === "admin-off"
              ? "Push notifications are turned off by the site administrator."
              : "Get a push on this device when your token is ready.";

  async function onToggle(next: boolean) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setState(next ? await enablePush() : await disablePush());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid justify-items-center gap-2 text-center">
      <strong>Notify me when ready</strong>
      <p className="text-[0.7625rem] leading-[1.45] text-cobalt-muted">
        {failed ? "Could not change alerts. Try again." : detail}
      </p>
      <div className="flex items-center justify-center gap-3">
        <Switch
          checked={checked}
          disabled={!actionable || busy}
          onCheckedChange={(next) => void onToggle(next)}
          aria-label="Notify me when my laundry token is ready"
        />
        <span className="text-[0.8125rem] font-extrabold">{failed ? "Try again" : PUSH_LABELS[state]}</span>
      </div>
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

  // Legacy on-load hint: a saved token with no live subscription
  // (or no granted permission) on this device gets no push.
  useEffect(() => {
    if (readMyToken() === null) return;
    let cancelled = false;
    void hasLivePushSubscription().then((live) => {
      if (!cancelled) setAlertsHint(!live);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const share = useShareFeedback({
    button: "Share laundry status",
    shared: "Shared ✓",
    copied: "Laundry status copied ✓",
    failed: "Could not share",
  });

  const mine = myTokenStatus(myToken, readyThrough);
  const progress = mine.state === "ready" ? 100 : mine.state === "away" ? mine.progress : 0;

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
    <section className="wrap pt-12 pb-[calc(88px*var(--spacing-scale,1))] text-center max-[900px]:pt-10 max-[900px]:pb-[calc(72px*var(--spacing-scale,1))] max-[600px]:pb-[calc(58px*var(--spacing-scale,1))]">
      <header>
        <p className="inline-flex items-center gap-2 text-[0.70625rem] font-extrabold tracking-[1.6px] text-cobalt-muted uppercase dark:text-cobalt-cta">
          <span className="size-2 shrink-0 rounded-full bg-cobalt-badge" aria-hidden />
          Live collection counter
        </p>
        <h1 className="sr-only">Laundry status</h1>
        <p className="mt-[calc(37px*var(--spacing-scale,1))] mb-[calc(17px*var(--spacing-scale,1))] text-[clamp(0.93125rem,1.65vw,1.2375rem)] tracking-[-0.8px] max-[900px]:mt-7">
          Your clothes are ready for collection up to token
        </p>
      </header>

      <Card
        className="glass mx-auto h-[262px] w-full max-w-[650px] max-[900px]:h-[230px] max-[600px]:h-[210px]"
        aria-live="polite"
        aria-busy={laundry.isPending}
      >
        <CardContent className="flex h-full flex-col items-center justify-center p-0 text-center">
          <span className="mb-[-2px] text-[0.70625rem] font-extrabold tracking-[2.1px] text-cobalt-muted uppercase dark:text-cobalt-cta">
            Currently ready
          </span>
          <strong className="text-[clamp(5.875rem,16vw,9.10625rem)] leading-none font-bold tracking-[-10px] tabular-nums max-[600px]:text-[clamp(4.23125rem,21.5vw,6.5875rem)] max-[600px]:tracking-[-7px]">
            {readyThrough !== null ? formatToken(readyThrough) : laundry.isError ? "—" : ""}
          </strong>
          <span className="text-[0.70625rem] font-extrabold tracking-[2.1px] text-cobalt-muted uppercase">
            Token number
          </span>
        </CardContent>
      </Card>

      <p className="mt-[calc(37px*var(--spacing-scale,1))] mb-[calc(13px*var(--spacing-scale,1))] text-base leading-[1.5] max-[600px]:mt-7 max-[600px]:text-[0.8125rem]">
        <span
          aria-hidden
          className="mr-[calc(7px*var(--spacing-scale,1))] inline-grid size-[19px] place-items-center rounded-full bg-cobalt-cta align-[-4px] text-xs font-extrabold text-cobalt-cta-ink"
        >
          ✓
        </span>
        If your token is{" "}
        <b>
          {readyThrough !== null
            ? `${formatToken(readyThrough)} or lower`
            : laundry.isError
              ? "temporarily unavailable"
              : ""}
        </b>
        , please collect your laundry.
      </p>

      {readyThrough !== null && shareEnabled.data !== false ? (
        <div className="flex justify-center">
          <button
            type="button"
            className="inline-flex min-h-11 cursor-pointer items-center border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
            onClick={() =>
              void share.share(
                "Laundry status",
                buildLaundryShareText(readyThrough, `${window.location.origin}/laundry`),
                () => recordShare(RPCS.recordLaundryShare),
              )
            }
          >
            {share.label}
          </button>
        </div>
      ) : null}

      <Card
        className="glass mx-auto mt-[calc(26px*var(--spacing-scale,1))] w-full max-w-[650px] text-left"
        aria-label="Personal laundry token watcher"
      >
        <CardContent className="grid gap-3 px-[calc(22px*var(--spacing-scale,1))] py-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="text-base font-extrabold tracking-[-0.4px]">My token watcher</h2>
            <span
              className={cn(
                "rounded-full border px-2.5 py-1 text-[0.625rem] font-bold whitespace-nowrap tabular-nums",
                mine.state === "ready"
                  ? "border-cobalt-success/40 bg-cobalt-success/15 text-cobalt-success"
                  : "border-border bg-cobalt-inner text-cobalt-muted",
              )}
            >
              {mine.state === "unset"
                ? "Not set"
                : mine.state === "ready"
                  ? `#${formatToken(mine.myToken)} READY`
                  : mine.state === "away"
                    ? `${mine.away} away`
                    : `Token #${formatToken(mine.myToken)}`}
            </span>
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
                className="min-w-[140px] flex-[2] font-semibold tabular-nums"
                autoFocus
              />
              <Button type="submit" className="h-11 flex-1">
                Track token
              </Button>
              {myToken !== null ? (
                <Button type="button" variant="secondary" className="h-11 flex-1" onClick={clearToken}>
                  Clear
                </Button>
              ) : null}
            </form>
          ) : null}

          {mine.state !== "unset" ? (
            <div
              className="relative h-2 w-full rounded-full bg-border"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-label="Progress to your token"
            >
              <div
                className={cn(
                  "relative h-full rounded-full transition-[width] duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                  mine.state === "ready" ? "bg-cobalt-success" : "bg-cobalt-badge",
                )}
                style={{ width: `${progress}%` }}
              >
                <span
                  aria-hidden
                  className="absolute top-1/2 right-0 size-2 translate-x-1/2 -translate-y-1/2 rounded-full bg-cobalt-badge shadow-depth-control"
                />
              </div>
            </div>
          ) : null}

          <p className="text-[0.7625rem] leading-[1.45] text-cobalt-muted" aria-live="polite">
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
            <p className="text-[0.7625rem] leading-[1.45] text-cobalt-muted">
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
