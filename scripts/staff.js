import { TABLES, STORAGE_KEYS } from "./config.js";
import { supabase } from "./supabase.js";
import { loadSiteCustomisation } from "./site-customisation.js?v=20261221-gamesstats324";
import { sendPushEvent } from "./push-notifications.js?v=20261221-gamesstats324";
import "./brand.js?v=20261221-gamesstats324";
import "./ui-polish.js?v=20261221-gamesstats324";
import "./traffic.js?v=20261221-gamesstats324";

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
    byId("loginMessage").textContent = "Check the email and password, then try again.";
    return;
  }
  showUpdatePanel();
  loadCurrentToken();
});

byId("updateForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  button.textContent = "Updating...";
  const { error } = await supabase.from(TABLES.laundryStatus).update({ ready_token: Number(byId("newNumber").value) }).eq("id", 1);
  button.disabled = false;
  button.textContent = "Update live board";
  byId("updateMessage").dataset.tone = error ? "error" : "success";
  byId("updateMessage").textContent = error ? `Could not update: ${error.message}` : "Done! Students can see the new number.";
  if (!error) void sendPushEvent(supabase, { action: "laundry" });
});

byId("signOut").addEventListener("click", async () => {
  await supabase.auth.signOut();
  location.reload();
});

const { data: { session } } = await supabase.auth.getSession();
if (session) {
  showUpdatePanel();
  loadCurrentToken();
}
