import { TABLES, STORAGE_KEYS, ROLES } from "./config.js";
import { supabase } from "./supabase.js";
import { startPresenceHeartbeat, stopPresenceHeartbeat } from "./presence.js?v=20261226-grouptripsearchgroupplanstatus725";
import { loadSiteCustomisation } from "./site-customisation.js?v=20261226-grouptripsearchgroupplanstatus725";
import { sendPushEvent } from "./push-notifications.js?v=20261226-grouptripsearchgroupplanstatus725";
import "./brand.js?v=20261226-grouptripsearchgroupplanstatus725";
import "./ui-polish.js?v=20261226-grouptripsearchgroupplanstatus725";
import "./traffic.js?v=20261226-grouptripsearchgroupplanstatus725";

const byId = (id) => document.getElementById(id);
void loadSiteCustomisation(supabase);

const THEME_KEY = STORAGE_KEYS.theme;
const root = document.documentElement;
const themeToggle = document.querySelector(".theme-toggle");
const themeLabel = themeToggle?.querySelector("[data-theme-toggle-label]");
const syncTheme = (theme) => {
  const isDusk = theme === "dusk";
  root.dataset.theme = isDusk ? "dusk" : "light";
  themeToggle?.setAttribute("aria-pressed", String(isDusk));
  if (themeLabel) themeLabel.textContent = isDusk ? "Dark" : "Light";
};
syncTheme(root.dataset.theme === "dusk" ? "dusk" : "light");
themeToggle?.addEventListener("click", () => {
  const next = root.dataset.theme === "dusk" ? "light" : "dusk";
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  syncTheme(next);
});

function showUpdatePanel() {
  byId("loginPanel").classList.add("hidden");
  byId("updatePanel").classList.remove("hidden");
  byId("newNumber").focus();
}

function showLoginPanel(message = "") {
  byId("updatePanel").classList.add("hidden");
  byId("loginPanel").classList.remove("hidden");
  const loginMessage = byId("loginMessage");
  loginMessage.dataset.tone = message ? "error" : "";
  loginMessage.textContent = message;
}

// The desk is staff-only: a signed-in session alone is NOT enough.
// Verify the role against a fresh token + fresh user record (same
// pattern as the Admin page) so a revoked role loses access now,
// not whenever the cached JWT expires. Never sign the user out
// here: not being staff must not log them out of the whole site.
async function verifyStaffAccess() {
  const { data: { session: cachedSession } } = await supabase.auth.getSession();
  if (!cachedSession) return { ok: false, reason: "signed-out" };
  let session = null;
  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (!error) session = data?.session ?? null;
  } catch { session = null; }
  session ??= cachedSession;
  const { data: freshUser, error: userError } = await supabase.auth.getUser()
    .catch(() => ({ data: null, error: true }));
  if (userError || !freshUser?.user) return { ok: false, reason: "unverified" };
  const ok = ROLES.staffDesk.includes(session.user.app_metadata?.role)
    && ROLES.staffDesk.includes(freshUser.user.app_metadata?.role);
  return { ok, reason: ok ? "" : "not-staff" };
}

const DENIED_MESSAGE = "This account is not authorised for the laundry desk. You are still signed in to the website.";
const UNVERIFIED_MESSAGE = "Your session could not be verified just now. You are still signed in — check your connection and reload this page.";

async function enterDeskIfStaff() {
  const { ok, reason } = await verifyStaffAccess();
  if (!ok) {
    showLoginPanel(reason === "not-staff" ? DENIED_MESSAGE
      : reason === "unverified" ? UNVERIFIED_MESSAGE : "");
    return false;
  }
  showUpdatePanel();
  loadCurrentToken();
  return true;
}

async function loadCurrentToken() {
  const { data } = await supabase.from(TABLES.laundryStatus).select("ready_token").eq("id", 1).single();
  if (data) byId("newNumber").value = data.ready_token;
}

byId("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  button.textContent = "Signing in...";
  const { error } = await supabase.auth.signInWithPassword({
    email: byId("staffEmail").value.trim(),
    password: byId("staffPassword").value,
  });
  button.disabled = false;
  button.textContent = "Sign in";
  if (error) {
    showLoginPanel("Check the email and password, then try again.");
    return;
  }
  await enterDeskIfStaff();
});

byId("updateForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  button.textContent = "Updating...";
  // Re-verify on every update: a role revoked while this panel sat
  // open must stop working immediately.
  const { ok, reason } = await verifyStaffAccess();
  if (!ok) {
    button.disabled = false;
    button.textContent = "Update live board";
    showLoginPanel(reason === "unverified" ? UNVERIFIED_MESSAGE : DENIED_MESSAGE);
    return;
  }
  // .select() so an RLS-blocked update (zero rows, no error) can
  // never be reported as success.
  const { data, error } = await supabase.from(TABLES.laundryStatus)
    .update({ ready_token: Number(byId("newNumber").value) })
    .eq("id", 1)
    .select("ready_token");
  button.disabled = false;
  button.textContent = "Update live board";
  const updated = !error && Array.isArray(data) && data.length > 0;
  byId("updateMessage").dataset.tone = updated ? "success" : "error";
  byId("updateMessage").textContent = updated
    ? "Done! Students can see the new number."
    : `Could not update: ${error?.message || "this account is not authorised for the laundry desk."}`;
  if (updated) void sendPushEvent(supabase, { action: "laundry" });
});

byId("signOut").addEventListener("click", async () => {
  await supabase.auth.signOut();
  location.reload();
});

supabase.auth.onAuthStateChange((event, session) => {
  if (session) startPresenceHeartbeat(supabase, session); else stopPresenceHeartbeat();
  if (event === "SIGNED_OUT") showLoginPanel();
});

await enterDeskIfStaff();
