import { supabase } from "./supabase.js";
import { clearCachedProfile, getInitials, isSafeAvatarUrl, writeCachedProfile } from "./profile-utils.js?v=20261231-fix1042";
import "./brand.js?v=20261231-fix1042";
import "./ui-polish.js?v=20261231-fix1042";
import { TABLES, SITE_ORIGIN, STORAGE_KEYS, SITE_SETTING_KEYS, PROFILE, resolveInitialTheme } from "./config.js";
import { initGoogleOneTap, recordSigninStat, rememberLastGoogleAccount, signOutGoogle, startGoogleOAuth } from "./google-auth.js?v=20261231-fix1042";
import { ensureUsername } from "./username-gate.js?v=20261231-fix1042";

const button = document.querySelector("#googleSignIn");
const message = document.querySelector("#signinMessage");
const sessionText = document.querySelector("#signinSession");
const signOut = document.querySelector("#signOut");
const highlights = document.querySelector("#signinHighlights");
const privacyNote = document.querySelector("#signinPrivacyNote");
const profilePreview = document.querySelector("#signinProfilePreview");
const profileAvatar = document.querySelector("#signinProfileAvatar");
const profileName = document.querySelector("#signinProfileName");
const profileHandle = document.querySelector("#signinProfileHandle");
const actionsStack = document.querySelector("#signinActionsStack");
const editProfileLink = document.querySelector("#editProfileLink");
const continueSiteLink = document.querySelector("#continueSiteLink");
const themeToggle = document.querySelector(".theme-toggle");
const themeLabel = themeToggle?.querySelector("[data-theme-toggle-label]");
// New users only: ask batch/branch before first sign-in. Returning users
// (known account/profile on this device) never see it; the choice is
// applied to the profile right after account creation by nav.js.
try {
  const known = localStorage.getItem(STORAGE_KEYS.lastGoogleAccount) || localStorage.getItem(STORAGE_KEYS.profileCache);
  const host = document.querySelector("#signinBatchBranch");
  if (!known && host) {
    const bSel = host.querySelector("#signinBatch"), brSel = host.querySelector("#signinBranch");
    const now = new Date().getFullYear();
    for (let y = now + PROFILE.batchYearsAhead; y >= now - PROFILE.batchYearsBack; y -= 1)
      bSel.insertAdjacentHTML("beforeend", `<option value="${y}">${y} batch</option>`);
    PROFILE.branches.forEach((b) => brSel.insertAdjacentHTML("beforeend", `<option value="${b}">${b}</option>`));
    host.hidden = false;
    const savePending = () => { if (bSel.value && brSel.value)
      localStorage.setItem(STORAGE_KEYS.pendingBatchBranch, JSON.stringify({ batch_year: Number(bSel.value), branch: brSel.value })); };
    host.addEventListener("change", savePending);
    button?.addEventListener("click", savePending);
  }
} catch {}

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
let currentTheme = resolveInitialTheme();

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

const applyThemeAvailability = (themeAvailability) => {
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

const renderProfileSummary = (session, profile) => {
  const metadata = session.user.user_metadata ?? {};
  const displayName = profile?.display_name || metadata.full_name || metadata.name || session.user.email?.split("@")[0] || "Your Name";
  const username = profile?.username || "";
  const avatarUrl = profile?.avatar_url !== undefined && profile?.avatar_url !== null
    ? profile.avatar_url
    : metadata.avatar_url || metadata.picture || "";

  if (profileAvatar) {
    profileAvatar.replaceChildren();
    if (avatarUrl && isSafeAvatarUrl(avatarUrl)) {
      const img = document.createElement("img");
      img.src = avatarUrl;
      img.alt = "";
      profileAvatar.append(img);
    } else {
      profileAvatar.textContent = getInitials(displayName, username, session.user.email);
    }
  }
  if (profileName) profileName.textContent = displayName;
  if (profileHandle) profileHandle.textContent = username ? `@${username}` : "No @username set yet";
  if (editProfileLink) {
    editProfileLink.href = returnPath && returnPath !== "/"
      ? `/profile?return=${encodeURIComponent(returnPath)}`
      : "/profile";
    editProfileLink.textContent = username ? "Personalize profile" : "Create your profile →";
  }
  if (continueSiteLink) {
    continueSiteLink.href = returnPath === "/" ? "/" : returnPath;
  }
};

const updateSession = async (session) => {
  if (!session) {
    button.hidden = false;
    signOut.hidden = true;
    sessionText.hidden = true;
    if (highlights) highlights.hidden = false;
    if (privacyNote) privacyNote.hidden = false;
    if (profilePreview) profilePreview.hidden = true;
    if (actionsStack) actionsStack.hidden = true;
    return;
  }

  button.hidden = true;
  sessionText.hidden = false;
  signOut.hidden = false;
  if (highlights) highlights.hidden = true;
  if (privacyNote) privacyNote.hidden = true;
  if (profilePreview) profilePreview.hidden = false;
  if (actionsStack) actionsStack.hidden = false;
  rememberLastGoogleAccount(session);
  sessionText.textContent = `Signed in as ${session.user.email || "your Google account"}.`;
  renderProfileSummary(session, null);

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
    renderProfileSummary(session, profile);
  }

  const setupRequired = setupSetting?.value !== "false";
  const shouldSkipSignIn = hadOAuthReturn || Boolean(requestedReturn);
  // Invite links bounce signed-out users here with ?return=… — with a
  // session already present, skip sign-in instantly and go straight
  // back. Plain /signin still shows the signed-in card so switching
  // accounts / signing out remains possible.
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
  if (shouldSkipSignIn && !error && !profile?.username && !setupRequired) {
    window.location.replace(returnPath || "/");
  }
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

signOut?.addEventListener("click", async () => {
  const { error } = await signOutGoogle(supabase);
  if (error) {
    message.textContent = error.message || "Sign out could not be completed.";
    return;
  }
  clearCachedProfile();
  await updateSession(null);
});
