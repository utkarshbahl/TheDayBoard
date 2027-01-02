"use client";

// TanStack Query hooks for Home / Laundry / Mess / Bus.
// Refresh-in-place contract (legacy live audit): content stays
// visible while refetching (placeholderData: keepPreviousData),
// a failed refresh keeps the old data and only sets `error`, and
// time-based answers re-derive on a 30s tick so next meal / next
// bus never sits stale or in the past while a page stays open.
import { keepPreviousData, type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { fetchBusSchedule, parseBusSchedule } from "./bus";
import { QUERY_KEYS, QUERY_TIMING } from "./central-keys";
import { DEFAULT_BUS_SCHEDULE, DEFAULT_MESS_MENU } from "./defaults";
import { fetchLaundryStatus, LAUNDRY_POLL_MS } from "./laundry";
import { fetchMessMenu, parseMessMenu } from "./mess";
import { getPushState, type PushState } from "./push";
import type { BusSchedule, LaundryStatus, MessMenu, WeatherNow } from "./schemas";
import { fetchSettingFlag, readCache, SITE_SETTING_KEYS, STORAGE_KEYS, writeCache } from "./settings";
import { type IstParts, istParts } from "./time";
import { fetchWeather, WEATHER } from "./weather";

const LIVE_TICK_MS = 30_000; // legacy LIVE.homeTickMs

// Dexie offline store loads on first use, never in the initial chunk
// (2027-01-02 first-load trim): the shell code itself is deferred too,
// not just the Dexie library inside it.
async function readOfflineCopy<T>(
  key: "mess-menu" | "bus-schedule",
  parse: (raw: unknown) => T | null,
): Promise<{ data: T; savedAt: number } | null> {
  const { readOfflineCopy: read } = await import("./offline-db");
  return read(key, parse);
}

function saveOfflineCopy(key: "mess-menu" | "bus-schedule", data: unknown): void {
  void import("./offline-db").then(({ saveOfflineCopy: save }) => save(key, data));
}

/** IST clock that ticks so countdowns stay honest. */
export function useIstNow(tickMs: number = LIVE_TICK_MS): IstParts {
  const [now, setNow] = useState<IstParts>(() => istParts());
  useEffect(() => {
    setNow(istParts());
    const timer = setInterval(() => {
      if (!document.hidden) setNow(istParts());
    }, tickMs);
    const onVisible = () => {
      if (!document.hidden) setNow(istParts());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tickMs]);
  return now;
}

function cachedInitial<T>(key: string, parse: (raw: unknown) => T | null, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  return readCache(key, parse) ?? fallback;
}

export function useMessMenu(): UseQueryResult<MessMenu> {
  const queryClient = useQueryClient();
  // Dexie owns the saved copy: hydrate once (with its real saved-at
  // time, so "updated X ago" stays honest offline), live fetch wins.
  useEffect(() => {
    let cancelled = false;
    void readOfflineCopy("mess-menu", parseMessMenu).then((record) => {
      if (cancelled || !record) return;
      const state = queryClient.getQueryState(QUERY_KEYS.messMenu);
      if (!state || state.dataUpdatedAt < record.savedAt) {
        queryClient.setQueryData(QUERY_KEYS.messMenu, record.data, {
          updatedAt: record.savedAt || undefined,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [queryClient]);
  return useQuery({
    queryKey: QUERY_KEYS.messMenu,
    queryFn: async () => {
      const menu = await fetchMessMenu();
      saveOfflineCopy("mess-menu", menu);
      return menu;
    },
    // Built-in/cached menu paints first (legacy), live replaces it.
    initialData: () => cachedInitial(STORAGE_KEYS.messMenuCache, parseMessMenu, DEFAULT_MESS_MENU),
    initialDataUpdatedAt: 0,
    placeholderData: keepPreviousData,
    staleTime: LIVE_TICK_MS,
    refetchInterval: QUERY_TIMING.liveRefetchMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useBusSchedule(): UseQueryResult<BusSchedule> {
  const queryClient = useQueryClient();
  useEffect(() => {
    let cancelled = false;
    void readOfflineCopy("bus-schedule", parseBusSchedule).then((record) => {
      if (cancelled || !record) return;
      const state = queryClient.getQueryState(QUERY_KEYS.busSchedule);
      if (!state || state.dataUpdatedAt < record.savedAt) {
        queryClient.setQueryData(QUERY_KEYS.busSchedule, record.data, {
          updatedAt: record.savedAt || undefined,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [queryClient]);
  return useQuery({
    queryKey: QUERY_KEYS.busSchedule,
    queryFn: async () => {
      const schedule = await fetchBusSchedule();
      saveOfflineCopy("bus-schedule", schedule);
      return schedule;
    },
    initialData: () => cachedInitial(STORAGE_KEYS.busScheduleCache, parseBusSchedule, DEFAULT_BUS_SCHEDULE),
    initialDataUpdatedAt: 0,
    placeholderData: keepPreviousData,
    staleTime: LIVE_TICK_MS,
    refetchInterval: QUERY_TIMING.liveRefetchMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useLaundryStatus(): UseQueryResult<LaundryStatus> {
  return useQuery({
    queryKey: QUERY_KEYS.laundryStatus,
    queryFn: async () => {
      const status = await fetchLaundryStatus();
      writeCache(STORAGE_KEYS.laundryReadyTokenCache, status.readyThrough);
      return status;
    },
    // No invented token: until a real value lands the UI says so.
    placeholderData: keepPreviousData,
    staleTime: LAUNDRY_POLL_MS,
    refetchInterval: LAUNDRY_POLL_MS, // legacy LIVE.firebasePollMs
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useWeather(): UseQueryResult<WeatherNow> {
  return useQuery({
    queryKey: QUERY_KEYS.campusWeather,
    queryFn: fetchWeather,
    placeholderData: keepPreviousData,
    staleTime: WEATHER.cacheMs,
    refetchInterval: WEATHER.cacheMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

/** Admin toggle flag; defaults on, hides only on explicit "false". */
export function useSettingFlag(key: string): UseQueryResult<boolean> {
  return useQuery({
    queryKey: QUERY_KEYS.siteSettingFlag(key),
    queryFn: () => fetchSettingFlag(key),
    placeholderData: keepPreviousData,
    staleTime: QUERY_TIMING.flagStaleMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export const useHomeDashboardEnabled = () => useSettingFlag(SITE_SETTING_KEYS.homeDashboardEnabled);
export const useLaundryShareEnabled = () => useSettingFlag(SITE_SETTING_KEYS.laundryShareEnabled);
export const useLaundryNotifyEnabled = () => useSettingFlag(SITE_SETTING_KEYS.laundryNotifyEnabled);
export const useMessShareEnabled = () => useSettingFlag(SITE_SETTING_KEYS.messMenuShareEnabled);
export const useBusShareEnabled = () => useSettingFlag(SITE_SETTING_KEYS.busShareEnabled);
export const useBusLeaveByEnabled = () => useSettingFlag(SITE_SETTING_KEYS.busLeaveByEnabled);
export const useTourEnabled = () => useSettingFlag(SITE_SETTING_KEYS.tourEnabled);
export const useHomeParticlesEnabled = () => useSettingFlag(SITE_SETTING_KEYS.homeParticlesEnabled);
export const useJamAmbientEnabled = () => useSettingFlag(SITE_SETTING_KEYS.jamAmbientEnabled);
export const useGamesSoundEnabled = () => useSettingFlag(SITE_SETTING_KEYS.gamesSoundEnabled);
export const useClubsBoardsEnabled = () => useSettingFlag(SITE_SETTING_KEYS.clubsBoardsEnabled);

/** Honest push-alerts state; "loading" until the device is checked. */
export function usePushState(): [PushState, (state: PushState) => void] {
  const [state, setState] = useState<PushState>("loading");
  useEffect(() => {
    let cancelled = false;
    void getPushState().then((next) => {
      if (!cancelled) setState(next);
    });
    const onVisible = () => {
      if (document.hidden) return;
      void getPushState().then((next) => {
        if (!cancelled) setState(next);
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return [state, setState];
}

/**
 * Honest "updated X ago" age for a query's dataUpdatedAt, shown on
 * the dashboard when offline / a refresh failed so saved data never
 * pretends to be live. Null when there is no real update time yet
 * (initialDataUpdatedAt: 0 placeholders, invalid or future stamps).
 */
export function formatUpdatedAge(updatedAt: number, now: number = Date.now()): string | null {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  const ageMs = now - updatedAt;
  if (ageMs < 0) return null;
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return "updated just now";
  if (minutes < 60) return `updated ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `updated ${days}d ago`;
}

/** Offline/error status line with the data age, e.g. "Offline · updated 5 min ago". */
export function offlineUpdatedText(updatedAt: number, options: { online: boolean; now?: number }): string {
  const age = formatUpdatedAge(updatedAt, options.now);
  const base = options.online ? "Couldn't refresh" : "Offline";
  return age ? `${base} · ${age}` : `${base} · saved data`;
}
