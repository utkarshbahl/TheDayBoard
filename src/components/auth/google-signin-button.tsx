"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { GoogleIcon } from "./google-icon";

// Legacy storage key (STORAGE_KEYS.lastGoogleAccount in scripts/config.js):
// the last signed-in Google account is passed as a login hint so repeat
// sign-in is one tap on the right account.
const LAST_GOOGLE_ACCOUNT_KEY = "thedayboard-last-google-account-v1";

function lastGoogleLoginHint(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_GOOGLE_ACCOUNT_KEY) || "null") as {
      email?: unknown;
    } | null;
    return typeof saved?.email === "string" && saved.email.includes("@") ? saved.email : null;
  } catch {
    return null;
  }
}

/**
 * Google-only sign-in (Apple / email OTP were rejected). Starts the
 * Supabase OAuth redirect; /auth/callback exchanges the code and sends
 * the user to `next`. Slim 52px full-width button, as on the v1049 card.
 */
export function GoogleSignInButton({ next = "/" }: { next?: string }) {
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState("");

  const start = async () => {
    setStarting(true);
    setMessage("");
    try {
      const supabase = await getSupabaseBrowserClient();
      const hint = lastGoogleLoginHint();
      // Post-sign-in destination travels in a short-lived cookie, NOT
      // in redirectTo: Supabase matches redirectTo against the Auth
      // allowlist, and a ?next= query made the preview callback miss
      // the exact allowlist entry, silently falling back to the Site
      // URL (main website). Plain origin callback matches everywhere.
      // biome-ignore lint/suspicious/noDocumentCookie: short-lived same-site handoff cookie, value is encodeURIComponent-escaped
      document.cookie = `thedayboard-auth-next=${encodeURIComponent(next)}; Path=/; Max-Age=600; SameSite=Lax`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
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
      } else if (error instanceof Error && error.message) {
        setMessage(error.message);
      } else {
        setMessage("Google sign-in could not be started.");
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
        className="h-[52px] w-full gap-3.5 text-[17px] font-extrabold disabled:opacity-65"
      >
        <GoogleIcon className="size-6 shrink-0" />
        <span>Continue with Google</span>
      </Button>
      <p role="status" aria-live="polite" className="mt-3 min-h-[18px] text-sm text-destructive">
        {message}
      </p>
    </div>
  );
}
