// Admin-only global UI mode switch. Writes ui_version to
// site_settings for the whole site; non-admins never see the toggle.
import { supabase } from "./supabase.js";
import { TABLES, TIMEOUTS } from "./config.js";

const CACHE_KEY = "dayboard-ui-version-v1";
const PENDING_TOAST_KEY = "dayboard-ui-switch-toast";

export const isAdminSession = (session) =>
  session?.user?.app_metadata?.role === "admin";

export async function getAdminSession() {
  try {
    const { data: cached } = await supabase.auth.getSession();
    if (!cached?.session) return null;
    // Fresh token + server user check: a revoked admin must not
    // be able to write ui_version with a stale JWT.
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !isAdminSession(data?.session)) return null;
    const { data: fresh, error: userError } = await supabase.auth.getUser();
    if (userError || fresh?.user?.app_metadata?.role !== "admin") return null;
    return data.session;
  } catch { return null; }
}

export function showUiToast(message) {
  document.querySelector(".ui-mode-toast")?.remove();
  const toast = document.createElement("div");
  toast.className = "ui-mode-toast";
  toast.setAttribute("role", "status");
  toast.textContent = message;
  document.body.append(toast);
  requestAnimationFrame(() => toast.classList.add("is-visible"));
  setTimeout(() => {
    toast.classList.remove("is-visible");
    setTimeout(() => toast.remove(), TIMEOUTS.debounceMs);
  }, TIMEOUTS.toastMs);
}

export function showPendingUiToast() {
  try {
    const message = sessionStorage.getItem(PENDING_TOAST_KEY);
    if (!message) return;
    sessionStorage.removeItem(PENDING_TOAST_KEY);
    showUiToast(message);
  } catch { /* ignore */ }
}

// Returns true on success. On failure the UI is left unchanged.
export async function switchUiVersion(next) {
  const session = await getAdminSession();
  if (!session) { showUiToast("Only admins can switch the site UI."); return false; }
  const { error } = await supabase.from(TABLES.siteSettings)
    .upsert({ key: "ui_version", value: next }, { onConflict: "key" });
  if (error) {
    showUiToast("Could not switch UI for the site. Run the ui_version SQL migration, then try again.");
    return false;
  }
  try {
    localStorage.setItem(CACHE_KEY, next);
    sessionStorage.setItem(PENDING_TOAST_KEY,
      next === "modern" ? "Modern UI is now live for everyone." : next === "modern_admin_preview" ? "Modern UI preview is on for admins only." : "Classic UI is now live for everyone.");
  } catch { /* ignore */ }
  document.documentElement.dataset.uiSetting = next;
  document.documentElement.dataset.ui = next;
  location.reload();
  return true;
}
