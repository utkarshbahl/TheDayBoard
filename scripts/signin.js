import { supabase } from "./supabase.js";
import { clearCachedProfile, getInitials, isSafeAvatarUrl, writeCachedProfile } from "./profile-utils.js";
import "./brand.js?v=20261224";
import "./ui-polish.js?v=20261216-cool-theme";
import { TABLES, EXTERNAL_URLS } from "./config.js";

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

const themeKey = "lnmiit-theme";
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
const AUTH_REDIRECT_ORIGIN = EXTERNAL_URLS.siteOrigin;
let currentTheme = "light";
try {
  const savedTheme = localStorage.getItem(themeKey);
  currentTheme = savedTheme === "dusk" || savedTheme === "light" ? savedTheme : "light";
} catch (error) {
  console.error("Theme preference could not be read.", error);
}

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

const themeAvailability = await supabase.from(TABLES.siteSettings).select("value").eq("key", "theme_enabled").maybeSingle();
if (themeAvailability.error) console.error("Theme availability could not be loaded.", themeAvailability.error);
if (themeAvailability.data?.value === "false") {
  applyTheme("light");
  themeToggle?.setAttribute("hidden", "");
  try { localStorage.setItem(themeKey, "light"); } catch (error) { console.error("Light theme preference could not be saved.", error); }
}

const hadOAuthReturn = window.location.hash.includes("access_token") || window.location.search.includes("code=");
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
      ? `profile.html?return=${encodeURIComponent(returnPath)}`
      : "profile.html";
    editProfileLink.textContent = username ? "Personalize profile" : "Create your profile →";
  }
  if (continueSiteLink) {
    continueSiteLink.href = returnPath === "/" ? "index.html" : returnPath;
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
  sessionText.textContent = `Signed in as ${session.user.email || "your Google account"}.`;
  renderProfileSummary(session, null);

  const [{ data: profile, error }, { data: setupSetting }, { data: tutorialSetting, error: tutorialError }] = await Promise.all([
    supabase
      .from("user_profiles")
      .select("id, display_name, username, avatar_url, updated_at")
      .eq("id", session.user.id)
      .maybeSingle(),
    supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", "profile_setup_required")
      .maybeSingle(),
    supabase
      .from(TABLES.siteSettings)
      .select("value")
      .eq("key", "onboarding_tutorial_enabled")
      .maybeSingle(),
  ]);

  if (!error && profile) {
    writeCachedProfile(session.user.id, profile);
    renderProfileSummary(session, profile);
  }

  const setupRequired = setupSetting?.value !== "false";
  // Invite links (e.g. /listen?room=433775) bounce signed-out users
  // here with ?return=… — after OAuth, go straight back so the room
  // auto-joins instead of stranding them on the sign-in page.
  if (hadOAuthReturn && !error && profile?.username && returnPath && returnPath !== "/") {
    window.location.replace(returnPath);
    return;
  }
  if (tutorialError) {
    console.error("The onboarding tutorial setting could not be loaded.", tutorialError);
  }
  if (hadOAuthReturn && !error && !profile?.username) {
    if (!tutorialError && tutorialSetting?.value !== "false") {
      const welcomeUrl = new URL("index.html", window.location.href);
      if (returnPath && returnPath !== "/" && !/^\/profile(?:\.html)?$/i.test(returnPath)) {
        welcomeUrl.searchParams.set("return", returnPath);
      }
      window.location.replace(welcomeUrl.href);
    } else if (setupRequired) {
      const setupUrl = new URL("profile.html", window.location.href);
      setupUrl.searchParams.set("setup", "1");
      if (returnPath && returnPath !== "/" && !/^\/profile(?:\.html)?$/i.test(returnPath)) {
        setupUrl.searchParams.set("return", returnPath);
      }
      window.location.replace(setupUrl.href);
    }
  }
};

const { data: { session } } = await supabase.auth.getSession();
await updateSession(session);
supabase.auth.onAuthStateChange((_event, nextSession) => {
  void updateSession(nextSession);
});

button?.addEventListener("click", async () => {
  button.disabled = true;
  message.textContent = "";
  const options = {};
  if (["http:", "https:"].includes(window.location.protocol)) {
    const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
    const origin = isLocal ? window.location.origin : AUTH_REDIRECT_ORIGIN;
    options.redirectTo = `${origin}/signin.html${requestedReturn ? `?return=${encodeURIComponent(returnPath)}` : ""}`;
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options,
  });
  if (error) {
    button.disabled = false;
    message.textContent = error.message || "Google sign-in could not be started.";
  }
});

signOut?.addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) {
    message.textContent = error.message || "Sign out could not be completed.";
    return;
  }
  clearCachedProfile();
  await updateSession(null);
});
