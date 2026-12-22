import { EXTERNAL_URLS } from "./config.js";
const { createClient } = await import(EXTERNAL_URLS.supabaseLib);
export const supabase = createClient(EXTERNAL_URLS.supabaseUrl, EXTERNAL_URLS.supabasePublishableKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
