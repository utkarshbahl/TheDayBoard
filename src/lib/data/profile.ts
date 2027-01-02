// Profile data (legacy profile.html + scripts/profile.js +
// scripts/profile-utils.js + scripts/username-gate.js).
//
// Identity rule: @username is auto-assigned to everyone (DB trigger +
// ensure_my_username RPC) and is never prompted for or edited here.
// Single-label places show @username only; the display name lives in
// profile/name fields. Batch/branch come from the central definitions
// in @/lib/supabase/profile — never re-declared here.
import { z } from "zod";
import { purgePersonalCaches } from "@/lib/purge-caches";
import { clearJamPlayerSession } from "@/lib/store/jam-player";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isBranch, isValidBatchYear } from "@/lib/supabase/profile";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "./central-keys";

// Central names, ported from TABLES / RPCS / BUCKETS / SITE_SETTING_KEYS /
// STORAGE_KEYS / PROFILE in legacy scripts/config.js.
export const PROFILE_TABLES = {
  userProfiles: "user_profiles",
  codingProfiles: "coding_profiles",
  siteSettings: "site_settings",
} as const;
export const PROFILE_RPCS = { ensureMyUsername: "ensure_my_username" } as const;
export const PROFILE_BUCKETS = { avatars: "avatars" } as const;
export const PROFILE_SETTING_KEYS = {
  avatarUploadsEnabled: SITE_SETTING_KEYS.profileAvatarUploadsEnabled,
} as const;
export const PROFILE_STORAGE_KEYS = {
  profileCache: STORAGE_KEYS.profileCache,
  suppressGoogleOneTap: STORAGE_KEYS.suppressGoogleOneTap,
  lastGoogleAccount: STORAGE_KEYS.lastGoogleAccount,
} as const;
export const PROFILE_LIMITS = {
  displayNameMin: 2,
  displayNameMax: 40,
  maxUploadBytes: 5 * 1024 * 1024,
  cropStagePx: 240,
  exportAvatarPx: 256,
} as const;

export interface MyProfile {
  userId: string;
  email: string;
  displayName: string;
  /** Auto-assigned handle without "@"; null until assignment lands. */
  username: string | null;
  avatarUrl: string;
  googleAvatarUrl: string;
  batchYear: number | null;
  branch: string | null;
  codeforcesHandle: string;
  /** Admin toggle; uploads hide only on an explicit "false" (legacy). */
  avatarUploadsEnabled: boolean;
}

