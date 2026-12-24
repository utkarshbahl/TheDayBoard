import { STORAGE_KEYS, PROFILE, PROFILE_STATUS, RPCS } from "./config.js";
const PROFILE_CACHE_KEY = STORAGE_KEYS.profileCache;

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
  if (normalized.length < PROFILE.usernameMin || normalized.length > PROFILE.usernameMax) {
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
  if (normalized.length < PROFILE.displayNameMin) {
    return { valid: false, normalized, error: "Display name must be at least 2 characters." };
  }
  if (normalized.length > PROFILE.displayNameMax) {
    return { valid: false, normalized, error: "Display name must be 40 characters or fewer." };
  }
  return { valid: true, normalized, error: "" };
}

// Single-label identity chips (Jam members/host/chat/queue, Bus
// riders, Games presence) show the @username, never the display
// name. Profile/name fields keep the display name. Stored snapshots
// that already hold an @handle pass through; anything else without
// a username falls back to a generic label, not the person's name.
export function identityLabel(profile, fallback = "Student") {
  const username = normalizeUsername(profile?.username);
  if (username) return `@${username}`;
  const stored = String(profile?.display_name ?? profile?.name ?? "").trim();
  if (stored.startsWith("@")) return stored;
  return fallback;
}

// Profile status (preset emoji + short text). Normalising here keeps
// every surface identical; the database enforces the same rules.
export function normalizeProfileStatus(emoji, text) {
  const cleanEmoji = PROFILE_STATUS.emojis.includes(emoji) ? emoji : "";
  const cleanText = String(text ?? "").replace(/\s+/g, " ").trim()
    .slice(0, PROFILE_STATUS.maxLength);
  return { emoji: cleanEmoji, text: cleanText };
}

// Plain secondary line for identity surfaces; empty status is "" so
// callers render nothing. Always assign via textContent (user text).
export function profileStatusLabel(profile) {
  const { emoji, text } = normalizeProfileStatus(
    profile?.status_emoji, profile?.status_text);
  return [emoji, text].filter(Boolean).join(" ");
}

// Batched status lookup for people the caller already knows
// (conversation peers, a searched @username). Returns a Map keyed by
// user id; empty when the feature is off or the lookup fails, so
// identity surfaces simply show no status line.
export async function fetchProfileStatuses(supabase, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabase.rpc(RPCS.profileStatuses, {
    p_user_ids: ids,
  });
  if (error) return new Map();
  return new Map((data || []).map((row) => [row.id, row]));
}

export function getInitials(name, username, email) {
  const source = String(name || "").trim() || String(username || "").trim() || String(email || "").split("@")[0] || "DB";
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
  return false;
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
