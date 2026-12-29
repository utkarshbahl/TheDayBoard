import { supabase } from "./supabase.js";
import { writeCachedProfile } from "./profile-utils.js?v=20261226-fix924";
import "./brand.js?v=20261226-fix924";
import "./ui-polish.js?v=20261226-fix924";
import { TABLES, SITE_ORIGIN, STORAGE_KEYS, SITE_SETTING_KEYS, resolveInitialTheme } from "./config.js";
import { initGoogleOneTap, recordSigninStat, rememberLastGoogleAccount, startGoogleOAuth } from "./google-auth.js?v=20261226-fix924";
import { ensureUsername } from "./username-gate.js?v=20261226-fix924";

const button = document.querySelector("#googleSignIn");
const message = document.querySelector("#signinMessage");
const highlights = document.querySelector("#signinHighlights");
const privacyNote = document.querySelector("#signinPrivacyNote");
const themeToggle = document.querySelector(".theme-toggle");
const themeLabel = themeToggle?.querySelector("[data-theme-toggle-label]");

const themeKey = STORAGE_KEYS.theme;
const root = document.documentElement;
const requestedReturn = new URLSearchParams(window.location.search).get("return");
const returnUrl = requestedReturn?.startsWith("/") && !requestedReturn.startsWith("//")
  ? new URL(requestedReturn, window.location.origin)
  : null;
const returnPath = returnUrl
  && returnUrl.origin === window.location.origin
  && !/^\/signin(?:\.html)?\/?$/i.test(returnUrl.pathname)
  ? `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`
  : "/";
// Central resolution only — resetting to light here overshadowed the
// pre-paint/Admin default and caused the light/dark flash on sign-in.
let currentTheme = "dusk"; // sign-in: dark theme

const applyTheme = (theme) => {
  currentTheme = theme;
  root.dataset.theme = theme;
  themeToggle?.setAttribute("aria-pressed", String(theme === "dusk"));
  if (themeLabel) themeLabel.textContent = theme === "dusk" ? "Dark" : "Light";
};

applyTheme(currentTheme);
themeToggle?.addEventListener("click", () => {
  const nextTheme = currentTheme === "dusk" ? "light" : "dusk";
  try {
    localStorage.setItem(themeKey, nextTheme);
  } catch (error) {
    console.error("Theme preference could not be saved.", error);
  }
  applyTheme(nextTheme);
});

const applyThemeAvailability = (themeAvailability) => { return; // sign-in ignores customisation
  if (themeAvailability.error) console.error("Theme availability could not be loaded.", themeAvailability.error);
  if (themeAvailability.data?.value === "false") {
    applyTheme("light");
    themeToggle?.setAttribute("hidden", "");
    try { localStorage.setItem(themeKey, "light"); } catch (error) { console.error("Light theme preference could not be saved.", error); }
  }
};

let hadOAuthReturn = window.location.hash.includes("access_token") || window.location.search.includes("code=");
if (hadOAuthReturn) {
  history.replaceState(null, "", `${window.location.pathname}${requestedReturn ? `?return=${encodeURIComponent(returnPath)}` : ""}`);
}


const updateSession = async (session) => {
  if (!session) {
    button.hidden = false;
    if (highlights) highlights.hidden = false;
    if (privacyNote) privacyNote.hidden = false;
    return;
  }

  button.hidden = true;
  rememberLastGoogleAccount(session);

  // Profile creation/username assignment, profile read and setup
  // setting all run together; the DB trigger normally created the
  // profile already, ensureUsername is the fast guarantee.
  const [ensuredProfile, profileResult, setupResult] = await Promise.all([
    ensureUsername({ supabase, user: session.user }),
    supabase
      .from(TABLES.userProfiles)
      .select("id, display_name, username, avatar_url, updated_at")
      .eq("id", session.user.id)
      .maybeSingle(),
    supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", SITE_SETTING_KEYS.profileSetupRequired)
      .maybeSingle(),
  ]);
  const profile = profileResult.data?.username
    ? profileResult.data
    : (ensuredProfile && typeof ensuredProfile === "object" ? ensuredProfile : profileResult.data);
  const error = profileResult.error;
  const setupSetting = setupResult.data;

  if (!error && profile) {
    writeCachedProfile(session.user.id, profile);
  }

  const setupRequired = setupSetting?.value !== "false";
  const shouldSkipSignIn = true;
  // Signed-in visiting sign-in goes home (or return path).
  if (shouldSkipSignIn && !error && profile?.username) {
    window.location.replace(returnPath || "/");
    return;
  }
  if (shouldSkipSignIn && !error && !profile?.username && setupRequired) {
    const setupUrl = new URL("/profile", window.location.href);
    setupUrl.searchParams.set("setup", "1");
    if (returnPath && returnPath !== "/" && !/^\/profile(?:\.html)?$/i.test(returnPath)) {
      setupUrl.searchParams.set("return", returnPath);
    }
    window.location.replace(setupUrl.href);
    return;
  }
  window.location.replace(returnPath || "/");
};

const [themeAvailability, sessionResult, oneTapSetting] = await Promise.all([
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.themeEnabled).maybeSingle(),
  supabase.auth.getSession(),
  supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.googleOneTapEnabled).maybeSingle(),
]);
applyThemeAvailability(themeAvailability);
const session = sessionResult.data?.session ?? null;
if (session && hadOAuthReturn) recordSigninStat(supabase, "oauth", "success");
await updateSession(session);
let oneTapStarted = false;
const maybeStartOneTap = () => {
  if (oneTapStarted || oneTapSetting.data?.value === "false") return;
  oneTapStarted = true;
  void initGoogleOneTap({
    supabase,
    onSuccess: async (nextSession) => {
      hadOAuthReturn = true;
      await updateSession(nextSession);
      if (!requestedReturn) window.location.replace(returnPath || "/");
    },
    onError: () => { message.textContent = ""; },
  });
};
if (!session) maybeStartOneTap();
supabase.auth.onAuthStateChange((_event, nextSession) => {
  void updateSession(nextSession);
});

button?.addEventListener("click", async () => {
  button.disabled = true;
  message.textContent = "";
  const redirectTo = ["http:", "https:"].includes(window.location.protocol)
    ? `${SITE_ORIGIN}/signin${requestedReturn ? `?return=${encodeURIComponent(returnPath)}` : ""}`
    : null;
  const { error } = await startGoogleOAuth(supabase, redirectTo);
  if (error) {
    button.disabled = false;
    message.textContent = error.message || "Google sign-in could not be started.";
  }
});

