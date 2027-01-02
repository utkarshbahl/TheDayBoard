"use client";

// Lost & Found (legacy lost-found.html + scripts/lost-found.js,
// LOST_FOUND / TABLES / BUCKETS / CHANNELS / SITE_SETTING_KEYS /
// RPCS / LIMITS in scripts/config.js): approved listings from
// Supabase, report-for-approval form with optional photo, per-item
// share link, and per-user watch toggles with resolved notices.
// Listings page through EVERY approved row (fetchAllRows, 500 at a
// time) — nothing is capped; the page load-more is display only.
// Realtime on lost_found_items (and own watch rows) refreshes in
// place; signed-out visitors get no watch toggle and no sign-in
// prompt here (legacy behaviour).
import {
  keepPreviousData,
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { ROUTES } from "@/lib/config/routes";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QUERY_KEYS, QUERY_TIMING } from "./central-keys";
import { useSettingFlag } from "./hooks";
import { recordShare } from "./settings";

export const LOST_FOUND_TABLES = {
  items: "lost_found_items",
  watches: "lost_found_watches",
} as const;
export const LOST_FOUND_PHOTOS_BUCKET = "lost-found-photos";
export const LOST_FOUND_WATCH_CHANNEL = "lost-found-watch-live";
export const RECORD_LOST_FOUND_SHARE_RPC = "record_lost_found_share";
export const LOST_FOUND_SETTING_KEYS = {
  submissionsEnabled: "lost_found_submissions_enabled",
  shareEnabled: "lost_found_share_enabled",
  watchEnabled: "lost_found_watch_enabled",
} as const;
export const LOST_FOUND_PHOTO_MAX_BYTES = 2 * 1024 * 1024; // LIMITS.lostFoundPhotoMaxBytes
const FETCH_PAGE_SIZE = 500; // LIMITS.fetchPageSize
const LIVE_RELOAD_DEBOUNCE_MS = 400; // TIMEOUTS.liveReloadDebounceMs

export const LOST_FOUND_COPY = {
  share: {
    buttonLabel: "Share listing",
    copiedLabel: "Link copied ✓",
    sharedLabel: "Shared ✓",
    failedLabel: "Could not share",
    feedbackMs: 2500,
    path: ROUTES.lostFound,
    queryParam: "item",
    typeLabels: { lost: "LOST", found: "FOUND" },
    shareTitle: "{type}: {title}",
    shareText: "{type} on TheDayBoard: {title}\n\n{description}",
  },
  watch: {
    buttonLabel: "Watch",
    watchingLabel: "Watching ✓",
    failedLabel: "Could not watch",
    feedbackMs: 2500,
    hint: "Watching shows an update on this page when the listing is resolved.",
    resolvedTitle: "Watched listing resolved",
    resolvedText: "“{title}” is no longer listed — it was found, claimed or removed.",
    dismissLabel: "Dismiss",
  },
} as const;

export const lostFoundItemSchema = z.object({
  id: z.string(),
  item_type: z.enum(["lost", "found"]).catch("lost"),
  title: z.string(),
  description: z.string().catch(""),
  contact: z.string().catch(""),
  photo_url: z.string().nullable().catch(null),
  photo_blurhash: z.string().nullable().catch(null).optional(),
  created_at: z.string(),
});
export type LostFoundItem = z.infer<typeof lostFoundItemSchema>;
export type LostFoundFilter = "all" | "lost" | "found";

export const lostFoundWatchSchema = z.object({
  id: z.string(),
  item_id: z.string().nullable().catch(null),
  item_title: z.string().catch(""),
  resolved_at: z.string().nullable().catch(null),
});
export type LostFoundWatch = z.infer<typeof lostFoundWatchSchema>;

/** Report form (legacy field limits: title 90, description 1200, contact 120). */
export const lostFoundReportSchema = z.object({
  item_type: z.enum(["lost", "found"]),
  title: z.string().trim().min(1, "Give the item a name.").max(90),
  description: z.string().trim().min(1, "Add a short description.").max(1200),
  contact: z.string().trim().min(1, "Add how people can reach you.").max(120),
  photo: z
    .custom<File | null>((value) => value === null || value instanceof File)
    .refine(
      (file) =>
        !file || (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= LOST_FOUND_PHOTO_MAX_BYTES),
      "Choose a JPEG, PNG, or WebP photo up to 2 MB.",
    ),
});
export type LostFoundReportValues = z.infer<typeof lostFoundReportSchema>;