export function normalizeUsername(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

/** Single-label identity: @username only, never the display name. */
export function identityLabel(profile: { username?: string | null } | null | undefined): string {
  const username = normalizeUsername(profile?.username);
  return username ? `@${username}` : "Student";
}

export function getInitials(name: string, username: string | null, email: string): string {
  const source = name.trim() || normalizeUsername(username) || email.split("@")[0] || "DB";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export function isSafeAvatarUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(trimmed);
}

/**
 * Codeforces handle or profile link (legacy normalizeCodingProfileInput):
 * a bare handle, or codeforces.com/profile/<handle> in any URL dress.
 * Empty is valid — the field is optional and clearing removes the handle.
 */
export function normalizeCodeforcesInput(value: string): { valid: boolean; handle: string } {
  const input = value.trim();
  if (!input) return { valid: true, handle: "" };
  const isUrl = /^https?:\/\//i.test(input) || /^www\./i.test(input) || /^codeforces\.com\//i.test(input);
  let handle = input;
  if (isUrl) {
    try {
      const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      const segments = url.pathname
        .split("/")
        .filter(Boolean)
        .map((part) => decodeURIComponent(part));
      if (host !== "codeforces.com" || segments.length !== 2 || segments[0].toLowerCase() !== "profile") {
        return { valid: false, handle: "" };
      }
      handle = segments[1];
    } catch {
      return { valid: false, handle: "" };
    }
  } else if (/[/:?#\s]/.test(input)) {
    return { valid: false, handle: "" };
  }
  return /^[A-Za-z0-9_.-]{1,40}$/.test(handle) ? { valid: true, handle } : { valid: false, handle: "" };
}

export const profileFormSchema = z.object({
  displayName: z
    .string()
    .transform((value) => value.replace(/\s+/g, " ").trim())
    .refine((value) => value.length >= PROFILE_LIMITS.displayNameMin, {
      message: "Display name must be at least 2 characters.",
    })
    .refine((value) => value.length <= PROFILE_LIMITS.displayNameMax, {
      message: "Display name must be 40 characters or fewer.",
    }),
  // Batch/branch are completed in the post-sign-in popup; they must
  // never block saving a name/photo here, so empty is allowed.
  batchYear: z.string().refine((value) => value === "" || isValidBatchYear(Number(value)), {
    message: "Pick your batch.",
  }),
  branch: z.string().refine((value) => value === "" || isBranch(value), { message: "Pick your branch." }),
  codeforces: z
    .string()
    .max(160, "That link is too long.")
    .refine((value) => normalizeCodeforcesInput(value).valid, {
      message: "Enter a valid handle or the matching platform profile link.",
    }),
});

/** Form values are strings (select elements); branch is validated on save. */
export interface ProfileFormValues {
  displayName: string;
  batchYear: string;
  branch: string;
  codeforces: string;
}

function writeCachedProfile(profile: MyProfile): void {
  try {
    localStorage.setItem(
      PROFILE_STORAGE_KEYS.profileCache,
      JSON.stringify({
        id: profile.userId,
        display_name: profile.displayName,
        username: profile.username ?? "",
        avatar_url: profile.avatarUrl,
        updated_at: new Date().toISOString(),
      }),
    );
  } catch {
    // Cache is best-effort (legacy behaviour).
  }
}

export function clearCachedProfile(): void {
  try {
    localStorage.removeItem(PROFILE_STORAGE_KEYS.profileCache);
  } catch {
    // Storage unavailable: nothing to clear.
  }
}

/**
 * The signed-in user's profile, or null when signed out.
 * Asks the DB to auto-assign a @username first (never prompts; the
 * trigger/backfill covers it if the RPC is unavailable), then reads
 * user_profiles + coding_profiles + the avatar-upload Admin toggle.
 */
export async function fetchMyProfile(): Promise<MyProfile | null> {
  const supabase = await getSupabaseBrowserClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw new Error("Could not load your profile. Try again.");
  if (!user) return null;

  try {
    await supabase.rpc(PROFILE_RPCS.ensureMyUsername);
  } catch {
    // DB trigger/backfill still covers assignment (legacy username-gate).
  }

  const [profileResult, codingResult, settingResult] = await Promise.all([
    supabase
      .from(PROFILE_TABLES.userProfiles)
      .select("id, email, display_name, username, avatar_url, batch_year, branch, updated_at")
      .eq("id", user.id)
      .maybeSingle(),
    supabase
      .from(PROFILE_TABLES.codingProfiles)
      .select("codeforces_handle")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from(PROFILE_TABLES.siteSettings)
      .select("value")
      .eq("key", PROFILE_SETTING_KEYS.avatarUploadsEnabled)
      .maybeSingle(),
  ]);
  // A failed coding-profile read must not look like "no handle":
  // saving from that state would erase the stored handle.
  if (profileResult.error || codingResult.error) throw new Error("Could not load your profile. Try again.");

  const row = profileResult.data;
  const metadata = user.user_metadata ?? {};
  const googleAvatarUrl =
    typeof metadata.avatar_url === "string"
      ? metadata.avatar_url
      : typeof metadata.picture === "string"
        ? metadata.picture
        : "";
  const profile: MyProfile = {
    userId: user.id,
    email: user.email ?? row?.email ?? "",
    displayName:
      row?.display_name ||
      (typeof metadata.full_name === "string" ? metadata.full_name : "") ||
      (typeof metadata.name === "string" ? metadata.name : "") ||
      user.email?.split("@")[0] ||
      "",
    username: row?.username ? normalizeUsername(row.username) : null,
    // A saved row with no avatar means "initials only" — keep it that
    // way; the Google photo is only the starting point before any save.
    avatarUrl: row ? (row.avatar_url ?? "") : googleAvatarUrl,
    googleAvatarUrl,
    batchYear: row?.batch_year ?? null,
    branch: row?.branch ?? null,
    codeforcesHandle: codingResult.data?.codeforces_handle ?? "",
    avatarUploadsEnabled: settingResult.data?.value !== "false",
  };
  writeCachedProfile(profile);
  return profile;
}

export interface SaveProfileInput {
  profile: MyProfile;
  values: ProfileFormValues;
  /** Draft avatar: a safe URL/data-URL, or "" for initials only. */
  avatarUrl: string;
  /** Cropped upload waiting to go to storage, if the photo changed. */
  pendingAvatar: { blob: Blob; dataUrl: string } | null;
}

async function uploadAvatarIfPending(input: SaveProfileInput): Promise<string> {
  const { pendingAvatar, profile } = input;
  if (!pendingAvatar) return input.avatarUrl;
  const supabase = await getSupabaseBrowserClient();
  // Compress the cropped avatar before upload (lazy, fallback original).
  const compressed = await (await import("./photo-pipeline")).compressPhoto(
    new File([pendingAvatar.blob], "avatar", { type: pendingAvatar.blob.type || "image/jpeg" }),
  );
  const ext = compressed.type === "image/webp" ? "webp" : "jpg";
  const path = `${profile.userId}/avatar-${Date.now()}.${ext}`;
  const upload = await supabase.storage.from(PROFILE_BUCKETS.avatars).upload(path, compressed, {
    upsert: true,
    contentType: compressed.type || "image/webp",
    cacheControl: "3600",
  });
  if (!upload.error) {
    const { data } = supabase.storage.from(PROFILE_BUCKETS.avatars).getPublicUrl(path);
    if (data?.publicUrl) return data.publicUrl;
  }
  // Legacy fallback: store the compact inline image instead.
  return pendingAvatar.dataUrl || input.avatarUrl;
}

/**
 * Save display name, photo, batch/branch and the Codeforces handle.
 * The @username is preserved as assigned — it is never sent as an
 * editable field, and omitted entirely while unassigned so the DB
 * assignment is never overwritten with null.
 */
export async function saveMyProfile(input: SaveProfileInput): Promise<MyProfile> {
  if (input.pendingAvatar && !input.profile.avatarUploadsEnabled) {
    throw new Error("Custom uploads are disabled by admin. Use your Google photo or initials.");
  }
  const supabase = await getSupabaseBrowserClient();
  const finalAvatarUrl = await uploadAvatarIfPending(input);
  const payload: Record<string, unknown> = {
    id: input.profile.userId,
    display_name: input.values.displayName,
    avatar_url: finalAvatarUrl || null,
  };
  // Empty batch/branch/email are omitted, never nulled: the form
  // cannot clear them, and a stale empty draft must not erase values
  // saved meanwhile (e.g. by the complete-profile popup).
  if (input.profile.email) payload.email = input.profile.email;
  if (input.values.batchYear) payload.batch_year = Number(input.values.batchYear);
  if (input.values.branch) payload.branch = input.values.branch;
  if (input.profile.username) payload.username = input.profile.username;

  const { error } = await supabase
    .from(PROFILE_TABLES.userProfiles)
    .upsert(payload, { onConflict: "id" })
    .select("id")
    .single();
  if (error) throw new Error("Profile could not be saved. Try again.");

  const codeforcesHandle = normalizeCodeforcesInput(input.values.codeforces).handle;
  const { error: codingError } = await supabase.from(PROFILE_TABLES.codingProfiles).upsert(
    {
      user_id: input.profile.userId,
      codeforces_handle: codeforcesHandle || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (codingError) {
    throw new Error("Profile saved, but your Codeforces handle could not be saved. Try again.");
  }

  const saved: MyProfile = {
    ...input.profile,
    displayName: input.values.displayName,
    avatarUrl: finalAvatarUrl,
    batchYear: input.values.batchYear ? Number(input.values.batchYear) : input.profile.batchYear,
    branch: input.values.branch || input.profile.branch,
    codeforcesHandle,
  };
  writeCachedProfile(saved);
  window.dispatchEvent(new CustomEvent("dayboard:profile-updated", { detail: saved }));
  // Refresh in place from the server so an auto-assigned @username (or
  // any concurrent change) shows immediately; fall back to what we saved.
  return (await fetchMyProfile().catch(() => null)) ?? saved;
}

/** Sign out (legacy signOutGoogle): suppress One Tap auto-select first. */
export async function signOut(): Promise<void> {
  try {
    sessionStorage.setItem(PROFILE_STORAGE_KEYS.suppressGoogleOneTap, "1");
  } catch {
    // Suppression is best-effort.
  }
  const supabase = await getSupabaseBrowserClient();
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message || "Sign out failed.");
  clearJamPlayerSession();
  clearCachedProfile();
  await purgePersonalCaches();
}

// Parity: legacy Profile has no user-facing self-delete, and the
// delete_own_account RPC was dropped by
// supabase-migration-backend-hardening-20261222.sql. Intentionally
// no self-delete here — exact legacy behaviour. Admin delete-user
// (typed email + press-hold) is the only account-deletion path.
