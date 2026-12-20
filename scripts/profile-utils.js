import { AVATAR_PRESETS } from "./config.js";
export { AVATAR_PRESETS };
const PROFILE_CACHE_KEY = "dayboard-user-profile-v1";

export const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "staff",
  "support",
  "help",
  "thedayboard",
  "dayboard",
  "signin",
  "signup",
  "login",
  "logout",
  "profile",
  "settings",
  "system",
  "root",
  "null",
  "undefined",
  "api",
  "ethers",
  "ethersclub",
]);


export function normalizeUsername(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

export function validateUsername(raw) {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, error: "Choose a unique username." };
  }
  if (normalized.length < 3 || normalized.length > 24) {
    return { valid: false, normalized, error: "Username must be 3 to 24 characters." };
  }
  if (!/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(normalized) || /[._-]{2}/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Use lowercase letters, numbers, and single dots, underscores, or hyphens.",
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return { valid: false, normalized, error: "This username is reserved." };
  }
  return { valid: true, normalized, error: "" };
}

export function validateDisplayName(raw) {
  const normalized = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length < 2) {
    return { valid: false, normalized, error: "Display name must be at least 2 characters." };
  }
  if (normalized.length > 40) {
    return { valid: false, normalized, error: "Display name must be 40 characters or fewer." };
  }
  return { valid: true, normalized, error: "" };
}

// The one way a user is labelled anywhere on the site: their unique
// @username, never their display name. Accepts a profile-like object,
// a bare username, or a stored label that is already a handle
// (Jam/chat snapshots); anything else falls back to @unknown.
export function displayHandle(profileOrUsername, storedLabel = "") {
  const username = typeof profileOrUsername === "string"
    ? profileOrUsername
    : profileOrUsername?.username;
  const clean = normalizeUsername(username);
  if (clean) return `@${clean}`;
  const stored = String(storedLabel ?? "").trim();
  if (stored.startsWith("@") && normalizeUsername(stored)) {
    return `@${normalizeUsername(stored)}`;
  }
  return "@unknown";
}

export function getInitials(name, username, email) {
  const source = String(username || "").trim() || String(name || "").trim() || String(email || "").split("@")[0] || "DB";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function isSafeAvatarUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed)) return true;
  return AVATAR_PRESETS.some((preset) => preset.url === trimmed);
}

const sanitizeSlug = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "")
    .replace(/[._-]{2,}/g, ".")
    .replace(/^[._-]+|[._-]+$/g, "");

export function suggestUsernames(name, email, preferredBase = "") {
  const candidates = [];
  const rawBase = sanitizeSlug(preferredBase);
  const nameWords = String(name ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  const emailLocal = sanitizeSlug(String(email ?? "").split("@")[0] || "");

  if (rawBase.length >= 3) {
    candidates.push(`${rawBase.slice(0, 20)}_1`, `${rawBase.slice(0, 20)}.db`, `${rawBase.slice(0, 19)}26`);
  }
  if (nameWords.length >= 2) {
    candidates.push(
      `${nameWords[0]}.${nameWords[1]}`,
      `${nameWords[0]}_${nameWords[1][0]}`,
      `${nameWords[0]}${nameWords[1].slice(0, 2)}`,
      `${nameWords[0]}${nameWords[1]}`,
      `${nameWords[0]}_${nameWords[1]}`,
      `${nameWords[0]}.${nameWords[1][0]}`,
    );
  } else if (nameWords.length === 1) {
    candidates.push(nameWords[0], `${nameWords[0]}_26`, `${nameWords[0]}.campus`);
  }
  if (emailLocal) {
    candidates.push(emailLocal, `${emailLocal.slice(0, 19)}_db`);
  }

  const unique = [];
  for (const candidate of candidates) {
    const trimmed = candidate.slice(0, 24).replace(/[._-]+$/, "");
    const check = validateUsername(trimmed);
    if (check.valid && !unique.includes(check.normalized) && check.normalized !== rawBase) {
      unique.push(check.normalized);
    }
    if (unique.length >= 4) break;
  }
  return unique;
}

export function readCachedProfile(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.id !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedProfile(userId, profile) {
  if (!userId || !profile) return;
  try {
    localStorage.setItem(
      PROFILE_CACHE_KEY,
      JSON.stringify({
        id: userId,
        display_name: profile.display_name || "",
        username: profile.username || "",
        avatar_url: profile.avatar_url || "",
        updated_at: profile.updated_at || new Date().toISOString(),
      }),
    );
  } catch {
    // Ignore quota or storage restriction errors (e.g. private browsing or large data URLs)
  }
}

export function clearCachedProfile() {
  try {
    localStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {
    // Ignore storage restriction errors
  }
}