/** Legacy fetchAllRows: page until a short page, so no row is capped away. */
async function fetchAllRows<T>(
  factory: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  parse: (rows: unknown[]) => T[],
): Promise<T[]> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += FETCH_PAGE_SIZE) {
    const { data, error } = await factory(from, from + FETCH_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < FETCH_PAGE_SIZE) return parse(rows);
  }
}

export async function fetchLostFoundItems(): Promise<LostFoundItem[]> {
  const supabase = await getSupabaseBrowserClient();
  return fetchAllRows(
    (from, to) =>
      supabase
        .from(LOST_FOUND_TABLES.items)
        .select("id,item_type,title,description,contact,photo_url,photo_blurhash,created_at")
        .eq("status", "approved")
        .order("created_at", { ascending: false })
        .range(from, to),
    (rows) => z.array(lostFoundItemSchema).parse(rows),
  );
}

export async function fetchLostFoundWatches(userId: string): Promise<LostFoundWatch[]> {
  const supabase = await getSupabaseBrowserClient();
  return fetchAllRows(
    (from, to) =>
      supabase
        .from(LOST_FOUND_TABLES.watches)
        .select("id,item_id,item_title,resolved_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .range(from, to),
    (rows) => z.array(lostFoundWatchSchema).parse(rows),
  );
}

/** Signed-in user id from the existing Supabase session, or null. */
export function useAuthUserId(): string | null {
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void getSupabaseBrowserClient()
      .then((supabase) => {
        if (cancelled) return;
        void supabase.auth
          .getSession()
          .then(({ data }) => {
            if (!cancelled) setUserId(data.session?.user.id ?? null);
          })
          .catch(() => {});
        const { data } = supabase.auth.onAuthStateChange((_event, session) => {
          setUserId(session?.user.id ?? null);
        });
        unsubscribe = () => data.subscription.unsubscribe();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);
  return userId;
}

/**
 * Approved listings, live: realtime changes on lost_found_items and
 * tab-return refetch, debounced like legacy watchTables. Existing
 * listings stay visible while refreshing (keepPreviousData).
 */
export function useLostFoundItems(): UseQueryResult<LostFoundItem[]> {
  const queryClient = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cleanup: (() => void) | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.lostFoundItems });
      }, LIVE_RELOAD_DEBOUNCE_MS);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", onVisible);
    void getSupabaseBrowserClient()
      .then((supabase) => {
        const channel = supabase
          .channel(`live-${LOST_FOUND_TABLES.items}-${Math.random().toString(36).slice(2, 8)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: LOST_FOUND_TABLES.items }, schedule)
          .subscribe();
        cleanup = () => void supabase.removeChannel(channel);
      })
      .catch(() => {
        // Live updates unavailable; refetch on focus still applies.
      });
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      cleanup?.();
    };
  }, [queryClient]);

  return useQuery({
    queryKey: QUERY_KEYS.lostFoundItems,
    queryFn: fetchLostFoundItems,
    placeholderData: keepPreviousData,
    staleTime: QUERY_TIMING.defaultStaleMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** Own watch rows; realtime UPDATEs surface resolutions while open. */
export function useLostFoundWatches(userId: string | null): UseQueryResult<LostFoundWatch[]> {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    let cleanup: (() => void) | undefined;
    void getSupabaseBrowserClient()
      .then((supabase) => {
        const channel = supabase
          .channel(`${LOST_FOUND_WATCH_CHANNEL}:${userId}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: LOST_FOUND_TABLES.watches,
              filter: `user_id=eq.${userId}`,
            },
            () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.lostFoundWatches(userId) }),
          )
          .subscribe();
        cleanup = () => void supabase.removeChannel(channel);
      })
      .catch(() => {});
    return () => cleanup?.();
  }, [queryClient, userId]);

  return useQuery({
    queryKey: QUERY_KEYS.lostFoundWatches(userId),
    queryFn: () => fetchLostFoundWatches(userId as string),
    enabled: Boolean(userId),
    placeholderData: keepPreviousData,
    staleTime: QUERY_TIMING.defaultStaleMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export const useLostFoundSubmissionsEnabled = () =>
  useSettingFlag(LOST_FOUND_SETTING_KEYS.submissionsEnabled);
export const useLostFoundShareEnabled = () => useSettingFlag(LOST_FOUND_SETTING_KEYS.shareEnabled);
export const useLostFoundWatchEnabled = () => useSettingFlag(LOST_FOUND_SETTING_KEYS.watchEnabled);

/** Legacy submit: optional photo to the bucket first, then the row. */
export async function submitLostFoundReport(values: LostFoundReportValues): Promise<void> {
  const supabase = await getSupabaseBrowserClient();
  let photoUrl: string | null = null;
  let photoBlurhash: string | null = null;
  const original = values.photo;
  // Crop already happened in the form; compress + hash before upload.
  const photo = original?.size ? await (await import("./photo-pipeline")).compressPhoto(original) : original;
  if (photo?.size) {
    photoBlurhash = await (await import("./photo-pipeline")).blurhashForPhoto(photo);
    const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const)[
      photo.type as "image/jpeg" | "image/png" | "image/webp"
    ];
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from(LOST_FOUND_PHOTOS_BUCKET)
      .upload(path, photo, { contentType: photo.type, upsert: false });
    if (uploadError) throw uploadError;
    photoUrl = supabase.storage.from(LOST_FOUND_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const { error } = await supabase.from(LOST_FOUND_TABLES.items).insert({
    item_type: values.item_type,
    title: values.title.trim(),
    description: values.description.trim(),
    contact: values.contact.trim(),
    photo_url: photoUrl,
    photo_blurhash: photoBlurhash,
  });
  if (error) throw error;
}

/** Legacy setup-incomplete wording vs. the raw error message. */
export function lostFoundSubmitError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("lost_found_items") || message.includes("lost-found-photos")) {
    return "Lost & Found setup is not complete yet. Please contact the site admin.";
  }
  return message || "Your post could not be submitted. Please try again.";
}

export function useSubmitLostFoundReport(): UseMutationResult<void, Error, LostFoundReportValues> {
  return useMutation({ mutationFn: submitLostFoundReport });
}

export interface ToggleWatchInput {
  item: LostFoundItem;
  userId: string;
  existing: LostFoundWatch | undefined;
}

/** Watch/unwatch toggle; invalidates own watches so UI + notices update. */
export function useToggleLostFoundWatch(): UseMutationResult<void, Error, ToggleWatchInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ item, userId, existing }: ToggleWatchInput) => {
      const supabase = await getSupabaseBrowserClient();
      const { error } = existing
        ? await supabase.from(LOST_FOUND_TABLES.watches).delete().eq("id", existing.id).select("id")
        : await supabase
            .from(LOST_FOUND_TABLES.watches)
            .insert({ item_id: item.id, user_id: userId, item_title: item.title, item_type: item.item_type })
            .select("id,item_id,item_title,resolved_at")
            .single();
      if (error) throw new Error(error.message);
    },
    onSuccess: (_data, { userId }) =>
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.lostFoundWatches(userId) }),
  });
}

