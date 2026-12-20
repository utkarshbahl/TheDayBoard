// Auto-assign @username: everyone gets one (DB trigger + backfill),
// names remain what the site shows. This helper just asks the DB to
// assign one if missing; it never prompts or blocks a feature.
export async function ensureUsername({ supabase, user }) {
  if (!supabase || !user) return true;
  try {
    await supabase.rpc("ensure_my_username");
  } catch { /* DB trigger/backfill still covers assignment */ }
  return true;
}
