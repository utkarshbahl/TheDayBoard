import { EXTERNAL_URLS } from "./config.js";
const { createClient } = await import(EXTERNAL_URLS.supabaseLib);
export const supabase = createClient(EXTERNAL_URLS.supabaseUrl, "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2", { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