export function useDismissLostFoundWatch(userId: string | null): UseMutationResult<void, Error, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (watchId: string) => {
      const supabase = await getSupabaseBrowserClient();
      const { error } = await supabase.from(LOST_FOUND_TABLES.watches).delete().eq("id", watchId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.lostFoundWatches(userId) }),
  });
}

/** Shared link opens this exact listing (legacy buildLostFoundShareUrl). */
export function buildLostFoundShareUrl(item: LostFoundItem, origin: string): string {
  const { path, queryParam } = LOST_FOUND_COPY.share;
  return `${origin}${path}?${queryParam}=${encodeURIComponent(item.id)}`;
}

function shareCopy(template: string, item: LostFoundItem): string {
  return template
    .replace("{type}", LOST_FOUND_COPY.share.typeLabels[item.item_type])
    .replace("{title}", item.title)
    .replace("{description}", item.description || "");
}

export type LostFoundShareOutcome = "shared" | "copied" | "aborted" | "failed";

/** Share sheet with the listing URL, clipboard fallback; counted once. */
export async function shareLostFoundItem(item: LostFoundItem): Promise<LostFoundShareOutcome> {
  const url = buildLostFoundShareUrl(item, window.location.origin);
  try {
    if (navigator.share) {
      await navigator.share({
        title: shareCopy(LOST_FOUND_COPY.share.shareTitle, item),
        text: shareCopy(LOST_FOUND_COPY.share.shareText, item),
        url,
      });
      recordShare(RECORD_LOST_FOUND_SHARE_RPC);
      return "shared";
    }
    await navigator.clipboard.writeText(`${shareCopy(LOST_FOUND_COPY.share.shareText, item)}\n\n${url}`);
    recordShare(RECORD_LOST_FOUND_SHARE_RPC);
    return "copied";
  } catch (error) {
    // Dismissing the share sheet is not a failure and is not counted.
    if (error instanceof Error && error.name === "AbortError") return "aborted";
    return "failed";
  }
}

