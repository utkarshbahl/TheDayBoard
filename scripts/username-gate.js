// Auto-assign @username: everyone gets one (DB trigger + backfill).
// Identity labels show the @username; profile fields keep the name.
// This helper asks the DB to assign one if missing and returns the
// profile; it never prompts or blocks a feature.
import { RPCS } from "./config.js";
export async function ensureUsername({ supabase, user }) {
  if (!supabase || !user) return true;
  try {
    const { data } = await supabase.rpc(RPCS.ensureMyUsername);
    return data ?? true;
  } catch { /* DB trigger/backfill still covers assignment */ }
  return true;
}
