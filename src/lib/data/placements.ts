"use client";

// Placements (legacy placements.html + scripts/placements.js):
// Batch 2027 live tracker from the external placements API
// (EXTERNAL_URLS.placementsApi in scripts/config.js) — headline
// stats plus company records filterable by search, status and
// branch. Refreshes every minute and on tab return
// (LIVE.placementsRefreshMs); a failed refresh keeps the current
// data on screen. No Admin site setting backs this page in legacy.
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { z } from "zod";

export const PLACEMENTS_API = "https://placement27.vercel.app/api";
export const PLACEMENTS_SOURCE_URL = "https://placement27.vercel.app/";
export const PLACEMENTS_REFRESH_MS = 60_000; // legacy LIVE.placementsRefreshMs
const PLACEMENTS_TIMEOUT_MS = 15_000; // legacy TIMEOUTS.placementsRequestMs

export const PLACEMENT_STATUSES = ["Completed", "Pending"] as const;
export const PLACEMENT_BRANCHES = ["CSE", "CCE", "ECE", "ME"] as const;

// The tracker may send numbers as strings; null/absent stays null
// (legacy renders "—"), never coerced to 0.
const nullableNumber = z.union([z.number(), z.string(), z.null(), z.undefined()]).transform((value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
});

export const placementStatsSchema = z.object({
  studentsPlaced: nullableNumber,
  placementPercentage: nullableNumber,
  totalUniqueCompanies: nullableNumber,
  averageCTCSecured: nullableNumber,
});

export const placementRecordSchema = z.object({
  companyName: z.string().catch("—"),
  role: z.string().catch("—"),
  type: z.string().nullable().optional().catch(null),
  eligibleBranches: z.array(z.string()).nullable().optional().catch(null),
  ctc: nullableNumber,
  stipend: nullableNumber,
  status: z.string().catch("—"),
});

const statsPayloadSchema = z.object({ success: z.literal(true), data: placementStatsSchema });
const recordsPayloadSchema = z.object({
  success: z.literal(true),
  data: z.array(placementRecordSchema).catch([]),
});

export type PlacementStats = z.infer<typeof placementStatsSchema>;
export type PlacementRecord = z.infer<typeof placementRecordSchema>;

export interface PlacementsData {
  stats: PlacementStats;
  records: PlacementRecord[];
  /** When this payload landed, for the honest "updated … IST" line. */
  fetchedAt: Date;
}

/** Legacy fetch: both endpoints together, one shared timeout. */
export async function fetchPlacements(): Promise<PlacementsData> {
  const signal = AbortSignal.timeout(PLACEMENTS_TIMEOUT_MS);
  const [statsResponse, recordsResponse] = await Promise.all([
    fetch(`${PLACEMENTS_API}/statistics`, { signal }),
    fetch(`${PLACEMENTS_API}/placements`, { signal }),
  ]);
  if (!statsResponse.ok || !recordsResponse.ok) {
    throw new Error("The live tracker is unavailable.");
  }
  const stats = statsPayloadSchema.safeParse(await statsResponse.json());
  const records = recordsPayloadSchema.safeParse(await recordsResponse.json());
  if (!stats.success || !records.success) {
    throw new Error("The live tracker returned an invalid response.");
  }
  return { stats: stats.data.data, records: records.data.data, fetchedAt: new Date() };
}

export function usePlacements(): UseQueryResult<PlacementsData> {
  return useQuery({
    queryKey: ["placements"],
    queryFn: fetchPlacements,
    // Refresh in place: current records stay visible while the next
    // payload loads, and a failed refresh only sets `error`.
    placeholderData: keepPreviousData,
    staleTime: PLACEMENTS_REFRESH_MS,
    refetchInterval: PLACEMENTS_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export interface PlacementFilters {
  search: string;
  status: string;
  branch: string;
}

/** Legacy filter: company/role search, exact status, branch membership. */
export function filterPlacements(
  records: readonly PlacementRecord[],
  { search, status, branch }: PlacementFilters,
): PlacementRecord[] {
  const query = search.trim().toLowerCase();
  return records.filter(
    (item) =>
      (!query || `${item.companyName} ${item.role}`.toLowerCase().includes(query)) &&
      (!status || item.status === status) &&
      (!branch || (item.eligibleBranches?.includes(branch) ?? false)),
  );
}

export function formatLpa(value: number | null): string {
  return value === null ? "—" : `₹${value.toLocaleString("en-IN")} LPA`;
}

export function formatStipend(value: number | null): string {
  return value === null ? "—" : `₹${value.toLocaleString("en-IN")}/mo`;
}

export function formatUpdatedIst(date: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}