// --- Suggested matches (lost <-> found, derived from real listings) -
const MATCH_STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "in",
  "on",
  "at",
  "near",
  "my",
  "i",
  "it",
  "is",
  "was",
  "with",
  "for",
  "to",
  "lost",
  "found",
  "please",
  "item",
  "campus",
]);

export function matchTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 3 && !MATCH_STOP_WORDS.has(word)),
  );
}

export interface SuggestedMatch {
  lost: LostFoundItem;
  found: LostFoundItem;
  /** Shared meaningful words, shown so the suggestion is explainable. */
  shared: string[];
  score: number;
}

/**
 * Pair each lost listing with found listings sharing meaningful
 * title/description words. Title words weigh double. A pair needs
 * at least two shared words (or one shared title word) so a single
 * generic word never produces a suggestion. Nothing is auto-linked:
 * the UI asks the person to confirm or dismiss, device-locally.
 */
export function suggestedMatches(items: readonly LostFoundItem[]): SuggestedMatch[] {
  const lost = items.filter((item) => item.item_type === "lost");
  const found = items.filter((item) => item.item_type === "found");
  const matches: SuggestedMatch[] = [];
  for (const lostItem of lost) {
    const lostTitle = matchTokens(lostItem.title);
    const lostAll = matchTokens(`${lostItem.title} ${lostItem.description}`);
    for (const foundItem of found) {
      const foundTitle = matchTokens(foundItem.title);
      const foundAll = matchTokens(`${foundItem.title} ${foundItem.description}`);
      const shared = [...lostAll].filter((word) => foundAll.has(word)).sort();
      const sharedTitle = shared.filter((word) => lostTitle.has(word) && foundTitle.has(word));
      if (shared.length < 2 && sharedTitle.length === 0) continue;
      matches.push({
        lost: lostItem,
        found: foundItem,
        shared,
        score: shared.length + sharedTitle.length,
      });
    }
  }
  return matches.sort((a, b) => b.score - a.score);
}

export const MATCH_DECISIONS_STORAGE_KEY = "dayboard-lost-match-decisions-v1";
export type MatchDecision = "confirmed" | "dismissed";
export type MatchDecisions = Record<string, MatchDecision>;

export function matchKey(match: Pick<SuggestedMatch, "lost" | "found">): string {
  return `${match.lost.id}:${match.found.id}`;
}

export function parseMatchDecisions(raw: string | null | undefined): MatchDecisions {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const decisions: MatchDecisions = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === "confirmed" || value === "dismissed") decisions[key] = value;
    }
    return decisions;
  } catch {
    return {};
  }
}

