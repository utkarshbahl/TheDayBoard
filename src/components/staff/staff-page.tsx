"use client";

// Laundry Desk (legacy staff.html + scripts/staff.js): staff email +
// password sign-in, fresh role verification (admin / laundry_staff),
// then one job — publish the ready-through token to the live board.
// A signed-in student who is not staff is told so and stays signed in
// to the website; nobody is signed out from here except by the
// explicit Sign out button on the update panel.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  loadCurrentToken,
  STAFF_DENIED_MESSAGE,
  STAFF_SIGNIN_FAILED_MESSAGE,
  STAFF_UNVERIFIED_MESSAGE,
  STAFF_UPDATED_MESSAGE,
  signInStaff,
  signOutStaff,
  startPresenceHeartbeat,
  stopPresenceHeartbeat,
  updateReadyToken,
  verifyStaffAccess,
} from "@/lib/data/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type Panel = "checking" | "login" | "update";

interface DeskMessage {
  tone: "error" | "success";
  text: string;
}

function Kicker() {
  return (
    <p className="flex items-center gap-2 text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
      <span className="size-2 rounded-full bg-cobalt-badge" aria-hidden />
      Laundry Desk
    </p>
  );
}

function Message({ message }: { message: DeskMessage | null }) {
  if (!message) return null;
  return (
    <p
      role={message.tone === "error" ? "alert" : "status"}
      className={cn("text-sm font-bold", message.tone === "error" ? "text-cobalt-error" : "text-cobalt-cta")}
    >
      {message.text}
    </p>
  );
}

