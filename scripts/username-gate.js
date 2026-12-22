// Auto-assign @username: everyone gets one (DB trigger + backfill).
// Identity labels show the @username; profile fields keep the name.
// This helper asks the DB to assign one if missing and returns the
// profile; it never prompts or blocks a feature. It also ensures the
// one-time welcome DM from the official TheDayBoard account exists
// (DB-side once-only, so repeat calls are harmless).
import { RPCS } from "./config.js";
export async function ensureUsername({ supabase, user }) {
  if (!supabase || !user) return true;
  try {
    const { data } = await supabase.rpc(RPCS.ensureMyUsername);
    void supabase.rpc(RPCS.ensureWelcomeMessage).then(() => {}, () => {});
    return data ?? true;
  } catch { /* DB trigger/backfill still covers assignment */ }
  return true;
}
