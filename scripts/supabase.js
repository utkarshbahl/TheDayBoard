import { AUTH, EXTERNAL_URLS, siteConfig } from "./config.js";
// One CDN failing must not kill every module that imports this file
// (that left the loader up until its failsafe): try the primary, then
// the central fallbacks, in order.
let createClient;
let lastError;
for (const url of [EXTERNAL_URLS.supabaseLib, ...(EXTERNAL_URLS.supabaseLibFallbacks || [])]) {
  try { ({ createClient } = await import(url)); break; }
  catch (error) { lastError = error; }
}
if (!createClient) throw lastError;
// Session persists in localStorage and auto-refreshes; Supabase Auth
// has no inactivity/timebox limit configured for this project, so a
// signed-in device stays signed in until explicit sign-out/revocation.
// The default storage key is intentionally unchanged so existing
// sessions are not logged out by this speedup.
const cfg = await siteConfig();
export const supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
  auth: {
    persistSession: AUTH.persistSession,
    autoRefreshToken: AUTH.autoRefreshToken,
    detectSessionInUrl: AUTH.detectSessionInUrl,
  },
});
