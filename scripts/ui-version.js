// UI version loader (classic | modern | modern_admin_preview).
// Classic blocking script: applies cached value before first paint via
// data-ui on <html>, then confirms from Supabase site_settings.
// Any failure or unknown value falls back to classic. Never throws.
(() => {
  const CACHE_KEY = "dayboard-ui-version-v1";
  const root = document.documentElement;
  const resolve = (value, isAdmin) =>
    value === "modern" || (value === "modern_admin_preview" && isAdmin)
      ? "modern"
      : "classic";
  let cached = "classic";
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw === "modern" || raw === "modern_admin_preview" || raw === "classic") {
      cached = raw;
    }
  } catch { /* storage unavailable: classic */ }
  // Cached preview without known admin status renders classic until confirmed.
  root.dataset.ui = resolve(cached, false);
  root.dataset.uiSetting = cached;

  const confirm = async () => {
    try {
      const { supabase } = await import("./supabase.js");
      const [{ data }, { data: sessionData }] = await Promise.all([
        supabase.from("site_settings").select("value").eq("key", "ui_version").maybeSingle(),
        supabase.auth.getSession(),
      ]);
      const value = data?.value;
      if (value !== "classic" && value !== "modern" && value !== "modern_admin_preview") return;
      const isAdmin = sessionData?.session?.user?.app_metadata?.role === "admin";
      try { localStorage.setItem(CACHE_KEY, value); } catch { /* ignore */ }
      root.dataset.uiSetting = value;
      root.dataset.ui = resolve(value, isAdmin);
    } catch { /* offline/unknown: keep cached/classic */ }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", confirm, { once: true });
  } else {
    void confirm();
  }
})();
