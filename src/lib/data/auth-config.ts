// Google auth central config (legacy AUTH in scripts/config.js).
// The OAuth client ID is public by design (it ships in the legacy
// browser bundle and identifies the app to Google; it is not a
// secret and grants nothing on its own).
export const GOOGLE_AUTH = {
  clientId: "810427074361-sg065er33fhrnu0bp88712vfnvt08aoe.apps.googleusercontent.com",
  identityScript: "https://accounts.google.com/gsi/client",
  oneTap: {
    autoSelectWithHint: true,
    cancelOnTapOutside: false,
    useFedcmForPrompt: true,
    itpSupport: true,
    context: "signin",
  },
} as const;
