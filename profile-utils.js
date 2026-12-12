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

export const AVATAR_PRESETS = [
  {
    id: "pine",
    label: "Pine & Ochre",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%2314281f'/%3E%3Cstop offset='100%25' stop-color='%232e4a3d'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Ccircle cx='98' cy='28' r='34' fill='%23c88b55' fill-opacity='.28'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f5f1ea'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23c88b55'/%3E%3C/svg%3E",
  },
  {
    id: "ochre",
    label: "Warm Ochre",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%23c88b55'/%3E%3Cstop offset='100%25' stop-color='%23a66838'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Ccircle cx='28' cy='102' r='38' fill='%2320262d' fill-opacity='.18'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23ffffff'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%2320262d'/%3E%3C/svg%3E",
  },
  {
    id: "slate",
    label: "Dusk Slate",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%2320262d'/%3E%3Cstop offset='100%25' stop-color='%23435565'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='128' height='128' fill='url(%23g)'/%3E%3Cpath d='M0 24L128 96v32H0z' fill='%23e6b866' fill-opacity='.18'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23e6b866'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23f3eee6'/%3E%3C/svg%3E",
  },
  {
    id: "terracotta",
    label: "Campus Brick",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%238c4c38'/%3E%3Ccircle cx='64' cy='64' r='54' fill='none' stroke='%23f5f1ea' stroke-opacity='.22' stroke-width='2'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f5f1ea'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23f5f1ea' fill-opacity='.85'/%3E%3C/svg%3E",
  },
  {
    id: "sage",
    label: "Desert Sage",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%234d6357'/%3E%3Ccircle cx='96' cy='96' r='44' fill='%23e6b866' fill-opacity='.25'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23faf8f4'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%2314281f'/%3E%3C/svg%3E",
  },
  {
    id: "ink",
    label: "Midnight Ink",
    url: "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' fill='%2311151b'/%3E%3Ccircle cx='28' cy='26' r='32' fill='%23e6b866' fill-opacity='.22'/%3E%3Ccircle cx='64' cy='50' r='20' fill='%23f3eee6'/%3E%3Cpath d='M28 114c4-22 18-34 36-34s32 12 36 34' fill='%23e6b866'/%3E%3C/svg%3E",
  },
];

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
