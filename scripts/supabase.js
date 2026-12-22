import { AUTH, EXTERNAL_URLS } from "./config.js";
const { createClient } = await import(EXTERNAL_URLS.supabaseLib);
// Session persists in localStorage and auto-refreshes; Supabase Auth
// has no inactivity/timebox limit configured for this project, so a
// signed-in device stays signed in until explicit sign-out/revocation.
// The default storage key is intentionally unchanged so existing
// sessions are not logged out by this speedup.
export const supabase = createClient(EXTERNAL_URLS.supabaseUrl, EXTERNAL_URLS.supabasePublishableKey, {
  auth: {
    persistSession: AUTH.persistSession,
    autoRefreshToken: AUTH.autoRefreshToken,
    detectSessionInUrl: AUTH.detectSessionInUrl,
  },
});
