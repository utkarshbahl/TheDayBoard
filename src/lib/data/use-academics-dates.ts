"use client";

// TanStack Query hooks for Academics + Dates. Same refresh-in-place
// contract as hooks.ts: placeholderData keeps content visible while
// refetching; a failed refresh keeps old data and only sets `error`.
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query";
import {
  ACADEMICS_STORAGE_KEYS,
  type Curriculum,
  DEFAULT_CURRICULUM,
  fetchCurriculum,
  fetchGradeCutoffs,
  type GradeCutoffs,
  parseGradeCutoffs,
} from "./academics";
import { QUERY_KEYS, QUERY_TIMING, SITE_SETTING_KEYS } from "./central-keys";
import { type AcademicDate, fetchAcademicDates, fetchCalendarDownloadEnabled } from "./dates";
import { readCache, writeCache } from "./settings";

const LIVE_TICK_MS = 30_000;
const FIREBASE_POLL_MS = 15_000; // legacy LIVE.firebasePollMs (grades)

/** Built-in curriculum paints first; Admin-saved data replaces it. */
export function useCurriculum(): UseQueryResult<Curriculum> {
  return useQuery({
    queryKey: QUERY_KEYS.curriculum,
    queryFn: fetchCurriculum,
    initialData: DEFAULT_CURRICULUM,
    initialDataUpdatedAt: 0,
    placeholderData: keepPreviousData,
    staleTime: LIVE_TICK_MS,
    refetchInterval: QUERY_TIMING.liveRefetchMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/**
 * Live grade cutoffs, polled like legacy watchFirebaseData; the last
 * saved summaries paint first and survive a failed refresh/offline.
 */
export function useGradeCutoffs(): UseQueryResult<GradeCutoffs> {
  return useQuery({
    queryKey: QUERY_KEYS.gradeCutoffs,
    queryFn: async () => {
      const cutoffs = await fetchGradeCutoffs();
      writeCache(ACADEMICS_STORAGE_KEYS.gradeCutoffsCache, {
        summaries: cutoffs.summaries,
        timestamp: cutoffs.timestamp,
      });
      return cutoffs;
    },
    initialData: () => {
      if (typeof window === "undefined") return undefined;
      const cached = readCache(ACADEMICS_STORAGE_KEYS.gradeCutoffsCache, (raw) => {
        const value = raw as { summaries?: unknown; timestamp?: unknown } | null;
        if (!value?.summaries || typeof value.summaries !== "object") return null;
        return parseGradeCutoffs({
          summaries: value.summaries,
          updatedAt:
            typeof value.timestamp === "number" ? new Date(value.timestamp).toISOString() : undefined,
        });
      });
      return cached ?? undefined;
    },
    initialDataUpdatedAt: 0,
    placeholderData: keepPreviousData,
    staleTime: FIREBASE_POLL_MS,
    refetchInterval: FIREBASE_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useAcademicDates(): UseQueryResult<AcademicDate[]> {
  return useQuery({
    queryKey: QUERY_KEYS.academicDates,
    queryFn: fetchAcademicDates,
    placeholderData: keepPreviousData,
    staleTime: LIVE_TICK_MS,
    refetchInterval: QUERY_TIMING.liveRefetchMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** Admin toggle for the .ics download; defaults on (legacy). */
export function useCalendarDownloadEnabled(): UseQueryResult<boolean> {
  return useQuery({
    queryKey: QUERY_KEYS.siteSettingFlag(SITE_SETTING_KEYS.datesCalendarDownloadEnabled),
    queryFn: fetchCalendarDownloadEnabled,
    placeholderData: keepPreviousData,
    staleTime: QUERY_TIMING.flagStaleMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
