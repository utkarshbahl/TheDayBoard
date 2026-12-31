// Central server env config: the ONLY place api/ reads process.env.
// Every variable is listed here and in .env.example; set values in
// Vercel (Project > Settings > Environment Variables), never in code.
// Values are trimmed and unquoted so a paste with stray quotes works.
const ENV_VARS = [
  "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT",
  "YOUTUBE_API_KEY", "FIREBASE_LAUNDRY_API_KEY", "FIREBASE_GRADES_API_KEY",
];
// Public identifiers only (RLS-protected publishable key + project URL,
// already shipped to browsers); every secret has no fallback.
const DEFAULTS = {
  SUPABASE_URL: "https://xlepegdbvdrtyvjzhgxm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_7ZGpCpVSNZsy0Y5D6pz7Ew_nPV-AJP2",
  VAPID_SUBJECT: "mailto:admin@thedayboard.me",
};
function envValue(name) {
  let value = String(process.env[name] ?? "").trim();
  if (value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
       (value.startsWith("'") && value.endsWith("'"))))
    value = value.slice(1, -1).trim();
  return value || DEFAULTS[name] || "";
}
// Presence + shape check without ever logging a value.
function envProblems(names) {
  const missing = [], malformed = [];
  for (const name of names) {
    const value = envValue(name);
    if (!value) missing.push(name);
    else if (/\s/.test(value) || value.length < 8) malformed.push(name);
  }
  return { missing, malformed };
}
module.exports = { ENV_VARS, envValue, envProblems };