export function StaffPage() {
  const [panel, setPanel] = useState<Panel>("checking");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginMessage, setLoginMessage] = useState<DeskMessage | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [token, setToken] = useState("");
  const [updateMessage, setUpdateMessage] = useState<DeskMessage | null>(null);
  const [updating, setUpdating] = useState(false);

  // A typed-but-unpublished number is never overwritten by a refresh.
  const tokenDirty = useRef(false);
  const panelRef = useRef<Panel>("checking");
  const busyRef = useRef(false);
  const enterSeqRef = useRef(0);
  const numberInputRef = useRef<HTMLInputElement>(null);

  const showPanel = useCallback((next: Panel) => {
    panelRef.current = next;
    setPanel(next);
  }, []);

  const showLogin = useCallback(
    (message: string) => {
      setLoginMessage(message ? { tone: "error", text: message } : null);
      setPassword("");
      showPanel("login");
    },
    [showPanel],
  );

  const refreshCurrentToken = useCallback(async () => {
    const current = await loadCurrentToken();
    if (current !== null && !tokenDirty.current) setToken(String(current));
  }, []);

  // Legacy enterDeskIfStaff: verify fresh, then show the update panel
  // with the current token loaded, or the login panel with the honest
  // reason. Signed-out simply gets the login form.
  const enterDesk = useCallback(async () => {
    const seq = ++enterSeqRef.current;
    const access = await verifyStaffAccess();
    if (seq !== enterSeqRef.current) return;
    if (!access.ok) {
      showLogin(
        access.reason === "not-staff"
          ? STAFF_DENIED_MESSAGE
          : access.reason === "unverified"
            ? STAFF_UNVERIFIED_MESSAGE
            : "",
      );
      return;
    }
    setLoginMessage(null);
    setPassword("");
    showPanel("update");
    void refreshCurrentToken();
  }, [refreshCurrentToken, showLogin, showPanel]);

  useEffect(() => {
    void enterDesk();
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    getSupabaseBrowserClient()
      .then((supabase) => {
        if (cancelled) return;
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
          if (session) startPresenceHeartbeat(session);
          else stopPresenceHeartbeat();
          if (event === "SIGNED_OUT") {
            enterSeqRef.current++;
            tokenDirty.current = false;
            setToken("");
            setUpdateMessage(null);
            showLogin("");
          }
        });
        unsubscribe = () => subscription.unsubscribe();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
      // Presence heartbeat is sitewide (Providers) now: leaving
      // Staff must not stop it for the rest of the site.
    };
  }, [enterDesk, showLogin]);

  // Legacy focuses the number field when the update panel appears.
  useEffect(() => {
    if (panel === "update") numberInputRef.current?.focus();
  }, [panel]);

  // Live board, refresh in place: returning to the tab reloads the
  // current token under the panel — unless staff are mid-edit or an
  // update is in flight, in which case their number stays untouched.
  useEffect(() => {
    const refresh = () => {
      if (document.hidden || panelRef.current !== "update" || busyRef.current) return;
      void refreshCurrentToken();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshCurrentToken]);

  async function onSignIn(event: React.FormEvent) {
    event.preventDefault();
    if (signingIn) return;
    setSigningIn(true);
    busyRef.current = true;
    try {
      const signedIn = await signInStaff(email, password);
      if (!signedIn) {
        showLogin(STAFF_SIGNIN_FAILED_MESSAGE);
        return;
      }
      await enterDesk();
    } finally {
      setSigningIn(false);
      busyRef.current = false;
    }
  }

  async function onUpdate(event: React.FormEvent) {
    event.preventDefault();
    if (updating) return;
    const value = Number(token);
    if (token.trim() === "" || !Number.isInteger(value) || value < 0) return;
    setUpdating(true);
    busyRef.current = true;
    try {
      const result = await updateReadyToken(value);
      if (result.status === "updated") {
        tokenDirty.current = false;
        setToken(String(result.readyToken));
        setUpdateMessage({ tone: "success", text: STAFF_UPDATED_MESSAGE });
      } else if (result.status === "unverified") {
        showLogin(STAFF_UNVERIFIED_MESSAGE);
      } else if (result.status === "denied") {
        showLogin(STAFF_DENIED_MESSAGE);
      } else {
        setUpdateMessage({ tone: "error", text: result.message });
      }
    } finally {
      setUpdating(false);
      busyRef.current = false;
    }
  }

  async function onSignOut() {
    // Legacy signed out and reloaded; here the desk returns to its own
    // login panel in place (a reload would bounce through the site
    // login gate instead of back to this form).
    try {
      await signOutStaff();
    } catch {
      // The SIGNED_OUT listener / login panel below still applies.
    }
    tokenDirty.current = false;
    setToken("");
    setUpdateMessage(null);
    showLogin("");
  }

  return (
    <section className="wrap grid min-h-[var(--viewport-staff)] place-items-center pt-11 pb-[var(--space-page-bottom)] max700:min-h-[var(--viewport-staff-mobile)] max700:py-[var(--space-section-gap-sm)]">
      <Card
        className="glass mx-auto w-full max-w-[var(--dimension-modal-md)]"
        aria-busy={panel === "checking"}
      >
        <CardContent className="flex flex-col gap-5 p-[var(--space-card-inset-lg)] max700:px-[var(--space-card-inset)] max700:py-7">
          {panel === "checking" ? (
            <>
              <Kicker />
              <h1 className="mt-1.5 mb-2.5 text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
                Sign in
              </h1>
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted" aria-live="polite">
                Checking your session…
              </p>
            </>
          ) : panel === "login" ? (
            <>
              <Kicker />
              <div>
                <h1 className="mt-1.5 mb-2.5 text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
                  Sign in
                </h1>
                <p className="mb-6 text-sm leading-[var(--leading-copy)] font-medium text-cobalt-muted">
                  Use the laundry staff email and password.
                </p>
              </div>
              <form onSubmit={(event) => void onSignIn(event)} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="staff-email">Staff email</Label>
                  <Input
                    id="staff-email"
                    type="email"
                    placeholder="you@lnmiit.ac.in"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="staff-password">Password</Label>
                  <Input
                    id="staff-password"
                    type="password"
                    placeholder="Password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </div>
                <Message message={loginMessage} />
                <Button type="submit" size="wide" className="w-full" disabled={signingIn}>
                  {signingIn ? "Signing in..." : "Sign in"}
                </Button>
              </form>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <Kicker />
                <Button type="button" variant="secondary" size="compact" onClick={() => void onSignOut()}>
                  Sign out
                </Button>
              </div>
              <div>
                <h1 className="mt-1.5 mb-2.5 text-[length:var(--card-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
                  What token is ready?
                </h1>
                <p className="mb-6 text-sm leading-[var(--leading-copy)] font-medium text-cobalt-muted">
                  Enter the latest number, then press update.
                </p>
              </div>
              <form onSubmit={(event) => void onUpdate(event)} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="staff-ready-token">Ready through token</Label>
                  <Input
                    ref={numberInputRef}
                    id="staff-ready-token"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    required
                    value={token}
                    onChange={(event) => {
                      tokenDirty.current = true;
                      setToken(event.target.value);
                    }}
                    className="h-auto border-2 px-4 py-3 text-left text-[length:var(--type-token)] leading-none font-bold tracking-[length:var(--tracking-tight)] tabular-nums max700:text-[length:var(--type-token-mobile)]"
                  />
                </div>
                <Button type="submit" size="wide" className="w-full" disabled={updating}>
                  {updating ? "Updating..." : "Update live board"}
                </Button>
                <Message message={updateMessage} />
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
