"use client";

// Laundry (legacy laundry.html + script.js + laundry-watcher.js):
// centred hero, token card and watcher both max-650px centred,
// plain accent share text in a centred row, personal token watcher
// with sky progress + knob, and the centred plain notify block.
// Alerts block is hidden while loading and once on (legacy);
// blocked/unavailable states are shown honestly and disabled, and
// the admin-paused state keeps the switch checked so turning it
// off unsubscribes this device (legacy push-notifications.js).
import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "react-qr-code";
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CHART } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/lib/config/routes";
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
import {
  busyByHour,
  type LaundrySample,
  laundryQrValue,
  readLaundrySamples,
  recordLaundrySample,
} from "@/lib/data/laundry";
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
      <p className="text-[length:var(--type-small)] leading-[var(--leading-body)] text-cobalt-muted">
        {failed ? "Could not change alerts. Try again." : detail}
      </p>
      <Button
        type="button"
        disabled={!actionable || busy}
        aria-pressed={checked}
        aria-label="Manage push notifications"
        title={detail}
        className="min-h-[var(--control-height)] px-[var(--button-pad-x)] py-[var(--button-pad-y)] text-[length:var(--type-small)]"
        onClick={() => void onToggle(!checked)}
      >
        {failed ? "Try again" : PUSH_LABELS[state]}
      </Button>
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
  const [tokenError, setTokenError] = useState("");
  // QR share link carries ?token=N: scanning it sets the watcher.
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("token");
    if (!raw) return;
    const value = Number(raw);
    if (isValidToken(value)) {
      writeMyToken(value);
      setMyToken(value);
      setInput(String(value));
    }
  }, []);
  const [showQr, setShowQr] = useState(false);
  const [samples, setSamples] = useState<LaundrySample[]>([]);
  useEffect(() => {
    setSamples(readLaundrySamples());
  }, []);
  useEffect(() => {
    if (readyThrough !== null) setSamples(recordLaundrySample(readyThrough));
  }, [readyThrough]);
  const busy = busyByHour(samples);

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
    const value = Number(input);
    if (input.trim() === "" || !isValidToken(value)) {
      setTokenError(`Enter a token number between 1 and ${MAX_LAUNDRY_TOKEN}.`);
      return;
    }
    setTokenError("");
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
    <section className="wrap pt-12 pb-[var(--space-15xl)] text-center max900:pt-10 max900:pb-[var(--space-page-bottom)] max600:pb-[var(--space-page-bottom-mobile)]">
      <header>
        <p className="inline-flex items-center gap-2 text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-label-xl)] text-cobalt-muted uppercase dark:text-cobalt-cta">
          <span className="size-2 shrink-0 rounded-full bg-cobalt-badge" aria-hidden />
          Live collection counter
        </p>
        <h1 className="sr-only">Laundry status</h1>
        <p className="mt-[var(--space-hero-gap)] mb-[var(--space-3xl)] text-[length:var(--type-laundry-intro)] tracking-[length:var(--tracking-tight)] max900:mt-7">
          Your clothes are ready for collection up to token
        </p>
      </header>

      <Card
        className="glass mx-auto h-[var(--dimension-panel-xl)] w-full max-w-[var(--dimension-content)] max900:h-[var(--dimension-panel)] max600:h-[var(--dimension-panel-xs)]"
        aria-live="polite"
        aria-busy={laundry.isPending}
      >
        <CardContent className="flex h-full flex-col items-center justify-center p-0 text-center">
          <span className="mb-[calc(var(--space-3xs)*-1)] text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-token)] text-cobalt-muted uppercase dark:text-cobalt-cta">
            Currently ready
          </span>
          <strong className="text-[length:var(--type-token-fluid)] leading-none font-bold tracking-[length:var(--tracking-tight)] tabular-nums max600:text-[length:var(--type-token-fluid-mobile)] max600:tracking-[length:var(--tracking-tight)]">
            {readyThrough !== null ? formatToken(readyThrough) : laundry.isError ? "—" : "..."}
          </strong>
          <span className="text-[length:var(--type-meta)] font-extrabold tracking-[length:var(--tracking-token)] text-cobalt-muted uppercase">
            Token number
          </span>
        </CardContent>
      </Card>

      <p className="mt-[var(--space-hero-gap)] mb-[var(--space-xl)] flex items-center justify-center gap-[var(--space-sm)] text-center text-[length:var(--type-body-lg)] leading-[var(--leading-body-lg)] max600:mt-7 max600:text-[length:var(--type-small)]">
        <span
          aria-hidden
          className="grid size-[var(--dimension-icon)] shrink-0 place-items-center rounded-full bg-cobalt-cta text-xs leading-none font-extrabold text-cobalt-cta-ink"
        >
          ✓
        </span>
        <span>
          If your token is{" "}
          <b>
            {readyThrough !== null
              ? `${formatToken(readyThrough)} or lower`
              : laundry.isError
                ? "temporarily unavailable"
                : "Loading..."}
          </b>
          , please collect your laundry.
        </span>
      </p>

      {readyThrough !== null && shareEnabled.data !== false ? (
        <div className="flex justify-center">
          <button
            type="button"
            className="inline-flex min-h-[var(--control-height)] cursor-pointer items-center border-0 bg-transparent px-0 py-[var(--space-sm)] share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
            onClick={() =>
              void share.share(
                "Laundry status",
                buildLaundryShareText(readyThrough, `${window.location.origin}${ROUTES.laundry}`),
                () => recordShare(RPCS.recordLaundryShare),
              )
            }
          >
            {share.label}
          </button>
        </div>
      ) : null}

      <Card
        className="glass mx-auto mt-[var(--space-section-gap-sm)] w-full max-w-[var(--dimension-content)] text-left"
        aria-label="Personal laundry token watcher"
      >
        <CardContent className="grid gap-3 px-[var(--space-card-inset)] py-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
              My token watcher
            </h2>
            <span
              className={cn(
                "rounded-full border px-2.5 py-1 text-[length:var(--type-caption)] font-bold whitespace-nowrap tabular-nums",
                mine.state === "ready"
                  ? "border-cobalt-success/40 bg-cobalt-success/15 text-cobalt-success"
                  : "border-border bg-[image:var(--glass-fill)] text-cobalt-muted",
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
                className="min-w-[var(--dimension-card-min)] flex-[2] font-semibold tabular-nums"
                autoFocus
              />
              <Button type="submit" className="h-[var(--control-height)] flex-1">
                Track token
              </Button>
              {myToken !== null ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="h-[var(--control-height)] flex-1"
                  onClick={clearToken}
                >
                  Clear
                </Button>
              ) : null}
            </form>
          ) : null}
          {tokenError ? (
            <p role="alert" className="text-[length:var(--type-small)] font-bold text-cobalt-error">
              {tokenError}
            </p>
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
                  "relative h-full rounded-full transition-[width] duration-[var(--motion-progress)] ease-[var(--ease-out-expo)]",
                  mine.state === "ready" ? "bg-cobalt-success" : "bg-cobalt-cta",
                )}
                style={{ width: `${progress}%` }}
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-1/2 right-0 size-2 translate-x-1/2 -translate-y-1/2 rounded-full shadow-depth-control",
                    mine.state === "ready" ? "bg-cobalt-success" : "bg-cobalt-cta",
                  )}
                />
              </div>
            </div>
          ) : null}

          {mine.state === "away" || mine.state === "ready" ? (
            <div
              role="img"
              aria-label={`Queue chart: board at token ${formatToken(mine.readyThrough)}, your token ${formatToken(mine.myToken)}`}
            >
              <ResponsiveContainer width="100%" height={132}>
                <BarChart
                  data={[
                    { label: "Board", token: mine.readyThrough },
                    { label: "Your token", token: mine.myToken },
                  ]}
                  margin={CHART.margin}
                  barCategoryGap="35%"
                >
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={CHART.tick} />
                  <YAxis hide domain={[0, "dataMax"]} />
                  <Bar
                    dataKey="token"
                    fill={CHART.barFill}
                    background={CHART.barBackground}
                    radius={CHART.barRadiusTop}
                    isAnimationActive={false}
                  >
                    <LabelList dataKey="token" position="top" style={CHART.labelStyle} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}

          <p
            className="text-[length:var(--type-small)] leading-[var(--leading-body)] text-cobalt-muted"
            aria-live="polite"
          >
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
            <p className="text-[length:var(--type-small)] leading-[var(--leading-body)] text-cobalt-muted">
              Alerts are off on this device, so no push will arrive. Enable alerts on the{" "}
              <Link
                href={ROUTES.home}
                className="font-bold text-cobalt-cta underline-offset-2 hover:underline"
              >
                home page
              </Link>{" "}
              to get notified when your token is ready.
            </p>
          ) : null}
        </CardContent>
      </Card>
      <Card
        className="glass mx-auto mt-[var(--space-section-gap-sm)] w-full max-w-[var(--dimension-content)] text-left"
        aria-label="Laundry QR and busy times"
      >
        <CardContent className="grid gap-3 px-[var(--space-card-inset)] py-5">
          <h2 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
            Share by QR
          </h2>
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            aria-expanded={showQr}
            onClick={() => setShowQr((v) => !v)}
          >
            {showQr ? "Hide QR code" : "Show QR code"}
          </Button>
          {showQr ? (
            <div className="grid justify-items-center gap-2">
              <QRCode
                value={laundryQrValue(`${window.location.origin}${ROUTES.laundry}`, myToken)}
                level="M"
                role="img"
                aria-label="QR code linking to live laundry status"
                bgColor="var(--qr-bg)"
                fgColor="var(--qr-fg)"
                className="h-auto w-full max-w-56 rounded-[var(--radius)] bg-[var(--qr-bg)] p-4"
              />
              <p className="text-[length:var(--type-small)] text-cobalt-muted">
                Scan to open live laundry status
                {myToken !== null ? ` for token #${formatToken(myToken)}` : ""}.
              </p>
            </div>
          ) : null}
          <h2 className="text-[length:var(--type-card)] font-extrabold tracking-[length:var(--tracking-tight)]">
            Busy times on this device
          </h2>
          {busy.length ? (
            <div
              role="img"
              aria-label={`Tokens cleared by hour: ${busy.map((b) => `${b.hour}:00 ${b.tokens}`).join(", ")}`}
            >
              <ResponsiveContainer width="100%" height={132}>
                <BarChart
                  data={busy.map((b) => ({
                    label: `${String(b.hour).padStart(2, "0")}:00`,
                    tokens: b.tokens,
                  }))}
                  margin={CHART.margin}
                  barCategoryGap="35%"
                >
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={CHART.tick} />
                  <YAxis hide domain={[0, "dataMax"]} />
                  <Bar
                    dataKey="tokens"
                    fill={CHART.barFill}
                    background={CHART.barBackground}
                    radius={CHART.barRadiusTop}
                    isAnimationActive={false}
                  >
                    <LabelList dataKey="tokens" position="top" style={CHART.labelStyle} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <p className="text-[length:var(--type-small)] text-cobalt-muted">
                From counter changes this device has seen — it fills in as you check back.
              </p>
            </div>
          ) : (
            <p className="text-[length:var(--type-small)] text-cobalt-muted">
              No history yet. Busy hours appear here after this device sees the counter move.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
