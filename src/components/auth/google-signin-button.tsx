"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/config/routes";
import { GOOGLE_AUTH } from "@/lib/data/auth-config";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "@/lib/data/central-keys";
import { plainError } from "@/lib/data/plain-error";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/supabase/paths";
import { GoogleIcon } from "./google-icon";

// Legacy google-auth.js, ported: One Tap on-page when the Admin
// google_one_tap_enabled toggle is on (default on), Supabase OAuth
// redirect as fallback, last-account login hint, and explicit
// sign-out suppression so One Tap never signs someone straight
// back in after they chose to sign out.

interface GoogleAccountsId {
  initialize(config: Record<string, unknown>): void;
  prompt(
    callback?: (notification: { isDisplayed?: () => boolean; isSkippedMoment?: () => boolean }) => void,
  ): void;
  disableAutoSelect(): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

function lastGoogleLoginHint(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.lastGoogleAccount) || "null") as {
      email?: unknown;
    } | null;
    return typeof saved?.email === "string" && saved.email.includes("@") ? saved.email : null;
  } catch {
    return null;
  }
}

export function rememberLastGoogleAccount(email: string | null | undefined): void {
  if (!email) return;
  try {
    localStorage.setItem(STORAGE_KEYS.lastGoogleAccount, JSON.stringify({ email }));
  } catch {
    /* hint is optional */
  }
}

function oneTapSuppressed(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.suppressGoogleOneTap) === "1";
  } catch {
    return false;
  }
}

function clearOneTapSuppression(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEYS.suppressGoogleOneTap);
  } catch {
    /* best-effort */
  }
}

type SupabaseBrowser = Awaited<ReturnType<typeof getSupabaseBrowserClient>>;

function recordSigninStat(supabase: SupabaseBrowser, method: string, event: string): void {
  void Promise.resolve(supabase.rpc("record_signin_stat", { p_method: method, p_event: event }))
    .then(({ error }) => {
      if (error) console.debug("Sign-in stat could not be recorded.", error.message);
    })
    .catch(() => {});
}

let googleIdentityPromise: Promise<Window["google"]> | null = null;
function loadGoogleIdentity(): Promise<Window["google"]> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  googleIdentityPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GOOGLE_AUTH.identityScript;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => {
      googleIdentityPromise = null;
      script.remove();
      reject(new Error("One Tap could not finish. Use Continue with Google."));
    };
    document.head.append(script);
  });
  return googleIdentityPromise;
}

async function createNoncePair(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { raw, hashed };
}

/**
 * Google-only sign-in (Apple / email OTP were rejected). One Tap
 * prompts on the sign-in page when Admin allows it; the button
 * starts the Supabase OAuth redirect. /auth/callback exchanges the
 * OAuth code and sends the user to `next`; One Tap lands a session
 * directly and navigates to `next` itself.
 */
export function GoogleSignInButton({ next = "/" }: { next?: string }) {
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState("");
  const oneTapStarted = useRef(false);

  useEffect(() => {
    if (oneTapStarted.current) return;
    oneTapStarted.current = true;
    let cancelled = false;
    void (async () => {
      try {
        if (oneTapSuppressed()) return;
        const supabase = await getSupabaseBrowserClient();
        const [{ data: sessionData }, setting] = await Promise.all([
          supabase.auth.getSession(),
          supabase
            .from("site_settings")
            .select("value")
            .eq("key", SITE_SETTING_KEYS.googleOneTapEnabled)
            .maybeSingle(),
        ]);
        if (cancelled || sessionData.session || setting.data?.value === "false") return;
        const [google, nonce] = await Promise.all([loadGoogleIdentity(), createNoncePair()]);
        if (cancelled || !google?.accounts?.id || oneTapSuppressed()) return;
        const hint = lastGoogleLoginHint();
        google.accounts.id.initialize({
          client_id: GOOGLE_AUTH.clientId,
          callback: async (response: { credential?: string }) => {
            try {
              if (!response?.credential) throw new Error("One Tap could not finish.");
              const { data, error } = await supabase.auth.signInWithIdToken({
                provider: "google",
                token: response.credential,
                nonce: nonce.raw,
              });
              if (error) throw error;
              clearOneTapSuppression();
              rememberLastGoogleAccount(data.session?.user?.email);
              recordSigninStat(supabase, "one_tap", "success");
              window.location.replace(safeNextPath(next));
            } catch (error) {
              console.error("Google One Tap sign-in failed.", error);
              // Fallback button stays; never block sign-in on One Tap.
            }
          },
          nonce: nonce.hashed,
          auto_select: Boolean(hint && GOOGLE_AUTH.oneTap.autoSelectWithHint),
          cancel_on_tap_outside: GOOGLE_AUTH.oneTap.cancelOnTapOutside,
          use_fedcm_for_prompt: GOOGLE_AUTH.oneTap.useFedcmForPrompt,
          itp_support: GOOGLE_AUTH.oneTap.itpSupport,
          context: GOOGLE_AUTH.oneTap.context,
          ...(hint ? { login_hint: hint } : {}),
        });
        google.accounts.id.prompt((notification) => {
          if (notification.isDisplayed?.() || notification.isSkippedMoment?.()) {
            recordSigninStat(supabase, "one_tap", "shown");
          }
        });
      } catch {
        // One Tap unavailable (blocked script, no config): the
        // Continue with Google redirect below is the fallback.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [next]);

  const start = async () => {
    setStarting(true);
    setMessage("");
    try {
      const supabase = await getSupabaseBrowserClient();
      clearOneTapSuppression();
      recordSigninStat(supabase, "oauth", "started");
      const hint = lastGoogleLoginHint();
      // Post-sign-in destination travels in a short-lived cookie, NOT
      // in redirectTo: Supabase matches redirectTo against the Auth
      // allowlist, and a next query made the preview callback miss
      // the exact allowlist entry, silently falling back to the Site
      // URL (main website). Plain origin callback matches everywhere.
      // biome-ignore lint/suspicious/noDocumentCookie: short-lived same-site handoff cookie, value is encodeURIComponent-escaped
      document.cookie = `${STORAGE_KEYS.authNextCookie}=${encodeURIComponent(safeNextPath(next))}; Path=/; Max-Age=600; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}${ROUTES.authCallback}`,
          ...(hint ? { queryParams: { login_hint: hint } } : {}),
        },
      });
      if (error) throw error;
      // On success the browser is navigating to Google; keep the button
      // disabled so it cannot be double-fired.
    } catch (error) {
      setStarting(false);
      if (error instanceof Error && error.message === "Site config unavailable") {
        setMessage("Sign-in is not configured yet. Try again later.");
      } else {
        setMessage(plainError(error, "Google sign-in could not be started."));
      }
    }
  };

  return (
    <div>
      <Button
        type="button"
        onClick={start}
        disabled={starting}
        aria-busy={starting}
        className="mt-2 h-[var(--google-button-height)] w-full gap-3.5 rounded-[var(--radius)] border border-cobalt-cta px-6 py-0 text-[length:var(--type-body-lg)] font-extrabold transition-transform duration-[var(--motion-fast)] hover:-translate-y-px disabled:cursor-wait disabled:opacity-65"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white">
          <GoogleIcon className="size-[var(--dimension-icon-xl)] shrink-0" />
        </span>
        <span>Continue with Google</span>
      </Button>
      <p
        role="status"
        aria-live="polite"
        className="mt-3 min-h-[var(--dimension-icon-md)] text-[length:var(--type-meta)] text-destructive"
      >
        {message}
      </p>
    </div>
  );
}