export function loadMatchDecisions(): MatchDecisions {
  try {
    return parseMatchDecisions(localStorage.getItem(MATCH_DECISIONS_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function saveMatchDecisions(decisions: MatchDecisions): void {
  try {
    localStorage.setItem(MATCH_DECISIONS_STORAGE_KEY, JSON.stringify(decisions));
  } catch {
    // Device-local decisions are best-effort.
  }
}

// --- Photo crop (centre crop to the card's 16:9 frame) -------------
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Largest centred rectangle of `aspect` (w/h) inside the photo. */
export function centreCropRect(width: number, height: number, aspect = 16 / 9): CropRect {
  if (!(width > 0) || !(height > 0) || !(aspect > 0)) {
    return { x: 0, y: 0, width: Math.max(0, width), height: Math.max(0, height) };
  }
  if (width / height > aspect) {
    const croppedWidth = Math.round(height * aspect);
    return { x: Math.round((width - croppedWidth) / 2), y: 0, width: croppedWidth, height };
  }
  const croppedHeight = Math.round(width / aspect);
  return { x: 0, y: Math.round((height - croppedHeight) / 2), width, height: croppedHeight };
}

/**
 * Centre-crop the chosen photo to 16:9 before upload so the preview
 * is exactly what the listing card shows (object-cover, no surprise
 * cut). Falls back to the original file when canvas decoding fails.
 */
export async function cropPhotoToCard(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const rect = centreCropRect(bitmap.width, bitmap.height);
    if (rect.width === bitmap.width && rect.height === bitmap.height) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = rect.width;
    canvas.height = rect.height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, 0.92));
    if (!blob || blob.size > LOST_FOUND_PHOTO_MAX_BYTES) return file;
    return new File([blob], file.name, { type: file.type });
  } catch {
    return file;
  }
}

// --- Shared content reporting / moderation --------------------------
// One report path for user content (Lost & Found listings, Jam chat,
// club announcements). Rows land in content_reports (see the
// 20270101 phase6 migration: signed-in insert-own, admin-only read /
// update, per-reporter duplicate + rate guards in RLS/triggers).
// Until that migration is applied the insert fails and the UI says
// reporting is not available yet — never a fake success.
export const CONTENT_REPORTS_TABLE = "content_reports";
export const REPORT_REASONS = [
  { id: "spam", label: "Spam or scam" },
  { id: "abuse", label: "Abusive or harassing" },
  { id: "inappropriate", label: "Inappropriate content" },
  { id: "wrong-info", label: "Wrong or misleading info" },
  { id: "other", label: "Something else" },
] as const;
export type ReportReasonId = (typeof REPORT_REASONS)[number]["id"];
export type ReportTargetKind = "lost-found" | "jam-message" | "club-announcement";

export interface ContentReportInput {
  kind: ReportTargetKind;
  /** Listing id / message id / club name. */
  targetId: string;
  /** Short human label snapshot for the moderator. */
  targetLabel: string;
  reason: ReportReasonId;
  detail?: string;
}

export const contentReportSchema = z.object({
  kind: z.enum(["lost-found", "jam-message", "club-announcement"]),
  targetId: z.string().trim().min(1).max(200),
  targetLabel: z.string().trim().min(1).max(200),
  reason: z.enum(["spam", "abuse", "inappropriate", "wrong-info", "other"]),
  detail: z.string().trim().max(500).optional(),
});

export async function submitContentReport(input: ContentReportInput): Promise<void> {
  const values = contentReportSchema.parse(input);
  const supabase = await getSupabaseBrowserClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) throw new Error("Sign in to report content.");
  const { error } = await supabase.from(CONTENT_REPORTS_TABLE).insert({
    reporter_id: session.user.id,
    target_kind: values.kind,
    target_id: values.targetId,
    target_label: values.targetLabel,
    reason: values.reason,
    detail: values.detail || null,
  });
  if (error) {
    const missing =
      ["PGRST205", "42P01"].includes(error.code ?? "") ||
      /does not exist|schema cache/i.test(error.message ?? "");
    if (missing) throw new Error("Reporting is not available yet. Please contact the site admin.");
    if (error.code === "23505") throw new Error("You have already reported this. Thank you.");
    throw new Error(error.message || "Report could not be sent. Please try again.");
  }
}
