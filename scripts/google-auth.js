import { AUTH, EXTERNAL_URLS, RPCS, STORAGE_KEYS } from "./config.js";

// Shared fast Google sign-in: One Tap on-page when possible, existing
// Supabase redirect OAuth as fallback, last-account login hint, and
// explicit-sign-out suppression so One Tap never signs someone straight
// back in after they chose to sign out.

export function rememberLastGoogleAccount(session) {
  const email = session?.user?.email;
  if (!email) return;
  try {
    localStorage.setItem(STORAGE_KEYS.lastGoogleAccount, JSON.stringify({ email }));
  } catch { /* storage unavailable: hint is optional */ }
}

export function lastGoogleLoginHint() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.lastGoogleAccount) || "null");
    return typeof saved?.email === "string" && saved.email.includes("@") ? saved.email : null;
  } catch {
    return null;
  }
}

export function suppressGoogleOneTap() {
  try { sessionStorage.setItem(STORAGE_KEYS.suppressGoogleOneTap, "1"); } catch {}
  try { window.google?.accounts?.id?.disableAutoSelect(); } catch {}
}

function clearOneTapSuppression() {
  try { sessionStorage.removeItem(STORAGE_KEYS.suppressGoogleOneTap); } catch {}
}

function oneTapSuppressed() {
  try { return sessionStorage.getItem(STORAGE_KEYS.suppressGoogleOneTap) === "1"; }
  catch { return false; }
}

export function recordSigninStat(supabase, method, event) {
  // Lifetime aggregate only; never blocks sign-in if stats are absent.
  void supabase.rpc(RPCS.recordSigninStat, { p_method: method, p_event: event })
    .then(({ error }) => {
      if (error) console.debug("Sign-in stat could not be recorded.", error.message);
    })
    .catch(() => {});
}

export async function startGoogleOAuth(supabase, redirectTo) {
  clearOneTapSuppression();
  recordSigninStat(supabase, "oauth", "started");
  const hint = lastGoogleLoginHint();
  const options = {};
  if (redirectTo) options.redirectTo = redirectTo;
  if (hint) options.queryParams = { login_hint: hint };
  return supabase.auth.signInWithOAuth({ provider: "google", options });
}

export async function signOutGoogle(supabase) {
  suppressGoogleOneTap();
  return supabase.auth.signOut();
}

let googleIdentityPromise = null;
function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  googleIdentityPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = EXTERNAL_URLS.googleIdentityScript;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => reject(new Error(AUTH.labels.oneTapFailed));
    document.head.append(script);
  });
  return googleIdentityPromise;
}

async function createNoncePair() {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return { raw, hashed };
}

export async function initGoogleOneTap({ supabase, onSuccess, onError }) {
  if (!AUTH.googleClientId || oneTapSuppressed()) return false;
  try {
    const [google, nonce] = await Promise.all([loadGoogleIdentity(), createNoncePair()]);
    if (!google?.accounts?.id || oneTapSuppressed()) return false;
    const hint = lastGoogleLoginHint();
    google.accounts.id.initialize({
      client_id: AUTH.googleClientId,
      callback: async (response) => {
        try {
          if (!response?.credential) throw new Error(AUTH.labels.oneTapFailed);
          const { data, error } = await supabase.auth.signInWithIdToken({
            provider: "google",
            token: response.credential,
            nonce: nonce.raw,
          });
          if (error) throw error;
          clearOneTapSuppression();
          rememberLastGoogleAccount(data.session);
          recordSigninStat(supabase, "one_tap", "success");
          await onSuccess?.(data.session);
        } catch (error) {
          console.error("Google One Tap sign-in failed.", error);
          onError?.(error);
        }
      },
      nonce: nonce.hashed,
      auto_select: Boolean(hint && AUTH.oneTap.autoSelectWithHint),
      cancel_on_tap_outside: AUTH.oneTap.cancelOnTapOutside,
      use_fedcm_for_prompt: AUTH.oneTap.useFedcmForPrompt,
      itp_support: AUTH.oneTap.itpSupport,
      context: AUTH.oneTap.context,
      prompt_parent_id: AUTH.oneTap.promptParentId,
      ...(hint ? { login_hint: hint } : {}),
    });
    google.accounts.id.prompt((notification) => {
      if (notification.isDisplayed?.() || notification.isSkippedMoment?.()) {
        recordSigninStat(supabase, "one_tap", "shown");
      } else if (notification.isNotDisplayed?.() || notification.isDismissedMoment?.()) {
        console.debug("Google One Tap not displayed:", notification.getNotDisplayedReason?.() || notification.getDismissedReason?.() || "unknown");
      }
    });
    return true;
  } catch (error) {
    console.error("Google One Tap could not start.", error);
    return false;
  }
}
